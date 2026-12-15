'use strict';
// 壁纸来源：跟随 DSH / 跟随桌面 / 本地壁纸库
// 只负责「现在该用哪张图」，画面参数和 UI 都在渲染进程那边
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const IMG_RE = /\.(jpe?g|png|webp|bmp|gif|avif)$/i;
const DSH_CFG = path.join(os.homedir(), '.dsh-wallpaper-engine', 'config.json');

function magicExt(buf) {
  if (!buf || buf.length < 12) return '.jpg';
  if (buf[0] === 0xff && buf[1] === 0xd8) return '.jpg';
  if (buf[0] === 0x89 && buf[1] === 0x50) return '.png';
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return '.webp';
  if (buf[0] === 0x42 && buf[1] === 0x4d) return '.bmp';
  if (buf.slice(0, 3).toString('latin1') === 'GIF') return '.gif';
  return '.jpg';
}

function readJSON(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; }
}

function walkImages(root, out, depth) {
  if (depth > 6) return;
  let ents;
  try { ents = fs.readdirSync(root, { withFileTypes: true }); } catch (e) { return; }
  for (const e of ents) {
    if (e.name.charAt(0) === '.') continue;
    const p = path.join(root, e.name);
    if (e.isDirectory()) walkImages(p, out, depth + 1);
    else if (IMG_RE.test(e.name)) out.push(p);
  }
}

// 桌面壁纸：注册表 WallPaper → 没有就退 TranscodedWallpaper（那个没有扩展名，要嗅格式）
function desktopSource() {
  let src = '';
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Control Panel\\Desktop', '/v', 'WallPaper'], {
      encoding: 'utf8', windowsHide: true, timeout: 4000,
    });
    const m = out.match(/WallPaper\s+REG_SZ\s+(.+)/);
    if (m) src = m[1].trim();
  } catch (e) { /* 读不到就走下面 */ }
  if (!src || !fs.existsSync(src)) {
    const t = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Themes', 'TranscodedWallpaper');
    if (fs.existsSync(t)) src = t;
  }
  return src || null;
}

class Wallpaper {
  constructor(opts) {
    this.dataDir = opts.dataDir;
    this.libRoot = opts.libRoot || path.join(os.homedir(), 'Desktop', '壁纸');
    this.source = 'dsh';
    this.libIndex = 0;
    this._lib = null;
    this._desk = { src: '', stamp: '', file: '' };
    this._dshStamp = '';
    this._dshFile = '';
  }

  // ── 壁纸库 ──
  library() {
    if (!this._lib) {
      const out = [];
      walkImages(this.libRoot, out, 0);
      out.sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
      this._lib = out;
    }
    return this._lib;
  }

  // ── 跟随 DSH ──
  dshFile() {
    let stamp = '';
    try { stamp = String(fs.statSync(DSH_CFG).mtimeMs); } catch (e) { stamp = ''; }
    if (stamp && stamp === this._dshStamp && this._dshFile && fs.existsSync(this._dshFile)) return this._dshFile;
    const cfg = readJSON(DSH_CFG);
    const id = cfg && cfg.settings && cfg.settings.id;
    const dir = (cfg && cfg.uploadDir) || '';
    let file = '';
    if (id && dir) {
      let names = [];
      try { names = fs.readdirSync(dir); } catch (e) { names = []; }
      const hit = names.find((n) => n.replace(/\.[^.]+$/, '') === id && IMG_RE.test(n));
      if (hit) file = path.join(dir, hit);
    }
    this._dshStamp = stamp;
    this._dshFile = file;
    return file;
  }

  // ── 跟随桌面（复制一份到 dataDir，好给浏览器用）──
  deskFile() {
    const src = desktopSource();
    if (!src) return '';
    let stamp = '';
    try { const st = fs.statSync(src); stamp = st.size + ':' + st.mtimeMs; } catch (e) { return this._desk.file || ''; }
    if (stamp === this._desk.stamp && this._desk.file && fs.existsSync(this._desk.file)) return this._desk.file;
    let buf;
    try { buf = fs.readFileSync(src); } catch (e) { return this._desk.file || ''; }
    const dst = path.join(this.dataDir, 'wall-desktop' + magicExt(buf));
    try {
      for (const f of fs.readdirSync(this.dataDir)) {
        if (/^wall-desktop\./.test(f) && path.join(this.dataDir, f) !== dst) {
          try { fs.unlinkSync(path.join(this.dataDir, f)); } catch (e) {}
        }
      }
      fs.writeFileSync(dst, buf);
    } catch (e) { return ''; }
    this._desk = { src, stamp, file: dst };
    return dst;
  }

  current() {
    if (this.source === 'desktop') return this.deskFile();
    if (this.source === 'library') {
      const lib = this.library();
      if (!lib.length) return '';
      if (this.libIndex >= lib.length) this.libIndex = 0;
      return lib[this.libIndex];
    }
    return this.dshFile();
  }

  state() {
    const file = this.current();
    const lib = this.library();
    return {
      source: this.source,
      file,
      index: this.libIndex,
      total: lib.length,
      libRoot: this.libRoot,
    };
  }

  setSource(src) {
    if (src === 'dsh' || src === 'desktop' || src === 'library') this.source = src;
    return this.state();
  }

  nav(op) {
    const lib = this.library();
    if (op && op.index !== undefined && op.index !== null) {
      this.libIndex = Math.max(0, Math.min(lib.length - 1, Number(op.index) || 0));
    } else if (op && op.random) {
      if (lib.length) this.libIndex = Math.floor(Math.random() * lib.length);
    } else {
      const d = Number(op && op.delta) || 0;
      if (lib.length && d) {
        this.libIndex = ((this.libIndex + d) % lib.length + lib.length) % lib.length;
      }
    }
    if (this.source !== 'library' && op && op.go) this.source = 'library';
    return this.state();
  }

  // DSH 换图后要主动推给渲染进程：只比签名，不重复读图
  pollKey() {
    let s = '';
    if (this.source === 'dsh') {
      try { s = 'dsh:' + fs.statSync(DSH_CFG).mtimeMs; } catch (e) { s = 'dsh:0'; }
    } else if (this.source === 'desktop') {
      s = 'desk:' + this._desk.stamp;
    } else {
      s = 'lib:' + this.libIndex + '/' + this.library().length;
    }
    return s;
  }
}

module.exports = { Wallpaper };
