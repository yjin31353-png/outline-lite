// 壁纸层 + 外观面板
// 参数口径照 DeepSeek Glass / ChatGPT 那套：画面 / 纸面 / 壁纸
(function () {
  'use strict';

  var KEY = 'gang.wall';
  var host = (window.api && window.api.wall) ? window.api.wall : null;

  var DEF = {
    on: false,
    wallBlur: 0, brightness: 100, contrast: 105, wpSat: 82, wpOpacity: 100,
    posX: 50, posY: 50, wpScale: 100, fit: 'cover', flip: false,
    wash: 0.82, darken: 0.04, btnA: 0.55, sideBlur: 16,
    source: 'dsh',
  };
  var VER = 2;

  var W = {};
  for (var k in DEF) W[k] = DEF[k];

  var state = null;
  var elBody = null;
  var elPanel = null;

  // ── 存取 ──
  function load() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { raw = null; }
    if (!raw || typeof raw !== 'object') return;
    for (var k in DEF) {
      if (!(k in raw)) continue;
      if (typeof DEF[k] === 'boolean') W[k] = !!raw[k];
      else if (typeof DEF[k] === 'number') {
        var n = Number(raw[k]);
        if (isFinite(n)) W[k] = n;
      } else W[k] = String(raw[k]);
    }
    if (['cover', 'fill', 'contain'].indexOf(W.fit) < 0) W.fit = 'cover';
    if (['dsh', 'desktop', 'library'].indexOf(W.source) < 0) W.source = 'dsh';
    // v1 存的是 0.72 + 单独的侧栏浓度；改成整块一个浓度，旧值直接换掉
    if (raw.v !== VER) W.wash = DEF.wash;
  }

  var saveTimer = 0;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try { localStorage.setItem(KEY, JSON.stringify(Object.assign({ v: VER }, W))); } catch (e) {}
    }, 220);
  }

  // ── 应用 ──
  function apply() {
    var h = document.documentElement;
    h.setAttribute('data-wall', W.on ? '1' : '0');
    var s = h.style;
    s.setProperty('--wp-blur', W.wallBlur + 'px');
    s.setProperty('--wp-bright', W.brightness + '%');
    s.setProperty('--wp-contrast', W.contrast + '%');
    s.setProperty('--wp-sat', W.wpSat + '%');
    s.setProperty('--wp-opacity', String(Math.round(W.wpOpacity) / 100));
    s.setProperty('--wp-pos', W.posX + '% ' + W.posY + '%');
    s.setProperty('--wp-scale', String(W.wpScale / 100));
    s.setProperty('--wp-fit', W.fit);
    s.setProperty('--wp-flip', W.flip ? '-1' : '1');
    s.setProperty('--paper', String(W.wash));
    s.setProperty('--wp-dark', String(W.darken));
    s.setProperty('--btn-a', String(W.btnA));
    s.setProperty('--side-blur', W.sideBlur + 'px');
    var btn = document.getElementById('btnWall');
    if (btn) btn.classList.toggle('on', !!W.on);
    scheduleTitle();
  }

  // ── 右上角窗口按钮区：原生绘制的实色块，只能算一个近似色递过去 ──
  var wallRGB = null;
  var titleTimer = 0;

  function parseColor(s) {
    if (!s) return null;
    s = String(s).trim();
    if (s.charAt(0) === '#') {
      var h = s.slice(1);
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      var n = parseInt(h, 16);
      if (!isFinite(n)) return null;
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    var m = s.match(/rgba?\(([^)]+)\)/);
    if (m) {
      var p = m[1].split(',').map(Number);
      if (p.length >= 3 && isFinite(p[0])) return [p[0], p[1], p[2]];
    }
    return null;
  }

  function sampleWall() {
    var img = document.getElementById('wallImg');
    if (!img || !img.naturalWidth) { wallRGB = null; return; }
    try {
      // 只取右上角那一小块：系统窗口按钮就画在那儿，取整条会被左边正文区的颜色带偏
      var nw = img.naturalWidth;
      var nh = img.naturalHeight;
      var sw = Math.max(1, Math.round(nw * 0.22));
      var sh = Math.max(1, Math.round(nh * 0.09));
      var sx = Math.max(0, nw - sw);
      var c = document.createElement('canvas');
      c.width = 24; c.height = 24;
      var g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, sx, 0, sw, sh, 0, 0, 24, 24);
      var d = g.getImageData(0, 0, 24, 24).data;
      var r = 0, gg = 0, b = 0;
      for (var i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; }
      var n = d.length / 4;
      wallRGB = [Math.round(r / n), Math.round(gg / n), Math.round(b / n)];
    } catch (e) { wallRGB = null; }
  }

  function pushTitle() {
    if (!host || !host.title) return;
    if (!W.on) { host.title(null); return; }
    var cs = getComputedStyle(document.documentElement);
    var card = parseColor(cs.getPropertyValue('--card'));
    var ink = parseColor(cs.getPropertyValue('--ink'));
    if (!card) { host.title(null); return; }
    var a = Math.max(0, Math.min(1, W.wash));
    var out = card.map(function (v, i) {
      var w = wallRGB ? wallRGB[i] * (1 - W.darken) : v;
      return Math.max(0, Math.min(255, Math.round(v * a + w * (1 - a))));
    });
    host.title({
      color: 'rgb(' + out.join(',') + ')',
      symbol: ink ? 'rgb(' + ink.join(',') + ')' : '',
    });
  }

  function scheduleTitle() {
    clearTimeout(titleTimer);
    titleTimer = setTimeout(pushTitle, 120);
  }

  // ── 壁纸文件 ──
  function toUrl(p) {
    if (!p) return '';
    var s = String(p).replace(/\\/g, '/');
    if (s.charAt(0) !== '/') s = '/' + s;
    return 'file://' + encodeURI(s).replace(/#/g, '%23');
  }

  function setState(st) {
    if (!st) return;
    state = st;
    if (st.source && st.source !== W.source) { W.source = st.source; save(); }
    var img = document.getElementById('wallImg');
    if (img) {
      var url = toUrl(st.file);
      if (url) {
        if (img.getAttribute('src') !== url) {
          img.onload = function () { sampleWall(); scheduleTitle(); };
          img.src = url;
        } else {
          sampleWall();
          scheduleTitle();
        }
      } else {
        img.removeAttribute('src');
        wallRGB = null;
        scheduleTitle();
      }
    }
    apply();
    render();
  }

  function refresh() {
    if (!host) return;
    host.state().then(setState).catch(function () {});
  }

  // ── 面板 ──
  var GROUPS = [
    { g: '纸面', items: [
      { k: 'wash', n: '纸面浓度', min: 0, max: 0.95, step: 0.01, f: 'pct' },
      { k: 'sideBlur', n: '边栏模糊', min: 0, max: 40, step: 1, f: 'px' },
      { k: 'btnA', n: '按钮底浓度', min: 0, max: 1, step: 0.01, f: 'pct' },
      { k: 'darken', n: '壁纸暗化', min: 0, max: 0.6, step: 0.01, f: 'pct' },
    ] },
    { g: '画面', items: [
      { k: 'wallBlur', n: '壁纸模糊', min: 0, max: 40, step: 1, f: 'px' },
      { k: 'brightness', n: '亮度', min: 20, max: 180, step: 1, f: 'pct' },
      { k: 'contrast', n: '对比度', min: 20, max: 200, step: 1, f: 'pct' },
      { k: 'wpSat', n: '饱和度', min: 0, max: 220, step: 1, f: 'pct' },
      { k: 'wpOpacity', n: '壁纸透明', min: 10, max: 100, step: 1, f: 'pct' },
      { k: 'posX', n: '水平位置', min: 0, max: 100, step: 1, f: 'pct' },
      { k: 'posY', n: '垂直位置', min: 0, max: 100, step: 1, f: 'pct' },
      { k: 'wpScale', n: '缩放', min: 40, max: 260, step: 1, f: 'pct' },
      { k: 'fit', n: '适配', seg: [['cover', '覆盖'], ['fill', '拉伸'], ['contain', '完整']] },
      { k: 'flip', n: '水平翻转', bool: true },
    ] },
  ];

  function fmt(k, v) {
    var it = null;
    for (var i = 0; i < GROUPS.length; i++) {
      for (var j = 0; j < GROUPS[i].items.length; j++) {
        if (GROUPS[i].items[j].k === k) it = GROUPS[i].items[j];
      }
    }
    if (!it) return String(v);
    if (it.f === 'px') return Math.round(v) + 'px';
    if (it.f === 'pct') return Math.round(it.max <= 1 ? v * 100 : v) + '%';
    return String(v);
  }

  function seg(opts, cur, onPick) {
    var wrap = document.createElement('div');
    wrap.className = 'wp-seg';
    opts.forEach(function (o) {
      var b = document.createElement('button');
      b.textContent = o[1];
      if (String(cur) === String(o[0])) b.className = 'on';
      b.addEventListener('click', function () { onPick(o[0]); });
      wrap.appendChild(b);
    });
    return wrap;
  }

  function render() {
    if (!elBody) return;
    elBody.innerHTML = '';

    // 总开关
    var onRow = document.createElement('div');
    onRow.className = 'wp-row';
    var onLab = document.createElement('span');
    onLab.textContent = '启用壁纸';
    onRow.appendChild(onLab);
    onRow.appendChild(seg([['1', '开'], ['0', '关']], W.on ? '1' : '0', function (v) {
      W.on = v === '1';
      apply(); save();
      if (W.on) refresh();
      render();
    }));
    elBody.appendChild(onRow);

    GROUPS.forEach(function (grp) {
      var h = document.createElement('div');
      h.className = 'wp-group';
      h.textContent = grp.g;
      elBody.appendChild(h);
      grp.items.forEach(function (it) {
        var row = document.createElement('div');
        row.className = 'wp-row';
        var lab = document.createElement('span');
        lab.textContent = it.n;
        row.appendChild(lab);
        if (it.seg) {
          row.appendChild(seg(it.seg, W[it.k], function (v) {
            W[it.k] = v; apply(); save(); render();
          }));
        } else if (it.bool) {
          row.appendChild(seg([['1', '开'], ['0', '关']], W[it.k] ? '1' : '0', function (v) {
            W[it.k] = v === '1'; apply(); save(); render();
          }));
        } else {
          var r = document.createElement('input');
          r.type = 'range';
          r.min = it.min; r.max = it.max; r.step = it.step;
          r.value = W[it.k];
          var out = document.createElement('em');
          out.textContent = fmt(it.k, W[it.k]);
          r.addEventListener('input', function () {
            W[it.k] = Number(r.value);
            out.textContent = fmt(it.k, Number(r.value));
            apply(); save();
          });
          row.appendChild(r);
          row.appendChild(out);
        }
        elBody.appendChild(row);
      });
    });

    if (!host) {
      var note0 = document.createElement('div');
      note0.className = 'wp-note';
      note0.textContent = '手机端不显示壁纸，参数只在电脑上生效。';
      elBody.appendChild(note0);
      return;
    }

    // 壁纸来源
    var sh = document.createElement('div');
    sh.className = 'wp-group';
    sh.textContent = '壁纸';
    elBody.appendChild(sh);

    var srcRow = document.createElement('div');
    srcRow.className = 'wp-row';
    var srcLab = document.createElement('span');
    srcLab.textContent = '来源';
    srcRow.appendChild(srcLab);
    srcRow.appendChild(seg([['dsh', 'DSH'], ['desktop', '桌面'], ['library', '库']], W.source, function (v) {
      W.source = v;
      apply(); save();
      if (host) host.source(v).then(setState).catch(function () {});
      render();
    }));
    elBody.appendChild(srcRow);

    var acts = document.createElement('div');
    acts.className = 'wp-acts';
    [['上一张', { delta: -1 }], ['随机', { random: true }], ['下一张', { delta: 1 }]].forEach(function (a) {
      var b = document.createElement('button');
      b.textContent = a[0];
      b.addEventListener('click', function () {
        if (W.source !== 'library') {
          W.source = 'library';
          if (host) host.source('library').then(setState).catch(function () {});
        }
        if (host) host.nav(a[1]).then(setState).catch(function () {});
      });
      acts.appendChild(b);
    });
    elBody.appendChild(acts);

    var note = document.createElement('div');
    note.className = 'wp-note';
    if (state) {
      var total = state.total || 0;
      var name = state.file ? String(state.file).split(/[\\/]/).pop() : '（没找到图）';
      note.textContent = '库 共 ' + total + ' 张 · ' + name;
    } else {
      note.textContent = '正在读取壁纸…';
    }
    elBody.appendChild(note);
  }

  function open(force) {
    if (!elPanel) return;
    var show = force === undefined ? !elPanel.classList.contains('show') : !!force;
    elPanel.classList.toggle('show', show);
    if (show) { render(); refresh(); }
  }

  // ── 启动 ──
  function init() {
    load();
    apply();
    elBody = document.getElementById('wpBody');
    elPanel = document.getElementById('wpPanel');

    var btn = document.getElementById('btnWall');
    if (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        open();
      });
    }
    var close = document.getElementById('wpClose');
    if (close) close.addEventListener('click', function () { open(false); });

    document.addEventListener('click', function (e) {
      if (!elPanel || !elPanel.classList.contains('show')) return;
      // 面板里的按钮点完会立刻重建 DOM，target 可能已经不在树上了，别当成点了外面
      if (!e.target || !e.target.isConnected) return;
      if (elPanel.contains(e.target)) return;
      if (e.target.closest && e.target.closest('#btnWall')) return;
      open(false);
    });
    // 面板内部的点击自己消化掉，不往 document 冒泡
    if (elPanel) {
      elPanel.addEventListener('click', function (e) { e.stopPropagation(); });
    }

    // Ctrl+Shift+B 快速开关
    document.addEventListener('keydown', function (e) {
      if (e.ctrlKey && e.shiftKey && (e.key === 'B' || e.key === 'b')) {
        e.preventDefault();
        W.on = !W.on;
        apply(); save();
        if (W.on) refresh(); else render();
        render();
      }
    });

    if (host) {
      host.onChange(setState);
      if (W.on) refresh();
    }
    // 换深浅色时 --card / --ink 会变，右上角那块近似色得跟着重算
    try {
      var mo = new MutationObserver(function () { scheduleTitle(); });
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-dark'] });
    } catch (e) {}
    render();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
