// 调用链诊断：只记录时间线元数据（阶段耗时、工具名、服务器名、结果状态），不记录参数、脚本、URL、页面内容或模型输出。
// 每次运行写入 JSONL；写入失败绝不阻断工具调用。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const TRACE_VERSION = 1;
export const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;

// 默认写入 DSH 主目录；DSH_HOME 可重定向到隔离测试环境。
export function defaultTraceFile(env = process.env, home = os.homedir()) {
  return path.join(env.DSH_HOME || path.join(home, '.dsh'), 'chrome-toolkit', 'diagnostics.jsonl');
}

// diagnostics=false 关闭；diagnosticsFile 为空使用默认路径；否则使用显式路径。
export function resolveTraceFile(config = {}, env = process.env) {
  if (config.diagnostics === false) return '';
  const configured = typeof config.diagnosticsFile === 'string' ? config.diagnosticsFile.trim() : '';
  return configured ? path.resolve(configured) : defaultTraceFile(env);
}

// 追加写入器：超过上限时把当前文件轮转为 .1，只保留一份历史，避免无限增长。
export function createTraceWriter({ file, logger, maxBytes = DEFAULT_MAX_BYTES } = {}) {
  if (!file) return () => {};
  let failed = false;
  let ready = false;
  return record => {
    if (failed) return;
    try {
      if (!ready) { fs.mkdirSync(path.dirname(file), { recursive: true }); ready = true; }
      try {
        if (fs.statSync(file).size >= maxBytes) {
          const rotated = file + '.1';
          fs.rmSync(rotated, { force: true });
          fs.renameSync(file, rotated);
        }
      } catch (error) { if (error?.code !== 'ENOENT') throw error; }
      fs.appendFileSync(file, JSON.stringify({ v: TRACE_VERSION, ...record }) + '\n', 'utf8');
    } catch (error) {
      failed = true;
      try { logger?.warn?.('Chrome 诊断记录写入失败，本次运行不再写入诊断：' + (error?.message ?? String(error))); } catch {}
    }
  };
}

export function createTracer({ file, logger, now = Date.now, maxBytes } = {}) {
  const write = createTraceWriter({ file, logger, maxBytes });
  const enabled = Boolean(file);
  let seq = 0;
  const states = new WeakMap(); // exec 对象引用 → 本次调用状态；不写入磁盘
  const registeredAt = new Map();
  const connectedAt = new Map();
  const emit = record => { if (enabled) write(record); };

  // 记录实例连接状态；register 为起点，首次 connected 的时间用于标记冷启动窗口。
  function connection(server, phase, extra = {}) {
    const ts = now();
    if (phase === 'register') { registeredAt.set(server, ts); connectedAt.delete(server); }
    if (phase === 'connected' && !connectedAt.has(server)) connectedAt.set(server, ts);
    const base = registeredAt.get(server);
    emit({ t: 'conn', ts, server, phase, ...(base === undefined ? {} : { sinceRegisterMs: ts - base }), ...extra });
  }
  function perAgent(server, phase, extra = {}) {
    const ts = now();
    // 会话隔离模式没有共享实例：首个 Agent 客户端就绪即视为连接窗口结束，供冷启动标记参考。
    if (phase === 'ready' && !connectedAt.has(server)) connectedAt.set(server, ts);
    emit({ t: 'conn', ts, server, phase: 'per-agent-' + phase, ...extra });
  }
  // 按需（会话隔离）模式下，等待中的服务器列表用于标记其它工具的执行是否落在连接窗口内。
  function pendingServers(ts) {
    return [...registeredAt.keys()].filter(server => {
      const connected = connectedAt.get(server);
      return connected === undefined || ts < connected;
    });
  }

  function startExec(exec, { server, tool, exempt }) {
    if (!enabled || states.has(exec)) return;
    states.set(exec, { kind: 'tool', seq: ++seq, startedAt: now(), server, tool, gate: exempt ? 'exempt' : 'approval', decision: undefined, approvalMs: 0 });
  }
  function stateOf(exec) { return states.get(exec); }
  function approvalStart(exec) { const s = stateOf(exec); if (s?.kind === 'tool') s.approvalStartedAt = now(); }
  function approvalEnd(exec, outcome) {
    const s = stateOf(exec); if (s?.kind !== 'tool') return;
    const ts = now();
    s.approvalMs = s.approvalStartedAt === undefined ? 0 : ts - s.approvalStartedAt;
    s.approvalOutcome = typeof outcome === 'string' ? outcome : 'unavailable';
  }
  function decide(exec, decision, gate) {
    const s = stateOf(exec); if (s?.kind !== 'tool') return;
    s.decision = decision; s.gate = gate;
  }
  function dispatchStart(exec) { const s = stateOf(exec); if (s?.kind === 'tool') s.dispatchStartedAt = now(); }
  function dispatchEnd(exec) { const s = stateOf(exec); if (s?.kind === 'tool') s.dispatchEndedAt = now(); }
  function markTimeout(exec) { const s = stateOf(exec); if (s?.kind === 'tool') s.timedOut = true; }
  // 调用方（宿主或 PTC 外层预算）发出的取消；与插件自身 toolCallTimeoutMs 超时区分。
  function markCancelled(exec) { const s = stateOf(exec); if (s?.kind === 'tool') s.cancelled = true; }
  function startOther(exec, tool) {
    if (!enabled || states.has(exec)) return;
    states.set(exec, { kind: 'other', startedAt: now(), tool });
  }
  // tools/result 是宿主的最终观察点：无论放行、拒绝、取消还是异常都会到达这里。
  function finish(exec, result) {
    const s = stateOf(exec); if (!s) return;
    states.delete(exec);
    const ts = now();
    const outcome = result?.isError ? 'error' : 'ok';
    if (s.kind === 'other') {
      emit({ t: 'other', ts: s.startedAt, tool: s.tool, ms: ts - s.startedAt, outcome, pendingServers: pendingServers(s.startedAt) });
      return;
    }
    const dispatched = s.dispatchStartedAt !== undefined;
    const dispatchMs = dispatched && s.dispatchEndedAt !== undefined ? s.dispatchEndedAt - s.dispatchStartedAt : null;
    const postMs = dispatched && s.dispatchEndedAt !== undefined ? ts - s.dispatchEndedAt : null;
    const totalMs = ts - s.startedAt;
    const approvalMs = s.approvalMs ?? 0;
    const policyMs = Math.max(0, totalMs - approvalMs - (dispatchMs ?? 0) - (postMs ?? 0));
    const connected = connectedAt.get(s.server);
    emit({
      t: 'tool', ts, seq: s.seq, server: s.server, tool: s.tool, gate: s.gate, decision: s.decision ?? (outcome === 'ok' ? 'allowed' : 'error'),
      outcome, ...(s.approvalOutcome ? { approvalOutcome: s.approvalOutcome } : {}),
      ...(s.timedOut ? { timedOut: true } : {}),
      ...(s.cancelled ? { cancelled: true } : {}),
      totalMs, approvalMs, dispatchMs, postMs, policyMs,
      coldStart: connected === undefined || s.startedAt < connected,
    });
  }
  return { enabled, file, connection, perAgent, startExec, approvalStart, approvalEnd, decide, dispatchStart, dispatchEnd, markTimeout, markCancelled, startOther, finish };
}

// 读取 JSONL：容忍被截断的最后一行和损坏行，按时间升序返回。
export function readTrace(file) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch (error) { if (error?.code === 'ENOENT') return []; throw error; }
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { const row = JSON.parse(line); if (row && typeof row === 'object') rows.push(row); } catch {}
  }
  return rows.sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0));
}
