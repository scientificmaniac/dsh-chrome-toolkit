// 离线不变量：锁定版本、隐私默认值、场景预设、生成清单、CI 与升级脚本。
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import yaml from 'yaml';
import { ROOT, UPSTREAM_PACKAGE, UPSTREAM_SPEC, UPSTREAM_VERSION } from '../scripts/lib/upstream.mjs';

const read = (relative) => readFileSync(path.join(ROOT, relative), 'utf8');
const readYaml = (relative) => yaml.parse(read(relative));
const BASELINE = [
  '-y',
  UPSTREAM_SPEC,
  '--no-usage-statistics',
  '--no-performance-crux',
  '--redactNetworkHeaders',
];
const CONFIG_KEYS = ['args', 'command', 'env', 'failOnStartupError', 'serverName', 'toolCallTimeoutMs', 'transport'];
const PRESETS = {
  'daily-debug': [...BASELINE, '--no-file-navigations'],
  'privacy-first': [
    ...BASELINE,
    '--no-javascript-evaluation',
    '--no-file-navigations',
    '--headless',
    '--isolated',
  ],
  'headless-automation': [...BASELINE, '--no-file-navigations', '--headless', '--isolated'],
  'local-project': [...BASELINE],
};

const patch = readYaml('cordis.patch.yml');
const defaultRow = patch[0].insert.find((entry) => entry.id === 'mcp-chrome-devtools');

function rendered(relative) {
  const value = readYaml(relative);
  assert.ok(Array.isArray(value) && value.length === 1, `${relative} 必须是单个顶层条目`);
  return value;
}

test('固定版本为精确 semver，且所有可执行配置不使用浮动标签', () => {
  assert.equal(UPSTREAM_PACKAGE, 'chrome-devtools-mcp');
  assert.match(UPSTREAM_VERSION, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
  assert.equal(UPSTREAM_SPEC, UPSTREAM_PACKAGE + '@' + UPSTREAM_VERSION);

  const configs = [
    ['cordis.patch.yml', defaultRow.config],
    ...Object.keys(PRESETS).map((name) => [`presets/${name}.yml`, rendered(`presets/${name}.yml`)[0].config]),
  ];
  for (const [file, config] of configs) {
    const pins = config.args.filter((arg) => typeof arg === 'string' && /^chrome-devtools-mcp(?:@|$)/.test(arg));
    assert.deepEqual(pins, [UPSTREAM_SPEC], `${file} 必须且只能声明一个精确上游版本`);
    assert.ok(!config.args.some((arg) => /@latest\b|[@/]latest\b/i.test(String(arg))), `${file} 不允许浮动标签`);
    assert.ok(!config.args.includes('--allow-unrestricted-paths'), `${file} 不允许全盘放行`);
    assert.ok(!config.args.includes('--experimentalDevtools'), `${file} 不允许开启可绕过 JS 求值开关的 DevTools UI`);
    assert.ok(!config.args.some((arg) => String(arg).startsWith('--workspace')), `${file} 的默认根只能由显式渲染追加`);
  }
});

test('bundle 默认行等于 daily-debug，并关闭遥测、更新检查及默认本地文件导航', () => {
  assert.equal(patch.length, 1);
  assert.deepEqual(Object.keys(patch[0]), ['insert']);
  assert.ok(Array.isArray(patch[0].insert) && patch[0].insert.length === 1);
  assert.equal(defaultRow.name, 'dsh-chrome-toolkit');
  assert.deepEqual(Object.keys(defaultRow).sort(), ['config', 'id', 'name']);
  assert.deepEqual(Object.keys(defaultRow.config).sort(), CONFIG_KEYS);

  const daily = rendered('presets/daily-debug.yml');
  assert.deepEqual(daily, [{ id: 'mcp-chrome-devtools', config: defaultRow.config }]);
  const config = defaultRow.config;
  assert.equal(config.serverName, 'chrome-devtools');
  assert.equal(config.transport, 'stdio');
  assert.equal(config.command, 'npx');
  assert.deepEqual(config.args, PRESETS['daily-debug']);
  assert.equal(config.env.CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS, '1');
  assert.equal(config.toolCallTimeoutMs, 120000);
  assert.equal(config.failOnStartupError, false);

  // 日常场景：保留页面 JS 求值与有头专用资料；不等于放开文件导航或全盘。
  assert.ok(!config.args.includes('--no-javascript-evaluation'));
  assert.ok(!config.args.includes('--headless'));
  assert.ok(!config.args.includes('--isolated'));
  assert.ok(config.args.includes('--no-file-navigations'));
});

test('所有场景预设都是完整用户层覆盖，并按任务组合隐私选项', () => {
  for (const [name, expectedArgs] of Object.entries(PRESETS)) {
    const entries = rendered(`presets/${name}.yml`);
    const entry = entries[0];
    assert.deepEqual(Object.keys(entry).sort(), ['config', 'id'], `${name} 只能是完整覆盖条目`);
    assert.equal(entry.id, 'mcp-chrome-devtools');
    assert.deepEqual(Object.keys(entry.config).sort(), CONFIG_KEYS, `${name} 不能省略 config 字段`);
    assert.deepEqual(entry.config.args, expectedArgs, `${name} 的参数组合改变时必须审阅测试与文档`);
    assert.deepEqual(entry.config.env, { CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1' });
    assert.equal(entry.config.command, 'npx');
    assert.equal(entry.config.transport, 'stdio');
    assert.equal(entry.config.serverName, 'chrome-devtools');
    assert.equal(entry.config.toolCallTimeoutMs, 120000);
    assert.equal(entry.config.failOnStartupError, false);
  }

  const strict = rendered('presets/privacy-first.yml')[0].config.args;
  for (const flag of [
    '--no-usage-statistics',
    '--no-performance-crux',
    '--redactNetworkHeaders',
    '--no-javascript-evaluation',
    '--no-file-navigations',
    '--headless',
    '--isolated',
  ]) {
    assert.ok(strict.includes(flag), `严格预设必须包含 ${flag}`);
  }
  // 无头自动化仍需要求值；仅无头/隔离，不应意外继承严格隐私的 no-js。
  const automation = rendered('presets/headless-automation.yml')[0].config.args;
  assert.ok(!automation.includes('--no-javascript-evaluation'));
  assert.ok(!automation.includes('--allow-unrestricted-paths'));
  // 本地项目仅放开 file: 导航；有头、非隔离，且仍不会写入默认 workspace。
  const local = rendered('presets/local-project.yml')[0].config.args;
  assert.ok(!local.includes('--headless') && !local.includes('--isolated'));
  assert.ok(!local.some((arg) => arg.startsWith('--workspace')));
});

test('文档记录真实自动生成的工具清单，而非手工占位内容', () => {
  const snapshot = JSON.parse(read('docs/tools.json'));
  assert.equal(snapshot.schemaVersion, 1);
  assert.equal(snapshot.generatedBy, 'scripts/generate-tools.mjs');
  assert.equal(snapshot.source, 'MCP initialize + tools/list');
  assert.equal(snapshot.package, UPSTREAM_PACKAGE);
  assert.equal(snapshot.version, UPSTREAM_VERSION);
  assert.equal(snapshot.serverInfo?.name, 'chrome_devtools');
  assert.equal(snapshot.serverInfo?.version, UPSTREAM_VERSION);
  assert.ok(snapshot.count > 0);
  assert.equal(snapshot.tools.length, snapshot.count);
  assert.equal(new Set(snapshot.tools.map((tool) => tool.name)).size, snapshot.count);
  assert.deepEqual(
    snapshot.defaultServerArgs,
    defaultRow.config.args.filter((arg) => arg !== '-y' && arg !== UPSTREAM_SPEC),
  );

  const counts = {};
  for (const tool of snapshot.tools) {
    assert.equal(typeof tool.name, 'string');
    assert.ok(tool.name.length > 0);
    assert.equal(typeof tool.readOnlyHint, 'boolean');
    assert.ok(tool.description.trim().length >= 20, `${tool.name} 应带真实上游描述而不是占位文字`);
    counts[tool.category] = (counts[tool.category] ?? 0) + 1;
  }
  for (const name of ['navigate_page','take_snapshot','take_screenshot','upload_file','evaluate_script']) {
    assert.ok(snapshot.tools.some(t => t.name === name), '缺少核心工具 ' + name);
  }

  const readable = read('docs/tools.md');
  for (const tool of snapshot.tools) assert.ok(readable.includes(`### \`${tool.name}\``), `docs/tools.md 缺少 ${tool.name}`);

  const zh = read('README.md');
  const en = read('README.en.md');
  for (const [label, text, expected] of [
    ['README.md', zh, '实际 `tools/list` 返回 **' + snapshot.count + '** 个工具'],
    ['README.en.md', en, 'the real `tools/list` returns **' + snapshot.count + '** tools'],
  ]) {
    assert.ok(text.includes(expected), `${label} 的工具统计必须来自真实生成`);
    assert.ok(!text.includes('placeholder generated by scripts/generate-tools.mjs'), `${label} 不应保留占位符`);
    const start = text.indexOf('<!-- TOOLS:START -->');
    const end = text.indexOf('<!-- TOOLS:END -->');
    assert.ok(start >= 0 && end > start, `${label} 缺少生成区块`);
    const block = text.slice(start, end);
    for (const [category, count] of Object.entries(counts)) assert.ok(block.includes('`' + category + '` | ' + count + ' |'));
    for (const tool of snapshot.tools) assert.ok(block.includes(`\`${tool.name}\``), `${label} 的生成区块缺少 ${tool.name}`);
  }
});

test('package.json 锁定运行时解析依赖、脚本与 Node engines', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.dependencies?.yaml, '2.8.1');
  assert.ok(!pkg.devDependencies || !('yaml' in pkg.devDependencies), '工具脚本运行时不能依赖 devDependencies 中的 yaml');
  assert.equal(pkg.engines?.node, '^20.19.0 || ^22.12.0 || >=23');
  assert.deepEqual(pkg.scripts, {
    test: 'node --test tests/config.test.mjs tests/preset.test.mjs tests/host.test.mjs tests/runtime.test.mjs tests/trace.test.mjs',
    settings: 'node scripts/settings.mjs',
    'tools:generate': 'node scripts/generate-tools.mjs',
    'tools:check': 'node scripts/generate-tools.mjs --check',
    doctor: 'node scripts/doctor.mjs',
    diagnostics: 'node scripts/diagnostics-report.mjs',
    'test:browser': 'node scripts/browser-test.mjs',
    preset: 'node scripts/preset.mjs',
    'upstream:bump': 'node scripts/upgrade-upstream.mjs',
  });
  for (const included of ['index.js', 'cordis.patch.yml', 'presets', 'scripts', 'docs']) {
    assert.ok(pkg.files.includes(included), `发布包应包含 ${included}`);
  }
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml');
});

test('CI 显式执行测试和固定版本握手；升级只创建或更新待审阅 PR', () => {
  const ci = readYaml('.github/workflows/ci.yml');
  assert.ok('push' in ci.on && 'pull_request' in ci.on && 'workflow_dispatch' in ci.on);
  assert.equal(ci.permissions.contents, 'read');
  assert.deepEqual(ci.jobs.verify.strategy.matrix.os, ['ubuntu-latest', 'windows-latest']);
  const ciSteps = ci.jobs.verify.steps;
  const setupNode = ciSteps.find((step) => String(step.uses).startsWith('actions/setup-node@'));
  assert.equal(setupNode.with['node-version'], '22');
  assert.ok(ciSteps.some((step) => step.uses === 'actions/checkout@v4'));
  assert.ok(ciSteps.some((step) => step.uses === 'actions/setup-node@v4'));
  assert.ok(ciSteps.some((step) => step.run === 'npm ci'));
  assert.ok(ciSteps.some((step) => step.run === 'npm test'));
  const handshakeStep = ciSteps.find((step) => step.run === 'npm run tools:check');
  assert.ok(handshakeStep);
  assert.equal(handshakeStep.env.CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS, '1');

  const upgrade = readYaml('.github/workflows/upstream-upgrade.yml');
  assert.ok('schedule' in upgrade.on && 'workflow_dispatch' in upgrade.on);
  assert.equal(upgrade.on.workflow_dispatch.inputs.version.type, 'string');
  assert.equal(upgrade.permissions.contents, 'write');
  assert.equal(upgrade.permissions['pull-requests'], 'write');
  const steps = upgrade.jobs.propose.steps;
  const body = steps
    .flatMap((step) => [step.run ?? '', ...Object.entries(step.env ?? {}).flatMap(([key, value]) => [key, String(value)])])
    .join('\n');
  const resolve = steps.find((step) => step.id === 'candidate');
  assert.ok(resolve.run.includes('chrome-devtools-mcp version'));
  assert.ok(resolve.run.includes('REQUESTED_VERSION'));
  assert.ok(resolve.run.includes('[0-9]+'));
  assert.ok(resolve.run.includes('npm view "chrome-devtools-mcp@$requested" version'));
  assert.ok(body.includes('node scripts/upgrade-upstream.mjs "$TARGET_VERSION"'));
  assert.ok(body.includes('node scripts/generate-tools.mjs'));
  assert.ok(body.includes('npm test'));
  assert.ok(body.includes('npm run tools:check'));
  assert.ok(body.includes('CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS'));
  assert.ok(body.includes('gh pr create'));
  assert.ok(body.includes('automation/upstream-$TARGET_VERSION'));
  assert.ok(!/gh\s+pr\s+merge\b/.test(body), '升级工作流绝不能自动合并 PR');
  assert.ok(!/git\s+push[^\n]*\bmain\b/.test(body), '升级工作流只应推送自动化审阅分支');
  assert.ok(!/npm install -g|npx\s+chrome-devtools-mcp@latest/.test(body));
});

test('显式版本替换脚本拒绝缺失/非法版本，并在隔离副本中同步固定 pin', () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'dsh-upgrade-test-'));
  try {
    cpSync(path.join(ROOT, 'scripts'), path.join(temp, 'scripts'), { recursive: true });
    cpSync(path.join(ROOT, 'presets'), path.join(temp, 'presets'), { recursive: true });
    cpSync(path.join(ROOT, 'cordis.patch.yml'), path.join(temp, 'cordis.patch.yml'));
    for (const f of ['README.md', 'README.en.md']) cpSync(path.join(ROOT, f), path.join(temp, f));
    const script = path.join(temp, 'scripts', 'upgrade-upstream.mjs');
    const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

    for (const bad of [[], ['latest'], ['^1.18.0'], ['1.18.0', 'extra'], ['../../2.0.0']]) {
      const result = run(...bad);
      assert.equal(result.status, 1, `非法调用应失败：${JSON.stringify(bad)}`);
      assert.match(result.stderr, /精确版本号/);
    }
    const same = run(UPSTREAM_VERSION);
    assert.equal(same.status, 0, same.stderr);
    assert.match(same.stdout, /无需修改/);

    const next = (Number(UPSTREAM_VERSION.split('.')[0]) + 1) + '.0.0';
    const specAfter = UPSTREAM_PACKAGE + '@' + next;
    const bumped = run(next);
    assert.equal(bumped.status, 0, bumped.stderr);
    assert.ok(bumped.stdout.includes(UPSTREAM_SPEC + ' 改为 ' + specAfter));
    const source = readFileSync(path.join(temp, 'scripts', 'lib', 'upstream.mjs'), 'utf8');
    assert.ok(source.includes(`export const UPSTREAM_VERSION = '${next}';`));
    assert.ok(!source.includes(UPSTREAM_SPEC));
    for (const name of Object.keys(PRESETS)) {
      const entries = yaml.parse(readFileSync(path.join(temp, 'presets', `${name}.yml`), 'utf8'));
      const spec = entries[0].config.args.find((arg) => arg.startsWith('chrome-devtools-mcp@'));
      assert.equal(spec, specAfter);
    }
    const patchAfter = yaml.parse(readFileSync(path.join(temp, 'cordis.patch.yml'), 'utf8'));
    const argsAfter = patchAfter[0].insert[0].config.args;
    assert.ok(argsAfter.includes(specAfter));
    assert.ok(!argsAfter.includes(UPSTREAM_SPEC));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
