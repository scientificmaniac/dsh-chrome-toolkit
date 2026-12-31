#!/usr/bin/env node
// 读取插件写出的诊断 JSONL，按阶段汇总“不顺畅”发生在哪一层。只读，不发请求。
import path from 'node:path';
import { parseArgs } from 'node:util';
import { defaultTraceFile, readTrace } from './lib/trace.mjs';

const { values } = parseArgs({ options: {
  file: { type: 'string' }, json: { type: 'boolean' }, limit: { type: 'string', default: '50' }, help: { type: 'boolean' },
} });
if (values.help) {
  console.log('node scripts/diagnostics-report.mjs [--file JSONL] [--limit N] [--json]');
  console.log('默认读取 <DSH_HOME 或 ~/.dsh>/chrome-toolkit/diagnostics.jsonl；不输出任何工具参数或结果内容。');
  process.exit(0);
}
const limit = Number(values.limit);
if (!Number.isInteger(limit) || limit < 1) { console.error('✗ --limit 必须是正整数'); process.exit(1); }
const file = values.file ? path.resolve(values.file) : defaultTraceFile();
let rows;
try { rows = readTrace(file); } catch (error) { console.error('✗ 无法读取诊断文件：' + error.message); process.exit(1); }

const servers = new Map();
for (const row of rows) {
  if (row.t !== 'conn') continue;
  const entry = servers.get(row.server) ?? { server: row.server, states: [], registerTs: null, connectedTs: null, connectedMs: null, failures: 0, mode: null };
  if (row.phase === 'register') { entry.registerTs = row.ts; entry.mode = row.mode ?? entry.mode; }
  if (row.mode) entry.mode = row.mode;
  if (entry.states.at(-1) !== row.phase) entry.states.push(row.phase);
  if ((row.phase === 'connected' || row.phase === 'per-agent-ready') && entry.connectedMs === null) {
    entry.connectedTs = row.ts;
    entry.connectedMs = row.sinceRegisterMs ?? (entry.registerTs === null ? null : row.ts - entry.registerTs);
  }
  if (row.phase === 'failed' || row.phase === 'per-agent-error') entry.failures += 1;
  servers.set(row.server, entry);
}
const tools = rows.filter(row => row.t === 'tool');
const others = rows.filter(row => row.t === 'other');
const shown = tools.slice(-limit);
const round = value => value === null || value === undefined ? null : Math.round(value);
const coldOthers = others.filter(row => (row.pendingServers?.length ?? 0) > 0);
const mean = numbers => numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : null;
const dispatched = tools.filter(row => row.dispatchMs !== null && row.dispatchMs !== undefined);
const stages = {
  approvalMs: mean(dispatched.map(row => row.approvalMs ?? 0)),
  dispatchMs: mean(dispatched.map(row => row.dispatchMs)),
  postMs: mean(dispatched.map(row => row.postMs ?? 0)),
  policyMs: mean(dispatched.map(row => row.policyMs ?? 0)),
};

if (values.json) {
  console.log(JSON.stringify({
    file, servers: [...servers.values()], shown, toolCalls: tools.length,
    cancelledCalls: tools.filter(row => row.cancelled).length,
    other: { count: others.length, coldStartCount: coldOthers.length, totalMs: round(others.reduce((sum, row) => sum + (row.ms ?? 0), 0)) },
    averages: Object.fromEntries(Object.entries(stages).map(([key, value]) => [key, round(value)])),
  }, null, 2));
  process.exit(0);
}

console.log('诊断文件', file);
console.log('记录', rows.length, '条 · Chrome 工具调用', tools.length, '次 · 其它工具调用', others.length, '次');
console.log('');
console.log('一、MCP 连接（插件注册 → 首次就绪）');
if (!servers.size) console.log('  尚无连接记录');
for (const server of servers.values()) {
  console.log('  ' + server.server + ' · ' + (server.connectedMs === null ? '未观测到就绪' : '首次就绪 ' + round(server.connectedMs) + ' ms') +
    ' · ' + (server.mode === 'per-agent' ? '会话隔离（逐 Agent）' : '共享实例') + ' · 失败/错误 ' + server.failures + ' 次');
  console.log('    状态序列: ' + (server.states.join(' → ') || '无'));
}
console.log('');
console.log('二、Chrome 工具调用（最近 ' + shown.length + ' / ' + tools.length + ' 条）');
if (!shown.length) console.log('  尚无 Chrome 工具调用记录');
for (const row of shown) {
  const parts = ['审批 ' + round(row.approvalMs ?? 0), '浏览器执行 ' + (row.dispatchMs === null ? '未派发' : round(row.dispatchMs)), '宿主收尾 ' + (row.postMs === null ? '无' : round(row.postMs)), '策略/排队 ' + round(row.policyMs ?? 0)];
  console.log('  #' + row.seq + ' ' + row.tool + ' · ' + row.decision + '/' + row.gate + ' · ' + row.outcome + ' · 总计 ' + round(row.totalMs) + ' ms（' + parts.join(' | ') + '）' + (row.approvalOutcome ? ' · 审批应答 ' + row.approvalOutcome : '') + (row.coldStart ? ' · 冷启动窗口内' : '') + (row.cancelled ? ' · 调用方已取消' : '') + (row.timedOut ? ' · 插件预算超时' : ''));
}
if (dispatched.length) {
  console.log('  已派发调用的阶段均值: 审批 ' + round(stages.approvalMs) + ' ms · 浏览器执行(含 MCP 传输) ' + round(stages.dispatchMs) + ' ms · 宿主收尾 ' + round(stages.postMs) + ' ms · 策略/排队 ' + round(stages.policyMs) + ' ms');
}
console.log('');
console.log('三、判读提示');
const denied = tools.filter(row => row.decision === 'denied' || row.decision === 'cancelled');
if (!tools.length && !others.length) console.log('  · 窗口内没有记录到任何工具调用：模型可能只回复文本，或诊断在调用之前已开始记录。');
if (!tools.length && others.length) console.log('  · 只观测到其它工具调用、Chrome 工具管线零调用：模型没有进入 Chrome 工具执行；可能是没选择 Chrome，或在 PTC 程序里访问了尚未注册/属性名写错的工具而在 JS 层直接失败（这类失败不经过工具管线）。');
if (coldOthers.length) console.log('  · 有 ' + coldOthers.length + ' 次其它工具调用发生在 MCP 首次就绪之前（' + [...new Set(coldOthers.flatMap(row => row.pendingServers))].join(', ') + '）：若模型此时已尝试 Chrome 工具并得到 not a function，则属于工具尚未注册的冷启动窗口，而不是模型没有选择工具。');
if (denied.length) console.log('  · ' + denied.length + ' 次调用在审批/策略阶段终止，未进入浏览器执行；优先检查审批策略（never/无应答者会拒绝）、用户是否拒绝或超时取消。');
if (dispatched.length) {
  const top = dispatched.map(row => [['approvalMs', '审批等待', row.approvalMs ?? 0], ['dispatchMs', '浏览器执行/ MCP 传输', row.dispatchMs], ['postMs', '宿主收尾', row.postMs ?? 0]]).map(list => list.sort((a, b) => b[2] - a[2])[0]);
  const counts = new Map();
  for (const item of top) counts.set(item[1], (counts.get(item[1]) ?? 0) + 1);
  console.log('  · 已派发调用中最耗时阶段分布: ' + [...counts.entries()].map(([name, count]) => name + ' × ' + count).join(' · '));
  if (dispatched.some(row => row.timedOut)) console.log('  · 有调用触及 toolCallTimeoutMs，已向 MCP 发出取消；浏览器后台任务可能仍在运行。');
}
const callerCancelled = tools.filter(row => row.cancelled);
if (callerCancelled.length) console.log('  · 有 ' + callerCancelled.length + ' 次调用收到调用方取消信号（cancelled:true），未触及插件 toolCallTimeoutMs；若来自 PTC 外层超时，run_code 只报告外层超时，浏览器后台任务仍可能短暂运行。');
if (!tools.some(row => row.coldStart)) console.log('  · 未观测到冷启动窗口内的 Chrome 工具调用（首轮已就绪或模型先执行了其它步骤）。');
console.log('');
console.log('说明：插件看不到模型内部推理与 PTC 程序内部失败的属性访问；判读请结合会话工具选择与 run_code 返回文本。');
