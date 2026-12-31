// DSH Host plugin. The MCP manager owns the connection and its teardown.
import { mountPerAgent, timedExecution, waitForInitialConnection } from './scripts/lib/lifecycle.mjs';
import { createTracer, resolveTraceFile } from './scripts/lib/trace.mjs';
import z from '@deepseek-ai/schemastery';
import { canonicalWorkspace } from './scripts/lib/workspace.mjs';
import { UPSTREAM_SPEC } from './scripts/lib/upstream.mjs';

export const name = 'dsh-chrome-toolkit';
export const inject = ['tools', 'mcpManager'];
const timeout = () => z.natural().min(1).max(2147483647);
// 只有这三项声明为 volatile：DSH 原生设置表单可以热更新它们，其他字段（启动参数、
// 实例名、隔离方式、诊断路径等）仍需改 profile 补丁并重载插件，不在 UI 中暴露。
export const Config = z.object({
  sessionIsolation: z.boolean().default(false),
  enabled: z.boolean().default(true),
  serverName: z.string().pattern(/^chrome-devtools(?:-[a-z0-9-]{1,16})?$/).required(),
  transport: z.const('stdio').required(),
  command: z.const('npx').required(),
  args: z.array(String).required(),
  env: z.dict(String).required(),
  toolCallTimeoutMs: timeout().default(120000).volatile(),
  startupTimeoutMs: timeout().default(90000),
  failOnStartupError: z.const(false).default(false),
  toolLoading: z.union(['eager', 'on-demand']).default('eager'),
  policy: z.union(['ask', 'deny']).default('ask').volatile(),
  denyTools: z.array(String).default([]).volatile(),
  // 调用链诊断默认开启：仅记录耗时元数据到 JSONL，可通过 diagnostics=false 关闭。
  diagnostics: z.boolean().default(true),
  diagnosticsFile: z.string().default(''),
});

// DSH Loader 会把 volatile 字段交给插件一个带 get() 的活引用；直接调用 Config()
// 的测试与旧版宿主仍收到普通值，两种形态都按当前值读取。
function current(value) {
  return value !== null && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value;
}

export function registration(config) {
  const { args, env, command, transport, startupTimeoutMs, toolLoading } = config;
  const toolCallTimeoutMs = current(config.toolCallTimeoutMs);
  if (args[0] !== '-y' || args[1] !== UPSTREAM_SPEC ||
      Object.keys(env).length !== 1 || env.CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS !== '1') {
    throw new Error('需要固定版本与完整的预设环境，请重新生成预设');
  }
  const baseline = ['--no-usage-statistics', '--no-performance-crux', '--redactNetworkHeaders'];
  const options = new Set([...baseline, '--headless', '--isolated', '--no-file-navigations',
    '--no-javascript-evaluation', '--slim', '--memoryDebugging', '--categoryNetworkMocks',
    '--no-category-network', '--no-category-performance', '--no-category-emulation']);
  const flags = args.slice(2).map(arg => {
    if (arg.startsWith('--workspace=')) {
      const root = arg.slice('--workspace='.length);
      if (!root || canonicalWorkspace(root) !== root) throw new Error('请重新确认 --workspace 的绝对路径');
      return arg;
    }
    const idle = /^--idleTimeout=([1-9]\d*)([smh])$/.exec(arg);
    if (idle && Number(idle[1]) * { s: 1, m: 60, h: 3600 }[idle[2]] <= 2147483) return arg;
    if (options.has(arg)) return arg;
    throw new Error('非预设启动参数，请使用 scripts/preset.mjs 生成受支持的配置');
  });
  if (flags.filter(f => f.startsWith('--idleTimeout=')).length > 1) throw new Error('重复空闲超时');
  if (!baseline.every(flag => flags.includes(flag))) throw new Error('预设缺少隐私参数');
  if (!flags.includes('--no-file-navigations') && !flags.some(f => f.startsWith('--workspace='))) {
    throw new Error('开启本地导航需要指定 --workspace');
  }
  if ((config.sessionIsolation || config.serverName !== 'chrome-devtools') && !flags.includes('--isolated')) {
    throw new Error('额外实例或会话隔离必须使用 --isolated');
  }
  return { transport, command, args, env, toolCallTimeoutMs, startupTimeoutMs, toolLoading };
}

// Only these operations are exempt from one-shot approval in eager mode.
// New upstream tools and file exports require a decision by default.
const inspect = new Set(['list_pages', 'wait_for', 'take_snapshot', 'take_screenshot',
  'screenshot', 'get_css_styles', 'list_console_messages', 'get_console_message',
  'list_network_requests', 'get_devtools_comments', 'performance_analyze_insight',
  'performance_analyze_custom_track']);

export function risk(tool, args = {}) {
  if (tool === 'upload_file') return '上传本地文件到页面';
  if (['evaluate', 'evaluate_script', 'set_logpoints'].includes(tool) || args?.initScript != null) return '执行页面脚本';
  if (['navigate', 'navigate_page', 'new_page'].includes(tool)) return '导航或打开新页面';
  if (Object.keys(args ?? {}).some(key => /path(s)?$/i.test(key))) return '读写指定文件';
  if (tool === 'get_network_request') return '读取网络请求或响应内容';
  if (['lighthouse_audit', 'take_heapsnapshot', 'screencast_start', 'screencast_stop',
    'performance_start_trace', 'performance_stop_trace'].includes(tool)) return '采集或保存调试数据';
  return inspect.has(tool) || tool === 'load_tools' ? undefined : '浏览器交互或其他操作';
}

// Do not put script text, form inputs, credentials, query strings or full paths in approvals.
function approvalSummary(args) {
  const details = [];
  if (Number.isSafeInteger(args?.pageId)) details.push('页面 ' + args.pageId);
  if (typeof args?.url === 'string') {
    try {
      const url = new URL(args.url);
      details.push(['http:', 'https:'].includes(url.protocol) ? url.origin : url.protocol);
    } catch { details.push('地址无法解析'); }
  }
  if (Array.isArray(args?.filePaths)) details.push('文件数 ' + args.filePaths.length);
  if (args?.filePath || args?.outputDirPath) details.push('写入指定路径');
  return details.length ? ' · ' + details.join(' · ') : '';
}

export async function apply(ctx, config) {
  if (!config.enabled) return;
  const entry = registration(config);
  const { serverName, toolLoading } = config;
  const prefix = 'mcp__' + serverName + '__';
  const approved = new WeakSet();
  const trace = createTracer({ file: resolveTraceFile(config), logger: ctx.logger });
  function decision(exec) {
    if (!exec.name.startsWith(prefix)) return;
    const tool = exec.name.slice(prefix.length);
    // 每次决策都读取当前值：原生设置改写后立即约束下一次调用（包括已排队或已排队待审的）。
    if ((current(config.denyTools) ?? []).includes(tool)) return { deny: true, reason: 'Chrome 策略禁止 ' + tool };
    const reason = risk(tool, exec.arguments) ??
      (toolLoading === 'on-demand' && tool !== 'load_tools' ? '调用按需加载的工具' : undefined);
    if (reason) return { deny: current(config.policy) === 'deny', reason: serverName + ' / ' + tool + ' · ' + reason };
  }

  ctx.on('tools/pre-execute', async (exec, next) => {
    if (!exec.name.startsWith(prefix)) return next();
    const tool = exec.name.slice(prefix.length);
    const gate = decision(exec);
    trace.startExec(exec, { server: serverName, tool, exempt: !gate });
    if (!gate) { trace.decide(exec, 'allowed', 'exempt'); return next(); }
    if (gate.deny) { trace.decide(exec, 'denied', 'policy'); return { kind: 'deny', reason: '已禁止 ' + gate.reason }; }
    const previous = await next();
    if (previous.kind === 'deny' || previous.kind === 'cancel') {
      trace.decide(exec, previous.kind === 'deny' ? 'denied' : 'cancelled', 'downstream-' + previous.kind);
      return previous;
    }
    if (exec.signal.aborted) { trace.decide(exec, 'cancelled', 'aborted-before-approval'); trace.markCancelled(exec); return { kind: 'cancel' }; }
    const approval = ctx.get('approval');
    if (!approval || !exec.agent) { trace.decide(exec, 'denied', 'missing-approval-channel'); return { kind: 'deny', reason: 'Chrome 操作缺少审批通道' }; }
    let outcome;
    trace.approvalStart(exec);
    try {
      outcome = await approval.request({
        agent: exec.agent, callId: exec.callId, toolName: exec.name, signal: exec.signal,
        reason: gate.reason + approvalSummary(exec.arguments),
      });
    } catch {
      trace.approvalEnd(exec, 'error');
      trace.decide(exec, exec.signal.aborted ? 'cancelled' : 'denied', 'approval-exception');
      if (exec.signal.aborted) trace.markCancelled(exec);
      return exec.signal.aborted ? { kind: 'cancel' } : { kind: 'deny', reason: 'Chrome 审批服务异常，已拒绝执行' };
    }
    trace.approvalEnd(exec, outcome);
    if (outcome === 'cancelled' || exec.signal.aborted) { trace.decide(exec, 'cancelled', 'approval-cancelled'); trace.markCancelled(exec); return { kind: 'cancel' }; }
    if (outcome !== 'allowed-once') { trace.decide(exec, 'denied', 'approval-not-granted'); return { kind: 'deny', reason: 'Chrome 操作未获批准' }; }
    approved.add(exec);
    trace.decide(exec, 'allowed', 'approval');
    return previous;
  });
  // Even if an earlier pre-execute hook short-circuits, no unapproved call passes.
  ctx.tools.guard(exec => {
    const gate = decision(exec);
    if (gate && (gate.deny || !approved.delete(exec))) return 'Chrome 操作未获批准 · ' + gate.reason;
  });
  ctx.on('mcp-manager/status', (key, status) => {
    if (key !== serverName) return;
    trace.connection(serverName, status.state, {
      ...(status.attempt === undefined ? {} : { attempt: status.attempt }),
      ...(status.maxAttempts === undefined ? {} : { maxAttempts: status.maxAttempts }),
      ...(status.toolCount === undefined ? {} : { toolCount: status.toolCount }),
      ...(status.reason === undefined ? {} : { reason: status.reason }),
    });
    const detail = status.state === 'reconnecting' ? ' ' + status.attempt + '/' + status.maxAttempts
      : status.state === 'connected' ? ' · ' + status.toolCount + ' tools'
      : status.state === 'failed' ? ' · 请检查 doctor 并在 MCP 管理器重启实例' : '';
    ctx.logger.info(serverName + ' · ' + status.state + detail);
  });
  ctx.on('tools/execute', async (exec, next) => {
    if (!exec.name.startsWith(prefix)) {
      trace.startOther(exec, exec.name);
      return next();
    }
    trace.dispatchStart(exec);
    try {
      // 启动预算在派发时读取；已在执行中的调用保留原定时器。
      return await timedExecution(exec, next, current(config.toolCallTimeoutMs), ctx.logger, () => trace.markTimeout(exec));
    } finally {
      // 此时 exec.signal 已恢复为调用方信号；仅当取消来自调用方才标记，插件预算超时仍只记 timedOut。
      if (exec.signal.aborted) trace.markCancelled(exec);
      trace.dispatchEnd(exec);
    }
  });
  // 最终结果观察点：记录总耗时与宿主收尾耗时，不保存结果内容。
  ctx.on('tools/result', (exec, result) => {
    trace.finish(exec, result);
  });
  trace.connection(serverName, 'register', { mode: config.sessionIsolation ? 'per-agent' : 'shared' });
  if (config.sessionIsolation) {
    await mountPerAgent(ctx, entry, serverName, (phase, extra) => trace.perAgent(serverName, phase, extra));
  } else {
    ctx.mcpManager.register(serverName, entry);
    // 首次连接尝试结束前不让插件完成激活，避免首个模型步骤在 Chrome 工具注册前开始。
    await waitForInitialConnection(ctx.mcpManager, serverName, entry.startupTimeoutMs);
  }
}
