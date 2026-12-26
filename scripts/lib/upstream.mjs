// 默认只执行握手。浏览器回归显式传入会话回调。
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const UPSTREAM_PACKAGE = 'chrome-devtools-mcp';
export const UPSTREAM_VERSION = '1.17.0';
export const UPSTREAM_SPEC = `${UPSTREAM_PACKAGE}@${UPSTREAM_VERSION}`;
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// 直接使用当前 Node 随附的 npm-cli，避免 Windows 上 .cmd 的 shell 转义问题。
function npxCommand() {
  const bundled = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js');
  if (existsSync(bundled)) {
    return { command: process.execPath, prefix: [bundled] };
  }
  if (process.platform === 'win32') throw new Error('找不到 Node 随附的 npx-cli.js，请检查 npm 安装');
  return {
    command: 'npx',
    prefix: [],
    shell: false,
  };
}

/**
 * 启动固定版本的上游 MCP 服务器，完成 initialize + tools/list 后关闭它。
 * 仅用于清单生成 / 集成检查；需要能取得 npx 缓存（首次可能访问 npm registry）。
 */
export function withUpstream({ args = [], timeoutMs = 90_000, env = {} } = {}, run) {
  const launcher = npxCommand();
  const child = spawn(
    launcher.command,
    [...launcher.prefix, '--yes', '--', UPSTREAM_SPEC, ...args],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        npm_config_update_notifier: 'false',
        CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1',
        ...env,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: launcher.shell ?? false,
    },
  );

  let stderr = '';
  let stdout = '';
  let fatal;
  const pending = new Map();
  let nextId = 1;
  const failPending = (error) => {
    if (fatal) return;
    fatal = error;
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };

  const timer = setTimeout(() => {
    failPending(new Error(`MCP 握手超时（${timeoutMs} ms）。stderr 摘要：\n${stderr.slice(-3000)}`));
  }, timeoutMs);

  child.on('error', failPending);
  child.stdin.on('error', failPending);
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
    if (stderr.length > 20_000) stderr = stderr.slice(-20_000);
  });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
    let newline;
    while ((newline = stdout.indexOf('\n')) >= 0) {
      const line = stdout.slice(0, newline).trim();
      stdout = stdout.slice(newline + 1);
      if (!line.startsWith('{')) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue; // 非 JSON-RPC 行不参与响应匹配
      }
      if (message.id !== undefined && pending.has(message.id)) {
        const { resolve, reject } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) reject(new Error(`MCP 错误：${JSON.stringify(message.error)}`));
        else resolve(message.result);
      }
    }
  });
  child.on('exit', (code, signal) => {
    clearTimeout(timer);
    failPending(new Error(`上游 MCP 在握手期间退出（code=${code}, signal=${signal}）。stderr 摘要：\n${stderr.slice(-3000)}`));
  });

  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
  const request = (method, params = {}) =>
    new Promise((resolve, reject) => {
      if (fatal) return reject(fatal);
      const id = nextId++;
      pending.set(id, { resolve, reject });
      send({ jsonrpc: '2.0', id, method, params });
    });

  return (async () => {
    try {
      const init = await request('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'dsh-chrome-devtools-inventory', version: '1.0.0' },
      });
      send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      const tools = [];
      let cursor;
      do {
        const page = await request('tools/list', cursor ? { cursor } : {});
        tools.push(...page.tools);
        cursor = page.nextCursor;
      } while (cursor);
      const inventory = { serverInfo: init.serverInfo, protocolVersion: init.protocolVersion, tools };
      return await run(inventory, (name, args = {}) => request('tools/call', { name, arguments: args }));
    } finally {
      clearTimeout(timer);
      child.stdin.end();
      if (!child.pid) throw fatal ?? new Error('MCP 未启动');
      // 正常情况下上游读到 stdin EOF 后自行退出。
      await new Promise((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) return resolve();
        const force = setTimeout(() => {
          if (child.exitCode === null) child.kill();
          resolve();
        }, 5000);
        child.once('exit', () => {
          clearTimeout(force);
          resolve();
        });
      });
    }
  })();
}

export function listUpstreamTools(options) {
  return withUpstream(options, inventory => inventory);
}
