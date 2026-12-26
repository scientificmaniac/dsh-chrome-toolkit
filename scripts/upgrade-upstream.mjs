#!/usr/bin/env node
// 只做显式版本号替换；不会自动接受上游变更。之后必须重新生成清单并审阅差异。
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { ROOT, UPSTREAM_PACKAGE, UPSTREAM_VERSION } from './lib/upstream.mjs';

const next = process.argv[2];
if (!next || process.argv.length !== 3 || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(next)) {
  console.error('用法：node scripts/upgrade-upstream.mjs <精确版本号，如 1.18.0>');
  process.exit(1);
}
if (next === UPSTREAM_VERSION) {
  console.log(`${UPSTREAM_PACKAGE} 已固定为 ${next}，无需修改。`);
  process.exit(0);
}

const fromSpec = `${UPSTREAM_PACKAGE}@${UPSTREAM_VERSION}`;
const toSpec = `${UPSTREAM_PACKAGE}@${next}`;
const files = [
  'scripts/lib/upstream.mjs',
  'cordis.patch.yml',
  ...(await readdir(path.join(ROOT, 'presets'))).filter(f => f.endsWith('.yml')).map(f => 'presets/' + f),
  'README.md', 'README.en.md',
];
const edits = new Map();
for (const relative of files) {
  const file = path.join(ROOT, relative);
  const before = await readFile(file, 'utf8');
  let after;
  if (relative === 'scripts/lib/upstream.mjs') {
    after = before.replace(`export const UPSTREAM_VERSION = '${UPSTREAM_VERSION}';`, `export const UPSTREAM_VERSION = '${next}';`);
  } else {
    after = relative.startsWith('README') ? before.replaceAll(UPSTREAM_VERSION, next) : before.replaceAll(fromSpec, toSpec);
  }
  if (after === before) throw new Error(`${relative} 中没有找到预期的 ${fromSpec} 固定版本`);
  edits.set(file, after);
}
for (const [file, after] of edits) await writeFile(file, after);
console.log(`已把 ${fromSpec} 改为 ${toSpec}（${edits.size} 个文件）。`);
console.log('接下来：node scripts/generate-tools.mjs && npm test，并逐项审阅升级 PR。');
