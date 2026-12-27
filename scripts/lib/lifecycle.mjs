// The manager owns profile-wide servers. Agent-scoped clients must instead be
// children of the Agent context so that the registry and transport end together.
export async function mountPerAgent(ctx, entry, serverName) {
  const loader = ctx.get('loader');
  if (!loader?.import) throw new Error('会话隔离需要 DSH Host Loader');
  const client = loader.unwrapExports(await loader.import('@deepseek-ai/dsh-mcp-client'));
  if (typeof client?.apply !== 'function') throw new Error('无法加载会话级 MCP 客户端');
  const active = new Map();
  let closed = false;
  const stop = async agent => {
    const child = active.get(agent);
    if (!child) return;
    active.delete(agent);
    await child.dispose();
  };
  ctx.on('agent/created', async ({ agent, signal }) => {
    if (closed || signal?.aborted || active.has(agent)) return;
    let child;
    try {
      child = agent.ctx.plugin(client, {
        ...entry, args: [...entry.args], env: { ...entry.env }, serverName, failOnStartupError: false,
      });
    } catch {
      ctx.logger.warn(serverName + ' 无法挂载会话客户端，未回退到共享浏览器');
      return;
    }
    active.set(agent, child);
    const abort = () => { stop(agent).catch(() => ctx.logger.warn(serverName + ' 会话回收失败')); };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      await child.await();
    } catch {
      await stop(agent);
      if (!signal?.aborted && !closed) ctx.logger.warn(serverName + ' 会话客户端不可用，未回退到共享浏览器');
    } finally {
      signal?.removeEventListener('abort', abort);
    }
  });
  ctx.on('agent/disposed', ({ agent }) => {
    stop(agent).catch(() => ctx.logger.warn(serverName + ' 会话回收失败'));
  });
  ctx.effect(() => async () => {
    closed = true;
    await Promise.all([...active.keys()].map(stop));
  }, 'chrome.sessionClients');
}

export async function timedExecution(exec, next, budget, logger) {
  const start = Date.now();
  const caller = exec.signal;
  const deadline = new AbortController();
  exec.signal = AbortSignal.any([caller, deadline.signal]);
  const progress = setInterval(() => {
    logger.info(exec.name + ' 仍在等待结果，已用 ' + (Date.now() - start) + ' / ' + budget + ' ms');
  }, 15000);
  progress.unref?.();
  const timer = setTimeout(() => {
    if (!caller.aborted) {
      logger.warn(exec.name + ' 超时，已请求取消 MCP 调用，浏览器任务可能仍在运行，重试前请检查页面');
      deadline.abort(new DOMException('Chrome MCP 调用超时', 'TimeoutError'));
    }
  }, budget);
  try {
    // Wait for the host to settle the actual dispatch, including cancellation.
    return await next();
  } finally {
    clearTimeout(timer);
    clearInterval(progress);
    exec.signal = caller;
    if (caller.aborted) logger.warn(exec.name + ' 已取消等待，浏览器任务可能仍在运行，重试前请检查页面');
    else if (deadline.signal.aborted || Date.now() - start >= 15000) {
      logger.info(exec.name + ' 调用结束 · ' + (Date.now() - start) + ' ms');
    }
  }
}
