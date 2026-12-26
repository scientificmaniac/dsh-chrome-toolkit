#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { parseArgs } from 'node:util';
import yaml from 'yaml';
import { Config, registration } from '../index.js';
import { profilePath, readPatch } from './lib/profile.mjs';
import { ROOT, UPSTREAM_VERSION, UPSTREAM_SPEC, listUpstreamTools } from './lib/upstream.mjs';

const { values } = parseArgs({ options: {
  profile: { type: 'string', default: 'desktop' },
  probe: { type: 'boolean' }, help: { type: 'boolean' },
} });
if (values.help) {
  console.log('node scripts/doctor.mjs [--profile desktop] [--probe]  可选执行独立 MCP 握手，不打开浏览器');
  process.exit(0);
}
function warn(message) { console.warn('⚠ ' + message); }
function fail(message) { console.error('✗ ' + message); process.exitCode = 1; }

function executable(name) {
  return (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
    .map(dir => path.join(dir, name)).find(existsSync);
}

function processes() {
  // Only display package identifiers and known switches. Never echo an entire command or env.
  if (process.platform !== 'win32') return warn('仅 Windows 提供进程核对，请查看宿主 MCP 状态');
  const ps = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    [Console]::OutputEncoding = [Text.Encoding]::UTF8
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
      Where-Object { $_.CommandLine -match 'chrome-devtools-mcp' } |
      Select-Object ProcessId, CommandLine | ConvertTo-Json -Compress
  `], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  if (ps.status !== 0) return warn('无法访问进程信息，实际启动参数未知');
  if (!ps.stdout.trim()) return warn('未发现 Chrome MCP 进程，检查宿主是否已启动');
  const known = ['--no-usage-statistics', '--no-performance-crux', '--redactNetworkHeaders',
    '--no-file-navigations', '--no-javascript-evaluation', '--isolated', '--headless',
    '--slim', '--memoryDebugging', '--categoryNetworkMocks'];
  for (const p of [JSON.parse(ps.stdout)].flat()) {
    const line = p.CommandLine;
    const spec = line.match(/chrome-devtools-mcp@(?:latest|[\d.]+(?:-[\w.-]+)?)/)?.[0];
    const flags = known.filter(flag => line.split(/[\s"]+/).includes(flag));
    console.log('PID', p.ProcessId, spec ?? 'MCP 入口', flags.join(' ') || '未见已知旗标');
    if ((spec && spec !== UPSTREAM_SPEC) || !known.slice(0, 3).every(flag => flags.includes(flag))) {
      warn('发现旧版或不同配置的进程，若属于目标宿主请重启。');
    }
  }
  console.log('进程为机器范围的线索，无法证明所属 profile、环境变量或连接状态。');
}

async function main() {
  const dir = profilePath(values.profile);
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
  console.log('目标 profile', dir);
  const bundle = yaml.parse(readFileSync(path.join(ROOT, 'cordis.patch.yml'), 'utf8'))[0].insert[0];
  const instances = new Map([[bundle.id, bundle.config]]);
  const manifest = path.join(dir, 'package.json');
  if (existsSync(manifest)) {
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    if (!pkg.dsh?.profile?.bundles?.includes('dsh-chrome-devtools')) fail('profile 未启用插件');
    const installed = path.join(dir, 'node_modules', 'dsh-chrome-devtools');
    if (existsSync(installed)) {
      const location = realpathSync(installed);
      console.log('已安装插件', JSON.parse(readFileSync(path.join(location, 'package.json'))).version, location);
      if (location !== realpathSync(ROOT)) warn('插件不是当前工作副本，下方按本仓库默认配置推算');
    } else warn('没有找到 profile 内的插件包，请确认安装状态');
    for (const row of readPatch(dir).rows) {
      for (const item of Array.isArray(row?.insert) ? row.insert : [row]) {
        if (!/^mcp-chrome-devtools(?:-|$)/.test(item?.id)) continue;
        if (item.disabled === true) instances.delete(item.id);
        else if (item.config) instances.set(item.id, item.config);
      }
    }
  } else fail('找不到 profile，以下仅检查仓库默认配置');
  processes();
  for (const [id, raw] of instances) {
    const config = Config(raw);
    if (!config.enabled) { console.log(id, '已禁用'); continue; }
    const entry = registration(config);
    const args = entry.args.slice(2);
    console.log(id, '磁盘配置', config.policy, entry.toolLoading, '调用/启动 ms', entry.toolCallTimeoutMs, entry.startupTimeoutMs);
    console.log('参数', args.join(' '), '· 允许根含临时目录', os.tmpdir(), '· 拒绝工具', config.denyTools.join(',') || '无');
    if (!values.probe) continue;
    const { serverInfo, tools } = await listUpstreamTools({ args, timeoutMs: entry.startupTimeoutMs });
    if (serverInfo.version !== UPSTREAM_VERSION || !tools.length) fail('握手版本或工具清单异常');
    if (args.includes('--no-javascript-evaluation') && tools.some(t => ['evaluate', 'evaluate_script', 'set_logpoints'].includes(t.name))) fail('严格模式仍暴露脚本工具');
    console.log('独立握手', serverInfo.version, tools.length, '个工具，工具 JSON 字符数', JSON.stringify(tools).length);
  }
  console.log('实时连接与重连请查看 DSH MCP 管理器。修改配置后重启宿主，调用超时后先检查后台任务。');
}
main().catch(error => fail(error.message));
