import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'yaml';
import { createTracer, createTraceWriter, defaultTraceFile, readTrace, resolveTraceFile } from '../scripts/lib/trace.mjs';
import { apply, Config } from '../index.js';
import { ROOT } from '../scripts/lib/upstream.mjs';
import { waitForInitialConnection } from '../scripts/lib/lifecycle.mjs';

const temp = () => mkdtempSync(path.join(os.tmpdir(), 'dsh-chrome-trace-'));
const defaults = () => yaml.parse(readFileSync(path.join(ROOT, 'cordis.patch.yml'), 'utf8'))[0].insert[0].config;

test('诊断 tracer 分阶段计时：连接、审批、派发、宿主收尾与策略开销', () => {
  const dir = temp();
  try {
    const file = path.join(dir, 'diag.jsonl');
    const warnings = [];
    let t = 1000;
    const tracer = createTracer({ file, now: () => t, logger: { warn: s => warnings.push(s) } });
    assert.equal(tracer.enabled, true);
    // 连接：注册 → connecting → connected（attempt 0 的窗口由报告用于冷启动判断）
    tracer.connection('chrome-devtools', 'register', { mode: 'shared' });
    t = 1010; tracer.connection('chrome-devtools', 'connecting', { attempt: 0 });
    t = 1100; tracer.connection('chrome-devtools', 'connected', { toolCount: 38 });
    // 需要审批的调用：审批等待 50ms，浏览器执行 240ms，宿主收尾 10ms
    const allow = { name: 'mcp__chrome-devtools__navigate_page', arguments: { url: 'https://secret.example/path?token=hidden' } };
    t = 2000; tracer.startExec(allow, { server: 'chrome-devtools', tool: 'navigate_page', exempt: false });
    t = 2010; tracer.approvalStart(allow);
    t = 2060; tracer.approvalEnd(allow, 'allowed-once'); tracer.decide(allow, 'allowed', 'approval');
    t = 2061; tracer.dispatchStart(allow);
    t = 2301; tracer.dispatchEnd(allow);
    t = 2311; tracer.finish(allow, { isError: false, content: [{ type: 'text', text: 'hidden result' }] });
    // 审批被拒绝：不进入浏览器执行
    const denied = { name: 'mcp__chrome-devtools__upload_file', arguments: { filePath: 'private-fixture' } };
    t = 3000; tracer.startExec(denied, { server: 'chrome-devtools', tool: 'upload_file', exempt: false });
    t = 3010; tracer.approvalStart(denied);
    t = 3015; tracer.approvalEnd(denied, 'rejected'); tracer.decide(denied, 'denied', 'approval-not-granted');
    t = 3020; tracer.finish(denied, { isError: true, content: [{ type: 'text', text: 'Chrome 操作未获批准' }] });
    // 免审批 inspect 工具
    const exempt = { name: 'mcp__chrome-devtools__list_pages', arguments: {} };
    t = 4000; tracer.startExec(exempt, { server: 'chrome-devtools', tool: 'list_pages', exempt: true });
    tracer.decide(exempt, 'allowed', 'exempt');
    t = 4001; tracer.dispatchStart(exempt);
    t = 4011; tracer.dispatchEnd(exempt);
    t = 4013; tracer.finish(exempt, { isError: false, content: [] });
    const rows = readTrace(file);
    assert.equal(rows.length, 6);
    assert.equal(warnings.length, 0);
    const connected = rows.find(row => row.phase === 'connected');
    assert.equal(connected.sinceRegisterMs, 100);
    assert.equal(connected.toolCount, 38);
    const tools = rows.filter(row => row.t === 'tool');
    assert.deepEqual(tools.map(row => [row.tool, row.decision, row.gate, row.outcome, row.coldStart]), [
      ['navigate_page', 'allowed', 'approval', 'ok', false],
      ['upload_file', 'denied', 'approval-not-granted', 'error', false],
      ['list_pages', 'allowed', 'exempt', 'ok', false],
    ]);
    const [nav, up, list] = tools;
    assert.equal(nav.seq, 1); assert.equal(up.seq, 2); assert.equal(list.seq, 3);
    assert.deepEqual([nav.totalMs, nav.approvalMs, nav.dispatchMs, nav.postMs, nav.policyMs], [311, 50, 240, 10, 11]);
    assert.equal(nav.approvalOutcome, 'allowed-once');
    assert.equal(up.approvalMs, 5); assert.equal(up.dispatchMs, null); assert.equal(up.postMs, null); assert.equal(up.totalMs, 20);
    assert.equal(up.approvalOutcome, 'rejected');
    assert.deepEqual([list.totalMs, list.approvalMs, list.dispatchMs, list.postMs, list.policyMs], [13, 0, 10, 2, 1]);
    // 隐私：诊断文件不含工具参数或结果正文
    const raw = readFileSync(file, 'utf8');
    for (const secret of ['secret.example', 'hidden', 'private-fixture', 'upload_file?']) assert.ok(!raw.includes(secret), '诊断不应包含 ' + secret);
    assert.deepEqual(readTrace(path.join(dir, 'missing.jsonl')), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('诊断 tracer 标记冷启动窗口内的其它工具调用，并容忍写入失败与轮转', () => {
  const dir = temp();
  try {
    // 尚未 connected 时执行的其它工具（例如 run_code）：标注仍在等待的服务器
    const file = path.join(dir, 'cold.jsonl');
    let t = 100;
    const cold = createTracer({ file, now: () => t });
    cold.connection('chrome-devtools', 'register', { mode: 'shared' });
    const other = { name: 'run_code', arguments: { code: 'secret-code' } };
    t = 120; cold.startOther(other, 'run_code');
    t = 170; cold.finish(other, { isError: false });
    t = 200; cold.connection('chrome-devtools', 'connected', { toolCount: 38 });
    const rows = readTrace(file);
    const row = rows.find(r => r.t === 'other');
    assert.equal(row.tool, 'run_code'); assert.equal(row.ms, 50); assert.equal(row.outcome, 'ok');
    assert.deepEqual(row.pendingServers, ['chrome-devtools']);
    assert.ok(!readFileSync(file, 'utf8').includes('secret-code'));
    // 超时标记
    const timeoutExec = { name: 'mcp__chrome-devtools__wait_for' };
    t = 300; cold.startExec(timeoutExec, { server: 'chrome-devtools', tool: 'wait_for', exempt: true });
    cold.decide(timeoutExec, 'allowed', 'exempt');
    t = 301; cold.dispatchStart(timeoutExec);
    t = 310; cold.markTimeout(timeoutExec);
    t = 320; cold.dispatchEnd(timeoutExec);
    t = 321; cold.finish(timeoutExec, { isError: true });
    assert.equal(readTrace(file).find(r => r.t === 'tool').timedOut, true);
    // 轮转：小上限下写出 .1，历史仍可读
    const rotated = path.join(dir, 'rotate.jsonl');
    const writer = createTraceWriter({ file: rotated, maxBytes: 80 });
    for (let i = 0; i < 8; i++) writer({ t: 'conn', ts: i, server: 's', phase: 'x', pad: '0123456789' });
    assert.ok(existsSync(rotated) && existsSync(rotated + '.1'));
    assert.ok(readTrace(rotated).length >= 1 && readTrace(rotated + '.1').length >= 1);
    // 写入失败（目标是目录）：只警告一次，不抛出、不阻断调用
    const bad = path.join(dir, 'as-directory'); mkdirSync(bad);
    const warnings = [];
    const broken = createTracer({ file: bad, logger: { warn: s => warnings.push(s) } });
    broken.connection('s', 'register');
    const exec = { name: 'x' }; broken.startExec(exec, { server: 's', tool: 'x', exempt: true });
    assert.doesNotThrow(() => broken.finish(exec, { isError: false }));
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /诊断记录写入失败/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('诊断路径：可关闭、可显式指定、默认跟随 DSH_HOME', () => {
  assert.equal(resolveTraceFile({ diagnostics: false }, { DSH_HOME: 'X:/dsh-home' }), '');
  assert.equal(resolveTraceFile({}, { DSH_HOME: 'X:/dsh-home' }), path.join('X:/dsh-home', 'chrome-toolkit', 'diagnostics.jsonl'));
  assert.equal(resolveTraceFile({ diagnosticsFile: 'custom.jsonl' }), path.resolve('custom.jsonl'));
  const home = path.join(os.tmpdir(), 'fake-home');
  assert.equal(defaultTraceFile({}, home), path.join(home, '.dsh', 'chrome-toolkit', 'diagnostics.jsonl'));
});

test('激活等待只等本实例首次连接尝试，其它慢实例与旧管理器都不阻塞', async () => {
  let polls = 0;
  const statuses = [{ state: 'connecting', attempt: 0 }, { state: 'connecting', attempt: 0 }, { state: 'connected', attempt: 1, toolCount: 38 }];
  const manager = { list: () => [
    { name: 'slow-other-server', status: { state: 'connecting', attempt: 0 } },
    { name: 'chrome-devtools', status: statuses[Math.min(polls++, statuses.length - 1)] },
  ] };
  const startedAt = Date.now();
  await waitForInitialConnection(manager, 'chrome-devtools', 1000, 5);
  assert.equal(polls, 3);
  assert.ok(Date.now() - startedAt >= 8);
  // 首次尝试失败进入重连：立即返回，不拖到超时
  let failedPolls = 0;
  await waitForInitialConnection({ list: () => { failedPolls += 1; return [{ name: 's', status: { state: 'reconnecting', attempt: 1, maxAttempts: 5 } }]; } }, 's', 1000, 5);
  assert.equal(failedPolls, 1);
  // 旧管理器没有 list()：直接返回，保持向后兼容
  await waitForInitialConnection({ register() {} }, 's', 1000, 5);
});

test('经 apply 管线记录 Chrome 工具、其它工具与被拒调用，供报告脚本汇总', async () => {
  const dir = temp();
  try {
    const file = path.join(dir, 'host.jsonl');
    const events = {}; let guard; let outcome = 'allowed-once';
    const ctx = {
      on: (key, fn) => { events[key] = fn; },
      tools: { guard(fn) { guard = fn; } },
      get: key => key === 'approval' ? { request: async () => outcome } : undefined,
      logger: { info() {}, warn() {} },
      mcpManager: { register() {} },
    };
    await apply(ctx, Config({ ...defaults(), diagnostics: true, diagnosticsFile: file }));
    assert.equal(typeof events['tools/result'], 'function');
    events['mcp-manager/status']('chrome-devtools', { state: 'connecting', attempt: 0 });
    events['mcp-manager/status']('chrome-devtools', { state: 'connected', toolCount: 38 });
    const make = (name, args = {}) => ({ name: 'mcp__chrome-devtools__' + name, arguments: args, agent: {}, callId: 'c1', signal: new AbortController().signal });
    const run = async (exec, result) => {
      await events['tools/pre-execute'](exec, async () => ({ kind: 'allow' }));
      const nextResult = await events['tools/execute'](exec, async () => result);
      events['tools/result'](exec, nextResult);
    };
    const pages = make('list_pages');
    await run(pages, { isError: false, content: [] });
    assert.equal(guard(pages), undefined);
    const nav = make('navigate_page', { url: 'https://example.org/private' });
    await run(nav, { isError: false, content: [] });
    assert.equal(guard(nav), undefined);
    outcome = 'rejected';
    const upload = make('upload_file', { filePath: 'private' });
    const decision = await events['tools/pre-execute'](upload, async () => ({ kind: 'allow' }));
    assert.equal(decision.kind, 'deny');
    events['tools/result'](upload, { isError: true, content: [] });
    // 非 Chrome 工具也会被记录，用于判断模型是否在冷启动窗口调用了别的东西
    const other = { name: 'run_code', arguments: { code: 'secret-code' }, agent: {}, callId: 'c2', signal: new AbortController().signal };
    await events['tools/execute'](other, async () => ({ isError: false }));
    events['tools/result'](other, { isError: false });
    const rows = readTrace(file);
    const tools = rows.filter(row => row.t === 'tool');
    assert.equal(tools.length, 3);
    assert.deepEqual(tools.map(row => [row.tool, row.decision, row.outcome, typeof row.dispatchMs]), [
      ['list_pages', 'allowed', 'ok', 'number'],
      ['navigate_page', 'allowed', 'ok', 'number'],
      ['upload_file', 'denied', 'error', 'object'], // null
    ]);
    assert.equal(tools[2].approvalOutcome, 'rejected');
    assert.equal(rows.filter(row => row.t === 'other').length, 1);
    // 调用方取消：exec.signal 在派发期间被外层取消，应记录 cancelled 且不误报插件 timedOut。
    const caller = new AbortController();
    const cancelledExec = { name: 'mcp__chrome-devtools__wait_for', arguments: {}, agent: {}, callId: 'c3', signal: caller.signal };
    await events['tools/pre-execute'](cancelledExec, async () => ({ kind: 'allow' }));
    const cancelledResult = await events['tools/execute'](cancelledExec, async () => { caller.abort(); return { isError: true, content: [] }; });
    events['tools/result'](cancelledExec, cancelledResult);
    const cancelledRow = readTrace(file).find(row => row.t === 'tool' && row.tool === 'wait_for');
    assert.equal(cancelledRow.cancelled, true);
    assert.equal(cancelledRow.timedOut, undefined);
    assert.equal(cancelledRow.outcome, 'error');
    const raw = readFileSync(file, 'utf8');
    for (const secret of ['example.org', 'secret-code', 'private']) assert.ok(!raw.includes(secret), '诊断不应包含 ' + secret);
    // 报告脚本：文本与 JSON 两种输出，且不回显任何参数
    const cli = args => spawnSync(process.execPath, [path.join(ROOT, 'scripts/diagnostics-report.mjs'), ...args], { encoding: 'utf8' });
    const json = cli(['--file', file, '--json']);
    assert.equal(json.status, 0, json.stderr);
    const summary = JSON.parse(json.stdout);
    assert.equal(summary.toolCalls, 4); assert.equal(summary.cancelledCalls, 1); assert.equal(summary.other.count, 1);
    assert.equal(summary.servers[0].server, 'chrome-devtools');
    assert.equal(typeof summary.servers[0].connectedMs, 'number');
    assert.equal(summary.averages.dispatchMs !== null, true);
    const text = cli(['--file', file]);
    assert.equal(text.status, 0, text.stderr);
    assert.match(text.stdout, /MCP 连接/);
    assert.match(text.stdout, /list_pages/);
    assert.match(text.stdout, /审批\/策略阶段终止/);
    assert.match(text.stdout, /调用方已取消/);
    assert.ok(!text.stdout.includes('secret-code'));
    assert.equal(cli(['--file', file, '--limit', '0']).status, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
