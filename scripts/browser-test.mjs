// Explicit integration test. All fixtures belong to this run. Only use isolated, headless Chrome.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import { once } from 'node:events';
import yaml from 'yaml';
import { ROOT, withUpstream, UPSTREAM_VERSION } from './lib/upstream.mjs';

const dir = mkdtempSync(path.join(ROOT, 'tmp-chrome-'));
const project = path.join(dir, '测试 project');
const html = '<title>DSH smoke</title><h1>Fixture ready</h1><input aria-label="Fixture file" type="file">';
const server = createServer((_, res) => { res.setHeader('Content-Type', 'text/html'); res.end(html); });
try {
  assert.ok(path.relative(os.tmpdir(), dir).startsWith('..') || path.isAbsolute(path.relative(os.tmpdir(), dir)),
    '请在系统临时目录之外运行测试，以免临时目录权限掩盖越界测试');
  mkdirSync(project);
  const page = path.join(project, 'index.html');
  const allowed = path.join(project, 'allowed.txt');
  const outside = path.join(dir, 'outside.txt');
  writeFileSync(allowed, 'fixture');
  writeFileSync(outside, 'fixture');
  writeFileSync(page, html);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  for (const preset of ['daily-debug', 'privacy-first', 'local-project']) {
    const config = yaml.parse(readFileSync(path.join(ROOT, 'presets', preset + '.yml'), 'utf8'))[0].config;
    const args = [...new Set([...config.args.slice(2), '--headless', '--isolated'])];
    const local = preset === 'local-project';
    if (local) args.push('--workspace=' + project);
    await withUpstream({ args, timeoutMs: 120000 }, async ({ tools, serverInfo }, call) => {
      assert.equal(serverInfo.version, UPSTREAM_VERSION);
      for (const name of ['evaluate_script', 'set_logpoints']) {
        assert.equal(tools.some(t => t.name === name), preset !== 'privacy-first');
      }
      const run = async (name, params, denied) => {
        const result = await call(name, params);
        const message = result.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
        assert.equal(Boolean(result.isError), Boolean(denied), name + ' ' + message.slice(0, 650));
        if (denied) assert.match(message, denied);
        if (name === 'take_screenshot' && !params.filePath) assert.ok(result.content.some(c => c.type === 'image'));
        return message;
      };
      const pages = await run('list_pages', {});
      const id = /(?:^|\n)(\d+):/.exec(pages);
      assert.ok(id, pages);
      const pageId = Number(id[1]);
      const fileUrl = pathToFileURL(page).href;
      if (!local) await run('navigate_page', { pageId, url: fileUrl }, /file/i);
      await run('navigate_page', { pageId, url: local ? fileUrl : url });
      const snapshot = await run('take_snapshot', { pageId });
      assert.match(snapshot, /Fixture ready/);
      await run('take_screenshot', { pageId });
      const forbidden = path.join(dir, 'denied.png');
      const refusal = /allowed|root|outside|restrict|workspace/i;
      await run('take_screenshot', { pageId, filePath: forbidden }, refusal);
      assert.equal(existsSync(forbidden), false);
      if (local) {
        const uid = /uid=([\d_]+).*Fixture file/.exec(snapshot)?.[1];
        assert.ok(uid, snapshot);
        await run('upload_file', { pageId, uid, filePaths: [outside] }, refusal);
        await run('upload_file', { pageId, uid, filePaths: [allowed] });
        assert.match(await run('take_snapshot', { pageId }), /allowed.txt/);
        const filePath = path.join(project, 'shot.png');
        await run('take_screenshot', { pageId, filePath });
        assert.equal(readFileSync(filePath).subarray(1, 4).toString(), 'PNG');
      } else if (preset === 'daily-debug') {
        await run('performance_start_trace', { pageId, reload: false, autoStop: false });
        await run('performance_stop_trace', { pageId });
      }
      console.log(preset, tools.length, 'OK');
    });
  }
} finally {
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
