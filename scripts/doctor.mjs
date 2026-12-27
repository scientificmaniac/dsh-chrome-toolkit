#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { inspectProfile } from './lib/diagnostics.mjs';
import path from 'node:path';
import os from 'node:os';
import { parseArgs } from 'node:util';
import { UPSTREAM_VERSION, UPSTREAM_SPEC, listUpstreamTools } from './lib/upstream.mjs';
const { values } = parseArgs({ options: {
  profile: { type: 'string', default: 'desktop' },
  'host-pid': { type: 'string' }, probe: { type: 'boolean' }, help: { type: 'boolean' },
} });
if (values.help) {
  console.log('node scripts/doctor.mjs [--profile desktop] [--host-pid PID] [--probe]  可选执行独立 MCP 握手，不打开浏览器');
  process.exit(0);
}
function warn(message) { console.warn('⚠ ' + message); }
function fail(message) { console.error('✗ ' + message); process.exitCode = 1; }

function executable(name) {
  return (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
    .map(dir => path.join(dir, name)).find(existsSync);
}

async function main() {
  const pid = values['host-pid'];
  if (pid !== undefined && !/^[1-9]\d*$/.test(pid)) throw new Error('无效 --host-pid');
  const windows = process.platform === 'win32';
  console.log('Node', process.version, process.execPath, '· 固定上游', UPSTREAM_SPEC);
  for (const exe of ['npx', 'dsh']) {
    const file = executable(exe + (windows ? '.cmd' : ''));
    if (file) console.log(exe, file);
    else warn('PATH 未发现 ' + exe);
  }
  const chrome = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
    .filter(Boolean).map(root => path.join(root, 'Google/Chrome/Application/chrome.exe'))
    .concat(['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/opt/google/chrome/chrome'])
    .find(existsSync);
  if (chrome) console.log('Chrome', chrome);
  else warn('未在常见目录发现 Chrome；请检查安装位置');
  const info = inspectProfile(values.profile, Number(pid));
  console.log('目标 profile', info.dir);
  if (info.location) console.log('已安装插件', info.version, info.location);
  info.errors.forEach(fail);
  info.warnings.forEach(warn);
  for (const p of info.runtime.processes) console.log('PID', p.pid, p.spec ?? '版本未知', p.matches.join(',') || '未匹配', p.state);
  const report = info.runtime.state === 'different' ? fail : info.runtime.state === 'unknown' ? warn : console.log;
  report(info.runtime.message);
  for (const entry of info.instances) {
    const { id, policy, denyTools, sessionIsolation } = entry;
    const args = entry.args.slice(2);
    console.log(id, '磁盘配置', policy, entry.toolLoading, sessionIsolation ? '会话隔离' : '实例共享', '调用/启动 ms', entry.toolCallTimeoutMs, entry.startupTimeoutMs);
    console.log('参数', args.join(' '), '· 允许根含临时目录', os.tmpdir(), '· 拒绝工具', denyTools.join(',') || '无');
    if (!values.probe) continue;
    const { serverInfo, tools } = await listUpstreamTools({ args, timeoutMs: entry.startupTimeoutMs });
    if (serverInfo.version !== UPSTREAM_VERSION || !tools.length) fail('握手版本或工具清单异常');
    if (args.includes('--no-javascript-evaluation') && tools.some(t => ['evaluate', 'evaluate_script', 'set_logpoints'].includes(t.name))) fail('严格模式仍暴露脚本工具');
    console.log('独立握手', serverInfo.version, tools.length, '个工具，工具 JSON 字符数', JSON.stringify(tools).length);
  }
  console.log('实时连接与重连请查看 DSH MCP 管理器。修改配置后重启宿主，调用超时后先检查后台任务。');
}
main().catch(error => fail(error.message));
