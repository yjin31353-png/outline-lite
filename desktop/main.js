'use strict';
const { app, BrowserWindow, ipcMain, globalShortcut, Tray, Menu, nativeImage, shell, clipboard, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const https = require('https');
const http = require('http');
const zlib = require('zlib');

const AI_DEFAULT_URL = 'https://opencode.ai/zen/go/v1/chat/completions';
const AI_DEFAULT_KEY = process.env.OPENCODE_API_KEY || '';
const AI_DEFAULT_SESSION = process.env.OPENCODE_SESSION || '';

function callAiHttp(payload) {
  return new Promise((resolve) => {
    try {
      const targetUrl = String((payload && payload.url) || AI_DEFAULT_URL).trim() || AI_DEFAULT_URL;
      const apiKey = String((payload && payload.apiKey) || '').trim() || AI_DEFAULT_KEY;
      const bodyStr = typeof payload.body === 'string' ? payload.body : JSON.stringify(payload.body || {});
      const buf = Buffer.from(bodyStr, 'utf8');
      const u = new URL(targetUrl);
      const mod = u.protocol === 'http:' ? http : https;
      const isOpenCode = /opencode\.ai/i.test(u.hostname);
      const headers = {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': buf.length,
        'Authorization': 'Bearer ' + apiKey,
        'Accept-Encoding': 'gzip',
        'User-Agent': 'GangDesktop/2.0',
      };
      if (isOpenCode) headers['x-opencode-session'] = AI_DEFAULT_SESSION;
      const req = mod.request({
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === 'http:' ? 80 : 443),
        path: u.pathname + u.search,
        method: 'POST',
        headers,
        timeout: 60000,
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          let rawBuf = Buffer.concat(chunks);
          const enc = String(res.headers['content-encoding'] || '').toLowerCase();
          if (enc === 'gzip') {
            try { rawBuf = zlib.gunzipSync(rawBuf); } catch (e) {}
          }
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            code: res.statusCode || 0,
            body: rawBuf.toString('utf8'),
            error: '',
          });
        });
      });
      req.on('timeout', () => {
        req.destroy(new Error('请求超时'));
      });
      req.on('error', (err) => {
        resolve({ ok: false, code: -1, body: '', error: err && err.message ? err.message : '网络请求失败' });
      });
      req.write(buf);
      req.end();
    } catch (err) {
      resolve({ ok: false, code: -1, body: '', error: err && err.message ? err.message : '请求异常' });
    }
  });
}

const { Store } = require('./lib/store');
const { NutstoreSync } = require('./lib/nutstore');
const { Wallpaper } = require('./lib/wallpaper');

const APP_NAME = '纲';
const HOTKEY = 'Control+Alt+Space';

let win = null;
let tray = null;
let store = null;
let nutstore = null;
let wallpaper = null;
let wallTimer = null;
let wallKey = '';
let quitting = false;
let quitFlushed = false;

app.setAppUserModelId('com.jinyuchen.gang');

const dataDir = () => process.env.GANG_DATA || app.getPath('userData');
const storeFile = () => path.join(dataDir(), 'docs.json');
const themeFile = () => path.join(dataDir(), 'theme.json');

// 上次用的主题，启动和显示窗口时都靠它，免得先闪一下浅色
let theme = { bg: '#efece4', side: '#f6f3ec', card: '#fffdf8', fg: '#2b2722', dark: false };

function loadTheme() {
  try {
    const t = JSON.parse(fs.readFileSync(themeFile(), 'utf8'));
    if (t && typeof t === 'object') {
      theme = {
        bg: String(t.bg || theme.bg),
        side: String(t.side || theme.side),
        card: String(t.card || theme.card),
        fg: String(t.fg || theme.fg),
        dark: !!t.dark,
      };
    }
  } catch (e) { /* 第一次启动没有 theme.json */ }
}

function saveTheme() {
  try { fs.writeFileSync(themeFile(), JSON.stringify(theme)); } catch (e) {}
}

// 右上角那小块窗口按钮区要和顶栏同色；不然窗口一显示就冒出一个异色小方块
// 开了壁纸以后这块是原生绘制的，只能给实色：渲染进程按「纸面 + 壁纸平均色」算一个近似值递过来
let wallTitle = null;

function applyWindowTheme() {
  if (!win || win.isDestroyed()) return;
  try {
    win.setTitleBarOverlay({
      color: (wallTitle && wallTitle.color) || theme.card,
      symbolColor: (wallTitle && wallTitle.symbol) || theme.fg,
      height: 46,
    });
  } catch (e) {}
  try { win.setBackgroundColor(theme.bg); } catch (e) {}
}

function lanIps() {
  const out = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) out.push({ iface: name, ip: net.address });
    }
  }
  // 打分排序：真局域网排前面，VPN / 虚拟网卡 / 169.254 排后面
  const score = (x) => {
    let s = 0;
    if (/^169\.254\./.test(x.ip)) s -= 100;
    if (/^192\.168\./.test(x.ip)) s += 30;
    if (/^10\./.test(x.ip)) s += 20;
    if (/^172\.(1[6-9]|2[0-9]|3[01])\./.test(x.ip)) s += 10;
    if (/tun|vpn|tap|wsl|vmware|virtualbox|hyper-v|tailscale|zerotier/i.test(x.iface)) s -= 60;
    return s;
  };
  out.sort((a, b) => score(b) - score(a));
  return out;
}

function createWindow() {
  const sizeEnv = String(process.env.GANG_SIZE || '').split('x').map(Number);
  const w = sizeEnv[0] || 1200;
  const h = sizeEnv[1] || 800;
  win = new BrowserWindow({
    width: w,
    height: h,
    minWidth: 360,
    minHeight: 480,
    show: false,
    backgroundColor: theme.bg,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    title: APP_NAME,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: theme.card, symbolColor: theme.fg, height: 46 },
    trafficLightPosition: { x: 14, y: 15 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => {
    applyWindowTheme();
    win.show();
    if (nutstore) nutstore.setForeground(true);
  });

  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      win.hide();
    }
  });

  win.on('closed', () => {
    win = null;
    if (nutstore) nutstore.setForeground(false);
  });

  // 从托盘/最小化回来时再压一次，防止系统把右上角按钮区刷回浅色；同时联动坚果云前台轮询
  win.on('show', () => {
    applyWindowTheme();
    if (nutstore) nutstore.setForeground(true);
  });
  win.on('restore', () => {
    applyWindowTheme();
    if (nutstore) nutstore.setForeground(true);
  });
  win.on('focus', () => {
    if (nutstore) {
      if (!nutstore.foreground) nutstore.setForeground(true);
      else nutstore.syncNow({ manual: false });
    }
  });
  win.on('blur', () => {
    if (nutstore && nutstore.hasUnsyncedLocal()) nutstore.syncNow({ manual: false });
  });
  win.on('hide', () => {
    if (nutstore) nutstore.setForeground(false);
  });
  win.on('minimize', () => {
    applyWindowTheme();
    if (nutstore) nutstore.setForeground(false);
  });

  // 外链走系统浏览器
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

function toggleWindow() {
  if (!win) return createWindow();
  if (win.isVisible() && !win.isMinimized()) {
    win.hide();
  } else {
    if (win.isMinimized()) win.restore();
    applyWindowTheme();
    win.show();
    win.focus();
  }
}

function showWindow(openDaily) {
  if (!win) createWindow();
  if (win.isMinimized()) win.restore();
  applyWindowTheme();
  win.show();
  win.focus();
  if (openDaily) win.webContents.send('app:openDaily');
}

function buildTray() {
  const iconPath = path.join(__dirname, 'assets', 'tray.png');
  let img = nativeImage.createFromPath(iconPath);
  if (img.isEmpty()) img = nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png')).resize({ width: 20, height: 20 });
  tray = new Tray(img);
  tray.setToolTip(APP_NAME + ' · ' + HOTKEY);
  const menu = Menu.buildFromTemplate([
    { label: '显示 / 隐藏   ' + HOTKEY, click: () => toggleWindow() },
    { label: '打开每日文档', click: () => showWindow(true) },
    { type: 'separator' },
    { label: '立即同步坚果云', click: () => { if (nutstore) nutstore.syncNow({ manual: true, forceFull: true }); } },
    { label: '打开数据文件夹', click: () => shell.openPath(dataDir()) },
    { type: 'separator' },
    { label: '退出', click: () => { quitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu);
  tray.on('click', () => toggleWindow());
}

function registerHotkey() {
  const ok = globalShortcut.register(HOTKEY, () => toggleWindow());
  console.log('[hotkey] ' + HOTKEY + ' -> ' + ok);
  if (!ok) {
    const fallback = ['Control+Alt+H', 'Control+Shift+Space'];
    for (const h of fallback) {
      if (globalShortcut.register(h, () => toggleWindow())) {
        console.warn('[hotkey] 主快捷键被占用，改用 ' + h);
        return h;
      }
    }
  }
  return HOTKEY;
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow(false));

  app.whenReady().then(() => {
    loadTheme();
    store = new Store(storeFile());
    wallpaper = new Wallpaper({ dataDir: dataDir() });

    nutstore = new NutstoreSync({
      dataDir: dataDir(),
      store,
      onRemoteDocs: (docs) => {
        if (win && !win.isDestroyed()) win.webContents.send('docs:remote', docs);
      },
      onStatus: (st) => {
        if (win && !win.isDestroyed()) win.webContents.send('cloud:status', st);
      },
    });

    createWindow();
    buildTray();
    registerHotkey();
    Menu.setApplicationMenu(null);

    // 壁纸：DSH 轮播换图 / 桌面换壁纸时主动推一次，渲染进程不用自己轮询
    wallKey = wallpaper.pollKey();
    wallTimer = setInterval(() => {
      if (!wallpaper || !win || win.isDestroyed()) return;
      const k = wallpaper.pollKey();
      if (k === wallKey) return;
      wallKey = k;
      try { win.webContents.send('wall:changed', wallpaper.state()); } catch (e) {}
    }, 2500);

    ipcMain.handle('wall:state', () => wallpaper.state());
    ipcMain.handle('wall:source', (_e, src) => {
      const st = wallpaper.setSource(src);
      wallKey = wallpaper.pollKey();
      return st;
    });
    ipcMain.handle('wall:nav', (_e, op) => {
      const st = wallpaper.nav(op);
      wallKey = wallpaper.pollKey();
      return st;
    });
    ipcMain.on('wall:title', (_e, t) => {
      wallTitle = (t && t.color) ? { color: String(t.color), symbol: String(t.symbol || theme.fg) } : null;
      applyWindowTheme();
    });

    ipcMain.handle('docs:load', () => store.get());
    ipcMain.handle('docs:save', (_e, docs) => {
      store.set(docs);
      if (nutstore) nutstore.notifyLocalEdit();
      return Date.now();
    });
    ipcMain.handle('cloud:status', () => nutstore ? nutstore.getStatus() : { state: 'off', text: '未初始化' });
    ipcMain.handle('cloud:config', () => nutstore ? nutstore.getPublicConfig() : {});
    ipcMain.handle('cloud:saveConfig', async (_e, cfg) => {
      if (!nutstore) return { ok: false, error: '未初始化' };
      const r = nutstore.configure(cfg);
      if (!r.ok) return r;
      const t = await nutstore.testConnection();
      if (!t.ok) return t;
      nutstore.syncNow({ manual: true, forceFull: true });
      return { ok: true };
    });
    ipcMain.handle('cloud:syncNow', () => nutstore ? nutstore.syncNow({ manual: true, forceFull: true }) : { ok: false });
    ipcMain.handle('cloud:test', () => nutstore ? nutstore.testConnection() : { ok: false });
    ipcMain.handle('ai:chat', (_e, payload) => callAiHttp(payload || {}));
    ipcMain.handle('app:info', () => ({
      name: APP_NAME,
      version: app.getVersion(),
      hotkey: HOTKEY,
      ips: lanIps(),
      dataDir: dataDir(),
    }));
    ipcMain.handle('app:hide', () => { if (win) win.hide(); });
    ipcMain.handle('app:openData', () => shell.openPath(dataDir()));
    ipcMain.handle('app:copy', (_e, text) => { clipboard.writeText(String(text || '')); return true; });
    ipcMain.on('app:badge', (_e, n) => {
      if (win && !win.isDestroyed()) win.setTitle(n > 0 ? APP_NAME + ' (' + n + ')' : APP_NAME);
    });
    ipcMain.on('app:theme', (_e, t) => {
      if (!t) return;
      theme = {
        bg: String(t.bg || theme.bg),
        side: String(t.side || theme.side),
        card: String(t.card || theme.card),
        fg: String(t.fg || theme.fg),
        dark: !!t.dark,
      };
      saveTheme();
      applyWindowTheme();
    });

    app.on('activate', () => showWindow(false));

    // 调试用：GANG_TEST=1 启动后跑一遍编辑自检并把结果打到 stdout
    if (process.env.GANG_TEST) {
      setTimeout(() => {
        const code = fs.readFileSync(path.join(__dirname, 'test', process.env.GANG_TEST_FILE || 'selftest.js'), 'utf8');
        win.webContents.executeJavaScript(code)
          .then((r) => {
            console.log('SELFTEST ' + r);
            if (process.env.GANG_TEST_KEEP) return;
            quitting = true;
            app.quit();
          })
          .catch((e) => {
            console.log('SELFTEST-ERR ' + e.message);
            if (process.env.GANG_TEST_KEEP) return;
            quitting = true;
            app.quit();
          });
      }, 1200);
    }

    // 调试用：GANG_SHOT=<png 路径> 启动时截一张图再退出
    if (process.env.GANG_SHOT) {
      setTimeout(() => {
        win.webContents.capturePage().then((img) => {
          fs.writeFileSync(process.env.GANG_SHOT, img.toPNG());
          quitting = true;
          app.quit();
        }).catch(() => { quitting = true; app.quit(); });
      }, Number(process.env.GANG_SHOT_DELAY || 1500));
    }
  });

  app.on('window-all-closed', (e) => {
    // 常驻托盘，不退出
  });

  app.on('before-quit', (e) => {
    quitting = true;
    if (nutstore && !quitFlushed && nutstore.hasUnsyncedLocal()) {
      e.preventDefault();
      quitFlushed = true;
      const done = () => {
        try { nutstore.destroy(); } catch (err) {}
        app.quit();
      };
      const timer = setTimeout(done, 3500);
      nutstore.flushNow().then(() => { clearTimeout(timer); done(); }).catch(() => { clearTimeout(timer); done(); });
      return;
    }
    try { globalShortcut.unregisterAll(); } catch (err) {}
    try { if (wallTimer) clearInterval(wallTimer); } catch (err) {}
    try { if (nutstore) nutstore.destroy(); } catch (err) {}
  });
}
