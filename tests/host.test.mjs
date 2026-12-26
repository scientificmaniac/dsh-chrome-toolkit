import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'yaml';
import { apply, Config, registration, risk } from '../index.js';
import { ROOT, UPSTREAM_SPEC } from '../scripts/lib/upstream.mjs';

function defaults() {
  return yaml.parse(readFileSync(path.join(ROOT, 'cordis.patch.yml'), 'utf8'))[0].insert[0].config;
}
async function host(overrides = {}, outcome = 'allowed-once') {
  const h = { events: {}, approvals: [], logs: [] };
  const log = text => h.logs.push(text);
  await apply({
    on: (key, fn) => { h.events[key] = fn; },
    tools: { guard: fn => { h.guard = fn; } },
    get: key => key === 'approval' && outcome ? { request: async req => { h.approvals.push(req); return outcome; } } : undefined,
    logger: { info: log, warn: log },
    mcpManager: { register: (key, value) => { h.key = key; h.entry = value; } },
  }, Config({ ...defaults(), ...overrides }));
  h.pre = (exec, kind = 'allow') => h.events['tools/pre-execute'](exec, async () => ({ kind }));
  return h;
}
function call(name, args = {}) {
  return { name: 'mcp__chrome-devtools__' + name, arguments: args, agent: {}, callId: 'one', signal: new AbortController().signal };
}
test('Host 通过 manager 注册，默认值和禁用开关生效', async () => {
  const h = await host();
  assert.equal(h.key, 'chrome-devtools');
  assert.equal(h.entry.args[1], UPSTREAM_SPEC);
  assert.equal(h.entry.startupTimeoutMs, 90000);
  assert.equal(h.entry.toolCallTimeoutMs, 120000);
  assert.equal(h.entry.toolLoading, 'eager');
  assert.equal((await host({enabled: false})).entry, undefined);
  assert.throws(() => Config({ ...defaults(), policy: 'allow-all' }));
  assert.throws(() => registration(Config({ ...defaults(), serverName: 'chrome-devtools-b' })), /isolated/);
  for (const arg of ['--allow-unrestricted-paths', '--experimentalDevtools', '--config=a', '--workspace=', '--other']) {
    const c = defaults();
    c.args.push(arg);
    assert.throws(() => registration(Config(c)));
  }
});
test('敏感工具按调用审批，批次、子调用、同名重放均不能共用批准', async () => {
  const h = await host();
  for (const name of ['evaluate_script', 'set_logpoints', 'navigate_page', 'new_page', 'upload_file',
    'screenshot', 'take_snapshot', 'take_heapsnapshot', 'get_network_request', 'navigate', 'evaluate', 'future_tool']) {
    const exec = call(name, { filePath: 'private-fixture' });
    assert.ok(h.guard(exec));
    assert.equal((await h.pre(exec)).kind, 'allow');
    assert.ok(h.guard({ ...exec }));
    assert.equal(h.guard(exec), undefined);
    assert.ok(h.guard(exec));
    assert.ok(!h.approvals.at(-1).reason.includes('private-fixture'));
  }
  assert.ok(risk('navigate_page', { initScript: '1' }).includes('脚本'));
  assert.equal(risk('take_snapshot', {}), undefined);
  assert.ok(risk('take_screenshot', { filePath: 'out' }));
});
test('策略、审批失败和取消均不会执行，其他插件不受影响', async () => {
  const e = call('upload_file');
  for (const outcome of [null, 'unavailable', 'rejected', 'cancelled']) {
    const h = await host({}, outcome);
    assert.notEqual((await h.pre(e)).kind, 'allow');
    assert.ok(h.guard(e));
  }
  const h = await host({ denyTools: ['list_pages'] });
  assert.equal((await h.pre(call('list_pages'))).kind, 'deny');
  assert.equal((await h.pre(e, 'deny')).kind, 'deny');
  assert.equal((await h.pre({ ...e, agent: undefined })).kind, 'deny');
  assert.equal((await h.pre({ ...e, name: 'mcp__other__upload_file' })).kind, 'allow');
  assert.equal(h.approvals.length, 0);
  assert.equal((await (await host({ policy: 'deny' })).pre(e)).kind, 'deny');
});
test('按需加载的工具仍经过审批与 guard', async () => {
  const h = await host({ toolLoading: 'on-demand', denyTools: ['upload_file'] });
  assert.equal(h.entry.toolLoading, 'on-demand');
  assert.equal(h.guard(call('load_tools')), undefined);
  assert.ok(h.guard(call('take_snapshot')));
  assert.equal((await h.pre(call('upload_file'))).kind, 'deny');
  const e = call('evaluate_script');
  assert.equal((await h.pre(e)).kind, 'allow');
  assert.equal(h.guard(e), undefined);
  assert.equal(h.approvals.length, 1);
});
test('状态、重连耗尽与中止有提示，日志中无操作参数', async () => {
  const h = await host();
  const status = h.events['mcp-manager/status'];
  status(h.key, {state:'reconnecting',attempt:3,maxAttempts:5});
  status(h.key, {state:'failed',lastError:'hidden'});
  const exec = { ...call('evaluate_script', { function: 'hidden' }), signal: AbortSignal.abort() };
  await h.events['tools/execute'](exec, async () => ({}));
  const messages = h.logs.join(' ');
  assert.match(messages, /3\/5/);
  assert.match(messages, /重启/);
  assert.match(messages, /可能仍在运行/);
  assert.doesNotMatch(messages, /hidden/);
});

const cli = (args, env = process.env) => spawnSync(process.execPath, [path.join(ROOT, 'scripts/preset.mjs'), ...args], { encoding: 'utf8', env });
test('多实例强制隔离、超时和能力裁剪均可预览', () => {
  for (const [mode, flag] of Object.entries({ slim: '--slim', light: '--no-category-network', memory: '--memoryDebugging', mock: '--categoryNetworkMocks' })) {
    const p = cli(['daily-debug', '--instance', 'qa', '--timeout-ms', '300000', '--idle', '30m', '--on-demand', '--mode', mode, '--deny', 'upload_file']);
    assert.equal(p.status, 0, p.stderr);
    const row = yaml.parse(p.stdout)[0].insert[0];
    assert.equal(row.name, 'dsh-chrome-devtools');
    assert.equal(row.config.serverName, 'chrome-devtools-qa');
    assert.equal(row.config.toolCallTimeoutMs, 300000);
    assert.deepEqual(row.config.denyTools, ['upload_file']);
    assert.equal(row.config.toolLoading, 'on-demand');
    for (const arg of [flag, '--idleTimeout=30m', '--isolated']) assert.ok(row.config.args.includes(arg));
  }
  for (const args of [['--instance','../a'],['--idle','597h'],['--timeout-ms','0'],['--mode','unknown'],['--apply','../x']]) {
    assert.equal(cli(['daily-debug', ...args]).status, 1);
  }
});
test('显式写入只改目标配置，保留其他行、拒绝重复、生成原样备份', () => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'dsh-profile-test-'));
  const dir = path.join(home, 'profiles', 'fixture');
  const file = path.join(dir, 'cordis.patch.yml');
  const invoke = (...args) => cli([...args, '--apply', 'fixture'], { ...process.env, DSH_HOME: home });
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({dsh:{profile:{bundles:['dsh-chrome-devtools']}}}));
    const original = '# 保留\r\n- id: other\r\n  config: {enabled: true}\r\n';
    writeFileSync(file, original);
    assert.equal(invoke('privacy-first').status, 0);
    const added = readFileSync(file, 'utf8');
    assert.ok(added.startsWith(original));
    assert.equal(invoke('daily-debug').status, 1);
    assert.equal(readFileSync(file, 'utf8'), added);
    assert.equal(invoke('daily-debug', '--instance','qa').status, 0);
    assert.equal(invoke('daily-debug','--replace').status, 0);
    assert.equal(invoke('privacy-first','--instance','qa','--replace').status, 0);
    const after = readFileSync(file, 'utf8');
    assert.ok(after.startsWith(original));
    const rows = yaml.parse(after);
    assert.deepEqual(rows[1].config, defaults());
    assert.ok(rows[2].insert[0].config.args.includes('--no-javascript-evaluation'));
    assert.ok(readdirSync(dir).some(f => f.includes('.bak-chrome-') && readFileSync(path.join(dir,f),'utf8') === original));
    writeFileSync(file, '- bad: [');
    assert.equal(invoke('daily-debug').status, 1);
    assert.equal(readFileSync(file, 'utf8'), '- bad: [');
  } finally { rmSync(home, { recursive:true, force:true }); }
});
