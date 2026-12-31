import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'yaml';
import { apply, Config, registration } from '../index.js';
import { buildPreset } from '../scripts/lib/presets.mjs';
import { diagnoseProcesses } from '../scripts/lib/processes.mjs';
import { startSettings } from '../scripts/lib/settings-server.mjs';
import { timedExecution } from '../scripts/lib/lifecycle.mjs';
import { UPSTREAM_SPEC } from '../scripts/lib/upstream.mjs';

const daily = buildPreset('daily-debug').entries[0].config;
const node = (id, parent, line) => ({ ProcessId:id, ParentProcessId:parent, Name:'node.exe', CommandLine:line });
const desktop = { ProcessId:1, Name:'DeepSeek Harness.exe' };
const flags = daily.args.slice(2).join(' ');
const server = 'node "C:\\npm cache\\node_modules\\chrome-devtools-mcp\\build\\src\\index.js" ';
const tree = [
  desktop,
  { Name:'cmd.exe', ProcessId:2, ParentProcessId:1 },
  node(3, 2, 'node npx-cli.js -y ' + UPSTREAM_SPEC + ' ' + flags),
  { Name:'cmd.exe', ProcessId:4, ParentProcessId:3 },
  node(5, 4, server + flags),
  { Name:'Codex.exe', ProcessId:6 },
  node(7, 6, server + '--headless --isolated'),
  node(8, 0, 'node dsh.js --profile qa'),
  node(9, 8, 'node npx-cli.js chrome-devtools-mcp@latest'),
  node(10, 9, server),
];
test('doctor 区分 Codex、多 profile 和 npx 外壳，只核对目标进程', () => {
  const result = diagnoseProcesses(tree, 'desktop', [daily]);
  assert.equal(result.state, 'match');
  assert.deepEqual(result.processes.map(p => p.pid), [5]);
  assert.equal(diagnoseProcesses(tree, 'qa', [daily]).state, 'different');
  assert.equal(diagnoseProcesses(tree, 'other', [daily]).state, 'unknown');
  assert.equal(diagnoseProcesses(tree, 'desktop', [daily], 8).processes.length, 0);
  assert.equal(diagnoseProcesses(tree, 'desktop', [daily], 1).state, 'match');
  assert.equal(diagnoseProcesses(null, 'desktop', [daily]).state, 'unknown');
});
test('doctor 比对完整旗标、多个实例与 PID 重用，未知身份不能报成功', () => {
  const copy = structuredClone(tree);
  copy[4].CommandLine = server + flags.replace('--no-file-navigations', '');
  assert.equal(diagnoseProcesses(copy, 'desktop', [daily]).state, 'different');
  copy[0].Started = '200';
  copy[1].Started = '100';
  assert.equal(diagnoseProcesses(copy, 'desktop', [daily]).state, 'unknown');
  const other = { ...daily, serverName:'chrome-devtools-qa' };
  assert.equal(diagnoseProcesses(tree, 'desktop', [daily, other]).state, 'unknown');
  const one = [desktop, node(2,1,server + flags)];
  assert.equal(diagnoseProcesses(one,'desktop',[daily]).state, 'unknown');
});
test('审批只显示页面和 URL 源，第二次调用重新询问，异常拒绝', async () => {
  const events = {}, requests = [];
  let guard;
  await apply({
    on: (k,v) => { events[k]=v; },
    tools:{ guard(fn){guard=fn;} }, mcpManager:{ register(){} },
    get: () => ({ async request(req) {
      requests.push(req);
      if (requests.length === 3) throw new Error('hidden');
      return requests.length === 1 ? 'allowed-once' : 'rejected';
    } }),
}, Config({ ...structuredClone(daily), diagnostics: false }));
  const run = async () => {
    const exec = { signal:new AbortController().signal, name:'mcp__chrome-devtools__new_page', agent:{},
      arguments:{ url:'https://secret:pass@example.org/secret?token=hidden', pageId:12 } };
    const decision = await events['tools/pre-execute'](exec, async () => ({ kind:'allow' }));
    return [decision.kind, guard(exec)];
  };
  assert.deepEqual(await run(), ['allow',undefined]);
  assert.equal((await run())[0], 'deny');
  assert.equal((await run())[0], 'deny');
  assert.equal(requests.length, 3);
  assert.match(requests[0].reason,/example.org/);
  assert.doesNotMatch(requests[0].reason,/pass|secret|hidden/);
});
test('超时主动取消并等待真实调用收尾，成功不遗留取消计时器', async () => {
  const logs = [];
  const logger = { info() {}, warn: s => logs.push(s) };
  const original = new AbortController();
  const exec = { name:'test', signal:original.signal };
  let settled = false;
  await timedExecution(exec, async () => {
    const forwarded = exec.signal;
    await new Promise(resolve => forwarded.addEventListener('abort', resolve, { once:true }));
    assert.equal(forwarded.reason.name, 'TimeoutError');
    settled = true;
  }, 8, logger);
  assert.ok(settled);
  assert.equal(exec.signal, original.signal);
  assert.equal(exec.signal.aborted, false);
  assert.equal(logs.length, 1);
  assert.equal(await timedExecution(exec, async () => 42, 5, logger), 42);
  await new Promise(resolve => setTimeout(resolve, 12));
  assert.equal(logs.length, 1);
});
test('会话隔离强制临时资料，每个 Agent 只挂载一次，回收不影响其他 Agent', async () => {
  const cfg = Config({ ...buildPreset('daily-debug', [], { 'per-session':true }).entries[0].config, diagnostics: false });
  assert.ok(cfg.args.includes('--isolated'));
  assert.throws(() => registration({ ...cfg, args:daily.args }), /isolated/);
  const calls = [], disposed = [], events = {};
  const client = { apply(){} };
  let unload;
  await apply({
    on(k, fn){ events[k]=fn; }, tools:{ guard(){} },
    mcpManager:{ register(){assert.fail('不应挂载共享实例');} },
    get: () => ({ import:async () => client, unwrapExports:v => v }),
    effect(fn){unload=fn();}, logger:{warn:assert.fail},
  }, cfg);
  const agent = id => ({ ctx:{ plugin(mod, config){
    assert.equal(mod,client);
    calls.push({ id,config });
    return { await:async()=>{}, dispose:async()=>{ disposed.push(id); } };
  } } });
  const a = agent(1), b = agent(2);
  await Promise.all([a,b,a].map(agent => events['agent/created']({agent})));
  assert.equal(calls.length,2);
  assert.notEqual(calls[0].config.args,calls[1].config.args);
  events['agent/disposed']({agent:a});
  assert.deepEqual(disposed,[1]);
  await unload();
  assert.deepEqual(disposed,[1,2]);
});
test('设置服务限制来源、要求预览、拒绝重放与覆盖并发变更', async t => {
  const home = mkdtempSync(path.join(os.tmpdir(),'dsh-settings-'));
  const prior = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  const dir = path.join(home,'profiles','test');
  t.after(() => {
    if (prior === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prior;
    rmSync(home,{recursive:true,force:true});
  });
  mkdirSync(dir,{recursive:true});
  writeFileSync(path.join(dir,'package.json'),JSON.stringify({dsh:{profile:{bundles:['dsh-chrome-toolkit']}}}));
  const file = path.join(dir,'cordis.patch.yml');
  writeFileSync(file,'[]\n');
  const {server,url} = await startSettings('test', () => ({profile:'test'}));
  t.after(() => server.close());
  const {origin,hash} = new URL(url);
  const send = (route, body={}, extra={}) => fetch(origin+'/'+route, {
    method:'POST', body:JSON.stringify(body),
    headers:{origin, authorization:'Bearer '+hash.slice(1), 'content-type':'application/json', ...extra},
  });
  assert.equal((await send('status',{}, {origin:'https://other.example'})).status,403);
  assert.equal((await send('apply',{}, {authorization:'wrong'})).status,403);
  assert.equal((await send('apply')).status,409);
  for (const asset of ['', 'settings.js','settings.css']) assert.equal((await fetch(origin+'/'+asset)).status,200);
  assert.equal((await send('preview',{preset:'local-project'})).status,400);
  const preview = async () => (await send('preview',{preset:'privacy-first',options:{'per-session':true}})).json();
  const first = await preview();
  assert.equal(readFileSync(file,'utf8'),'[]\n');
  const applied = await send('apply',{nonce:first.nonce});
  assert.equal(applied.status,200);
  assert.equal(readFileSync((await applied.json()).backup,'utf8'),'[]\n');
  assert.equal(yaml.parse(readFileSync(file,'utf8'))[0].config.sessionIsolation,true);
  assert.equal((await send('apply',{nonce:first.nonce})).status,409);
  const next = await preview();
  assert.ok(next.replace);
  assert.equal((await send('apply',{nonce:next.nonce})).status,409);
  writeFileSync(file,'# modified\n[]\n');
  assert.equal((await send('apply',{nonce:next.nonce,replace:true})).status,400);
  assert.equal(readFileSync(file,'utf8'),'# modified\n[]\n');
});
