import { readFileSync } from 'node:fs';
import path from 'node:path';
import yaml from 'yaml';
import { Config, registration } from '../../index.js';
import { canonicalWorkspace } from './workspace.mjs';
import { ROOT, UPSTREAM_SPEC } from './upstream.mjs';

export const PRESETS = ['daily-debug', 'privacy-first', 'headless-automation', 'local-project'];

function fail(message) { throw new Error(message); }

export function buildPreset(preset, workspaces = [], options = {}) {
  if (!PRESETS.includes(preset)) fail('未知预设');
  if (!Array.isArray(workspaces) || workspaces.some(v => typeof v !== 'string')) fail('无效工作目录');
  if (options.deny && (!Array.isArray(options.deny) || options.deny.some(v => typeof v !== 'string'))) fail('无效拒绝列表');
  const roots = [...new Set(workspaces.map(canonicalWorkspace))];
  if (preset === 'local-project' && roots.length === 0) {
    fail('local-project 需要经用户确认的目录，请传 --workspace <目录>');
  }

  const entries = yaml.parse(readFileSync(path.join(ROOT, 'presets', `${preset}.yml`), 'utf8'));
  if (!Array.isArray(entries) || entries.length !== 1 || entries[0]?.id !== 'mcp-chrome-devtools') {
    throw new Error(`预设 ${preset}.yml 必须是单个完整的 mcp-chrome-devtools 覆盖条目`);
  }
  const config = entries[0].config;
  // 每次渲染都检查这是完整覆盖，防止预设退化成只写 args/env 的局部片段。
  for (const key of ['serverName', 'transport', 'command', 'args', 'env', 'toolCallTimeoutMs', 'failOnStartupError']) {
    if (!(key in config)) throw new Error(`预设 ${preset}.yml 缺少 config.${key}`);
  }
  if (!config.args.includes(UPSTREAM_SPEC)) throw new Error(`预设 ${preset}.yml 未固定到 ${UPSTREAM_SPEC}`);
  config.args.push(...roots.map((root) => `--workspace=${root}`));

  const modes = {
    slim: ['--slim'],
    light: ['--no-category-network', '--no-category-performance', '--no-category-emulation'],
    memory: ['--memoryDebugging'],
    mock: ['--categoryNetworkMocks'],
  };
  if (options.mode) {
    if (!Object.hasOwn(modes, options.mode)) fail('未知 --mode');
    config.args.push(...modes[options.mode]);
  }
  if (options.instance) {
    if (!/^[a-z0-9][a-z0-9-]{0,15}$/.test(options.instance)) fail('无效实例名称');
    config.serverName += '-' + options.instance;
    if (!config.args.includes('--isolated')) config.args.push('--isolated');
    const instance = entries[0];
    instance.id = 'mcp-' + config.serverName;
    instance.name = 'dsh-chrome-toolkit';
    entries[0] = { insert: [instance] };
  }
  for (const [key, field] of [['timeout-ms', 'toolCallTimeoutMs'], ['startup-ms', 'startupTimeoutMs']]) {
    if (!options[key]) continue;
    if (!/^[1-9]\d*$/.test(options[key]) || Number(options[key]) > 2147483647) fail('超时必须是有效的正整数毫秒');
    config[field] = Number(options[key]);
  }
  if (options.idle) {
    const match = /^([1-9]\d*)([smh])$/.exec(options.idle);
    if (!match || Number(match[1]) * { s: 1, m: 60, h: 3600 }[match[2]] > 2147483) fail('无效空闲超时');
    config.args.push('--idleTimeout=' + options.idle);
  }
  if (options['per-session']) {
    config.sessionIsolation = true;
    if (!config.args.includes('--isolated')) config.args.push('--isolated');
  }
  if (options['on-demand']) config.toolLoading = 'on-demand';
  if (options.policy) config.policy = options.policy;
  if (options.deny) {
    if (options.deny.some(t => !/^[a-z][a-z0-9_]*$/.test(t))) fail('请使用工具原名');
    config.denyTools = [...new Set(options.deny)];
  }
  registration(Config(structuredClone(config)));
  return { entries, roots };
}
