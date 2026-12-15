'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

const INSTALL_PAGE = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>纲 · 装到手机</title>
<style>
  :root{color-scheme:light}
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
    background:linear-gradient(160deg,#eef0ff 0%,#f7f7fb 45%,#f0f7ff 100%);
    font:16px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",system-ui,sans-serif;color:#1c1c1e;padding:24px}
  .card{width:100%;max-width:420px;background:#fff;border-radius:22px;padding:28px 24px 24px;
    box-shadow:0 18px 50px -18px rgba(40,40,90,.28),0 2px 6px rgba(40,40,90,.06)}
  .logo{width:64px;height:64px;border-radius:18px;background:linear-gradient(140deg,#5b5bf5,#8b5cf6);
    display:flex;align-items:center;justify-content:center;margin-bottom:18px;
    box-shadow:0 10px 22px -8px rgba(91,91,245,.6)}
  h1{font-size:22px;margin:0 0 6px;letter-spacing:.3px}
  p.sub{margin:0 0 22px;color:#6b6b76;font-size:14px}
  a.btn{display:flex;align-items:center;justify-content:center;gap:8px;height:52px;border-radius:14px;
    background:linear-gradient(140deg,#5b5bf5,#7c5cf6);color:#fff;text-decoration:none;font-weight:600;
    box-shadow:0 10px 24px -12px rgba(91,91,245,.9);transition:transform .15s,box-shadow .15s}
  a.btn:active{transform:scale(.98)}
  ol{margin:22px 0 0;padding-left:20px;color:#4a4a55;font-size:14px}
  ol li{margin:7px 0}
  .hint{margin-top:18px;padding:12px 14px;border-radius:12px;background:#f6f6fb;color:#6b6b76;font-size:13px}
  code{background:#ececf6;border-radius:5px;padding:1px 5px;font-size:13px}
</style></head>
<body><div class="card">
  <div class="logo">
    <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.9"
      stroke-linecap="round"><path d="M5 6h.01M5 12h.01M5 18h.01"/><path d="M9.5 6H19M9.5 12H15.5M9.5 18H17.5"/></svg>
  </div>
  <h1>纲 · 装到手机</h1>
  <p class="sub">桌面端已在运行，手机和电脑连同一个热点就能同步。</p>
  <a class="btn" href="/apk">下载安装包（约 1 MB）</a>
  <ol>
    <li>点上面的按钮下载 APK</li>
    <li>小米会提示「未知来源」，点允许这一次</li>
    <li>装好后长按桌面空白处 → 添加小部件 → 纲</li>
  </ol>
  <div class="hint">装完打开 App，它会自动找到这台电脑；找到就点头部的同步按钮。</div>
</div></body></html>`;

function startServer(opts) {
  const { port, token, store, onChanged, apkPath } = opts;
  const server = http.createServer((req, res) => {
    cors(res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;

    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(INSTALL_PAGE);
      return;
    }

    if (req.method === 'GET' && p === '/apk') {
      if (!fs.existsSync(apkPath)) {
        json(res, 404, { ok: false, error: 'apk not built' });
        return;
      }
      const stat = fs.statSync(apkPath);
      res.writeHead(200, {
        'Content-Type': 'application/vnd.android.package-archive',
        'Content-Length': stat.size,
        'Content-Disposition': 'attachment; filename="gang.apk"',
      });
      fs.createReadStream(apkPath).pipe(res);
      return;
    }

    if (req.method === 'GET' && p === '/api/ping') {
      json(res, 200, { ok: true, name: '纲', version: opts.version || '1.0', docs: store.get().length });
      return;
    }

    if (req.method === 'GET' && p === '/api/docs') {
      if (url.searchParams.get('token') !== token) {
        json(res, 403, { ok: false, error: 'bad token' });
        return;
      }
      json(res, 200, { ok: true, docs: store.get() });
      return;
    }

    if (req.method === 'POST' && p === '/api/sync') {
      let raw = '';
      let tooBig = false;
      req.on('data', (chunk) => {
        raw += chunk;
        if (raw.length > 32 * 1024 * 1024) {
          tooBig = true;
          req.destroy();
        }
      });
      req.on('end', () => {
        if (tooBig) return;
        let body;
        try {
          body = JSON.parse(raw || '{}');
        } catch (e) {
          json(res, 400, { ok: false, error: 'bad json' });
          return;
        }
        if (body.token !== token) {
          json(res, 403, { ok: false, error: '口令不对' });
          return;
        }
        const changed = store.merge(body.docs || []);
        if (changed && typeof onChanged === 'function') onChanged(store.get());
        if (typeof opts.onSync === 'function') opts.onSync({ changed: changed, count: (body.docs || []).length });
        json(res, 200, { ok: true, docs: store.get(), ts: Date.now() });
      });
      return;
    }

    json(res, 404, { ok: false, error: 'not found' });
  });

  server.on('error', (e) => {
    console.error('[server]', e.message);
  });

  server.listen(port, '0.0.0.0');
  return server;
}

module.exports = { startServer };
