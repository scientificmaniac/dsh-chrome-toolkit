import { spawnSync } from 'node:child_process';
import { UPSTREAM_SPEC } from './upstream.mjs';

// Keep only the server command lines and DSH ancestors, never return raw argv to a UI.
export function windowsProcesses() {
  if (process.platform !== 'win32') return null;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', String.raw`
    $ErrorActionPreference = 'Stop'
    [Console]::OutputEncoding = [Text.Encoding]::UTF8
    Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='cmd.exe' OR Name='DeepSeek Harness.exe' OR Name='dsh.exe'" |
      Select-Object ProcessId, ParentProcessId, Name, @{n='Started';e={if ($_.CreationDate) {$_.CreationDate.Ticks.ToString()}}},
        @{n='CommandLine';e={if ($_.CommandLine -match 'chrome-devtools-mcp|dsh[-./\\]|--profile' -or $_.Name -eq 'DeepSeek Harness.exe') {[string]$_.CommandLine} else {''}}} |
      ConvertTo-Json -Compress
  `], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  if (result.status !== 0) return null;
  try { return result.stdout.trim() ? [JSON.parse(result.stdout)].flat() : []; }
  catch { return null; }
}

function ancestors(process, byPid) {
  const chain = [];
  const seen = new Set();
  for (let p = process; p && !seen.has(p.ProcessId);) {
    seen.add(p.ProcessId);
    chain.push(p);
    const parent = byPid.get(p.ParentProcessId);
    if (parent?.Started && p.Started && BigInt(parent.Started) > BigInt(p.Started)) break;
    p = parent;
  }
  return chain;
}

function hostProfile(chain) {
  for (const p of chain) {
    const line = p.CommandLine ?? '';
    const desktop = /^DeepSeek Harness\.exe$/i.test(p.Name);
    const cli = /(?:^|[\\/\s"])dsh(?:\.cmd|\.exe|\.m?js|[-\\/]cli[\\/].*?\.m?js|[-\\/]desktop-host[\\/]lib[\\/]cli\.js)(?=["\s]|$)/i;
    if (!desktop && !cli.test(line) && !/^dsh\.exe$/i.test(p.Name)) continue;
    const profile = /(?:^|\s)--profile[=\s]+"?([\w-]+)(?=["\s]|$)/.exec(line)?.[1];
    if (profile) return profile;
    const positional = /(?:dsh\.(?:cmd|exe|m?js)|[\\/]cli\.js)"?\s+"?([\w-]+)(?=["\s]|$)/i.exec(line);
    if (positional) return positional[1];
    if (desktop && !cli.test(line)) return 'desktop';
  }
}

const tokens = line => (String(line).match(/(?:[^\s"]+|"[^"]*")+/g) ?? []).map(t => t.replaceAll('"', ''));
const specOf = p => tokens(p.CommandLine ?? '').find(t => /^chrome-devtools-mcp@[\w.-]+$/.test(t));
const server = p => tokens(p.CommandLine ?? '').some(t =>
  /[\\/]chrome-devtools-mcp(?:[\\/].+)?\.m?js$/i.test(t));
const sorted = flags => JSON.stringify([...flags].sort());

export function diagnoseProcesses(rows, profile, instances, hostPid) {
  if (!rows) return { state: 'unknown', message: '进程信息不可用，请查看 DSH MCP 管理器', processes: [] };
  const byPid = new Map(rows.map(p => [p.ProcessId, p]));
  const processes = [];
  const candidates = rows.filter(p => /^node\.exe$/i.test(p.Name) && (server(p) || specOf(p)));
  const chains = candidates.map(p => ancestors(p, byPid));
  const wrappers = new Set(chains.flatMap(c => c.slice(1).map(p => p.ProcessId)));
  for (const chain of chains) {
    const p = chain[0];
    if (wrappers.has(p.ProcessId)) continue;
    const owner = hostProfile(chain.slice(1));
    if (owner !== profile || (hostPid && !chain.slice(1).some(a => a.ProcessId === hostPid))) continue;
    const spec = chain.filter(a => /^node\.exe$/i.test(a.Name)).map(specOf).find(Boolean);
    const flags = tokens(p.CommandLine).filter(t => t.startsWith('--') && t !== '--');
    const matches = instances.filter(c => sorted(c.args.slice(2)) === sorted(flags)).map(c => c.serverName);
    const state = !server(p) || !instances.length ? 'unknown'
      : !matches.length || (spec && spec !== UPSTREAM_SPEC) ? 'different'
      : !spec ? 'unknown' : 'match';
    processes.push({ pid: p.ProcessId, spec, matches, state });
  }
  const different = processes.some(p => p.state === 'different');
  const unknown = !processes.length || processes.some(p => p.state === 'unknown' || p.matches.length !== 1)
    || instances.some(c => !processes.some(p => p.matches.includes(c.serverName)));
  if (different) return { state: 'different', message: '该宿主有版本或参数未匹配的实例，请核对配置和其他 MCP 注册项', processes };
  if (unknown) return { state: 'unknown', message: '无法唯一核对全部实例，请查看 MCP 管理器或指定 --host-pid', processes };
  return { state: 'match', message: '上游版本与启动参数匹配，连接状态以 MCP 管理器为准', processes };
}
