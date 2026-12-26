import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';

export function canonicalWorkspace(input) {
  if (!input?.trim()) throw new Error('--workspace 后缺少目录');
  let real;
  try {
    real = realpathSync.native(path.resolve(input));
  } catch (error) {
    throw new Error('--workspace 不存在或不可访问：' + error.message);
  }
  if (!statSync(real).isDirectory()) throw new Error('--workspace 不是目录');
  if (real === path.parse(real).root) throw new Error('拒绝把整个文件系统根作为 --workspace');
  if (/[\r\n]|\$\{/.test(real)) throw new Error('目录不能包含换行或模板表达式');
  return real;
}
