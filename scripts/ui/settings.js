const el = id => document.getElementById(id);
const token = location.hash.slice(1);
history.replaceState(null, '', '/');
const form = el('config');
let nonce, generation = 0;
async function send(route, data = {}) {
  const response = await fetch('/' + route, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '请重新打开终端显示的链接');
  return result;
}
function message(id, text, bad = false) {
  el(id).textContent = text;
  el(id).classList.toggle('bad', bad);
}
function line(parent, tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
}
async function refresh() {
  el('refresh').disabled = true;
  try {
    const info = await send('status');
    const problems = [...info.errors, ...info.warnings];
    message('notice', problems.join('\n') || '已读取磁盘配置，修改后需要重启宿主。', !!problems.length);
    message('profile', info.profile + '  ·  ' + (info.version ?? '未安装') + '\n' + info.dir);
    const pids = info.runtime.processes.map(p => 'PID ' + p.pid + ' · ' + (p.spec || '版本未知') + ' · ' + (p.matches.join(', ') || '参数未匹配'));
    message('runtime', [info.runtime.message, ...pids].join('\n'), info.runtime.state !== 'match');
    el('instances').replaceChildren();
    for (const c of info.instances) {
      const card = document.createElement('article');
      line(card, 'h3', c.serverName);
      const isolated = c.args.includes('--isolated');
      line(card, 'p', (c.sessionIsolation ? '每个新会话独立' : isolated ? '实例隔离，会话共享' : '持久资料，会话共享') +
        ' · ' + (c.policy === 'ask' ? '逐次审批' : '敏感操作拒绝') + ' · ' + c.toolLoading);
      line(card, 'p', '调用 / 启动预算　' + c.toolCallTimeoutMs + ' / ' + c.startupTimeoutMs + ' ms');
      line(card, 'p', '禁止工具　' + (c.denyTools.join(', ') || '无'));
      line(card, 'pre', c.args.slice(1).join('\n'));
      el('instances').append(card);
    }
  } catch (error) { message('notice', error.message, true); }
  finally { el('refresh').disabled = false; }
}
function invalidate() {
  generation++;
  nonce = undefined;
  el('plan').hidden = true;
  el('replace').checked = false;
  message('result', '');
}
form.oninput = invalidate;
form.onsubmit = async event => {
  event.preventDefault();
  invalidate();
  const id = generation;
  const { preset, roots, deny, ...options } = Object.fromEntries(new FormData(form));
  options.deny = deny.split(/[,，\s]+/).filter(Boolean);
  try {
    const plan = await send('preview', { preset, options, workspaces: roots.split(/\r?\n/).map(s => s.trim()).filter(Boolean) });
    if (id !== generation) return;
    nonce = plan.nonce;
    el('plan').hidden = false;
    el('replaceRow').hidden = !plan.replace;
    el('yaml').textContent = plan.yaml;
    el('apply').disabled = plan.replace;
  } catch (error) { message('result', error.message, true); }
};
el('replace').onchange = () => { el('apply').disabled = !el('replace').checked; };
el('apply').onclick = async () => {
  el('apply').disabled = true;
  try {
    const saved = await send('apply', { nonce, replace: el('replace').checked });
    invalidate();
    message('result', '已写入 ' + saved.file + (saved.backup ? '\n备份 ' + saved.backup : '') + '\n重启 DSH 后生效。');
    await refresh();
  } catch (error) { message('result', error.message, true); }
};
el('refresh').onclick = refresh;
refresh();
