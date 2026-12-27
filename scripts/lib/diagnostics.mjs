import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import yaml from 'yaml';
import { Config, registration } from '../../index.js';
import { profilePath, readPatch } from './profile.mjs';
import { ROOT } from './upstream.mjs';
import { diagnoseProcesses, windowsProcesses } from './processes.mjs';

export function inspectProfile(profile, hostPid, processes = windowsProcesses()) {
  const dir = profilePath(profile);
  const errors = [], warnings = [];
  const manifest = path.join(dir, 'package.json');
  const installed = path.join(dir, 'node_modules', 'dsh-chrome-toolkit');
  let location, version;
  if (existsSync(manifest)) {
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    if (!pkg.dsh?.profile?.bundles?.includes('dsh-chrome-toolkit')) errors.push('profile 未启用插件');
    if (existsSync(installed)) {
      location = realpathSync(installed);
      version = JSON.parse(readFileSync(path.join(location, 'package.json'), 'utf8')).version;
      if (location !== realpathSync(ROOT)) warnings.push('目标安装目录与当前工作副本不同，请检查插件版本');
    } else warnings.push('没有找到 profile 内的插件包，按当前仓库推算');
  } else errors.push('找不到 profile，以下仅检查仓库默认配置');
  const bundle = yaml.parse(readFileSync(path.join(location ?? ROOT, 'cordis.patch.yml'), 'utf8'))[0].insert[0];
  const configs = new Map([[bundle.id, bundle.config]]);
  const { rows } = readPatch(dir);
  for (const row of rows) {
    for (const item of Array.isArray(row?.insert) ? row.insert : [row]) {
      if (!/^mcp-chrome-devtools(?:-[a-z0-9-]{1,16})?$/.test(item?.id)) continue;
      if (item.disabled === true) configs.delete(item.id);
      else if (item.config) configs.set(item.id, item.config);
    }
  }
  const instances = [];
  for (const [id, raw] of configs) {
    try {
      const config = Config(raw);
      if (!config.enabled) { warnings.push(id + ' 已禁用'); continue; }
      registration(config);
      if (instances.some(c => c.serverName === config.serverName)) errors.push(id + ' 实例名重复');
      const { serverName, args, toolCallTimeoutMs, startupTimeoutMs, toolLoading, policy, denyTools, sessionIsolation } = config;
      instances.push({ id, serverName, args, toolCallTimeoutMs, startupTimeoutMs, toolLoading, policy, denyTools, sessionIsolation });
    } catch { errors.push(id + ' 配置无效，请检查版本、隐私旗标和目录授权'); }
  }
  return { profile, dir, location, version, errors, warnings, instances,
    runtime: diagnoseProcesses(processes, profile, instances, hostPid) };
}
