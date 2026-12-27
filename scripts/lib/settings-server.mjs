import { createServer } from 'node:http';
import path from 'node:path';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import yaml from 'yaml';
import { inspectProfile } from './diagnostics.mjs';
import { profilePath, readPatch, updateProfile } from './profile.mjs';
import { buildPreset } from './presets.mjs';

export async function startSettings(profile, snapshot = inspectProfile) {
  const dir = profilePath(profile);
  const token = randomUUID();
  let pending, expiry;
  const assets = new Map([
    ['/', ['text/html', 'settings.html']],
    ['/settings.js', ['text/javascript', 'settings.js']],
    ['/settings.css', ['text/css', 'settings.css']],
  ]);
  const refresh = () => {
    clearTimeout(expiry);
    expiry = setTimeout(() => server.close(), 900000);
    expiry.unref();
  };
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const send = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };
    try {
      if (req.headers.host !== host) return send(403, {});
      if (req.method === 'GET' && assets.has(req.url)) {
        const [type, file] = assets.get(req.url);
        const data = readFileSync(new URL('../ui/' + file, import.meta.url));
        res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
        return res.end(data);
      }
      if (req.method !== 'POST' || req.headers.origin !== origin ||
          req.headers.authorization !== 'Bearer ' + token || req.headers['content-type'] !== 'application/json') {
        return send(403, { error: '请使用终端显示的完整链接打开设置页' });
      }
      refresh();
      let body = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 16384) return send(413, { error: '配置过长' });
      }
      const data = JSON.parse(body);
      if (req.url === '/status') return send(200, snapshot(profile));
      if (req.url === '/preview') {
        pending = undefined;
        if (data.workspaces?.some(root => !path.isAbsolute(root))) throw new Error('请填写工作区绝对路径');
        const { entries } = buildPreset(data.preset, data.workspaces, data.options);
        const { before, rows } = readPatch(dir);
        const entry = entries[0];
        const id = (entry.insert?.[0] ?? entry).id;
        const replace = rows.some(row => row?.id === id || (Array.isArray(row?.insert) && row.insert.some(r => r?.id === id)));
        pending = { nonce: randomUUID(), entry, before, replace, expires: Date.now() + 120000 };
        return send(200, { nonce: pending.nonce, yaml: yaml.stringify(entries), replace, id });
      }
      if (req.url === '/apply') {
        const plan = pending;
        if (!plan || plan.nonce !== data.nonce || plan.expires < Date.now() ||
            (plan.replace && data.replace !== true)) return send(409, { error: '请重新预览并确认覆盖范围' });
        pending = undefined;
        return send(200, updateProfile(profile, plan.entry, plan.replace, plan.before));
      }
      send(404, {});
    } catch (error) {
      send(400, { error: error.message });
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const host = '127.0.0.1:' + server.address().port;
  const origin = 'http://' + host;
  refresh();
  server.on('close', () => clearTimeout(expiry));
  return { server, url: origin + '/#' + token };
}
