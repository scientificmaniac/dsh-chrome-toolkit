// 预设渲染 CLI：只输出完整 YAML，workspace 必须是显式、存在、非根的实际目录。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import yaml from 'yaml';
import { ROOT, UPSTREAM_SPEC } from '../scripts/lib/upstream.mjs';

const SCRIPT = path.join(ROOT, 'scripts', 'preset.mjs');
const NAMES = ['daily-debug', 'privacy-first', 'headless-automation', 'local-project'];
const CONFIG_KEYS = ['args', 'command', 'env', 'failOnStartupError', 'serverName', 'toolCallTimeoutMs', 'transport'];

function run(args, options = {}) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', ...options });
}

function rawPreset(name) {
  return yaml.parse(readFileSync(path.join(ROOT, 'presets', `${name}.yml`), 'utf8'))[0];
}

function withTemp(fn) {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'dsh-preset-test-'));
  try {
    return fn(temp);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

test('--list 与 --help 只读输出预设清单和用法', () => {
  const list = run(['--list']);
  assert.equal(list.status, 0, list.stderr);
  assert.deepEqual(list.stdout.trim().split(/\r?\n/), NAMES);
  const help = run(['--help']);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /用法：/);
  assert.match(help.stdout, /--workspace/);
});

test('四个预设输出完整覆盖；只有 local-project 强制要求 workspace', () => {
  withTemp((temp) => {
    const project = path.join(temp, '项目 with spaces');
    mkdirSync(project);
    const canonical = realpathSync.native(project);
    for (const name of NAMES) {
      const args = name === 'local-project' ? [name, '--workspace', project] : [name];
      const result = run(args);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stderr, '');
      const parsed = yaml.parse(result.stdout);
      assert.ok(Array.isArray(parsed) && parsed.length === 1, `${name} 必须输出单个顶层条目`);
      assert.deepEqual(Object.keys(parsed[0]).sort(), ['config', 'id']);
      assert.equal(parsed[0].id, 'mcp-chrome-devtools');
      const config = parsed[0].config;
      assert.deepEqual(Object.keys(config).sort(), CONFIG_KEYS);
      const expected = rawPreset(name).config;
      if (name === 'local-project') expected.args.push(`--workspace=${canonical}`);
      assert.deepEqual(config, expected, `${name} 渲染后必须保留完整字段（新行不要只写 args）`);
      assert.equal(config.env.CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS, '1');
      assert.ok(config.args.includes(UPSTREAM_SPEC));
      assert.ok(config.args.includes('--redactNetworkHeaders'));

      if (name === 'daily-debug') {
        assert.ok(!config.args.some((arg) => String(arg).startsWith('--workspace')));
      }
      if (name === 'privacy-first') {
        for (const flag of ['--no-javascript-evaluation', '--no-file-navigations', '--headless', '--isolated']) {
          assert.ok(config.args.includes(flag), `严格隐私预设缺少 ${flag}`);
        }
        assert.ok(!config.args.some((arg) => String(arg).startsWith('--workspace')));
      }
      if (name === 'headless-automation') {
        assert.ok(config.args.includes('--headless') && config.args.includes('--isolated'));
        assert.ok(config.args.includes('--no-file-navigations'));
        assert.ok(!config.args.includes('--no-javascript-evaluation'));
        assert.ok(!config.args.some((arg) => String(arg).startsWith('--workspace')));
      }
      if (name === 'local-project') {
        assert.ok(config.args.includes(`--workspace=${canonical}`));
        assert.ok(!config.args.includes('--no-file-navigations'));
        assert.match(result.stdout, /经命令行显式确认的目录/);
      }
    }
  });
});

test('其他场景也可显式追加一个或多个 workspace，并规范化、去重、不丢失原预设', () => {
  withTemp((temp) => {
    const first = path.join(temp, 'alpha project');
    const second = path.join(temp, '中文目录');
    mkdirSync(first);
    mkdirSync(second);
    // 经父级 .. 回到同一实际目录，验证 canonical 去重。
    const duplicate = path.join(first, '..', 'alpha project');
    const canonicalFirst = realpathSync.native(first);
    const canonicalSecond = realpathSync.native(second);

    const result = run([
      'headless-automation',
      '--workspace',
      first,
      `--workspace=${second}`,
      '--workspace',
      duplicate,
    ]);
    assert.equal(result.status, 0, result.stderr);
    const parsed = yaml.parse(result.stdout);
    assert.equal(parsed.length, 1);
    const config = parsed[0].config;
    const expected = rawPreset('headless-automation').config;
    expected.args.push(`--workspace=${canonicalFirst}`, `--workspace=${canonicalSecond}`);
    assert.deepEqual(config, expected);
    assert.equal(config.args.filter((arg) => String(arg).startsWith('--workspace')).length, 2);
    assert.ok(config.args.includes('--headless') && config.args.includes('--isolated'));
    assert.ok(!config.args.includes('--no-javascript-evaluation'));
    assert.ok(config.args.includes('--redactNetworkHeaders'));

    // privacy-first 可以带 workspace，但不会因此重新开启 JS 求值或 file: 导航。
    const strict = run(['privacy-first', '--workspace', first]);
    assert.equal(strict.status, 0, strict.stderr);
    const strictArgs = yaml.parse(strict.stdout)[0].config.args;
    assert.ok(strictArgs.includes(`--workspace=${canonicalFirst}`));
    assert.ok(strictArgs.includes('--no-javascript-evaluation'));
    assert.ok(strictArgs.includes('--no-file-navigations'));
    assert.ok(strictArgs.includes('--isolated'));
  });
});

test('相对 workspace 以调用者 cwd 解析，输出规范绝对路径', () => {
  withTemp((temp) => {
    const project = path.join(temp, 'relative project');
    mkdirSync(project);
    const canonical = realpathSync.native(project);
    const result = run(['local-project', '--workspace', './relative project'], { cwd: temp });
    assert.equal(result.status, 0, result.stderr);
    const args = yaml.parse(result.stdout)[0].config.args;
    assert.ok(args.includes(`--workspace=${canonical}`));
    assert.ok(!args.some((arg) => arg.includes('./relative project')));
    assert.equal(path.isAbsolute(canonical), true);
  });
});

test('local-project 缺少 workspace、缺失/非法选项均失败且不输出部分 YAML', () => {
  const failures = [
    [[], /未指定预设/],
    [['local-project'], /local-project 需要经用户确认的目录/],
    [['local-project', '--workspace'], /--workspace 后缺少目录/],
    [['local-project', '--workspace='], /--workspace= 后缺少目录/],
    [['not-a-preset'], /未知预设/],
    [['daily-debug', '--unknown-flag'], /未知选项/],
    [['daily-debug', 'extra-positional'], /多余参数/],
    [['daily-debug', '--workspace'], /--workspace 后缺少目录/],
  ];
  for (const [args, pattern] of failures) {
    const result = run(args);
    assert.equal(result.status, 1, `应拒绝：${JSON.stringify(args)}`);
    assert.equal(result.stdout, '', `失败时不能向 stdout 输出半截 YAML：${JSON.stringify(args)}`);
    assert.match(result.stderr, pattern);
    assert.match(result.stderr, /用法：/);
  }
});

test('拒绝不存在、非目录及整个文件系统根作为 workspace', () => {
  withTemp((temp) => {
    const file = path.join(temp, 'not-a-directory.txt');
    writeFileSync(file, 'x');
    const missing = path.join(temp, 'does-not-exist');
    const root = path.parse(process.cwd()).root;
    const cases = [
      [['local-project', '--workspace', missing], /不存在或不可访问/],
      [['privacy-first', '--workspace', file], /不是目录/],
      [['local-project', '--workspace', root], /拒绝把整个文件系统根/],
      [['headless-automation', '--workspace', `${root}.`], /拒绝把整个文件系统根/],
    ];
    for (const [args, pattern] of cases) {
      const result = run(args);
      assert.equal(result.status, 1, `应拒绝：${JSON.stringify(args)}`);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, pattern);
    }
  });
});

test('脚本只读渲染：同一输入可重复且不改写预设源文件', () => {
  const before = Object.fromEntries(NAMES.map((name) => [name, readFileSync(path.join(ROOT, 'presets', `${name}.yml`), 'utf8')]));
  const a = run(['privacy-first']);
  const b = run(['privacy-first']);
  assert.equal(a.status, 0, a.stderr);
  assert.equal(a.stdout, b.stdout);
  for (const name of NAMES) {
    assert.equal(readFileSync(path.join(ROOT, 'presets', `${name}.yml`), 'utf8'), before[name]);
  }
  // 输出只有注释头与一个可解析的覆盖条目，不是 patch/insert 片段。
  assert.match(a.stdout, /^# 由 scripts\/preset\.mjs 生成：预设 privacy-first/);
  assert.deepEqual(yaml.parse(a.stdout), [{ id: 'mcp-chrome-devtools', config: rawPreset('privacy-first').config }]);
});
