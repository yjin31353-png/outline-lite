'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const zlib = require('zlib');
const { syncOnce, normalizeState } = require('../renderer/sync-engine.js');
const { mergeDoc } = require('../renderer/merge.js');

const DEFAULT_CFG = {
  email: '',
  pass: '',
  base: 'https://dav.jianguoyun.com/dav/',
  folder: 'gang',
  enabled: false,
};

// 前台自适应轮询间隔：刚操作完 5s，闲置逐渐拉长到 25s；窗口隐藏/最小化时完全停止
const POLL_STEPS = [5000, 8000, 15000, 25000];
const PUSH_DEBOUNCE_MS = 1500;

class NutstoreSync {
  constructor(opts) {
    this.dataDir = opts.dataDir;
    this.store = opts.store;
    this.onRemoteDocs = opts.onRemoteDocs || (() => {});
    this.onStatus = opts.onStatus || (() => {});

    this.cfgFile = path.join(this.dataDir, 'nutstore.json');
    this.stateFile = path.join(this.dataDir, 'sync-state.json');

    this.cfg = this.loadConfig();
    this.state = this.loadState();

    this.status = {
      state: this.isConfigured() ? 'idle' : 'off',
      text: this.isConfigured() ? '坚果云待同步' : '未配置坚果云',
      lastSyncAt: this.state.lastSyncAt || 0,
      email: this.cfg.email || '',
    };

    this.busy = false;
    this.pending = false;
    this.pushTimer = null;
    this.pollTimer = null;
    this.pollStep = 0;
    this.foreground = false;
    this.destroyed = false;

    this.agent = new https.Agent({ keepAlive: true, maxSockets: 2, timeout: 25000 });
  }

  loadConfig() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.cfgFile, 'utf8').replace(/^\uFEFF/, ''));
      if (raw && typeof raw === 'object') {
        return Object.assign({}, DEFAULT_CFG, raw);
      }
    } catch (e) {}
    const cfg = Object.assign({}, DEFAULT_CFG);
    this.saveConfigFile(cfg);
    return cfg;
  }

  saveConfigFile(cfg) {
    try {
      if (!fs.existsSync(this.dataDir)) fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(this.cfgFile, JSON.stringify(cfg, null, 2), 'utf8');
    } catch (e) {}
  }

  loadState() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
      return normalizeState(raw);
    } catch (e) {
      return normalizeState(null);
    }
  }

  saveState() {
    try {
      if (!fs.existsSync(this.dataDir)) fs.mkdirSync(this.dataDir, { recursive: true });
      const tmp = this.stateFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.state), 'utf8');
      try { fs.renameSync(tmp, this.stateFile); }
      catch (e) { fs.writeFileSync(this.stateFile, JSON.stringify(this.state), 'utf8'); }
    } catch (e) {}
  }

  isConfigured() {
    return !!(this.cfg && this.cfg.enabled !== false && this.cfg.email && this.cfg.pass && this.cfg.base);
  }

  getPublicConfig() {
    return {
      configured: this.isConfigured(),
      email: this.cfg.email || '',
      base: this.cfg.base || DEFAULT_CFG.base,
      folder: this.cfg.folder || DEFAULT_CFG.folder,
      hasPass: !!this.cfg.pass,
    };
  }

  getStatus() {
    return Object.assign({}, this.status, {
      configured: this.isConfigured(),
      email: this.cfg.email || '',
      folder: this.cfg.folder || DEFAULT_CFG.folder,
    });
  }

  setStatus(state, text) {
    this.status = {
      state,
      text,
      lastSyncAt: this.state.lastSyncAt || this.status.lastSyncAt || 0,
      email: this.cfg.email || '',
    };
    try { this.onStatus(this.getStatus()); } catch (e) {}
  }

  configure(next) {
    const email = String((next && next.email) || '').trim();
    const pass = (next && next.pass != null && String(next.pass) !== '') ? String(next.pass) : this.cfg.pass;
    let base = String((next && next.base) || this.cfg.base || DEFAULT_CFG.base).trim();
    if (!base.endsWith('/')) base += '/';
    const folder = String((next && next.folder) || this.cfg.folder || DEFAULT_CFG.folder).trim().replace(/^\/+|\/+$/g, '') || 'gang';

    if (!email || !pass || !/^https?:\/\//i.test(base)) {
      return { ok: false, error: '请填写完整的坚果云邮箱、应用密码与地址' };
    }

    const folderChanged = (email !== this.cfg.email || base !== this.cfg.base || folder !== this.cfg.folder);
    this.cfg = { email, pass, base, folder, enabled: true };
    this.saveConfigFile(this.cfg);
    if (folderChanged) {
      this.state = normalizeState(null);
      this.saveState();
    }
    this.setStatus('idle', '已保存坚果云配置');
    return { ok: true };
  }

  buildUrl(relPath) {
    let base = String(this.cfg.base || DEFAULT_CFG.base).trim();
    if (!base.endsWith('/')) base += '/';
    const folder = String(this.cfg.folder || 'gang').replace(/^\/+|\/+$/g, '');
    const cleanRel = String(relPath || '').replace(/^\/+/, '');
    const full = cleanRel ? (base + folder + '/' + cleanRel) : (base + folder + '/');
    return new URL(full);
  }

  davRequest(method, relPath, body, etag) {
    return new Promise((resolve) => {
      if (!this.isConfigured()) {
        resolve({ code: -1, body: '', etag: '', error: '未配置坚果云' });
        return;
      }
      let url;
      try {
        url = this.buildUrl(relPath);
      } catch (e) {
        resolve({ code: -1, body: '', etag: '', error: '坚果云地址格式不对' });
        return;
      }

      const isHttps = url.protocol === 'https:';
      const mod = isHttps ? https : http;
      const auth = 'Basic ' + Buffer.from(this.cfg.email + ':' + this.cfg.pass, 'utf8').toString('base64');
      const headers = {
        Authorization: auth,
        'User-Agent': 'GangDesktop/2.0',
        'Accept-Encoding': 'gzip',
      };
      if (method === 'GET' && etag) headers['If-None-Match'] = etag;
      if (method === 'PUT' && etag) headers['If-Match'] = etag;

      let payload = null;
      if (method === 'PUT') {
        payload = Buffer.from(String(body == null ? '' : body), 'utf8');
        headers['Content-Type'] = 'application/json; charset=utf-8';
        headers['Content-Length'] = payload.length;
      } else if (method === 'MKCOL') {
        headers['Content-Length'] = 0;
      }

      const req = mod.request({
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: url.pathname + url.search,
        method,
        headers,
        agent: isHttps ? this.agent : undefined,
        timeout: 22000,
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const rawBuf = Buffer.concat(chunks);
          const enc = String(res.headers['content-encoding'] || '').toLowerCase();
          const finish = (buf) => {
            resolve({
              code: res.statusCode || 0,
              body: buf.toString('utf8'),
              etag: String(res.headers.etag || ''),
            });
          };
          if (enc === 'gzip' && rawBuf.length > 0) {
            zlib.gunzip(rawBuf, (err, out) => finish(err ? rawBuf : out));
          } else {
            finish(rawBuf);
          }
        });
      });

      req.on('timeout', () => {
        req.destroy(new Error('连接坚果云超时'));
      });
      req.on('error', (err) => {
        resolve({ code: -1, body: '', etag: '', error: '连不上坚果云（' + (err.code || err.message) + '）' });
      });

      if (payload) req.write(payload);
      req.end();
    });
  }

  transport() {
    return {
      get: (rel, etag) => this.davRequest('GET', rel, null, etag),
      put: (rel, body, etag) => this.davRequest('PUT', rel, body, etag),
      mkcol: (rel) => this.davRequest('MKCOL', rel ? (rel.replace(/\/+$/, '') + '/') : '', null, ''),
    };
  }

  async testConnection() {
    const r = await this.davRequest('GET', 'manifest.json', null, '');
    if (r.code === 401 || r.code === 403) return { ok: false, error: '坚果云账号或应用密码不对' };
    if (r.code === 200 || r.code === 404 || r.code === 304) return { ok: true };
    return { ok: false, error: r.error || ('连不上坚果云（' + r.code + '）') };
  }

  // 将同步结果安全合回 live store，不丢同步进行期间用户刚敲下的新字
  reconcileIntoStore(syncedDocs, snapshotTimes) {
    const liveDocs = this.store.get();
    const liveMap = new Map(liveDocs.map((d) => [d.id, d]));
    let anyChanged = false;

    for (const sd of syncedDocs) {
      if (!sd || !sd.id) continue;
      const live = liveMap.get(sd.id);
      const snapT = Number(snapshotTimes.get(sd.id) || 0);
      const liveT = Number((live && live.updatedAt) || 0);
      const syncT = Number(sd.updatedAt || 0);

      if (!live) {
        liveMap.set(sd.id, sd);
        anyChanged = true;
      } else if (liveT > snapT) {
        // 同步途中用户又编辑了这篇文档：如果远端也变了，做一次逐条合并；否则保留用户最新输入
        if (syncT !== snapT && syncT > 0) {
          const r = mergeDoc(live, sd);
          liveMap.set(sd.id, r.doc);
          anyChanged = true;
          this.pending = true;
        }
      } else if (syncT !== liveT) {
        liveMap.set(sd.id, sd);
        anyChanged = true;
      }
    }

    if (anyChanged) {
      this.store.set(Array.from(liveMap.values()));
      this.store.dedupe();
      this.store.save();
    }
    return anyChanged;
  }

  async syncNow(opts) {
    opts = opts || {};
    if (this.destroyed) return { ok: false, error: '已退出' };
    if (!this.isConfigured()) {
      this.setStatus('off', '未配置坚果云');
      return { ok: false, error: '未配置坚果云' };
    }
    if (this.busy) {
      this.pending = true;
      return { ok: true, queued: true };
    }

    this.busy = true;
    clearTimeout(this.pushTimer);
    this.pushTimer = null;

    const showBusy = !!opts.manual || !this.status.lastSyncAt;
    if (showBusy) this.setStatus('sync', '同步坚果云…');

    const snapshotDocs = JSON.parse(JSON.stringify(this.store.get()));
    const snapshotTimes = new Map(snapshotDocs.map((d) => [d.id, Number(d.updatedAt || 0)]));

    let res;
    try {
      res = await syncOnce({
        transport: this.transport(),
        docs: snapshotDocs,
        state: this.state,
        forceFull: !!opts.forceFull,
      });
    } catch (e) {
      res = { ok: false, error: e.message || '同步失败' };
    }

    this.busy = false;

    if (!res.ok) {
      this.setStatus('bad', res.error || '坚果云同步失败');
      if (this.pending) {
        this.pending = false;
        this.schedulePush(4000);
      } else if (this.foreground) {
        this.schedulePoll();
      }
      return res;
    }

    this.state = res.state;
    this.saveState();

    let appliedToUI = false;
    if (res.remoteChanged) {
      appliedToUI = this.reconcileIntoStore(res.docs, snapshotTimes);
      if (appliedToUI) {
        try { this.onRemoteDocs(this.store.get()); } catch (e) {}
      }
    }

    if (res.uploaded > 0 || res.downloaded > 0) {
      this.pollStep = 0; // 有变动，保持灵敏
    } else if (this.pollStep < POLL_STEPS.length - 1) {
      this.pollStep++; // 无变动，逐步拉长间隔省资源
    }

    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    this.setStatus('on', '坚果云 ' + hh + ':' + mm);

    if (this.pending) {
      this.pending = false;
      this.schedulePush(600);
    } else if (this.foreground) {
      this.schedulePoll();
    }

    return Object.assign({}, res, { appliedToUI });
  }

  schedulePush(delayMs) {
    if (this.destroyed || !this.isConfigured()) return;
    this.pollStep = 0;
    clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      this.syncNow({ manual: false });
    }, delayMs != null ? delayMs : PUSH_DEBOUNCE_MS);
  }

  notifyLocalEdit() {
    this.schedulePush(PUSH_DEBOUNCE_MS);
  }

  schedulePoll() {
    clearTimeout(this.pollTimer);
    this.pollTimer = null;
    if (this.destroyed || !this.foreground || !this.isConfigured()) return;
    const ms = POLL_STEPS[Math.min(this.pollStep, POLL_STEPS.length - 1)];
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      if (!this.foreground || this.destroyed) return;
      this.syncNow({ manual: false });
    }, ms);
  }

  setForeground(on) {
    const next = !!on;
    if (next === this.foreground) return;
    this.foreground = next;
    if (next) {
      this.pollStep = 0;
      this.syncNow({ manual: false });
    } else {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
      // 切到后台前如果还有没推上去的改动，立刻推一次
      if (this.pushTimer || this.hasUnsyncedLocal()) {
        this.syncNow({ manual: false });
      }
    }
  }

  hasUnsyncedLocal() {
    const docs = this.store.get();
    for (let i = 0; i < docs.length; i++) {
      const d = docs[i];
      if (!d || !d.id) continue;
      if (Number(d.updatedAt || 0) > Number(this.state.syncedAt[d.id] || 0)) return true;
    }
    return false;
  }

  async flushNow() {
    clearTimeout(this.pushTimer);
    this.pushTimer = null;
    clearTimeout(this.pollTimer);
    this.pollTimer = null;
    if (!this.isConfigured()) return;
    if (!this.hasUnsyncedLocal() && !this.busy) return;
    await this.syncNow({ manual: false });
  }

  destroy() {
    this.destroyed = true;
    this.foreground = false;
    clearTimeout(this.pushTimer);
    clearTimeout(this.pollTimer);
    try { this.agent.destroy(); } catch (e) {}
  }
}

module.exports = { NutstoreSync, DEFAULT_CFG };
