import { existsSync, readFileSync, writeFileSync, lstatSync, renameSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import yaml from 'yaml';

export function profilePath(profile) {
  if (!/^[\w-]+$/.test(profile)) throw new Error('profile 名仅允许字母、数字、下划线、短横线');
  return path.join(process.env.DSH_HOME || path.join(homedir(), '.dsh'), 'profiles', profile);
}

export function readPatch(dir) {
  const file = path.join(dir, 'cordis.patch.yml');
  if (existsSync(file) && !lstatSync(file).isFile()) throw new Error('只支持常规 patch 文件');
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const doc = yaml.parseDocument(before, { logLevel: 'error' });
  if (doc.errors.length || (doc.contents && !yaml.isSeq(doc.contents))) throw new Error('请先修复 profile 顶层 YAML 列表');
  return { file, before, doc, rows: doc.toJS() ?? [] };
}

export function updateProfile(profile, entry, replace, expectedText) {
  const dir = profilePath(profile);
  const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  if (!pkg.dsh?.profile?.bundles?.includes('dsh-chrome-toolkit')) throw new Error('目标 profile 尚未启用本插件');
  const { file, before, doc, rows } = readPatch(dir);
  if (expectedText !== undefined && expectedText !== before) throw new Error('配置已变化，请重新预览');
  const target = entry.insert?.[0] ?? entry;
  const matches = rows.flatMap((row, i) => {
    if (row?.id === target.id) return [{ i, keys: [i] }];
    if (!Array.isArray(row?.insert)) return [];
    return row.insert.flatMap((item, j) => item.id === target.id ? [{ i, keys: [i, 'insert', j] }] : []);
  });
  let output;
  const eol = before.includes('\r\n') ? '\r\n' : '\n';
  if (matches.length) {
    if (matches.length !== 1 || !replace) throw new Error('存在同 id 条目，确认替换单条配置请加 --replace');
    const { keys } = matches[0];
    const row = doc.getIn(keys);
    const config = row?.get?.('config', true);
    if (!yaml.isMap(config) || config.anchor || row.flow ||
        (row.get('name') && row.get('name') !== 'dsh-chrome-toolkit')) {
      throw new Error('已有配置结构特殊，拒绝自动替换');
    }
    const [start, end] = config.range;
    const indent = ' '.repeat(start - before.lastIndexOf('\n', start - 1) - 1);
    const replacement = config.flow ? JSON.stringify(target.config)
      : yaml.stringify(target.config, { lineWidth: 0 }).trimEnd().replaceAll('\n', eol + indent);
    output = before.slice(0, start) + replacement + (before.slice(start, end).endsWith('\n') ? eol : '') + before.slice(end);
    rows[matches[0].i] = structuredClone(rows[matches[0].i]);
    keys.slice(1).reduce((obj, key) => obj[key], rows[matches[0].i]).config = target.config;
  } else {
    const addition = yaml.stringify([entry], { lineWidth: 0 }).replaceAll('\n', eol);
    if (doc.contents?.flow && rows.length) throw new Error('请先将顶层列表改为块格式');
    output = doc.contents?.flow ? before.slice(0, doc.contents.range[0]) + addition + before.slice(doc.contents.range[1])
      : before + (before && !before.endsWith('\n') ? eol : '') + addition;
    rows.push(entry);
  }
  const verified = yaml.parse(output, { logLevel: 'error' });
  if (JSON.stringify(verified) !== JSON.stringify(rows)) throw new Error('验证失败，未写入 profile');
  const backup = file + '.bak-chrome-' + Date.now() + '-' + randomUUID();
  const tmp = file + '.' + randomUUID() + '.tmp';
  writeFileSync(tmp, output, { flag: 'wx', mode: 0o600 });
  try {
    if (existsSync(file)) {
      if (readFileSync(file, 'utf8') !== before) throw new Error('配置已变化，请重新运行');
      writeFileSync(backup, before, { flag: 'wx', mode: 0o600 });
    } else if (before) throw new Error('配置已被移除');
    renameSync(tmp, file);
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
  }
  return { file, backup: existsSync(backup) ? backup : undefined };
}
