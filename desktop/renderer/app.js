(function () {
  'use strict';

  var IS_ANDROID = typeof window.Native !== 'undefined' && window.Native !== null;
  var IS_DESKTOP = typeof window.api !== 'undefined' && window.api !== null;

  function $(s, r) { return (r || document).querySelector(s); }
  function haptic(ms) {
    if (!IS_ANDROID || !window.Native || !window.Native.vibrate) return;
    try { window.Native.vibrate(ms || 10); } catch (e) {}
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function uid(p) { return p + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3); }
  var WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  function todayKey(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function dateLabel(key) {
    var p = key.split('-').map(Number);
    var d = new Date(p[0], p[1] - 1, p[2]);
    return p[1] + '月' + p[2] + '日 ' + WEEK[d.getDay()];
  }
  function monthLabel(key) {
    var p = key.split('-');
    return p[0] + '年' + Number(p[1]) + '月';
  }
  function timeLabel(ts) {
    var d = new Date(ts || Date.now());
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  // 文档时间：今天给钟点，今年内给「月/日」，跨年再加年份
  function stampLabel(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    var now = new Date();
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) {
      return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    }
    var md = pad2(d.getMonth() + 1) + '/' + pad2(d.getDate());
    if (d.getFullYear() === now.getFullYear()) return md;
    return d.getFullYear() + '/' + md;
  }

  var S = {
    docs: [],
    curId: null,
    zoom: [],          // 聚焦路径（节点 id）
    query: '',
    docsQuery: '',     // 顶栏「文档」弹窗内的搜索词
    showAllDocs: false,
    index: new Map(),  // nodeId -> {n, depth, arr, parent}
    info: null,
    syncState: 'idle', // idle | on | sync | bad
    syncText: '本机',
    server: null,      // android: {ip, port}
    discovery: null,   // android: 发现的电脑列表
    lastEdit: 0,
    aiViewMode: {},    // docId -> 'sum' | 'orig'
    aiNodeFlip: {},    // nodeId -> boolean（单条临时翻转原文/整理）
    aiBusy: false,
    aiBanner: null,    // { dailyId, matched, unmatched, groups: [{docId, title, count}] }
    aiLastAllDoneAt: 0
  };
  var lastTa = null;   // 手机上点缩进按钮时，记住最后编辑的那条

  /* ================= 外观设置 ================= */

  var CFG_KEY = 'gang.settings';

  // 四套浅色配色。黑夜模式是一个单独的「模式」，不再混在配色里
  var LIGHT_THEMES = [
    { id: 'paper', name: '纸白', bg: '#efece4', side: '#f6f3ec', card: '#fffdf8', fg: '#2b2722', dot: '#4a7c59' },
    { id: 'stone', name: '石墨', bg: '#f2f2f4', side: '#f8f8fa', card: '#ffffff', fg: '#1d1d20', dot: '#3a3a42' },
    { id: 'blue',  name: '雾蓝', bg: '#eef1f7', side: '#f5f8fc', card: '#ffffff', fg: '#1b2333', dot: '#3d6fd0' },
    { id: 'sand',  name: '暖沙', bg: '#f6ede1', side: '#faf4ea', card: '#fffcf6', fg: '#332b21', dot: '#a85f2c' }
  ];

  var NIGHT = { id: 'night', name: '夜', bg: '#141418', side: '#191920', card: '#1e1e25', fg: '#e7e7ec', dot: '#7ea8f0' };

  var FONTS = [
    { id: 'system', name: '系统', css: '"Segoe UI Variable Text","Segoe UI",-apple-system,"PingFang SC","Microsoft YaHei UI","Microsoft YaHei",system-ui,sans-serif' },
    { id: 'hei',    name: '黑体', css: '"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Heiti SC",sans-serif' },
    { id: 'song',   name: '宋体', css: '"Songti SC","SimSun","Source Han Serif SC","Noto Serif SC",serif' },
    { id: 'kai',    name: '楷体', css: '"KaiTi","STKaiti","Kaiti SC","楷体",serif' }
  ];

  // dark: auto 跟随系统 / on 始终深色 / off 始终浅色；side: open / closed
  var CFG = { theme: 'paper', dark: 'auto', side: 'open', fs: 15.5, lh: 1.66, font: 'system' };
  var NATIVE_DARK = null;   // 安卓原生报告的「当前是不是深色」
  var lastThemeId = null;   // 上一次真正应用的主题，用来判断这次要不要临时关过渡
  var themeSeq = 0;

  function findById(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function readCFG() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(CFG_KEY) || 'null'); } catch (e) { raw = null; }
    if (!raw) return;
    // 老版本里「夜」是一套配色，迁成「始终深色」
    if (raw.theme === 'night') CFG.dark = 'on';
    else if (findById(LIGHT_THEMES, raw.theme)) CFG.theme = raw.theme;
    if (raw.dark === 'auto' || raw.dark === 'on' || raw.dark === 'off') CFG.dark = raw.dark;
    if (raw.side === 'closed') CFG.side = 'closed';
    if (findById(FONTS, raw.font)) CFG.font = raw.font;
    var fs = Number(raw.fs);
    if (fs >= 12 && fs <= 28) CFG.fs = fs;
    var lh = Number(raw.lh);
    if (lh >= 1.2 && lh <= 2.4) CFG.lh = lh;
  }

  function saveCFG() {
    try { localStorage.setItem(CFG_KEY, JSON.stringify(CFG)); } catch (e) {}
  }

  function systemDark() {
    if (NATIVE_DARK !== null) return NATIVE_DARK;
    try { return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); } catch (e) { return false; }
  }

  function isDark() {
    return CFG.dark === 'on' || (CFG.dark === 'auto' && systemDark());
  }

  function applyCFG() {
    var h = document.documentElement;
    var dark = isDark();
    var t = dark ? NIGHT : (findById(LIGHT_THEMES, CFG.theme) || LIGHT_THEMES[0]);
    var f = findById(FONTS, CFG.font) || FONTS[0];
    var changed = lastThemeId !== t.id;
    if (changed) h.classList.add('theme-switching');
    lastThemeId = t.id;
    h.setAttribute('data-theme', t.id);
    h.setAttribute('data-dark', dark ? '1' : '0');
    h.style.setProperty('--fs', CFG.fs + 'px');
    h.style.setProperty('--lh', String(CFG.lh));
    h.style.setProperty('--font-body', f.css);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t.bg);
    var btn = $('#btnNight');
    if (btn) btn.title = dark ? '关掉黑夜模式' : '开启黑夜模式';
    if (changed) {
      if (IS_DESKTOP && window.api && window.api.setTheme) {
        try { window.api.setTheme({ bg: t.bg, side: t.side, card: t.card, fg: t.fg, dark: dark }); } catch (e) {}
      }
      if (IS_ANDROID && window.Native && window.Native.setTheme) {
        try { window.Native.setTheme(t.card || t.bg, dark, CFG.dark); } catch (e) {}
      }
    }
    if (changed) {
      var seq = ++themeSeq;
      // 等这一屏画完再把过渡还回去，切换过程就不会有快慢差
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          if (seq === themeSeq) h.classList.remove('theme-switching');
        });
      });
    }
    applySidebar();
  }

  function setDark(mode) {
    CFG.dark = mode;
    saveCFG();
    applyCFG();
    if (sheetKind === 'settings') renderSheet();
  }

  function applySidebar() {
    var app = document.getElementById('app');
    if (app) app.classList.toggle('side-hidden', CFG.side === 'closed');
    var b = document.getElementById('btnSidebar');
    if (b) b.title = CFG.side === 'closed' ? '展开边栏' : '收起边栏';
  }

  function toggleSidebar() {
    CFG.side = CFG.side === 'closed' ? 'open' : 'closed';
    saveCFG();
    applySidebar();
  }

  function toggleDark() {
    var next = !isDark();
    setDark(next ? 'on' : 'off');
    haptic(10);
    toast(next ? '黑夜模式开了' : '回到浅色');
  }

  // 系统深浅切换时，只有「跟随系统」才自动跟
  function watchSystem() {
    try {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      var onChange = function () {
        if (CFG.dark !== 'auto') return;
        applyCFG();
        if (sheetKind === 'settings') renderSheet();
      };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    } catch (e) {}
  }

  // 安卓原生在系统深浅变化时把结果递进来（WebView 的 matchMedia 不一定跟着刷）
  window.__gangSystemChanged = function (dark) {
    NATIVE_DARK = !!dark;
    if (CFG.dark === 'auto') {
      applyCFG();
      if (sheetKind === 'settings') renderSheet();
    }
  };

  /* ================= 富文本工具 ================= */

  var ALLOWED_TAGS = { B: 1, STRONG: 1, I: 1, EM: 1, U: 1, S: 1, STRIKE: 1, DEL: 1 };

  function escapeHTML(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function unwrapNode(el) {
    var p = el.parentNode;
    if (!p) return;
    while (el.firstChild) p.insertBefore(el.firstChild, el);
    p.removeChild(el);
  }

  // 只留下 b/strong/i/em/u/s，别的标签拆壳；块级换行压成空格（一条就是一行）
  function cleanHTML(html) {
    var box = document.createElement('div');
    box.innerHTML = String(html == null ? '' : html);

    var blocks = box.querySelectorAll('br,div,p,li,h1,h2,h3,h4,h5,h6,blockquote,pre');
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      if (!b.parentNode) continue;
      b.parentNode.replaceChild(document.createTextNode(' '), b);
    }

    for (var guard = 0; guard < 12; guard++) {
      var nodes = Array.prototype.slice.call(box.querySelectorAll('*'));
      var changed = false;
      for (var j = 0; j < nodes.length; j++) {
        var e = nodes[j];
        if (!e.parentNode) continue;
        var tag = e.tagName;
        if (tag === 'IMG') {
          var iid = e.getAttribute('data-i') || '';
          if (!iid) { e.parentNode.removeChild(e); changed = true; continue; }
          var attrs = Array.prototype.slice.call(e.attributes);
          if (!(attrs.length === 1 && attrs[0].name === 'data-i')) {
            attrs.forEach(function (a) { e.removeAttribute(a.name); });
            e.setAttribute('data-i', iid);
            changed = true;
          }
          continue;
        }
        if (ALLOWED_TAGS[tag]) {
          if (e.attributes.length) {
            Array.prototype.slice.call(e.attributes).forEach(function (a) { e.removeAttribute(a.name); });
            changed = true;
          }
          continue;
        }
        if (tag === 'SPAN' || tag === 'FONT') {
          var fw = (e.style && e.style.fontWeight) || '';
          if (fw === 'bold' || fw === 'bolder' || Number(fw) >= 600) {
            var nb = document.createElement('b');
            while (e.firstChild) nb.appendChild(e.firstChild);
            e.parentNode.replaceChild(nb, e);
          } else {
            unwrapNode(e);
          }
        } else {
          unwrapNode(e);
        }
        changed = true;
      }
      if (!changed) break;
    }

    var out = box.innerHTML.replace(/&nbsp;/g, ' ');
    return out;
  }

  function isPlainHTML(html) {
    return !/<(b|strong|i|em|u|s|strike|del|img)\b/i.test(String(html || ''));
  }

  function nodeHTML(n) {
    if (n.html) return cleanHTML(n.html);
    return escapeHTML(n.text || '');
  }

  function nodeHasAiOrig(n) {
    return !!(n && typeof n.aiOrig === 'string' && n.aiOrig.length > 0);
  }

  function docHasAiNodes(doc) {
    if (!doc || !Array.isArray(doc.nodes)) return false;
    var found = false;
    (function walk(arr) {
      if (found || !arr) return;
      for (var i = 0; i < arr.length; i++) {
        if (nodeHasAiOrig(arr[i])) { found = true; return; }
        walk(arr[i].children);
      }
    })(doc.nodes);
    return found;
  }

  function docViewMode(doc) {
    return (doc && S.aiViewMode[doc.id] === 'orig') ? 'orig' : 'sum';
  }

  function isShowingOrig(n, doc) {
    if (!nodeHasAiOrig(n)) return false;
    var d = doc || cur();
    if (!d || !d.journal) return false;
    var baseOrig = docViewMode(d) === 'orig';
    return S.aiNodeFlip[n.id] ? !baseOrig : baseOrig;
  }

  function displayNodeHTML(n, doc) {
    if (isShowingOrig(n, doc)) {
      if (n.aiOrigHtml && String(n.aiOrig || '').indexOf('\n') < 0) return cleanHTML(n.aiOrigHtml);
      return escapeHTML(n.aiOrig || '');
    }
    return nodeHTML(n);
  }

  // 把 DOM 上的内容写回节点数据
  function syncFromEl(n, el) {
    var html = cleanHTML(el.innerHTML);
    var text = String(el.textContent || '').replace(/\u00a0/g, ' ');
    var hasImg = /<img\b/i.test(html);
    if (isShowingOrig(n, cur())) {
      n.aiOrig = text;
      if (!html || (!text && !hasImg) || (isPlainHTML(html) && !hasImg)) {
        if (n.aiOrigHtml) delete n.aiOrigHtml;
      } else {
        n.aiOrigHtml = html;
      }
      return;
    }
    n.text = text;
    if (nodeHasAiOrig(n)) n.aiSum = text;
    if (!html || (!text && !hasImg) || (isPlainHTML(html) && !hasImg)) {
      if (n.html) delete n.html;
    } else {
      n.html = html;
    }
  }

  function updateEmpty(el) {
    var empty = String(el.textContent || '').replace(/\u00a0/g, '').length === 0 && !el.querySelector('img[data-i]');
    if (empty !== el.classList.contains('is-empty')) el.classList.toggle('is-empty', empty);
  }

  // 光标在纯文本里的偏移
  function caretRange(el) {
    var sel = window.getSelection();
    var len = String(el.textContent || '').length;
    if (!sel || !sel.rangeCount) return { start: len, end: len };
    var r = sel.getRangeAt(0);
    if (!el.contains(r.startContainer) || !el.contains(r.endContainer)) {
      var tail = caretOffset(el);
      return { start: tail, end: tail };
    }
    function off(node, offset) {
      var pre = document.createRange();
      pre.selectNodeContents(el);
      try { pre.setEnd(node, offset); } catch (e) { return len; }
      return pre.toString().length;
    }
    return { start: off(r.startContainer, r.startOffset), end: off(r.endContainer, r.endOffset) };
  }

  function caretOffset(el) {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return 0;
    var r = sel.getRangeAt(0);
    if (!el.contains(r.endContainer)) return String(el.textContent || '').length;
    var pre = document.createRange();
    pre.selectNodeContents(el);
    try { pre.setEnd(r.endContainer, r.endOffset); } catch (e) { return 0; }
    return pre.toString().length;
  }

  function setCaretOffset(el, off) {
    el.focus({ preventScroll: true });
    var sel = window.getSelection();
    var range = document.createRange();
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    var acc = 0, node, placed = false;
    while ((node = walker.nextNode())) {
      var len = node.nodeValue.length;
      if (acc + len >= off) {
        range.setStart(node, Math.max(0, off - acc));
        placed = true;
        break;
      }
      acc += len;
    }
    if (!placed) {
      range.selectNodeContents(el);
      range.collapse(false);
    } else {
      range.collapse(true);
    }
    sel.removeAllRanges();
    sel.addRange(range);
  }

  /* ================= 数据 ================= */

  function newNode(text) {
    var now = Date.now();
    var str = text || '';
    var n = { id: uid('n'), text: str, children: [], collapsed: false, t: now };
    if (String(str).trim()) n.ct = now;
    return n;
  }
  function makeDoc(opts) {
    opts = opts || {};
    var d = {
      id: opts.daily ? 'daily-' + opts.daily : uid(opts.journal ? 'j' : 'd'),
      title: opts.title || '',
      daily: opts.daily || null,
      nodes: [newNode(opts.first || '')],
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    // 「日记本」是普通文档的一种标记：自己起名、自己排序，跟每日文档互不相干
    if (opts.journal) d.journal = true;
    if (opts.daily) {
      for (var i = 0; i < S.docs.length; i++) {
        if (S.docs[i].id === d.id) {
          // 删过的当天文档，再打开就复活，别留个墓碑
          if (S.docs[i].deleted) delete S.docs[i].deleted;
          return S.docs[i];
        }
      }
    }
    S.docs.push(d);
    return d;
  }

  function hasText(arr) {
    for (var i = 0; i < (arr || []).length; i++) {
      if (arr[i].text && arr[i].text.trim()) return true;
    }
    return false;
  }

  // 旧版把图片挂在节点上（n.imgs）；新版改成文本里行内的 <img data-i>，读进来时顺手搬过去
  function migrateImgs() {
    S.docs.forEach(function (doc) {
      if (!Array.isArray(doc.nodes)) return;
      var touched = false;
      (function walk(arr) {
        (arr || []).forEach(function (n) {
          if (n.imgs && n.imgs.length) {
            doc.imgs = doc.imgs || {};
            var add = '';
            n.imgs.forEach(function (src) {
              var id = imgIdFor();
              doc.imgs[id] = src;
              add += '<img data-i="' + id + '" alt="">';
            });
            n.html = (n.html ? cleanHTML(n.html) : escapeHTML(n.text || '')) + add;
            delete n.imgs;
            delete n.imgT;
            n.t = Date.now();
            touched = true;
          }
          walk(n.children);
        });
      })(doc.nodes);
      if (touched) doc.updatedAt = Date.now();
    });
  }

  // 每日文档的 id 由日期决定；同一天只留一篇
  function normalizeDocs(touchReordered) {
    var byId = new Map();
    S.docs.forEach(function (d) {
      if (d.daily) d.id = 'daily-' + d.daily;
      var old = byId.get(d.id);
      if (!old || (d.updatedAt || 0) > (old.updatedAt || 0)) byId.set(d.id, d);
    });
    var byDay = new Map();
    var out = [];
    byId.forEach(function (d) {
      if (!d.daily) { out.push(d); return; }
      var old = byDay.get(d.daily);
      if (!old) { byDay.set(d.daily, d); out.push(d); return; }
      var keep = (d.updatedAt || 0) > (old.updatedAt || 0) ? d : old;
      var other = keep === d ? old : d;
      if (!hasText(keep.nodes) && hasText(other.nodes)) keep.nodes = other.nodes;
      out[out.indexOf(old)] = keep;
      byDay.set(d.daily, keep);
    });
    S.docs = out;
    var reordered = false;
    S.docs.forEach(function (d) {
      if (d && d.journal && sortJournalNodes(d)) {
        if (touchReordered) d.updatedAt = Date.now();
        reordered = true;
      }
    });
    return reordered;
  }
  function cur() {
    for (var i = 0; i < S.docs.length; i++) if (S.docs[i].id === S.curId) return S.docs[i];
    return null;
  }
  function touch(doc) {
    if (doc) doc.updatedAt = Date.now();
    S.lastEdit = Date.now();
  }
  function nodeById(doc, id) {
    var hit = null;
    (function walk(arr) {
      if (!arr) return;
      for (var i = 0; i < arr.length; i++) {
        if (arr[i].id === id) { hit = arr[i]; return; }
        walk(arr[i].children);
        if (hit) return;
      }
    })(doc.nodes);
    return hit;
  }
  function countNodes(arr) {
    var n = 0;
    (function walk(a) {
      if (!a) return;
      for (var i = 0; i < a.length; i++) { n++; walk(a[i].children); }
    })(arr);
    return n;
  }

  function dailyDoc(key) {
    for (var i = 0; i < S.docs.length; i++) {
      if (S.docs[i].daily === key && !S.docs[i].deleted) return S.docs[i];
    }
    var d = makeDoc({ daily: key, title: dateLabel(key) });
    save(true);
    return d;
  }

  // 日记分组用的「日子」：日记本看它自己最后改动的日子，每日文档看自己的日期
  function diaryDateKey(d) {
    if (d && d.journal) return todayKey(new Date(d.updatedAt || d.createdAt || Date.now()));
    if (d && d.daily) return d.daily;
    return todayKey(new Date((d && (d.updatedAt || d.createdAt)) || Date.now()));
  }

  // 一条里到底有没有东西（有字，或者有图）
  function nodeHasContent(n) {
    return !!(n && (String(n.text || '').trim() || (n.html && /<img\b/i.test(n.html))));
  }

  // 这一条第一次写下内容的日子；空行不算，不参与日期标注
  function nodeDateKey(n) {
    if (!nodeHasContent(n)) return '';
    if (n.aiSrcDate && /^\d{4}-\d{2}-\d{2}$/.test(n.aiSrcDate)) return n.aiSrcDate;
    var ts = n.ct || n.t;
    if (!ts) return '';
    return todayKey(new Date(ts));
  }

  // 一旦某条写过内容，就永久锁定它所属的那一天；之后哪怕隔天改字、清空重写、加粗或缩进，都归在原来的日期档
  function lockNodeCt(n, wasEmpty, now) {
    if (!n || n.ct) return;
    if (!nodeHasContent(n)) return;
    n.ct = wasEmpty ? (now || Date.now()) : (n.t || now || Date.now());
  }

  // 左边那条短日期：今年只给「月/日」，跨年再补上两位年份
  function shortDateLabel(key) {
    var p = String(key || '').split('-').map(Number);
    if (p.length < 3 || !p[0] || !p[1] || !p[2]) return String(key || '');
    var m = pad2(p[1]);
    var day = pad2(p[2]);
    if (p[0] === new Date().getFullYear()) return m + '/' + day;
    return String(p[0]).slice(-2) + '/' + m + '/' + day;
  }

  // 一棵节点所属的日期：先看自己，空行但有下级时顺着下级找最新日期
  function subtreeDateKey(n) {
    if (!n) return '';
    var dk = nodeDateKey(n);
    if (dk) return dk;
    var kids = n.children || [];
    var best = '';
    for (var i = 0; i < kids.length; i++) {
      var k = subtreeDateKey(kids[i]);
      if (k && (!best || k > best)) best = k;
    }
    return best;
  }

  // 同一层级按日期倒序排：新日期在上、旧日期在下；同一天内部保持原顺序，顶部的空行留在最上面
  function sortSiblingListByDate(arr) {
    if (!Array.isArray(arr) || !arr.length) return false;
    var changed = false;
    for (var c = 0; c < arr.length; c++) {
      var item = arr[c];
      if (item && Array.isArray(item.children) && item.children.length) {
        if (sortSiblingListByDate(item.children)) changed = true;
      }
    }
    if (arr.length <= 1) return changed;
    var leadingEmpty = [];
    var dayOrder = [];
    var byDay = new Map();
    var lastDay = '';
    for (var i = 0; i < arr.length; i++) {
      var n = arr[i];
      var dk = subtreeDateKey(n);
      if (!dk) {
        if (!lastDay) {
          leadingEmpty.push(n);
        } else {
          byDay.get(lastDay).push(n);
        }
        continue;
      }
      if (!byDay.has(dk)) {
        byDay.set(dk, []);
        dayOrder.push(dk);
      }
      byDay.get(dk).push(n);
      lastDay = dk;
    }
    if (dayOrder.length <= 1) return changed;
    dayOrder.sort(function (a, b) { return a < b ? 1 : (a > b ? -1 : 0); });
    var next = leadingEmpty.slice();
    for (var j = 0; j < dayOrder.length; j++) {
      var list = byDay.get(dayOrder[j]);
      for (var k = 0; k < list.length; k++) next.push(list[k]);
    }
    var listChanged = false;
    for (var m = 0; m < next.length; m++) {
      if (next[m] !== arr[m]) { listChanged = true; break; }
    }
    if (listChanged) {
      for (var p = 0; p < next.length; p++) arr[p] = next[p];
      changed = true;
    }
    return changed;
  }

  // 日记本逐层按日期倒序排：每个同级列表都保持新日期在上、旧日期在下
  function sortJournalNodes(doc) {
    if (!doc || !doc.journal || !Array.isArray(doc.nodes) || !doc.nodes.length) return false;
    return sortSiblingListByDate(doc.nodes);
  }

  // 打开日记本时：确保每一层级都是新日期在上；如果最上面是旧日期，自动在旧日期上面准备一行新的空行，方便直接接着记
  function prepareJournalForEdit(doc) {
    if (!doc.nodes.length) doc.nodes.push(newNode());
    if (sortJournalNodes(doc)) {
      touch(doc);
      save();
      scheduleSync();
    }
    var today = todayKey();
    var first = doc.nodes[0];
    if (!nodeHasContent(first) && !(first.children && first.children.length)) {
      if (first.ct && todayKey(new Date(first.ct)) !== today) delete first.ct;
      return { id: first.id, caret: 0 };
    }
    var firstDay = subtreeDateKey(first);
    if (firstDay && firstDay < today) {
      var fresh = newNode();
      doc.nodes.unshift(fresh);
      return { id: fresh.id, caret: 0 };
    }
    var lastNode = first;
    for (var i = 0; i < doc.nodes.length; i++) {
      var dk = subtreeDateKey(doc.nodes[i]);
      if (dk && dk !== firstDay) break;
      lastNode = doc.nodes[i];
    }
    var target = lastNode;
    while (target && !target.collapsed && target.children && target.children.length) {
      target = target.children[target.children.length - 1];
    }
    return { id: target.id, caret: String(target.text || '').length };
  }

  /* ================= 持久化 ================= */

  var saveTimer = null;
  var lastPreview = null;

  function pushPreview() {
    if (!IS_ANDROID) return;
    var today = todayKey();
    var d = null;
    for (var i = 0; i < S.docs.length; i++) if (S.docs[i].daily === today && !S.docs[i].deleted) d = S.docs[i];
    if (!d) return;
    var t = '';
    for (var j = 0; j < d.nodes.length; j++) {
      if (d.nodes[j].text) { t = d.nodes[j].text; break; }
    }
    if (t === lastPreview) return;
    lastPreview = t;
    try { window.Native.setPreview(t); } catch (e) {}
  }

  function save(now) {
    clearTimeout(saveTimer);
    var write = function () {
      var json = JSON.stringify(S.docs);
      try {
        if (IS_DESKTOP) window.api.save(S.docs);
        else if (IS_ANDROID) { window.Native.saveDocs(json); pushPreview(); }
        else localStorage.setItem('gang.docs', json);
      } catch (e) { /* 忽略 */ }
    };
    if (now) write(); else saveTimer = setTimeout(write, 320);
  }

  function loadAll(cb) {
    function done(raw) {
      if (Array.isArray(raw)) S.docs = raw;
      else if (raw && Array.isArray(raw.docs)) S.docs = raw.docs;
      else S.docs = [];
      S.docs = S.docs.filter(function (d) { return d && d.id && d.nodes; });
      var reordered = normalizeDocs(true);
      migrateImgs();
      if (reordered) save(true);
      cb();
    }
    if (IS_DESKTOP) {
      window.api.load().then(done).catch(function () { done([]); });
    } else if (IS_ANDROID) {
      var raw = null;
      try { raw = JSON.parse(window.Native.loadDocs() || '[]'); } catch (e) { raw = []; }
      done(raw);
    } else {
      var v = null;
      try { v = JSON.parse(localStorage.getItem('gang.docs') || 'null'); } catch (e) {}
      done(v);
    }
  }

  /* ================= 侧栏 ================= */

  function matches(doc, qStr) {
    var raw = qStr != null ? qStr : S.query;
    if (!raw) return true;
    var q = String(raw).toLowerCase();
    if ((doc.title || '').toLowerCase().indexOf(q) >= 0) return true;
    if ((doc.desc || '').toLowerCase().indexOf(q) >= 0) return true;
    var hit = false;
    (function walk(arr) {
      if (hit || !arr) return;
      for (var i = 0; i < arr.length; i++) {
        if ((arr[i].text || '').toLowerCase().indexOf(q) >= 0) { hit = true; return; }
        if ((arr[i].aiOrig || '').toLowerCase().indexOf(q) >= 0) { hit = true; return; }
        walk(arr[i].children);
      }
    })(doc.nodes);
    return hit;
  }

  function normalDocsList() {
    return S.docs.filter(function (d) { return !d.deleted && !d.daily && !d.journal; })
      .sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
  }

  function renderList() {
    var dailySec = $('#dailySec');
    var dailyBox = $('#dailyBlock');
    if (!dailyBox) return;
    dailyBox.innerHTML = '';

    var alive = S.docs.filter(function (d) { return !d.deleted; });
    var diary = alive.filter(function (d) { return !!d.daily || !!d.journal; })
      .sort(function (a, b) {
        var ka = diaryDateKey(a), kb = diaryDateKey(b);
        if (ka !== kb) return ka < kb ? 1 : -1;
        return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
      });

    var docsBtn = $('#btnDocs');
    if (docsBtn) {
      var cDoc = cur();
      docsBtn.classList.toggle('on', !!(cDoc && !cDoc.daily && !cDoc.journal));
    }

    if (dailySec) dailySec.classList.remove('hide');
    dailyBox.classList.remove('hide');

    if (S.query) {
      var hits = diary.filter(function (d) { return matches(d, S.query); });
      if (!hits.length) {
        var e = document.createElement('div');
        e.className = 'empty-tip';
        e.textContent = '没找到相关日记';
        dailyBox.appendChild(e);
      } else {
        hits.forEach(function (d) { dailyBox.appendChild(docRow(d)); });
      }
      return;
    }

    if (!diary.length) {
      var ed = document.createElement('div');
      ed.className = 'empty-tip';
      ed.textContent = '还没有日记';
      dailyBox.appendChild(ed);
      return;
    }

    var lastMonth = '';
    diary.forEach(function (d) {
      var m = monthLabel(diaryDateKey(d));
      if (m !== lastMonth) {
        lastMonth = m;
        dailyBox.appendChild(groupLabel(m));
      }
      dailyBox.appendChild(docRow(d));
    });
  }

  function groupLabel(text) {
    var el = document.createElement('div');
    el.className = 'group-label';
    el.textContent = text;
    return el;
  }

  function docRow(d) {
    var el = document.createElement('div');
    el.className = 'doc' + (d.id === S.curId ? ' active' : '');
    el.dataset.id = d.id;
    el.tabIndex = 0;

    var tag = document.createElement('span');
    tag.className = 'tag' + (d.daily ? ' daily' : '');
    if (d.daily) {
      tag.textContent = String(Number(d.daily.slice(8)) || d.daily.slice(8));
    } else {
      tag.textContent = (d.title || '文').slice(0, 1);
    }

    var txt = document.createElement('span');
    txt.className = 'txt';
    var t = document.createElement('div');
    t.className = 't';
    t.textContent = d.title || '无标题';
    var m = document.createElement('div');
    m.className = 'm';
    m.textContent = (d.folder ? d.folder.split('/').pop() + ' · ' : '')
      + countNodes(d.nodes) + ' 条 · ' + stampLabel(d.updatedAt);
    txt.appendChild(t);
    txt.appendChild(m);

    var more = document.createElement('button');
    more.className = 'more-btn';
    more.type = 'button';
    more.textContent = '⋯';
    more.title = '重命名 / 删除';
    more.addEventListener('click', function (e) {
      e.stopPropagation();
      openDocMenu(d, el, more);
    });

    el.appendChild(tag);
    el.appendChild(txt);
    el.appendChild(more);

    el.addEventListener('click', function () {
      openDoc(d.id);
      closeDrawer();
      if (sheetKind === 'docs') closeSheet();
    });
    el.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      openDocMenu(d, el, more);
    });

    var lp = null;
    el.addEventListener('touchstart', function () {
      if (lp) clearTimeout(lp);
      lp = setTimeout(function () { lp = null; openDocMenu(d, el, more); }, 480);
    }, { passive: true });
    ['touchend', 'touchmove', 'touchcancel'].forEach(function (ev) {
      el.addEventListener(ev, function () {
        if (lp) { clearTimeout(lp); lp = null; }
      }, { passive: true });
    });

    return el;
  }

  /* ================= 文档菜单（重命名 / 删除） ================= */

  var menuConfirmAt = 0;

  function openDocMenu(d, anchor, moreBtn) {
    var menu = $('#docMenu');
    if (!menu) return;
    closeDocMenu();
    menuConfirmAt = 0;

    Array.prototype.slice.call(document.querySelectorAll('.doc.menu-open')).forEach(function (x) {
      x.classList.remove('menu-open');
    });
    if (anchor) anchor.classList.add('menu-open');

    menu.innerHTML = '';

    var bRename = document.createElement('button');
    bRename.textContent = '重命名';
    bRename.addEventListener('click', function () {
      closeDocMenu();
      renameDoc(d.id);
    });

    var bDel = document.createElement('button');
    bDel.className = 'danger';
    bDel.textContent = '删除';
    bDel.addEventListener('click', function () {
      var now = Date.now();
      if (!bDel.classList.contains('confirm') || now - menuConfirmAt > 2800) {
        menuConfirmAt = now;
        bDel.classList.add('confirm');
        bDel.textContent = '确定要删？再点一次';
        return;
      }
      closeDocMenu();
      deleteDoc(d.id);
    });

    menu.appendChild(bRename);
    menu.appendChild(bDel);

    var r = (moreBtn || anchor).getBoundingClientRect();
    menu.classList.add('show');
    var mw = menu.offsetWidth;
    var mh = menu.offsetHeight;
    var left = r.left - mw + 10;
    if (left < 8) left = 8;
    if (left + mw > window.innerWidth - 8) left = window.innerWidth - mw - 8;
    var top = r.bottom + 4;
    if (top + mh > window.innerHeight - 8) top = r.top - mh - 4;
    menu.style.left = Math.round(left) + 'px';
    menu.style.top = Math.round(Math.max(8, top)) + 'px';
  }

  function closeDocMenu() {
    var menu = $('#docMenu');
    if (menu) {
      menu.classList.remove('show');
      menu.innerHTML = '';
    }
    menuConfirmAt = 0;
    Array.prototype.slice.call(document.querySelectorAll('.doc.menu-open')).forEach(function (x) {
      x.classList.remove('menu-open');
    });
  }

  function renameDoc(id) {
    if (sheetKind === 'docs') closeSheet();
    if (S.curId !== id) openDoc(id);
    var t = $('#docTitle');
    if (!t) return;
    setTimeout(function () {
      t.focus();
      t.select();
    }, 60);
  }

  function deleteDoc(id) {
    var d = null;
    for (var i = 0; i < S.docs.length; i++) if (S.docs[i].id === id) d = S.docs[i];
    if (!d) return;
    d.deleted = true;
    d.updatedAt = Date.now();
    var wasCur = S.curId === id;
    if (wasCur) {
      S.curId = null;
      S.zoom = [];
    }
    save(true);
    scheduleSync();
    renderList();
    if (sheetKind === 'docs') renderSheet();
    if (wasCur) openDaily();
    toast('已删除「' + (d.title || '无标题') + '」');
  }

  /* ================= 编辑区 ================= */

  function zoomNode(doc) {
    if (!S.zoom.length) return null;
    return nodeById(doc, S.zoom[S.zoom.length - 1]);
  }

  function baseNodes(doc) {
    var z = zoomNode(doc);
    return z ? (z.children || []) : doc.nodes;
  }

  function flatten(arr, depth, parent, out) {
    for (var i = 0; i < arr.length; i++) {
      var n = arr[i];
      out.push({ n: n, depth: depth, arr: arr, parent: parent });
      if (n.children && n.children.length && !n.collapsed) flatten(n.children, depth + 1, n, out);
    }
    return out;
  }

  /* ================= 行内图片 ================= */

  var imgTarget = null;   // 点「插入图片」或粘贴之前，先记住要插到哪一条
  var savedRange = null;  // 最后一次落在某条里的光标位置（选完文件回来靠它插回原处）
  var viewImgId = null;

  function imgIdFor() {
    return 'i' + Math.random().toString(36).slice(2, 7) + Date.now().toString(36).slice(-4);
  }

  function imgSrcOf(id) {
    var doc = cur();
    return (doc && doc.imgs && doc.imgs[id]) || '';
  }

  // 数据里只留 <img data-i="短id">，显示时再把真 src 补上，别让 base64 进文本
  function hydrateImgs(host) {
    if (!host) return;
    var list = host.querySelectorAll('img[data-i]');
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      var src = imgSrcOf(el.getAttribute('data-i'));
      if (src) el.src = src;
      else el.parentNode.removeChild(el);
    }
  }

  function rememberSel() {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    var r = sel.getRangeAt(0);
    var c = r.startContainer;
    var el = c && c.nodeType === 1 ? c : (c ? c.parentElement : null);
    var host = el && el.closest ? el.closest('.ta') : null;
    if (!host) return;
    var row = host.closest('.node');
    if (!row) return;
    savedRange = { nodeId: row.dataset.id, range: r.cloneRange() };
  }

  function openImgView(src, id) {
    var v = $('#imgView');
    if (!v) return;
    viewImgId = id || null;
    $('#imgViewPic').src = src || '';
    v.classList.add('show');
  }

  function closeImgView() {
    var v = $('#imgView');
    if (!v || !v.classList.contains('show')) return;
    v.classList.remove('show');
    $('#imgViewPic').removeAttribute('src');
    viewImgId = null;
    // 关掉大图把光标放回原处：接着按退格就能删图，或者继续打字
    if (savedRange && savedRange.range && document.contains(savedRange.range.startContainer)) {
      var row = document.querySelector('.node[data-id="' + savedRange.nodeId + '"]');
      var ta = row ? row.querySelector('.ta') : null;
      if (ta) {
        try {
          ta.focus({ preventScroll: true });
          var s = window.getSelection();
          s.removeAllRanges();
          s.addRange(savedRange.range);
        } catch (e) {}
      }
    }
  }

  // 大图里点「删除这张图」：只去掉文本里的引用，图还留在 doc.imgs 里，Ctrl+Z 才能撤回
  function deleteViewImg() {
    if (!viewImgId) { closeImgView(); return; }
    var id = viewImgId;
    var els = document.querySelectorAll('.ta img[data-i="' + id + '"]');
    if (els.length) undoBefore();
    for (var i = 0; i < els.length; i++) {
      var nodeEl = els[i].closest('.node');
      if (nodeEl) {
        var r = S.index.get(nodeEl.dataset.id);
        els[i].parentNode.removeChild(els[i]);
        var ta = nodeEl.querySelector('.ta');
        if (r && ta) {
          syncFromEl(r.n, ta);
          r.n.t = Date.now();
          updateEmpty(ta);
        }
      } else {
        els[i].parentNode.removeChild(els[i]);
      }
    }
    if (els.length) markEdit();
    closeImgView();
    toast('图片已删除，Ctrl+Z 可撤回');
  }

  // 光标贴着的图片（before=true 看左边，false 看右边）
  function imgNearCaret(ta, before) {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    var r = sel.getRangeAt(0);
    if (!r.collapsed || !ta.contains(r.startContainer)) return null;
    var c = r.startContainer;
    var off = r.startOffset;
    var sib = null;
    if (c.nodeType === 3) {
      if (before) {
        if (off !== 0) return null;
        sib = c.previousSibling;
      } else {
        if (off !== c.nodeValue.length) return null;
        sib = c.nextSibling;
      }
    } else {
      sib = before ? c.childNodes[off - 1] : c.childNodes[off];
    }
    if (!sib || sib.nodeName !== 'IMG' || !sib.getAttribute('data-i')) return null;
    return sib;
  }

  function deleteInlineImg(ta, img) {
    var nodeEl = ta.closest('.node');
    if (!nodeEl) return;
    var r = S.index.get(nodeEl.dataset.id);
    if (!r) return;
    undoBefore();
    if (img.parentNode) img.parentNode.removeChild(img);
    lockNodeCt(r.n, false, Date.now());
    syncFromEl(r.n, ta);
    r.n.t = Date.now();
    updateEmpty(ta);
    markEdit();
    var docNow = cur();
    if (docNow && docNow.journal) refreshDateMarks();
    toast('图片已删除，Ctrl+Z 可撤回');
  }

  // 读文件 → 压缩成 dataURL；小图原样放进去，免得白折腾清晰度
  function shrinkImage(file, cb) {
    if (!file || !/^image\//i.test(file.type || '')) { cb(null); return; }
    var fr = new FileReader();
    fr.onload = function () {
      var raw = String(fr.result || '');
      if (file.size <= 160 * 1024) { cb(raw); return; }
      var img = new Image();
      img.onload = function () {
        try {
          var max = 1800;
          var w = img.naturalWidth || img.width;
          var h = img.naturalHeight || img.height;
          if (!w || !h) { cb(raw); return; }
          var k = Math.min(1, max / Math.max(w, h));
          var cw = Math.max(1, Math.round(w * k));
          var ch = Math.max(1, Math.round(h * k));
          var c = document.createElement('canvas');
          c.width = cw; c.height = ch;
          var g = c.getContext('2d');
          g.fillStyle = '#ffffff';
          g.fillRect(0, 0, cw, ch);
          g.drawImage(img, 0, 0, cw, ch);
          var q = 0.9;
          var out = c.toDataURL('image/jpeg', q);
          while (out.length > 1400000 && q > 0.5) {
            q -= 0.1;
            out = c.toDataURL('image/jpeg', q);
          }
          cb(out);
        } catch (e) { cb(raw); }
      };
      img.onerror = function () { cb(null); };
      img.src = raw;
    };
    fr.onerror = function () { cb(null); };
    fr.readAsDataURL(file);
  }

  function currentImgNodeId() {
    var a = document.activeElement;
    if (a && a.classList && a.classList.contains('ta')) {
      var row = a.closest('.node');
      if (row) return row.dataset.id;
    }
    if (lastTa && lastTa.closest) {
      var row2 = lastTa.closest('.node');
      if (row2) return row2.dataset.id;
    }
    var first = document.querySelector('#outline .node');
    return first ? first.dataset.id : null;
  }

  // 把一张图插到当前光标处（行内）
  function insertImage(node, id, src) {
    var doc = cur();
    if (!doc || !node) return false;
    doc.imgs = doc.imgs || {};
    doc.imgs[id] = src;

    var nodeEl = document.querySelector('.node[data-id="' + node.id + '"]');
    var ta = nodeEl ? nodeEl.querySelector('.ta') : null;
    if (!ta) return false;

    ta.focus();
    var sel = window.getSelection();
    var range = null;
    var live = (sel && sel.rangeCount) ? sel.getRangeAt(0) : null;
    if (live && ta.contains(live.startContainer)) range = live;
    else if (savedRange && savedRange.nodeId === node.id && savedRange.range &&
             document.contains(savedRange.range.startContainer) && ta.contains(savedRange.range.startContainer)) {
      range = savedRange.range;
    }
    if (!range) {
      range = document.createRange();
      range.selectNodeContents(ta);
      range.collapse(false);
    }
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand('insertHTML', false, '<img data-i="' + id + '" alt="">');
    var el = ta.querySelector('img[data-i="' + id + '"]');
    if (el) el.src = src;
    syncFromEl(node, ta);
    node.t = Date.now();
    updateEmpty(ta);
    return true;
  }

  function addImages(files) {
    var list = Array.prototype.slice.call(files || []).filter(function (f) {
      return f && /^image\//i.test(f.type || '');
    });
    if (!list.length) { toast('只支持图片文件'); return; }
    var doc = cur();
    if (!doc) return;

    var id = imgTarget || (savedRange && savedRange.nodeId) || currentImgNodeId();
    var node = id ? nodeById(doc, id) : null;
    if (!node) { toast('先在一条里点一下，再插图'); return; }
    if (!document.querySelector('.node[data-id="' + node.id + '"]')) {
      toast('这一条被折叠了，先展开再插图');
      return;
    }

    var results = new Array(list.length);
    var left = list.length;
    list.forEach(function (f, i) {
      shrinkImage(f, function (src) {
        if (src) results[i] = src;
        left--;
        if (left > 0) return;
        var urls = results.filter(function (x) { return !!x; });
        if (!urls.length) { toast('这些图片读不出来'); return; }
        undoBefore();
        var target = nodeById(cur(), node.id) || node;
        var wasEmpty = !nodeHasContent(target);
        var oldT = target.t;
        urls.forEach(function (u) { insertImage(target, imgIdFor(), u); });
        if (!target.ct && nodeHasContent(target)) {
          target.ct = wasEmpty ? Date.now() : (oldT || Date.now());
        }
        markEdit();
        var docNow = cur();
        if (docNow && docNow.journal) refreshDateMarks();
        toast(urls.length > 1 ? '已插入 ' + urls.length + ' 张图' : '图片已插入');
      });
    });
  }

  function rowEl(r) {
    var n = r.n;
    var has = n.children && n.children.length > 0;
    var el = document.createElement('div');
    el.className = 'node' + (has ? ' has-kids' : '') + (n.collapsed ? ' collapsed' : '');
    el.dataset.id = n.id;
    el.style.paddingLeft = (r.depth * 26) + 'px';

    var b = document.createElement('button');
    b.className = 'bullet';
    b.dataset.act = 'fold';
    b.tabIndex = -1;
    var dot = document.createElement('span');
    dot.className = 'dot' + (has ? ' hide-hover' : '');
    b.appendChild(dot);
    if (has) {
      var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'chev');
      svg.setAttribute('width', '9');
      svg.setAttribute('height', '9');
      svg.setAttribute('viewBox', '0 0 10 10');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '1.9');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', 'M3.6 2.2L7 5l-3.4 2.8');
      svg.appendChild(p);
      b.appendChild(svg);
    }

    var d0 = cur();
    var hasOrig = !!(d0 && d0.journal && nodeHasAiOrig(n));
    var showOrig = hasOrig && isShowingOrig(n, d0);
    if (hasOrig) el.classList.add('has-ai');
    if (showOrig) el.classList.add('showing-orig');

    var ta = document.createElement('div');
    ta.className = 'ta';
    ta.contentEditable = 'true';
    ta.spellcheck = false;
    ta.setAttribute('enterkeyhint', 'enter');
    ta.setAttribute('role', 'textbox');
    ta.setAttribute('data-ph', r.depth === 0 ? '写点什么…' : '');
    ta.innerHTML = displayNodeHTML(n, d0);
    hydrateImgs(ta);
    updateEmpty(ta);

    if (d0 && d0.journal) {
      var dm = document.createElement('span');
      dm.className = 'date-mark hide';
      el.appendChild(dm);
    }
    el.appendChild(b);
    if (has && n.collapsed) {
      var c = document.createElement('span');
      c.className = 'count';
      c.textContent = countNodes(n.children);
      el.appendChild(c);
    }
    el.appendChild(ta);
    if (d0 && (d0.daily || d0.journal)) el.appendChild(stampEl(n));
    return el;
  }

  /* 自定义日记本：只在每天第一条非空行的左侧标记日期 */
  function refreshDateMarks() {
    var doc = cur();
    var box = $('#outline');
    if (!box) return;
    var isJ = !!(doc && doc.journal);
    box.classList.toggle('is-journal', isJ);
    if (!isJ) return;
    var rows = box.querySelectorAll('.node');
    var prevDay = '';
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var r = S.index.get(row.dataset.id);
      var n = r ? r.n : null;
      var mark = row.querySelector('.date-mark');
      if (!mark) {
        mark = document.createElement('span');
        mark.className = 'date-mark hide';
        row.insertBefore(mark, row.firstChild);
      }
      var dk = nodeDateKey(n);
      if (dk && dk !== prevDay) {
        var label = shortDateLabel(dk);
        if (mark.textContent !== label) mark.textContent = label;
        mark.classList.remove('hide');
        prevDay = dk;
      } else {
        if (mark.textContent) mark.textContent = '';
        mark.classList.add('hide');
      }
    }
  }

  /* 每日文档里每条最后改过的时间（几时几分），放右边当边注 */
  function stampText(n) {
    if (!n || !n.t) return '';
    if (!String(n.text || '').trim()) return '';
    return timeLabel(n.t);
  }

  function stampEl(n) {
    var s = document.createElement('span');
    s.className = 'stamp';
    var t = stampText(n);
    if (t) s.textContent = t;
    else s.className = 'stamp hide';
    return s;
  }

  function refreshStamp(nodeEl, n) {
    var s = nodeEl ? nodeEl.querySelector('.stamp') : null;
    if (!s) return;
    var t = stampText(n);
    if (s.textContent !== t) s.textContent = t;
    s.classList.toggle('hide', !t);
  }

  // 改完父子关系后，只补这一行的「有没有下级」外观，不重建整篇（手机键盘才不会收）
  function syncRowKids(n) {
    var el = document.querySelector('.node[data-id="' + n.id + '"]');
    if (!el) return;
    var has = !!(n.children && n.children.length);
    el.classList.toggle('has-kids', has);
    el.classList.toggle('collapsed', !!n.collapsed);

    var bullet = el.querySelector('.bullet');
    if (bullet) {
      var dot = bullet.querySelector('.dot');
      if (dot) dot.classList.toggle('hide-hover', has);
      var chev = bullet.querySelector('.chev');
      if (has && !chev) {
        var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'chev');
        svg.setAttribute('width', '9');
        svg.setAttribute('height', '9');
        svg.setAttribute('viewBox', '0 0 10 10');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '1.9');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.setAttribute('d', 'M3.6 2.2L7 5l-3.4 2.8');
        svg.appendChild(p);
        bullet.appendChild(svg);
      } else if (!has && chev) {
        bullet.removeChild(chev);
      }
    }

    var count = el.querySelector('.count');
    if (has && n.collapsed) {
      if (!count) {
        count = document.createElement('span');
        count.className = 'count';
        el.insertBefore(count, el.querySelector('.ta'));
      }
      count.textContent = countNodes(n.children);
    } else if (count && count.parentNode) {
      count.parentNode.removeChild(count);
    }
  }

  // 和 Tab / Shift+Tab 同一套数据操作，但不整篇重建，保住手机键盘
  function shiftIndent(ta, outdent) {
    var nodeEl = ta && ta.closest ? ta.closest('.node') : null;
    if (!nodeEl) return;
    var r = S.index.get(nodeEl.dataset.id);
    if (!r) return;
    var n = r.n;
    var idx = r.arr.indexOf(n);
    var caret = 0;
    try { caret = caretRange(ta).start; } catch (e) {}
    var oldParent = r.parent;
    undoBefore();

    if (outdent) {
      if (r.depth === 0 || !r.parent) { toast('已经在最外层'); return; }
      var pr = S.index.get(r.parent.id);
      if (!pr) return;
      r.arr.splice(idx, 1);
      var pAt = pr.arr.indexOf(pr.n);
      pr.arr.splice(pAt + 1, 0, n);
      lockNodeCt(n, false, Date.now());
      n.t = Date.now();
      var docOut = cur();
      var outReordered = !!(docOut && docOut.journal && sortJournalNodes(docOut));
      markEdit();
      if (outReordered) {
        renderOutline({ id: n.id, caret: caret });
        renderHeader();
        return;
      }
      relayout();
      syncRowKids(pr.n);
      if (oldParent) syncRowKids(oldParent);
      renderHeader();
      try { setCaretOffset(ta, caret); } catch (e) {}
      return;
    }

    if (idx === 0) { toast('已经是第一条，没法再缩进'); return; }
    var prev = r.arr[idx - 1];
    r.arr.splice(idx, 1);
    prev.children = prev.children || [];
    prev.children.push(n);
    var rebuild = prev.collapsed && prev.children.length > 1;
    prev.collapsed = false;
    lockNodeCt(n, false, Date.now());
    n.t = Date.now();
    var docIn = cur();
    if (docIn && docIn.journal && sortJournalNodes(docIn)) rebuild = true;
    markEdit();
    if (rebuild) {
      renderOutline({ id: n.id, caret: caret });
      return;
    }
    relayout();
    syncRowKids(prev);
    if (oldParent) syncRowKids(oldParent);
    renderHeader();
    try { setCaretOffset(ta, caret); } catch (e) {}
  }

  function autosize(ta) {
    if (!ta || ta.tagName !== 'TEXTAREA') return;
    ta.style.height = 'auto';
    var h = ta.scrollHeight;
    if (h > 0) ta.style.height = h + 'px';
  }
  function autosizeAll() {
    var list = document.querySelectorAll('#outline .ta');
    for (var i = 0; i < list.length; i++) autosize(list[i]);
  }

  function renderOutline(focus) {
    var doc = cur();
    var box = $('#outline');
    clearCrossSel();
    box.innerHTML = '';
    if (!doc) return;

    var rows = flatten(baseNodes(doc), 0, null, []);
    S.index = new Map();
    for (var i = 0; i < rows.length; i++) S.index.set(rows[i].n.id, rows[i]);

    var frag = document.createDocumentFragment();
    for (var j = 0; j < rows.length; j++) frag.appendChild(rowEl(rows[j]));
    box.appendChild(frag);
    refreshDateMarks();

    requestAnimationFrame(function () {
      if (focus) applyFocus(focus);
      autosizeAll();
    });
  }

  // 只按数据重算每行的缩进层级，不重建 DOM（重建会让手机键盘收起再弹出）
  function relayout() {
    var doc = cur();
    if (!doc) return;
    var rows = flatten(baseNodes(doc), 0, null, []);
    S.index = new Map();
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      S.index.set(r.n.id, r);
      var el = document.querySelector('.node[data-id="' + r.n.id + '"]');
      if (el) el.style.paddingLeft = (r.depth * 26) + 'px';
    }
    refreshDateMarks();
  }

  // 在当前行后面就地插一条，不动整个列表
  function insertRowAfter(nodeEl, fresh, r, n) {
    var asChild = n.children && n.children.length && !n.collapsed;
    if (asChild) n.children.unshift(fresh);
    else {
      var at = r.arr.indexOf(n);
      r.arr.splice(at + 1, 0, fresh);
    }
    var depth = asChild ? r.depth + 1 : r.depth;
    var newEl = rowEl({
      n: fresh,
      depth: depth,
      arr: asChild ? n.children : r.arr,
      parent: asChild ? n : r.parent
    });
    var next = nodeEl.nextElementSibling;
    if (next) nodeEl.parentNode.insertBefore(newEl, next);
    else nodeEl.parentNode.appendChild(newEl);

    relayout();
    var newTa = newEl.querySelector('.ta');
    autosize(newTa);
    setCaretOffset(newTa, 0);
    renderHeader();
  }

  function applyFocus(f) {
    var el = document.querySelector('.node[data-id="' + f.id + '"] .ta');
    if (!el) return;
    var c = f.caret == null ? String(el.textContent || '').length : f.caret;
    setCaretOffset(el, c);
    var node = el.closest('.node');
    if (node) {
      var top = el.getBoundingClientRect().top;
      if (top < 90 || top > window.innerHeight - 80) {
        node.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
  }

  function syncTitleMirror() {
    var t = $('#docTitle');
    var m = $('#docTitleMirror');
    if (!t || !m) return;
    m.textContent = (t.value || t.placeholder || '无标题文档') + ' ';
  }

  function autosizeDesc() {
    var d = $('#docDesc');
    if (!d) return;
    d.style.height = 'auto';
    if (d.scrollHeight > 0) d.style.height = d.scrollHeight + 'px';
  }

  function setDocViewMode(mode) {
    var doc = cur();
    if (!doc || !doc.journal) return;

    // 切换前锚定屏幕垂直中线处的节点，切换后固定回原屏幕中间位置
    var sc = $('#scroll');
    var anchor = null;
    if (sc) {
      var scRect = sc.getBoundingClientRect();
      var midY = scRect.top + scRect.height / 2;
      var rows = document.querySelectorAll('#outline .node');
      var bestNode = null;
      var bestEl = null;
      var bestDist = Infinity;
      var hitInside = false;
      for (var i = 0; i < rows.length; i++) {
        var contentEl = rows[i].querySelector('.ta') || rows[i];
        var r = contentEl.getBoundingClientRect();
        if (r.height <= 0) continue;
        if (r.top <= midY && r.bottom >= midY) {
          bestNode = rows[i];
          bestEl = contentEl;
          hitInside = true;
          break;
        }
        var d = Math.min(Math.abs(r.top - midY), Math.abs(r.bottom - midY));
        if (d < bestDist) {
          bestDist = d;
          bestNode = rows[i];
          bestEl = contentEl;
        }
      }
      if (bestNode && bestNode.dataset && bestNode.dataset.id && bestEl) {
        var br = bestEl.getBoundingClientRect();
        anchor = {
          id: bestNode.dataset.id,
          hitInside: hitInside,
          ratio: hitInside ? Math.max(0, Math.min(1, (midY - br.top) / Math.max(1, br.height))) : 0.5,
          delta: hitInside ? 0 : ((br.top + br.height / 2) - midY)
        };
      }
    }

    S.aiViewMode[doc.id] = mode === 'orig' ? 'orig' : 'sum';
    // 清除当前文档节点的单独翻转状态，以整体按钮为准
    (function walk(arr) {
      for (var i = 0; i < (arr || []).length; i++) {
        delete S.aiNodeFlip[arr[i].id];
        walk(arr[i].children);
      }
    })(doc.nodes);
    renderHeader();
    renderOutline();

    if (sc && anchor) {
      var restoreCenter = function () {
        var row = document.querySelector('#outline .node[data-id="' + anchor.id + '"]');
        if (!row) return;
        var target = row.querySelector('.ta') || row;
        var scRect2 = sc.getBoundingClientRect();
        var midY2 = scRect2.top + scRect2.height / 2;
        var nr = target.getBoundingClientRect();
        var curPoint = anchor.hitInside
          ? (nr.top + nr.height * anchor.ratio)
          : (nr.top + nr.height / 2 - anchor.delta);
        var diff = curPoint - midY2;
        if (Math.abs(diff) > 0.5) {
          var maxTop = Math.max(0, sc.scrollHeight - sc.clientHeight);
          var nextTop = Math.max(0, Math.min(maxTop, sc.scrollTop + diff));
          var prevBeh = sc.style.scrollBehavior;
          sc.style.scrollBehavior = 'auto';
          sc.scrollTop = nextTop;
          sc.style.scrollBehavior = prevBeh;
        }
      };
      restoreCenter();
      requestAnimationFrame(restoreCenter);
    }
  }

  function toggleDocViewMode() {
    var doc = cur();
    if (!doc || !doc.journal || !docHasAiNodes(doc)) return false;
    var next = docViewMode(doc) === 'orig' ? 'sum' : 'orig';
    setDocViewMode(next);
    toast(next === 'orig' ? '已切到原文' : '已切到整理版');
    return true;
  }

  function renderAiBanner(doc) {
    var bar = $('#aiBanner');
    if (!bar) return;
    var b = S.aiBanner;
    if (!doc || !b || b.dailyId !== doc.id) {
      bar.classList.add('hide');
      bar.innerHTML = '';
      return;
    }
    bar.innerHTML = '';
    var txt = document.createElement('span');
    txt.className = 'ai-banner-text';
    txt.textContent = b.matched > 0
      ? ('已归类 ' + b.matched + ' 条' + (b.unmatched > 0 ? '（' + b.unmatched + ' 条未匹配）' : ''))
      : '没有找到与日记本描述匹配的条目';
    bar.appendChild(txt);
    (b.groups || []).forEach(function (g) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'ai-chip';
      chip.textContent = (g.title || '无标题') + ' · ' + g.count;
      chip.title = '打开「' + (g.title || '无标题') + '」查看整理结果';
      chip.addEventListener('click', function () {
        openDoc(g.docId);
      });
      bar.appendChild(chip);
    });
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ai-banner-close';
    closeBtn.textContent = '×';
    closeBtn.title = '收起提示';
    closeBtn.addEventListener('click', function () {
      S.aiBanner = null;
      renderAiBanner(cur());
    });
    bar.appendChild(closeBtn);
    bar.classList.remove('hide');
  }

  function renderHeader() {
    var doc = cur();
    if (!doc) return;
    var page = $('.page');
    if (page) page.classList.toggle('is-journal', !!doc.journal);
    $('#docTitle').value = doc.title || '';
    syncTitleMirror();

    var descEl = $('#docDesc');
    if (descEl) {
      if (doc.journal) {
        if (document.activeElement !== descEl) descEl.value = doc.desc || '';
        autosizeDesc();
      } else {
        descEl.value = '';
      }
    }

    var docsBtn = $('#btnDocs');
    if (docsBtn) docsBtn.classList.toggle('on', !doc.daily && !doc.journal);

    var kicker = $('#docKicker');
    if (doc.daily) {
      var isToday = doc.daily === todayKey();
      kicker.innerHTML = '';
      kicker.appendChild(document.createTextNode('每日文档 · ' + doc.daily + ' '));
      if (isToday) {
        var s = document.createElement('span');
        s.className = 'live';
        s.textContent = '今天';
        kicker.appendChild(s);
      }
    } else if (doc.journal) {
      kicker.textContent = '日记本';
    } else {
      kicker.textContent = '文档';
    }
    var meta = $('#docMeta');
    meta.textContent = countNodes(doc.nodes) + ' 条 · 更新于 ' + stampLabel(doc.updatedAt);

    // 每日文档：归类按钮
    var btnAi = $('#btnAiSort');
    if (btnAi) {
      btnAi.classList.toggle('hide', !doc.daily);
      btnAi.classList.toggle('busy', !!S.aiBusy);
      btnAi.disabled = !!S.aiBusy;
      var lbl = $('#btnAiSortText');
      if (lbl) lbl.textContent = S.aiBusy ? '归类中…' : '归类';
    }

    // 日记本：顶栏「整理 / 原文」图标切换按钮
    var btnAiView = $('#btnAiView');
    if (btnAiView) {
      var showView = !!(doc.journal && docHasAiNodes(doc));
      btnAiView.classList.toggle('hide', !showView);
      if (showView) {
        var mode = docViewMode(doc);
        btnAiView.setAttribute('data-mode', mode);
        btnAiView.title = mode === 'orig'
          ? '当前：原文（点击或 Ctrl+Y 切整理版）'
          : '当前：整理版（点击或 Ctrl+Y 切原文）';
      }
    }

    renderAiBanner(doc);

    // 面包屑
    var crumb = $('#crumb');
    crumb.innerHTML = '';
    var root = document.createElement('button');
    root.textContent = doc.title || '无标题';
    root.addEventListener('click', function () { S.zoom = []; renderAll(); });
    crumb.appendChild(root);
    for (var i = 0; i < S.zoom.length; i++) {
      var sep = document.createElement('span');
      sep.className = 'sep';
      sep.textContent = '›';
      crumb.appendChild(sep);
      (function (idx) {
        var n = nodeById(doc, S.zoom[idx]);
        var btn = document.createElement('button');
        btn.textContent = (n && n.text) ? n.text.slice(0, 24) : '（空）';
        btn.addEventListener('click', function () {
          S.zoom = S.zoom.slice(0, idx + 1);
          renderAll();
        });
        crumb.appendChild(btn);
      })(i);
    }
  }

  function renderAll(focus) {
    renderHeader();
    renderOutline(focus);
    renderList();
  }

  /* ================= 打开文档 ================= */

  function openDoc(id) {
    var doc = null;
    for (var i = 0; i < S.docs.length; i++) if (S.docs[i].id === id) doc = S.docs[i];
    if (!doc) return;
    var prevDoc = cur();
    if (prevDoc && prevDoc.id !== id && prevDoc.journal && sortJournalNodes(prevDoc)) {
      touch(prevDoc);
      save();
      scheduleSync();
    }
    S.curId = id;
    S.zoom = [];
    if (FIND.on) closeFind();
    if (!doc.nodes.length) doc.nodes.push(newNode());
    var focus = doc.journal ? prepareJournalForEdit(doc) : { id: doc.nodes[0].id, caret: 0 };
    renderAll(focus);
    $('#scroll').scrollTop = 0;
    undoClear();
    undoPush();
  }

  function openDaily() {
    var d = dailyDoc(todayKey());
    openDoc(d.id);
    document.body.classList.remove('drawer-open');
    var first = d.nodes[0];
    if (first && !first.text) applyFocus({ id: first.id, caret: 0 });
  }

  /* ================= 撤回 ================= */

  // 删段、拆分、缩进、粘贴这些是改数据结构，浏览器自己的撤回接不住，
  // 所以整篇拍快照：结构操作前后各记一笔，连续打字合并成一步。

  var UNDO = { docId: null, states: [], pos: -1, timer: null };

  // 图片的 base64 太长，原样塞进撤回快照的话，每敲一个字都要 stringify 一遍整篇（含图）会卡。
  // 快照里只留短引用，真正的 dataURL 放这张表里，恢复时再换回来。
  var IMG_MEM = {};

  function imgRef(src) {
    var s = String(src);
    var key = 'img:' + s.length + ':' + s.slice(0, 48) + s.slice(-48);
    IMG_MEM[key] = s;
    return key;
  }

  function undoJSON(nodes) {
    return JSON.stringify(nodes, function (k, v) {
      if (k === 'imgs' && Array.isArray(v)) return v.map(imgRef);
      return v;
    });
  }

  function undoNodes(str) {
    return JSON.parse(str, function (k, v) {
      if (k === 'imgs' && Array.isArray(v)) {
        return v.map(function (x) {
          return typeof x === 'string' && IMG_MEM[x] ? IMG_MEM[x] : x;
        });
      }
      return v;
    });
  }

  function undoSnapNow() {
    var doc = cur();
    if (!doc) return null;
    var caret = null;
    var a = document.activeElement;
    if (a && a.classList && a.classList.contains('ta')) {
      var row = a.closest('.node');
      if (row) caret = { id: row.dataset.id, off: caretOffset(a) };
    }
    return { docId: doc.id, nodes: undoJSON(doc.nodes), caret: caret };
  }

  function undoPush() {
    var s = undoSnapNow();
    if (!s) return;
    if (UNDO.docId !== s.docId) { UNDO.docId = s.docId; UNDO.states = []; UNDO.pos = -1; }
    var top = UNDO.states[UNDO.pos];
    if (top && top.nodes === s.nodes) {   // 没变化，只更新光标位置
      if (s.caret) top.caret = s.caret;
      return;
    }
    UNDO.states = UNDO.states.slice(0, UNDO.pos + 1);
    UNDO.states.push(s);
    UNDO.pos = UNDO.states.length - 1;
    if (UNDO.states.length > 80) { UNDO.states.shift(); UNDO.pos--; }
  }

  function undoClear() {
    clearTimeout(UNDO.timer);
    UNDO.docId = null;
    UNDO.states = [];
    UNDO.pos = -1;
  }

  // 动手之前先记一笔
  function undoBefore() {
    clearTimeout(UNDO.timer);
    undoPush();
  }

  // 改完隔一会儿记一笔（连续打字算一步）
  function undoTouch() {
    clearTimeout(UNDO.timer);
    UNDO.timer = setTimeout(undoPush, 620);
  }

  function undoApply(st) {
    if (!st || st.docId !== S.curId) return false;
    var doc = cur();
    if (!doc) return false;
    doc.nodes = undoNodes(st.nodes);
    S.zoom = [];
    clearCrossSel();
    renderAll();
    touch(doc);
    save();
    scheduleSync();
    // 光标放回原处；记不到就放到第一条开头，别让焦点掉到 body 上
    var el = st.caret ? document.querySelector('.node[data-id="' + st.caret.id + '"] .ta') : null;
    if (!el) el = document.querySelector('#outline .ta');
    if (el) {
      var off = st.caret ? Math.min(st.caret.off, String(el.textContent || '').length) : 0;
      try { setCaretOffset(el, off); } catch (e) {}
    }
    return true;
  }

  function undoNow() {
    clearTimeout(UNDO.timer);
    undoPush();
    if (UNDO.pos <= 0) { toast('没有可撤回的了'); return; }
    UNDO.pos--;
    undoApply(UNDO.states[UNDO.pos]);
  }

  function redoNow() {
    clearTimeout(UNDO.timer);
    undoPush();
    if (UNDO.pos >= UNDO.states.length - 1) { toast('没有可重做的了'); return; }
    UNDO.pos++;
    undoApply(UNDO.states[UNDO.pos]);
  }

  /* ================= 编辑操作 ================= */

  function markEdit() {
    S.lastEdit = Date.now();
    var doc = cur();
    if (doc) touch(doc);
    save();
    undoTouch();
    scheduleSync();
    if (doc && doc.journal) {
      clearTimeout(renderList._t);
      renderList._t = setTimeout(renderList, 300);
    }
  }

  function onInput(e) {
    var ta = e.target;
    if (!ta.classList || !ta.classList.contains('ta')) return;
    var nodeEl = ta.closest('.node');
    if (!nodeEl) return;
    var r = S.index.get(nodeEl.dataset.id);
    if (!r) return;
    var wasEmpty = !nodeHasContent(r.n);
    syncFromEl(r.n, ta);
    var now = Date.now();
    lockNodeCt(r.n, wasEmpty, now);
    r.n.t = now;
    if (XSEL.on) clearCrossSel();   // 一改字，跨段选区就作废，别再拦复制
    updateEmpty(ta);
    refreshStamp(nodeEl, r.n);
    var docNow = cur();
    if (docNow && docNow.journal) refreshDateMarks();
    if (FIND.on) clearHits();
    markEdit();
    autosize(ta);
  }

  // 粘贴：只保留纯文本，多行拆成多条
  function onPaste(e) {
    var ta = e.target;
    if (!ta.classList || !ta.classList.contains('ta')) return;
    var nodeEl = ta.closest('.node');
    if (!nodeEl) return;
    var r = S.index.get(nodeEl.dataset.id);
    if (!r) return;

    // 剪贴板里是图片（截图工具、复制图片）就直接插进来
    var cd = e.clipboardData || window.clipboardData;
    var imgs = [];
    if (cd && cd.items) {
      for (var ii = 0; ii < cd.items.length; ii++) {
        if (cd.items[ii].kind === 'file' && /^image\//i.test(cd.items[ii].type || '')) {
          var f = cd.items[ii].getAsFile();
          if (f) imgs.push(f);
        }
      }
    }
    if (imgs.length) {
      e.preventDefault();
      imgTarget = r.n.id;
      addImages(imgs);
      imgTarget = null;
      return;
    }

    e.preventDefault();

    var raw = '';
    try { raw = (e.clipboardData || window.clipboardData).getData('text/plain') || ''; } catch (err) { raw = ''; }
    var lines = raw.replace(/\r\n?/g, '\n').split('\n').map(function (s) {
      return s.replace(/^\s*[-*+•◦]\s+/, '').replace(/^\s*\d+[.)]\s+/, '').replace(/\s+$/, '');
    });
    // 别处复制来的多行，段与段之间常夹着空行；这里去掉，免得粘出来一段变两行
    if (lines.some(function (s) { return s !== ''; })) {
      lines = lines.filter(function (s) { return s !== ''; });
    }
    while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
    if (!lines.length) return;
    if (lines.length === 1 && !/[\t]/.test(lines[0])) {
      undoBefore();
      document.execCommand('insertText', false, lines[0]);
      undoTouch();
      return;
    }

    var off = caretOffset(ta);
    var full = r.n.text || '';
    var before = full.slice(0, off);
    var after = full.slice(off);

    var block = lines.slice();
    block[0] = before + block[0];
    block[block.length - 1] = block[block.length - 1] + after;

    undoBefore();
    var wasEmpty = !nodeHasContent(r.n);
    r.n.text = block[0];
    var pasteNow = Date.now();
    lockNodeCt(r.n, wasEmpty, pasteNow);
    r.n.t = pasteNow;
    if (r.n.html) delete r.n.html;

    var arr = r.arr;
    var at = arr.indexOf(r.n);
    var last = r.n;
    for (var i = 1; i < block.length; i++) {
      var nn = newNode(block[i]);
      arr.splice(at + i, 0, nn);
      last = nn;
    }
    markEdit();
    renderAll({ id: last.id, caret: (last.text || '').length });
  }

  function doBold() {
    // 跨段选中的话，一段一段加粗
    if (XSEL.on) {
      var pieces = crossPieces();
      if (pieces.length > 1) {
        haptic(9);
        undoBefore();
        boldPieces(pieces);
        return;
      }
      XSEL.on = false;
    }
    var el = document.activeElement;
    if (!el || !el.classList || !el.classList.contains('ta')) {
      var last = document.querySelector('#outline .ta');
      if (!last) { toast('先把光标放进一条里'); return; }
      el = last;
      setCaretOffset(el, String(el.textContent || '').length);
    }
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) {
      toast('先选中要加粗的字，再按 Ctrl+B');
      return;
    }
    try {
      undoBefore();
      document.execCommand('styleWithCSS', false, false);
      document.execCommand('bold');
    } catch (e) {
      toast('加粗没成功');
      return;
    }
    var nodeEl = el.closest('.node');
    if (nodeEl) {
      var r = S.index.get(nodeEl.dataset.id);
      if (r) {
        lockNodeCt(r.n, false, Date.now());
        syncFromEl(r.n, el);
        r.n.t = Date.now();
        updateEmpty(el);
        markEdit();
      }
    }
  }

  function onKeyDown(e) {
    var ta = e.target;
    if (!ta.classList || !ta.classList.contains('ta')) return;
    var nodeEl = ta.closest('.node');
    if (!nodeEl) return;
    var id = nodeEl.dataset.id;
    var r = S.index.get(id);
    if (!r) return;
    var n = r.n;
    var key = e.key;

    if ((e.ctrlKey || e.metaKey) && (key === 'a' || key === 'A')) {
      if (selectAllRows()) { e.preventDefault(); return; }
    }

    // 跨段选着的时候按删除，得把选中的每一段都抹掉
    if ((key === 'Delete' || key === 'Backspace') && XSEL.on) {
      var cp = crossPieces();
      if (cp.length) {
        e.preventDefault();
        deletePieces(cp);
        return;
      }
      XSEL.on = false;
    }

    // 按方向键、退格、直接打字：先把跨段选择交还给浏览器，否则会被一直设回去
    if (XSEL.on && !e.ctrlKey && !e.metaKey) clearCrossSel();

    // 光标贴着图片时按退格 / Delete：把那张图拿掉
    if ((key === 'Backspace' || key === 'Delete') && !XSEL.on) {
      var nearImg = imgNearCaret(ta, key === 'Backspace');
      if (nearImg) {
        e.preventDefault();
        deleteInlineImg(ta, nearImg);
        return;
      }
    }

    var sel = caretRange(ta);
    var start = sel.start;
    var end = sel.end;
    var rows = flatten(baseNodes(cur()), 0, null, []);

    if ((e.ctrlKey || e.metaKey) && (key === 'b' || key === 'B')) {
      e.preventDefault();
      doBold();
      return;
    }

    if (key === 'Enter' && !e.shiftKey) {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        n.collapsed = !n.collapsed;
        markEdit();
        renderOutline();
        return;
      }
      e.preventDefault();
      undoBefore();
      if (isShowingOrig(n, cur())) {
        var freshOrig = newNode('');
        markEdit();
        insertRowAfter(nodeEl, freshOrig, r, n);
        return;
      }
      var val = n.text || '';
      var tailHTML = '';
      try {
        var s0 = window.getSelection();
        if (s0 && s0.rangeCount && ta.contains(s0.getRangeAt(0).startContainer)) {
          var rg0 = s0.getRangeAt(0);
          var tailR = document.createRange();
          tailR.selectNodeContents(ta);
          tailR.setStart(rg0.startContainer, rg0.startOffset);
          var frag = tailR.cloneContents();
          var holder = document.createElement('div');
          holder.appendChild(frag);
          tailHTML = cleanHTML(holder.innerHTML);
          var cut = document.createRange();
          cut.selectNodeContents(ta);
          cut.setStart(rg0.startContainer, rg0.startOffset);
          cut.deleteContents();
        }
      } catch (err) { /* 拿不到选区就按纯文本拆 */ }
      syncFromEl(n, ta);
      if (!n.text && !n.html) n.text = val.slice(0, start);
      var fresh = newNode(val.slice(end));
      var tailText = String(val.slice(end) || '');
      if (tailHTML && /<img\b/i.test(tailHTML)) fresh.html = tailHTML;
      else if (tailHTML && !isPlainHTML(tailHTML) && tailText.length) fresh.html = tailHTML;
      if (nodeHasContent(fresh) && (n.ct || n.t)) fresh.ct = n.ct || n.t;
      if (start === 0 && !nodeHasContent(n) && nodeHasContent(fresh)) delete n.ct;
      markEdit();
      insertRowAfter(nodeEl, fresh, r, n);
      return;
    }

    if (key === 'Tab') {
      e.preventDefault();
      var idx = r.arr.indexOf(n);
      if (e.shiftKey) {
        if (r.depth === 0 || !r.parent) return;
        var pr = S.index.get(r.parent.id);
        if (!pr) return;
        undoBefore();
        r.arr.splice(idx, 1);
        var pAt = pr.arr.indexOf(pr.n);
        pr.arr.splice(pAt + 1, 0, n);
        lockNodeCt(n, false, Date.now());
        n.t = Date.now();
        var jOut = cur();
        if (jOut && jOut.journal) sortJournalNodes(jOut);
        markEdit();
        renderOutline({ id: n.id, caret: start });
      } else {
        if (idx === 0) return;
        var prev = r.arr[idx - 1];
        undoBefore();
        r.arr.splice(idx, 1);
        prev.children = prev.children || [];
        prev.children.push(n);
        prev.collapsed = false;
        lockNodeCt(n, false, Date.now());
        n.t = Date.now();
        var jIn = cur();
        if (jIn && jIn.journal) sortJournalNodes(jIn);
        markEdit();
        renderOutline({ id: n.id, caret: start });
      }
      return;
    }

    if (key === 'Backspace' && start === 0 && end === 0) {
      if (n.children && n.children.length) return;
      if (isShowingOrig(n, cur()) && n.aiOrig) return;
      e.preventDefault();
      undoBefore();
      var pos = rows.findIndex(function (x) { return x.n === n; });
      var prevRow = pos > 0 ? rows[pos - 1] : null;

      if (!n.text && !/<img\b/i.test(n.html || '') && rows.length > 1) {
        var mine = r.arr.indexOf(n);
        r.arr.splice(mine, 1);
        markEdit();
        nodeEl.remove();
        relayout();
        var backEl = prevRow
          ? document.querySelector('.node[data-id="' + prevRow.n.id + '"] .ta')
          : document.querySelector('#outline .ta');
        if (backEl) setCaretOffset(backEl, prevRow ? String(prevRow.n.text || '').length : 0);
        renderHeader();
        return;
      }
      if (r.arr.indexOf(n) > 0) {
        var pb = r.arr[r.arr.indexOf(n) - 1];
        var caret = (pb.text || '').length;
        var pbHTML = nodeHTML(pb);
        var nHTML = nodeHTML(n);
        var pbWasEmpty = !nodeHasContent(pb);
        pb.text = (pb.text || '') + (n.text || '');
        if (!isPlainHTML(pbHTML) || !isPlainHTML(nHTML)) pb.html = cleanHTML(pbHTML + nHTML);
        else if (pb.html) delete pb.html;
        pb.children = (pb.children || []).concat(n.children || []);
        if (pbWasEmpty && (n.ct || n.t)) pb.ct = n.ct || n.t;
        else lockNodeCt(pb, pbWasEmpty, Date.now());
        pb.t = Date.now();
        r.arr.splice(r.arr.indexOf(n), 1);
        markEdit();
        var pbEl = document.querySelector('.node[data-id="' + pb.id + '"] .ta');
        if (pbEl) {
          pbEl.innerHTML = nodeHTML(pb);
          nodeEl.remove();
          relayout();
          setCaretOffset(pbEl, caret);
          renderHeader();
        } else {
          renderAll({ id: pb.id, caret: caret });
        }
        return;
      }
      if (r.parent) {
        var pa = S.index.get(r.parent.id);
        if (!pa) return;
        r.arr.splice(r.arr.indexOf(n), 1);
        var pat = pa.arr.indexOf(pa.n);
        pa.arr.splice(pat + 1, 0, n);
        markEdit();
        renderAll({ id: n.id, caret: 0 });
      }
      return;
    }

    if ((key === 'ArrowUp' || key === 'ArrowDown') && !e.altKey && !e.ctrlKey && !e.metaKey) {
      var up = key === 'ArrowUp';
      if (up && start === 0) {
        e.preventDefault();
        var i0 = rows.findIndex(function (x) { return x.n === n; });
        if (i0 > 0) applyFocus({ id: rows[i0 - 1].n.id, caret: rows[i0 - 1].n.text.length });
        return;
      }
      if (!up && start === String(ta.textContent || '').length) {
        e.preventDefault();
        var i1 = rows.findIndex(function (x) { return x.n === n; });
        if (i1 >= 0 && i1 < rows.length - 1) applyFocus({ id: rows[i1 + 1].n.id, caret: rows[i1 + 1].n.text.length });
        return;
      }
      return;
    }

    if ((key === 'ArrowUp' || key === 'ArrowDown') && e.altKey) {
      e.preventDefault();
      var i2 = r.arr.indexOf(n);
      var to = key === 'ArrowUp' ? i2 - 1 : i2 + 1;
      if (to < 0 || to >= r.arr.length) return;
      undoBefore();
      r.arr.splice(i2, 1);
      r.arr.splice(to, 0, n);
      markEdit();
      renderOutline({ id: n.id, caret: start });
      return;
    }

    if (key === 'Escape' && S.zoom.length) {
      e.preventDefault();
      S.zoom = S.zoom.slice(0, -1);
      renderAll();
    }
  }

  function onClick(e) {
    var b = e.target.closest ? e.target.closest('.bullet') : null;
    if (!b) return;
    haptic(9);
    var nodeEl = b.closest('.node');
    if (!nodeEl) return;
    var r = S.index.get(nodeEl.dataset.id);
    if (!r) return;
    if (r.n.children && r.n.children.length) {
      r.n.collapsed = !r.n.collapsed;
      markEdit();
      renderOutline();
    } else {
      var ta = nodeEl.querySelector('.ta');
      if (ta) setCaretOffset(ta, String(ta.textContent || '').length);
    }
  }

  function onDblClick(e) {
    var b = e.target.closest ? e.target.closest('.bullet') : null;
    if (!b) return;
    var nodeEl = b.closest('.node');
    if (!nodeEl) return;
    var r = S.index.get(nodeEl.dataset.id);
    if (!r) return;
    if (r.n.children && r.n.children.length) {
      S.zoom.push(r.n.id);
      renderAll();
    }
  }

  /* ================= 跨段选择 ================= */

  // 每一条都是单独的 contenteditable，浏览器原生的拖选一出这一条就停住。
  // 这里自己接管：按下的那一刻记住起点，拖到别的条上就手动把选区跨过去。
  // 跨段的选区是「一条里一段」拼出来的，浏览器会把它夹回一条里，所以复制也由我们接管。

  var XSEL = { down: false, on: false, anchor: null, focus: null, seq: 0, at: 0 };

  function taAt(node) {
    var el = node && node.nodeType === 3 ? node.parentNode : node;
    if (!el || !el.closest) return null;
    var ta = el.closest('.ta');
    return ta && ta.closest('#outline') ? ta : null;
  }

  function caretAtPoint(x, y) {
    try {
      if (document.caretRangeFromPoint) return document.caretRangeFromPoint(x, y);
      if (document.caretPositionFromPoint) {
        var p = document.caretPositionFromPoint(x, y);
        if (!p) return null;
        var r = document.createRange();
        r.setStart(p.offsetNode, p.offset);
        r.collapse(true);
        return r;
      }
    } catch (e) { /* 点到画布外 */ }
    return null;
  }

  // 纯文本偏移 → 文本节点 + 节点内偏移
  function pointIn(el, off) {
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    var acc = 0, node, last = null;
    while ((node = walker.nextNode())) {
      var len = node.nodeValue.length;
      if (acc + len >= off) return { node: node, off: Math.max(0, Math.min(len, off - acc)) };
      acc += len;
      last = node;
    }
    if (last) return { node: last, off: last.nodeValue.length };
    return { node: el, off: 0 };
  }

  function offsetIn(ta, node, off) {
    var pre = document.createRange();
    pre.selectNodeContents(ta);
    try { pre.setEnd(node, off); } catch (e) { return -1; }
    return pre.toString().length;
  }

  // 两个点之间拉一个 Range（不管谁在前谁在后）
  function rangeBetween(a, f) {
    var r = document.createRange();
    var first = a, second = f;
    var cmp = a.node === f.node
      ? (a.off <= f.off ? -1 : 1)
      : ((a.node.compareDocumentPosition(f.node) & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1);
    if (cmp > 0) { first = f; second = a; }
    try {
      r.setStart(first.node, first.off);
      r.setEnd(second.node, second.off);
    } catch (e) { return null; }
    return r;
  }

  // 指针底下那一行、那个字
  function focusPoint(x, y) {
    var r = caretAtPoint(x, y);
    if (r && r.startContainer) {
      var ta = taAt(r.startContainer);
      if (ta) return { ta: ta, node: r.startContainer, off: r.startOffset };
    }
    // 点到行左边的圆点、或文字右边的空白，按这一行的头/尾算
    var el = document.elementFromPoint(x, y);
    var row = el && el.closest ? el.closest('.node') : null;
    if (!row) return null;
    var t = row.querySelector('.ta');
    if (!t) return null;
    var b = t.getBoundingClientRect();
    var p = pointIn(t, x < b.left ? 0 : String(t.textContent || '').length);
    return { ta: t, node: p.node, off: p.off };
  }

  // 现在的选区切到每一行上是哪一段
  function piecesOfRange(r) {
    if (!r || r.collapsed) return [];
    var tas = document.querySelectorAll('#outline .ta');
    var out = [];
    for (var i = 0; i < tas.length; i++) {
      var ta = tas[i];
      var hit = false;
      try { hit = r.intersectsNode(ta); } catch (e) { hit = false; }
      if (!hit) continue;
      var from = ta.contains(r.startContainer) ? offsetIn(ta, r.startContainer, r.startOffset) : 0;
      var to = ta.contains(r.endContainer) ? offsetIn(ta, r.endContainer, r.endOffset) : String(ta.textContent || '').length;
      if (from < 0 || to < 0 || to <= from) continue;
      out.push({ ta: ta, from: from, to: to });
    }
    return out;
  }

  function selectionPieces() {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return [];
    return piecesOfRange(sel.getRangeAt(0));
  }

  // 跨段选区切成一行一行（不信浏览器给的那份，自己按记下的两个点算）
  function crossPieces() {
    var a = XSEL.anchor;
    var f = XSEL.focus;
    var r = (a && f) ? rangeBetween(a, f) : null;
    return r ? piecesOfRange(r) : selectionPieces();
  }

  // 拖的过程中浏览器一直把选区往回夹，靠不靠得住不好说，
  // 所以自己再画一层（CSS Custom Highlight），松手后撤掉。
  var XL_NAME = 'gang-xsel';

  function paintXSel(pieces) {
    if (!hasHighlightAPI()) return;
    var rs = [];
    for (var i = 0; i < pieces.length; i++) {
      var rg = rangeIn(pieces[i].ta, pieces[i].from, pieces[i].to);
      if (rg) rs.push(rg);
    }
    try { CSS.highlights.set(XL_NAME, new Highlight(...rs)); } catch (e) {}
  }

  function clearXSelPaint() {
    if (!hasHighlightAPI()) return;
    try { CSS.highlights.delete(XL_NAME); } catch (e) {}
  }

  function selDown(e) {
    XSEL.on = false;
    XSEL.anchor = null;
    XSEL.focus = null;
    XSEL.down = false;
    clearXSelPaint();
    if (e.button !== 0) return;
    if (e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents) return;
    var ta = taAt(e.target);
    if (!ta) return;
    XSEL.down = true;
    var seq = ++XSEL.seq;
    // 浏览器的默认动作先把光标放到按下的位置，等它落定再记起点
    setTimeout(function () {
      if (!XSEL.down || seq !== XSEL.seq) return;
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      var r = sel.getRangeAt(0);
      var a = taAt(r.startContainer);
      if (!a) return;
      XSEL.anchor = { ta: a, node: r.startContainer, off: r.startOffset };
    }, 0);
  }

  function selMove(e) {
    if (!XSEL.down) return;
    if (!(e.buttons & 1)) { XSEL.down = false; XSEL.on = false; clearXSelPaint(); return; }
    var a = XSEL.anchor;
    if (!a) return;
    var f = focusPoint(e.clientX, e.clientY);
    if (!f) return;
    if (f.ta === a.ta) { XSEL.on = false; clearXSelPaint(); return; }   // 还在同一条里，交回浏览器
    var sel = window.getSelection();
    if (!sel) return;
    try {
      sel.setBaseAndExtent(a.node, a.off, f.node, f.off);
    } catch (err) { return; }
    XSEL.focus = { node: f.node, off: f.off };
    XSEL.on = true;
    var r = rangeBetween(a, XSEL.focus);
    if (r) paintXSel(piecesOfRange(r));
  }

  var xselFixing = false;
  var xselFixCount = 0;

  // 浏览器一有机会就把跨段选区夹回一条里，发现被收掉了就再设回来。
  // 只管松手那一两秒：再往后就别跟用户抢光标了。
  function reassertXSel() {
    var a = XSEL.anchor;
    var f = XSEL.focus;
    if (!XSEL.on || !a || !f) { XSEL.on = false; clearXSelPaint(); return; }
    if (Date.now() - XSEL.at > 1500) return;
    if (xselFixing) return;
    if (xselFixCount++ > 12) { XSEL.on = false; clearXSelPaint(); return; }  // 设不回去就别死磕
    xselFixing = true;
    setTimeout(function () {
      xselFixing = false;
      if (!XSEL.on) return;
      if (!a.node || !f.node || !document.contains(a.node) || !document.contains(f.node)) {
        XSEL.on = false;
        clearXSelPaint();
        return;
      }
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
      try {
        sel.setBaseAndExtent(a.node, a.off, f.node, f.off);
        clearXSelPaint();
      } catch (err) {
        XSEL.on = false;
        clearXSelPaint();
      }
    }, 0);
  }

  function selUp() {
    XSEL.down = false;
    if (!XSEL.on) { clearXSelPaint(); return; }
    XSEL.at = Date.now();
    xselFixCount = 0;
    reassertXSel();
  }

  function clearCrossSel() {
    XSEL.down = false;
    XSEL.on = false;
    XSEL.anchor = null;
    XSEL.focus = null;
    xselFixCount = 0;
    clearXSelPaint();
  }

  // 全选：把整篇从第一条开头选到最后一条末尾（Ctrl+A）
  function selectAllRows() {
    var tas = document.querySelectorAll('#outline .ta');
    if (!tas.length) return false;
    var first = tas[0];
    var last = tas[tas.length - 1];
    var a = pointIn(first, 0);
    var b = pointIn(last, String(last.textContent || '').length);
    var sel = window.getSelection();
    try { sel.setBaseAndExtent(a.node, a.off, b.node, b.off); } catch (e) { return false; }
    XSEL.down = false;
    XSEL.anchor = { ta: first, node: a.node, off: a.off };
    XSEL.focus = { ta: last, node: b.node, off: b.off };
    XSEL.on = true;
    XSEL.at = Date.now();
    xselFixCount = 0;
    return true;
  }

  function piecesText(pieces) {
    return pieces.map(function (p) {
      return String(p.ta.textContent || '').slice(p.from, p.to);
    });
  }

  // 跨段的剪贴板：按行拼成多行纯文本（粘回纲里正好还是一段一条）
  function onCopy(e) {
    if (!XSEL.on) return;
    var pieces = crossPieces();
    if (!pieces.length) return;
    try {
      e.clipboardData.setData('text/plain', piecesText(pieces).join('\n'));
      e.preventDefault();
      toast('已复制 ' + pieces.length + ' 段');
    } catch (err) { /* 没有剪贴板权限就交给浏览器 */ }
  }

  function onCut(e) {
    if (!XSEL.on) return;
    var pieces = crossPieces();
    if (!pieces.length) return;
    try {
      e.clipboardData.setData('text/plain', piecesText(pieces).join('\n'));
      e.preventDefault();
    } catch (err) { return; }
    deletePieces(pieces);
    toast('已剪切 ' + pieces.length + ' 段');
  }

  // 跨段删除 / 剪切：一条一条把选中的那截抹掉；抹空的整条去掉（有下级的留成空行）
  function deletePieces(pieces) {
    var doc = cur();
    if (!doc || !pieces.length) return;
    undoBefore();
    var firstTa = pieces[0].ta;
    var caretOff = pieces[0].from;
    var all = document.querySelectorAll('#outline .ta');
    var at0 = Array.prototype.indexOf.call(all, firstTa);
    var prevTa = at0 > 0 ? all[at0 - 1] : null;

    for (var i = pieces.length - 1; i >= 0; i--) {
      var p = pieces[i];
      var row = p.ta.closest('.node');
      var rec = row ? S.index.get(row.dataset.id) : null;
      if (!rec) continue;
      var rg = rangeIn(p.ta, p.from, p.to);
      if (rg) { try { rg.deleteContents(); } catch (e) {} }
      syncFromEl(rec.n, p.ta);
      updateEmpty(p.ta);
      refreshStamp(row, rec.n);
      var empty = !String(rec.n.text || '').trim();
      if (empty && !(rec.n.children && rec.n.children.length)) {
        var at = rec.arr.indexOf(rec.n);
        if (at >= 0) rec.arr.splice(at, 1);
        if (row && row.parentNode) row.parentNode.removeChild(row);
      }
    }

    if (!doc.nodes.length) doc.nodes.push(newNode());
    clearCrossSel();
    markEdit();
    renderHeader();
    relayout();

    if (!document.querySelector('#outline .node')) {
      renderOutline({ id: doc.nodes[0].id, caret: 0 });
      return;
    }
    var target = null, off = 0;
    if (document.contains(firstTa)) {
      target = firstTa;
      off = Math.min(caretOff, String(firstTa.textContent || '').length);
    } else if (prevTa && document.contains(prevTa)) {
      target = prevTa;
      off = String(prevTa.textContent || '').length;
    } else {
      target = document.querySelector('#outline .ta');
      off = 0;
    }
    if (target) { try { setCaretOffset(target, off); } catch (e) {} }
  }

  // 跨段加粗：一段一段来，用的是每一条自己的 contenteditable
  function boldPieces(pieces) {
    for (var i = 0; i < pieces.length; i++) {
      var p = pieces[i];
      var rg = rangeIn(p.ta, p.from, p.to);
      if (!rg) continue;
      try { p.ta.focus({ preventScroll: true }); } catch (err) { p.ta.focus(); }
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(rg);
      try {
        document.execCommand('styleWithCSS', false, false);
        document.execCommand('bold');
      } catch (err) { /* 老内核不支持就算了 */ }
      var row = p.ta.closest('.node');
      var rec = row ? S.index.get(row.dataset.id) : null;
      if (rec) {
        lockNodeCt(rec.n, false, Date.now());
        syncFromEl(rec.n, p.ta);
        rec.n.t = Date.now();
        updateEmpty(p.ta);
        refreshStamp(row, rec.n);
      }
    }
    markEdit();
    // 加粗完把跨段选区还回去，用户看得见自己选了哪一段
    try {
      var a = pointIn(pieces[0].ta, pieces[0].from);
      var b = pointIn(pieces[pieces.length - 1].ta, pieces[pieces.length - 1].to);
      window.getSelection().setBaseAndExtent(a.node, a.off, b.node, b.off);
    } catch (err) { /* 还回去失败就不还了 */ }
  }

  /* ================= 坚果云同步 ================= */

  var CLOUD = {
    busy: false,
    pending: false,
    pushTimer: null,
    pollTimer: null,
    pollStep: 0,
    foreground: true,
    state: null,
    seq: 1,
    callbacks: Object.create(null),
    pollSteps: [5000, 8000, 15000, 25000],
    desktopStatus: null,
    desktopCfg: null
  };

  function setSync(state, text) {
    S.syncState = state;
    S.syncText = text;
    var d = $('#syncDot');
    var t = $('#syncText');
    if (!d || !t) return;
    d.className = 'dot' + (state === 'on' ? ' on' : state === 'sync' ? ' sync' : state === 'bad' ? '' : '');
    if (state === 'bad') d.style.background = '#e56464';
    else d.style.background = '';
    t.textContent = text;
  }

  // 将同步后的文档列表安全合并进当前内存（保留同步过程中刚输入的新改动，同时允许远端删改干净生效）
  function applySyncedDocs(remoteDocs, snapshotTimes, skipSave) {
    if (!Array.isArray(remoteDocs)) return false;
    var liveMap = new Map();
    S.docs.forEach(function (d) { liveMap.set(d.id, d); });
    var changed = false;

    remoteDocs.forEach(function (rd) {
      if (!rd || !rd.id) return;
      if (rd.daily) rd.id = 'daily-' + rd.daily;
      var live = liveMap.get(rd.id);
      var liveT = Number((live && live.updatedAt) || 0);
      var remoteT = Number(rd.updatedAt || 0);
      var snapT = snapshotTimes ? Number(snapshotTimes.get(rd.id) || 0) : liveT;

      if (!live) {
        liveMap.set(rd.id, rd);
        changed = true;
      } else if (snapshotTimes && liveT > snapT) {
        // 同步途中用户又编辑了这篇：仅当远端也在同步中变了才做逐条合并
        if (remoteT !== snapT && remoteT > 0) {
          var m = (window.GangMerge && window.GangMerge.mergeDoc)
            ? window.GangMerge.mergeDoc(live, rd)
            : { doc: live, changed: false };
          liveMap.set(rd.id, m.doc);
          changed = true;
          CLOUD.pending = true;
        }
      } else if (remoteT !== liveT || !!rd.deleted !== !!live.deleted) {
        liveMap.set(rd.id, rd);
        changed = true;
      }
    });

    if (!changed) return false;
    S.docs = Array.from(liveMap.values());
    normalizeDocs();
    if (!skipSave) save(true);

    var focus = null;
    var active = document.activeElement;
    if (active && active.classList && active.classList.contains('ta')) {
      var row = active.closest('.node');
      if (row) {
        var cg = caretRange(active);
        focus = { id: row.dataset.id, caret: cg.end };
      }
    }
    var doc = cur();
    if (doc && !doc.deleted && doc.nodes && doc.nodes.length) {
      renderHeader();
      renderOutline(focus);
    } else {
      openDaily();
    }
    renderList();
    undoClear();
    undoPush();
    return true;
  }

  function applyRemote(remote) {
    // 桌面端主进程已完成三路合并并落盘，这里只刷新界面，不再反向覆盖主进程
    applySyncedDocs(remote, null, IS_DESKTOP);
  }

  // Android 原生 WebDAV 回调
  window.__gangDavCallback = function (id, code, body, etag, error) {
    var cb = CLOUD.callbacks[id];
    if (!cb) return;
    delete CLOUD.callbacks[id];
    cb({ code: Number(code) || 0, body: body || '', etag: etag || '', error: error || '' });
  };

  function androidDav(method, relPath, body, etag) {
    return new Promise(function (resolve) {
      if (!IS_ANDROID || !window.Native || !window.Native.davRequest) {
        resolve({ code: -1, body: '', etag: '', error: '当前版本不支持云同步' });
        return;
      }
      var id = CLOUD.seq++;
      CLOUD.callbacks[id] = resolve;
      try {
        window.Native.davRequest(id, method, relPath || '', body == null ? '' : String(body), etag || '');
      } catch (e) {
        delete CLOUD.callbacks[id];
        resolve({ code: -1, body: '', etag: '', error: String(e) });
      }
    });
  }

  function androidTransport() {
    return {
      get: function (rel, etag) { return androidDav('GET', rel, '', etag); },
      put: function (rel, body, etag) { return androidDav('PUT', rel, body, etag); },
      mkcol: function (rel) { return androidDav('MKCOL', rel ? (rel.replace(/\/+$/, '') + '/') : '', '', ''); }
    };
  }

  function loadAndroidSyncState() {
    if (CLOUD.state) return CLOUD.state;
    var raw = null;
    try {
      if (IS_ANDROID && window.Native && window.Native.loadSyncState) {
        raw = JSON.parse(window.Native.loadSyncState() || 'null');
      }
    } catch (e) { raw = null; }
    CLOUD.state = window.GangSync ? window.GangSync.normalizeState(raw) : { v: 2, snapshotId: '', etag: '', manifest: null, syncedAt: {}, lastSyncAt: 0 };
    return CLOUD.state;
  }

  function saveAndroidSyncState(st) {
    CLOUD.state = st;
    try {
      if (IS_ANDROID && window.Native && window.Native.saveSyncState) {
        window.Native.saveSyncState(JSON.stringify(st));
      }
    } catch (e) {}
  }

  function androidHasUnsynced() {
    var st = loadAndroidSyncState();
    for (var i = 0; i < S.docs.length; i++) {
      var d = S.docs[i];
      if (!d || !d.id) continue;
      if (Number(d.updatedAt || 0) > Number(st.syncedAt[d.id] || 0)) return true;
    }
    return false;
  }

  function scheduleAndroidPoll() {
    clearTimeout(CLOUD.pollTimer);
    CLOUD.pollTimer = null;
    if (!IS_ANDROID || !CLOUD.foreground) return;
    if (!window.Native || !window.Native.cloudConfigured || !window.Native.cloudConfigured()) return;
    var ms = CLOUD.pollSteps[Math.min(CLOUD.pollStep, CLOUD.pollSteps.length - 1)];
    CLOUD.pollTimer = setTimeout(function () {
      CLOUD.pollTimer = null;
      if (!CLOUD.foreground) return;
      syncNow(false);
    }, ms);
  }

  function syncNow(manual) {
    if (IS_DESKTOP && window.api && window.api.cloud) {
      if (manual) setSync('sync', '同步坚果云…');
      window.api.cloud.syncNow().then(function (r) {
        if (!r || !r.ok) {
          if (manual) toast((r && r.error) || '坚果云同步失败');
          return;
        }
        if (manual) toast('坚果云已同步');
      }).catch(function () {
        if (manual) toast('坚果云同步失败');
      });
      return;
    }

    if (!IS_ANDROID) {
      toast('本机模式不支持云同步');
      return;
    }
    if (!window.GangSync || !window.Native || !window.Native.cloudConfigured || !window.Native.cloudConfigured()) {
      setSync('idle', '未配置坚果云');
      if (manual) openSheet('sync');
      return;
    }
    if (CLOUD.busy) {
      CLOUD.pending = true;
      return;
    }

    CLOUD.busy = true;
    clearTimeout(CLOUD.pushTimer);
    CLOUD.pushTimer = null;
    if (manual || !S.lastSyncAt) setSync('sync', '同步坚果云…');

    var snapDocs = JSON.parse(JSON.stringify(S.docs));
    var snapTimes = new Map();
    snapDocs.forEach(function (d) { snapTimes.set(d.id, Number(d.updatedAt || 0)); });

    window.GangSync.syncOnce({
      transport: androidTransport(),
      docs: snapDocs,
      state: loadAndroidSyncState(),
      forceFull: !!manual
    }).then(function (res) {
      CLOUD.busy = false;
      if (!res || !res.ok) {
        var msg = (res && res.error) || '坚果云同步失败';
        setSync('bad', msg);
        if (manual) toast(msg);
        if (CLOUD.pending) {
          CLOUD.pending = false;
          scheduleSync(4000);
        } else if (CLOUD.foreground) {
          scheduleAndroidPoll();
        }
        return;
      }

      saveAndroidSyncState(res.state);
      S.lastSyncAt = Date.now();
      if (res.remoteChanged) {
        applySyncedDocs(res.docs, snapTimes, false);
      }

      if (res.uploaded > 0 || res.downloaded > 0) CLOUD.pollStep = 0;
      else if (CLOUD.pollStep < CLOUD.pollSteps.length - 1) CLOUD.pollStep++;

      setSync('on', '坚果云 ' + timeLabel(Date.now()));
      if (manual) toast('坚果云已同步');

      if (CLOUD.pending) {
        CLOUD.pending = false;
        scheduleSync(600);
      } else if (CLOUD.foreground) {
        scheduleAndroidPoll();
      }
    });
  }

  function scheduleSync(delayMs) {
    if (!IS_ANDROID) return;
    CLOUD.pollStep = 0;
    clearTimeout(CLOUD.pushTimer);
    CLOUD.pushTimer = setTimeout(function () {
      CLOUD.pushTimer = null;
      syncNow(false);
    }, delayMs != null ? delayMs : 1500);
  }

  window.__gangResume = function () {
    if (!IS_ANDROID) return;
    CLOUD.foreground = true;
    CLOUD.pollStep = 0;
    syncNow(false);
  };

  window.__gangPause = function () {
    if (!IS_ANDROID) return;
    CLOUD.foreground = false;
    clearTimeout(CLOUD.pollTimer);
    CLOUD.pollTimer = null;
    // 退到后台前立刻把未上传的改动推到坚果云，并完全停止轮询省电
    save(true);
    if (CLOUD.pushTimer || androidHasUnsynced()) {
      clearTimeout(CLOUD.pushTimer);
      CLOUD.pushTimer = null;
      syncNow(false);
    }
  };

  window.__gangBack = function () {
    if ($('#sheet').classList && $('#sheet').classList.contains('show')) { closeSheet(); return true; }
    if (document.body.classList.contains('drawer-open')) { closeDrawer(); return true; }
    if (S.zoom.length) { S.zoom = S.zoom.slice(0, -1); renderAll(); return true; }
    return false;
  };

  window.__gangOpenDaily = function () { openDaily(); };
  window.__gangOpenDoc = function (id) {
    if (!id || id === '__DAILY__') { openDaily(); return; }
    for (var i = 0; i < S.docs.length; i++) {
      if (S.docs[i] && S.docs[i].id === id && !S.docs[i].deleted) {
        openDoc(id);
        return;
      }
    }
    openDaily();
  };

  /* ================= 设置面板 ================= */

  var sheetKind = null;

  function openSheet(kind) {
    sheetKind = kind;
    renderSheet();
    $('#sheet').classList.add('show');
    $('#sheetMask').classList.add('show');
  }
  function closeSheet() {
    $('#sheet').classList.remove('show');
    $('#sheetMask').classList.remove('show');
    sheetKind = null;
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function appendAppearance(body) {
    body.appendChild(el('h4', null, '深色模式'));
    var dRow = el('div', 'seg');
    [['auto', '跟随系统'], ['on', '深色'], ['off', '浅色']].forEach(function (x) {
      var b = el('button', CFG.dark === x[0] ? 'on' : '', x[1]);
      b.onclick = function () { setDark(x[0]); };
      dRow.appendChild(b);
    });
    body.appendChild(dRow);
    body.appendChild(el('div', 'hint', '「跟随系统」会随手机或电脑的深色开关自动切换；顶栏的月亮按钮也能一键切。'));

    body.appendChild(el('h4', null, '浅色配色'));

    var sw = el('div', 'swatches');
    LIGHT_THEMES.forEach(function (t) {
      var b = el('button', 'swatch' + ((!isDark() && CFG.theme === t.id) ? ' on' : ''));
      b.style.background = t.bg;
      b.title = t.name;
      var i = document.createElement('i');
      i.style.background = t.dot;
      b.appendChild(i);
      b.onclick = function () {
        CFG.theme = t.id;
        if (isDark()) CFG.dark = 'off';   // 点浅色就是明确要浅色
        saveCFG();
        applyCFG();
        renderSheet();
      };
      sw.appendChild(b);
    });
    body.appendChild(sw);

    body.appendChild(el('h4', null, '字号'));
    var sizeRow = el('div', 'size-row');
    var rng = document.createElement('input');
    rng.type = 'range';
    rng.min = '12';
    rng.max = '24';
    rng.step = '0.5';
    rng.value = String(CFG.fs);
    var val = el('span', 'size-val', CFG.fs.toFixed(1) + 'px');
    rng.addEventListener('input', function () {
      CFG.fs = Number(rng.value);
      val.textContent = CFG.fs.toFixed(1) + 'px';
      applyCFG();
    });
    rng.addEventListener('change', function () { saveCFG(); });
    sizeRow.appendChild(rng);
    sizeRow.appendChild(val);
    body.appendChild(sizeRow);

    body.appendChild(el('h4', null, '行距'));
    var lhRow = el('div', 'seg');
    [['紧凑', 1.45], ['标准', 1.66], ['宽松', 1.95]].forEach(function (x) {
      var b = el('button', Math.abs(CFG.lh - x[1]) < 0.01 ? 'on' : '', x[0]);
      b.onclick = function () { CFG.lh = x[1]; saveCFG(); applyCFG(); renderSheet(); };
      lhRow.appendChild(b);
    });
    body.appendChild(lhRow);

    body.appendChild(el('h4', null, '字体'));
    var fRow = el('div', 'seg');
    FONTS.forEach(function (f) {
      var b = el('button', CFG.font === f.id ? 'on' : '', f.name);
      b.onclick = function () { CFG.font = f.id; saveCFG(); applyCFG(); renderSheet(); };
      fRow.appendChild(b);
    });
    body.appendChild(fRow);

    var pv = el('div', 'preview');
    pv.innerHTML = '正文就是这么大。<b>选中加粗</b>是这样，Ctrl+B 也行。';
    body.appendChild(pv);
  }

  function appendNutstoreSection(body, cfg) {
    cfg = cfg || {};
    body.appendChild(el('h4', null, '坚果云同步'));
    var stRow = el('div', 'row');
    stRow.appendChild(el('span', 'k', cfg.configured ? ('已连接 · ' + (cfg.email || '')) : '未配置'));
    stRow.appendChild(el('span', 'v', '/' + (cfg.folder || 'gang') + '/'));
    body.appendChild(stRow);

    var syncBtn = el('button', 'btn primary wide', '立即同步');
    syncBtn.style.marginTop = '6px';
    syncBtn.onclick = function () { syncNow(true); };
    body.appendChild(syncBtn);

    function fieldRow(label, id, val, placeholder, isPwd) {
      var r = el('div', 'row');
      r.appendChild(el('span', 'v', label));
      var inp = document.createElement('input');
      inp.id = id;
      inp.type = isPwd ? 'password' : 'text';
      inp.value = val || '';
      inp.placeholder = placeholder || '';
      inp.autocomplete = 'off';
      inp.spellcheck = false;
      inp.style.cssText = 'flex:1;min-width:0;border:0;background:none;outline:none;font:inherit;color:inherit;font-size:13px;text-align:right';
      r.appendChild(inp);
      body.appendChild(r);
      return inp;
    }

    body.appendChild(el('h4', null, 'WebDAV 账号'));
    var inpEmail = fieldRow('邮箱', 'nsEmail', cfg.email || '', '坚果云邮箱', false);
    var inpPass = fieldRow('应用密码', 'nsPass', '', cfg.hasPass ? '已保存（留空不改）' : '坚果云应用密码', true);
    var inpFolder = fieldRow('云端目录', 'nsFolder', cfg.folder || 'gang', 'gang', false);
    var inpBase = fieldRow('服务器', 'nsBase', cfg.base || 'https://dav.jianguoyun.com/dav/', 'https://dav.jianguoyun.com/dav/', false);

    var saveBtn = el('button', 'btn wide', '保存并测试连接');
    saveBtn.style.marginTop = '6px';
    saveBtn.onclick = function () {
      var payload = {
        email: inpEmail.value.trim(),
        pass: inpPass.value,
        folder: inpFolder.value.trim() || 'gang',
        base: inpBase.value.trim() || 'https://dav.jianguoyun.com/dav/'
      };
      if (!payload.email) { toast('请填写坚果云邮箱'); return; }
      if (!payload.pass && !cfg.hasPass) { toast('请填写应用密码'); return; }
      if (IS_DESKTOP && window.api && window.api.cloud) {
        toast('正在测试坚果云…');
        window.api.cloud.saveConfig(payload).then(function (r) {
          if (!r || !r.ok) { toast((r && r.error) || '连接失败'); return; }
          window.api.cloud.config().then(function (c) { CLOUD.desktopCfg = c; if (sheetKind) renderSheet(); });
          toast('坚果云已连接并开始同步');
        });
      } else if (IS_ANDROID && window.Native && window.Native.configureCloud) {
        var ok = window.Native.configureCloud(payload.email, payload.pass, payload.base, payload.folder);
        if (!ok) { toast('配置格式不对'); return; }
        CLOUD.state = null;
        try { window.Native.saveSyncState(''); } catch (e) {}
        toast('已保存，正在同步…');
        syncNow(true);
        if (sheetKind) renderSheet();
      }
    };
    body.appendChild(saveBtn);
    body.appendChild(el('div', 'hint', '手机与电脑的修改均直接实时增量同步到坚果云（单篇仅几 KB），切到后台自动暂停轮询，不耗电。'));

    body.appendChild(el('h4', null, '定时归类与整理'));
    var autoSt = readAiAutoState();
    var autoRow = el('div', 'row');
    autoRow.appendChild(el('span', 'k', autoSt.fullScanDone ? '已开启（每 3 小时自动检测）' : '等待首次全量遍历'));
    autoRow.appendChild(el('span', 'v', autoSt.lastRunAt ? ('上次 ' + stampLabel(autoSt.lastRunAt)) : '尚未检测'));
    body.appendChild(autoRow);
    var autoBtn = el('button', 'btn wide', S.aiBusy ? '正在整理中…' : '立即检测并整理');
    autoBtn.disabled = !!S.aiBusy;
    autoBtn.onclick = function () {
      closeSheet();
      runAutoAiCheck({ manual: true, forceFull: !autoSt.fullScanDone });
    };
    body.appendChild(autoBtn);
    body.appendChild(el('div', 'hint', '每 3 小时自动检测更新的日记、直接写在日记本里的内容，以及新建/改过描述的日记本；一条内容可同时归入多个日记本。'));
  }

  /* ================= DeepSeek AI 日记归类与定时整理 ================= */

  var AI_DEFAULT_MODEL = 'deepseek-v4.1-flash';
  var AI_AUTO_KEY = 'gang.aiAuto.v1';
  var AI_AUTO_INTERVAL = 3 * 60 * 60 * 1000; // 3 小时
  var AI_IDLE_GUARD_MS = 45000;              // 正在输入 45 秒内不自动打扰
  var AI_REQ = { seq: 1, callbacks: Object.create(null) };
  var aiAutoDeferTimer = null;

  function readAiAutoState() {
    try {
      var raw = JSON.parse(localStorage.getItem(AI_AUTO_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        return {
          fullScanDone: !!raw.fullScanDone,
          lastRunAt: Number(raw.lastRunAt || 0),
          docFingerprints: (raw.docFingerprints && typeof raw.docFingerprints === 'object') ? raw.docFingerprints : {},
          journalDescMap: (raw.journalDescMap && typeof raw.journalDescMap === 'object') ? raw.journalDescMap : {}
        };
      }
    } catch (e) {}
    return { fullScanDone: false, lastRunAt: 0, docFingerprints: {}, journalDescMap: {} };
  }

  function saveAiAutoState(st) {
    try { localStorage.setItem(AI_AUTO_KEY, JSON.stringify(st)); } catch (e) {}
  }

  function journalDescSig(j) {
    return hashEntryText(String((j && j.title) || '').trim() + '|' + String((j && j.desc) || '').trim());
  }

  window.__gangAiCallback = function (id, code, body, error) {
    var cb = AI_REQ.callbacks[id];
    if (!cb) return;
    delete AI_REQ.callbacks[id];
    var c = Number(code) || 0;
    cb({ ok: c >= 200 && c < 300, code: c, body: body || '', error: error || '' });
  };

  function callAiChat(bodyObj) {
    var bodyStr = JSON.stringify(bodyObj);
    if (IS_DESKTOP && window.api && window.api.ai && window.api.ai.chat) {
      return window.api.ai.chat({ body: bodyStr });
    }
    if (IS_ANDROID && window.Native && window.Native.aiRequest) {
      return new Promise(function (resolve) {
        var id = AI_REQ.seq++;
        AI_REQ.callbacks[id] = resolve;
        try {
          window.Native.aiRequest(id, '', '', bodyStr);
        } catch (e) {
          delete AI_REQ.callbacks[id];
          resolve({ ok: false, code: -1, body: '', error: String(e) });
        }
      });
    }
    return Promise.resolve({ ok: false, code: -1, body: '', error: '当前环境不支持调用 DeepSeek API' });
  }

  function hashEntryText(str) {
    var s = String(str || '');
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return s.length + ':' + h.toString(36);
  }

  function serializeDailyEntry(n) {
    var lines = [];
    var main = String((n && n.text) || '').trim();
    if (main) lines.push(main);
    (function walkKids(kids, depth) {
      if (!kids || !kids.length) return;
      var pad = '';
      for (var d = 0; d < depth; d++) pad += '  ';
      for (var i = 0; i < kids.length; i++) {
        var k = kids[i];
        var t = String((k && k.text) || '').trim();
        if (t) lines.push(pad + '- ' + t);
        walkKids(k && k.children, depth + 1);
      }
    })(n && n.children, 1);
    var origText = lines.join('\n').trim();
    var hasKids = !!(n && n.children && n.children.length);
    var origHtml = (!hasKids && n && n.html) ? cleanHTML(n.html) : '';
    return { origText: origText, origHtml: origHtml };
  }

  function entryDateTs(dailyDoc, srcNode) {
    var key = String((dailyDoc && dailyDoc.daily) || todayKey());
    var rawTs = Number((srcNode && (srcNode.ct || srcNode.t)) || 0);
    if (rawTs > 0 && todayKey(new Date(rawTs)) === key) return rawTs;
    var p = key.split('-').map(Number);
    var ref = rawTs > 0 ? new Date(rawTs) : new Date();
    return new Date(p[0], (p[1] || 1) - 1, p[2] || 1, ref.getHours(), ref.getMinutes(), ref.getSeconds()).getTime();
  }

  function findAllFiledNodesBySrc(srcKey) {
    var hits = [];
    for (var i = 0; i < S.docs.length; i++) {
      var d = S.docs[i];
      if (!d || d.deleted || !d.journal) continue;
      (function walk(arr) {
        if (!arr) return;
        for (var j = 0; j < arr.length; j++) {
          if (arr[j] && arr[j].aiSrc === srcKey) {
            hits.push({ doc: d, arr: arr, idx: j, node: arr[j] });
          }
          walk(arr[j] && arr[j].children);
        }
      })(d.nodes);
    }
    return hits;
  }

  function copyInlineImgs(fromDoc, toDoc, html) {
    if (!fromDoc || !fromDoc.imgs || !toDoc || !html) return;
    var re = /data-i="([^"]+)"/g;
    var m;
    while ((m = re.exec(html)) !== null) {
      var id = m[1];
      if (fromDoc.imgs[id]) {
        toDoc.imgs = toDoc.imgs || {};
        if (!toDoc.imgs[id]) toDoc.imgs[id] = fromDoc.imgs[id];
      }
    }
  }

  function extractAiJson(rawContent) {
    var s = String(rawContent || '').trim();
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    try { return JSON.parse(s); } catch (e) {}
    var a = s.indexOf('{');
    var b = s.lastIndexOf('}');
    if (a >= 0 && b > a) {
      try { return JSON.parse(s.slice(a, b + 1)); } catch (e2) {}
    }
    return null;
  }

  function parseItemTargets(it, journalById, fallbackText) {
    var out = [];
    var seen = Object.create(null);
    var sharedSum = String((it && it.summary) || '').replace(/\r?\n+/g, ' ').trim();
    var pushTarget = function (docId, sum) {
      var id = (typeof docId === 'string') ? docId.trim() : '';
      if (!id || !journalById[id] || seen[id]) return;
      seen[id] = true;
      var s = String(sum || sharedSum || '').replace(/\r?\n+/g, ' ').trim();
      if (!s) s = String(fallbackText || '').split('\n')[0].trim();
      out.push({ docId: id, summary: s });
    };
    if (it && Array.isArray(it.targets)) {
      it.targets.forEach(function (t) {
        if (typeof t === 'string') pushTarget(t, sharedSum);
        else if (t && typeof t === 'object') pushTarget(t.docId || t.id, t.summary);
      });
    }
    if (!out.length && it && Array.isArray(it.docIds)) {
      it.docIds.forEach(function (id) { pushTarget(id, sharedSum); });
    }
    if (!out.length && it && typeof it.docId === 'string') {
      pushTarget(it.docId, sharedSum);
    }
    return out;
  }

  function upsertFiledEntry(targetDoc, srcDoc, srcKey, srcDate, hash, origText, origHtml, summary, ctTs, existingHit) {
    var nowTs = Date.now();
    if (existingHit && existingHit.doc && existingHit.doc.id === targetDoc.id) {
      var exNode = existingHit.node;
      exNode.text = summary;
      exNode.aiSum = summary;
      exNode.aiOrig = origText;
      if (origHtml) exNode.aiOrigHtml = origHtml;
      else delete exNode.aiOrigHtml;
      if (exNode.html) delete exNode.html;
      exNode.aiSrc = srcKey;
      exNode.aiSrcDate = srcDate;
      exNode.aiSrcHash = hash;
      exNode.ct = ctTs;
      exNode.t = nowTs;
      copyInlineImgs(srcDoc, targetDoc, origHtml);
      return;
    }
    var fresh = {
      id: uid('n'),
      text: summary,
      aiSum: summary,
      aiOrig: origText,
      aiSrc: srcKey,
      aiSrcDate: srcDate,
      aiSrcHash: hash,
      children: [],
      collapsed: false,
      ct: ctTs,
      t: nowTs
    };
    if (origHtml) {
      fresh.aiOrigHtml = origHtml;
      copyInlineImgs(srcDoc, targetDoc, origHtml);
    }
    while (targetDoc.nodes.length > 0 && !nodeHasContent(targetDoc.nodes[0]) && !(targetDoc.nodes[0].children && targetDoc.nodes[0].children.length)) {
      targetDoc.nodes.shift();
    }
    targetDoc.nodes.push(fresh);
  }

  function classifyDailyDocAsync(doc, targetJournals, opts) {
    opts = opts || {};
    var journals = (targetJournals || []).filter(function (d) { return d && d.journal && !d.deleted; });
    if (!doc || !doc.daily || !journals.length) {
      return Promise.resolve({ ok: true, skipped: true, matched: 0, filed: 0, unmatched: 0, groupCounts: Object.create(null), touchedDocs: new Map() });
    }
    var targetIdSet = Object.create(null);
    journals.forEach(function (j) { targetIdSet[j.id] = true; });
    var nowMs = Date.now();
    var guardMs = Number(opts.skipActiveEditMs || 0);

    var entries = [];
    var skippedActive = false;
    (doc.nodes || []).forEach(function (n) {
      var ser = serializeDailyEntry(n);
      if (!ser.origText) return;
      if (guardMs > 0 && n.t && (nowMs - Number(n.t)) < guardMs) { skippedActive = true; return; }
      var srcKey = doc.daily + ':' + n.id;
      var existingList = findAllFiledNodesBySrc(srcKey);
      entries.push({
        idx: entries.length,
        node: n,
        origText: ser.origText,
        origHtml: ser.origHtml,
        hash: hashEntryText(ser.origText),
        srcKey: srcKey,
        existingList: existingList
      });
    });

    if (!entries.length) {
      return Promise.resolve({ ok: true, empty: true, skippedActive: skippedActive, matched: 0, filed: 0, unmatched: 0, groupCounts: Object.create(null), touchedDocs: new Map() });
    }

    var pending = entries.filter(function (e) {
      if (opts.forceAll) return true;
      if (opts.subsetOnly) {
        return journals.some(function (j) {
          return !e.existingList.some(function (h) { return h.doc.id === j.id && h.node.aiSrcHash === e.hash; });
        });
      }
      if (!e.existingList.length) return true;
      return e.existingList.some(function (h) { return h.node.aiSrcHash !== e.hash; });
    });

    if (!pending.length) {
      return Promise.resolve({ ok: true, allDone: true, skippedActive: skippedActive, entries: entries, matched: 0, filed: 0, unmatched: 0, groupCounts: Object.create(null), touchedDocs: new Map() });
    }

    var journalById = Object.create(null);
    journals.forEach(function (j) { journalById[j.id] = j; });
    var journalLines = journals.map(function (j, i) {
      var desc = String(j.desc || '').trim();
      return (i + 1) + '. id="' + j.id + '" | 标题：' + (j.title || '无标题') +
        ' | 收录描述：' + (desc || '（未填描述，仅在标题高度契合时才归入）');
    }).join('\n');

    var sysPrompt =
      '你是私人日记整理助手，负责将用户每日例行日记中的每条记录精准归类到对应的「日记本」中，并提炼精辟总结。\n' +
      '规则：\n' +
      '1. 严格以各日记本的「收录描述」为首要依据判断匹配度；若某日记本未填描述，仅当条目与标题高度契合时才归入。\n' +
      '2. 【支持一对多归类】：一条日记如果同时契合多个日记本（例如既包含「灵感」创意，又包含自我「改进」反思），可以同时归入多个日记本，在 targets 数组里列出所有真正契合的目标（通常 1~3 个，绝不把不相关的强行塞进去）。\n' +
      '3. 若某条日记与列表中的所有日记本都不匹配，targets 必须返回空数组 []，绝不强行归类。\n' +
      '4. 对每个匹配的日记本，输出一句精辟、凝练、有洞察力的中文总结（summary）：去除口水话与冗余铺垫，直击核心事件、关键观点、结论或行动点，保留关键专有名词与数字，不编造原文没有的信息，长度控制在 12～48 字以内（信息量极大时可略宽，但必须明显比原文更精炼）。\n' +
      '5. 严格返回 JSON 对象，不要输出任何额外解释：{"items":[{"idx":0,"targets":[{"docId":"目标id","summary":"精辟总结"}]}]}。';

    var BATCH_SIZE = 24;
    var batches = [];
    for (var b = 0; b < pending.length; b += BATCH_SIZE) {
      batches.push(pending.slice(b, b + BATCH_SIZE));
    }

    var touchedDocs = new Map();
    var groupCounts = Object.create(null);
    var matched = 0;
    var filed = 0;
    var unmatched = 0;

    return batches.reduce(function (chain, batch) {
      return chain.then(function (prev) {
        if (!prev.ok) return prev;
        var entryByIdx = Object.create(null);
        batch.forEach(function (e) { entryByIdx[e.idx] = e; });
        var entryLines = batch.map(function (e) { return '[' + e.idx + '] ' + e.origText; }).join('\n\n');
        var userPrompt =
          '目标日记本列表：\n' + journalLines + '\n\n' +
          '例行日记（' + doc.daily + '）待归类条目：\n' + entryLines;

        return callAiChat({
          model: AI_DEFAULT_MODEL,
          temperature: 0.25,
          max_tokens: 2800,
          reasoning_effort: 'none',
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: sysPrompt },
            { role: 'user', content: userPrompt }
          ]
        }).then(function (res) {
          if (!res || !res.ok) {
            return { ok: false, error: (res && res.error) ? res.error : ('AI 接口错误（' + (res ? res.code : 0) + '）') };
          }
          var outer = null;
          try { outer = JSON.parse(res.body || '{}'); } catch (e) { outer = null; }
          var content = outer && outer.choices && outer.choices[0] && outer.choices[0].message
            ? outer.choices[0].message.content : '';
          var parsed = extractAiJson(content);
          var items = (parsed && Array.isArray(parsed.items)) ? parsed.items : null;
          if (!items) return { ok: false, error: 'AI 返回格式无法解析' };

          var handled = Object.create(null);
          items.forEach(function (it) {
            if (!it || typeof it !== 'object') return;
            var idx = Number(it.idx);
            var entry = entryByIdx[idx];
            if (!entry || handled[idx]) return;
            handled[idx] = true;

            var targets = parseItemTargets(it, journalById, entry.origText);
            if (!targets.length) {
              unmatched++;
              return;
            }

            var existingByDocId = Object.create(null);
            entry.existingList.forEach(function (h) {
              if (h && h.doc) existingByDocId[h.doc.id] = h;
            });
            var ctTs = entryDateTs(doc, entry.node);
            var newTargetIds = Object.create(null);

            targets.forEach(function (tg) {
              var targetDoc = journalById[tg.docId];
              if (!targetDoc) return;
              newTargetIds[tg.docId] = true;
              upsertFiledEntry(
                targetDoc, doc, entry.srcKey, doc.daily, entry.hash,
                entry.origText, entry.origHtml, tg.summary, ctTs,
                existingByDocId[tg.docId] || null
              );
              touchedDocs.set(targetDoc.id, targetDoc);
              groupCounts[targetDoc.id] = (groupCounts[targetDoc.id] || 0) + 1;
              filed++;
            });

            // 仅在全量重排时，清理不再匹配的旧归类副本
            if (!opts.subsetOnly && opts.forceAll) {
              entry.existingList.forEach(function (h) {
                if (!h || !h.doc || newTargetIds[h.doc.id]) return;
                var pos = h.arr.indexOf(h.node);
                if (pos >= 0) {
                  h.arr.splice(pos, 1);
                  if (!h.doc.nodes.length) h.doc.nodes.push(newNode());
                  touchedDocs.set(h.doc.id, h.doc);
                }
              });
            }
            matched++;
          });

          batch.forEach(function (e) { if (!handled[e.idx]) unmatched++; });
          return { ok: true };
        });
      });
    }, Promise.resolve({ ok: true })).then(function (finalRes) {
      if (!finalRes.ok) return finalRes;
      return { ok: true, skippedActive: skippedActive, matched: matched, filed: filed, unmatched: unmatched, groupCounts: groupCounts, touchedDocs: touchedDocs };
    });
  }

  // 直接写在 + 号创建的日记本里的内容：定时整理总结，且若契合其他日记本也可跨本归入
  function organizeJournalDocAsync(jDoc, allJournals, opts) {
    opts = opts || {};
    if (!jDoc || !jDoc.journal || jDoc.deleted) {
      return Promise.resolve({ ok: true, summarized: 0, crossFiled: 0, touchedDocs: new Map() });
    }
    var nowMs = Date.now();
    var guardMs = Number(opts.skipActiveEditMs || 0);
    var otherJournals = (opts.subsetCrossJournals || allJournals || []).filter(function (d) {
      return d && d.journal && !d.deleted && d.id !== jDoc.id;
    });
    var crossSet = Object.create(null);
    otherJournals.forEach(function (j) { crossSet[j.id] = j; });

    var entries = [];
    var skippedActive = false;
    var selfPrefix = 'self:' + jDoc.id + ':';
    (function walkJournal(arr) {
      if (!arr || !arr.length) return;
      for (var i = 0; i < arr.length; i++) {
        var n = arr[i];
        if (!n) continue;
        // 跳过由每日日记归类进来的节点（它们由 classifyDailyDocAsync 维护）
        var skipSelf = n.aiSrc && n.aiSrc.indexOf(selfPrefix) !== 0;
        if (!skipSelf) {
          if (guardMs > 0 && n.t && (nowMs - Number(n.t)) < guardMs) {
            skippedActive = true;
          } else {
            var hasOrig = nodeHasAiOrig(n);
            var rawText = hasOrig ? String(n.aiOrig || '').trim() : String(n.text || '').trim();
            if (rawText && rawText.length >= 10) {
              var rawHtml = hasOrig ? (n.aiOrigHtml || '') : (n.html ? cleanHTML(n.html) : '');
              var hash = hashEntryText(rawText);
              var srcKey = selfPrefix + n.id;

              var needSelfSum = !hasOrig || (n.aiSrcHash && n.aiSrcHash !== hash);
              var existingCross = findAllFiledNodesBySrc(srcKey).filter(function (h) { return h.doc.id !== jDoc.id; });
              var needCross = !!(opts.subsetCrossJournals && otherJournals.length && otherJournals.some(function (oj) {
                return !existingCross.some(function (h) { return h.doc.id === oj.id && h.node.aiSrcHash === hash; });
              }));

              if (needSelfSum || needCross || opts.forceAll) {
                entries.push({
                  idx: entries.length,
                  node: n,
                  rawText: rawText,
                  rawHtml: rawHtml,
                  hash: hash,
                  srcKey: srcKey,
                  needSelfSum: needSelfSum || !!opts.forceAll,
                  existingCross: existingCross
                });
              }
            }
          }
        }
        if (n.children && n.children.length) walkJournal(n.children);
      }
    })(jDoc.nodes);

    if (!entries.length) {
      return Promise.resolve({ ok: true, skippedActive: skippedActive, summarized: 0, crossFiled: 0, touchedDocs: new Map() });
    }

    var otherLines = otherJournals.length
      ? otherJournals.map(function (j, i) {
          var desc = String(j.desc || '').trim();
          return (i + 1) + '. id="' + j.id + '" | 标题：' + (j.title || '无标题') +
            ' | 收录描述：' + (desc || '（未填描述，仅在标题高度契合时才归入）');
        }).join('\n')
      : '（无其他日记本）';

    var sysPrompt =
      '你是私人日记整理助手，负责帮用户整理直接写在「' + (jDoc.title || '日记本') + '」中的记录。\n' +
      '规则：\n' +
      '1. 对每条记录，输出一句精辟、凝练、有洞察力的中文总结（summary）：去除口水话和冗余铺垫，直击核心观点、结论、灵感或行动点，保留关键专有名词与数字，不编造原文没有的信息，长度控制在 12～48 字以内。\n' +
      '2. 同时检查该条内容是否也高度契合「其他日记本」的收录描述（支持一条归入多个日记本）：如果确实契合，在 extraTargets 数组里列出对应的目标和总结；如果不契合或无其他日记本，extraTargets 返回 []，绝不强行归类。\n' +
      '3. 严格返回 JSON 对象，不要输出任何额外解释：{"items":[{"idx":0,"summary":"精辟总结","extraTargets":[{"docId":"其他日记本id","summary":"针对该日记本的总结"}]}]}。';

    var BATCH_SIZE = 20;
    var batches = [];
    for (var b = 0; b < entries.length; b += BATCH_SIZE) batches.push(entries.slice(b, b + BATCH_SIZE));

    var touchedDocs = new Map();
    var summarized = 0;
    var crossFiled = 0;

    return batches.reduce(function (chain, batch) {
      return chain.then(function (prev) {
        if (!prev.ok) return prev;
        var byIdx = Object.create(null);
        batch.forEach(function (e) { byIdx[e.idx] = e; });
        var entryLines = batch.map(function (e) { return '[' + e.idx + '] ' + e.rawText; }).join('\n\n');
        var userPrompt =
          '当前日记本：' + (jDoc.title || '无标题') + '（描述：' + (String(jDoc.desc || '').trim() || '无') + '）\n' +
          '其他日记本列表：\n' + otherLines + '\n\n' +
          '待整理记录：\n' + entryLines;

        return callAiChat({
          model: AI_DEFAULT_MODEL,
          temperature: 0.25,
          max_tokens: 2600,
          reasoning_effort: 'none',
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: sysPrompt },
            { role: 'user', content: userPrompt }
          ]
        }).then(function (res) {
          if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'AI 接口错误' };
          var outer = null;
          try { outer = JSON.parse(res.body || '{}'); } catch (e) { outer = null; }
          var content = outer && outer.choices && outer.choices[0] && outer.choices[0].message
            ? outer.choices[0].message.content : '';
          var parsed = extractAiJson(content);
          var items = (parsed && Array.isArray(parsed.items)) ? parsed.items : null;
          if (!items) return { ok: false, error: 'AI 返回格式无法解析' };

          items.forEach(function (it) {
            if (!it || typeof it !== 'object') return;
            var entry = byIdx[Number(it.idx)];
            if (!entry) return;
            var summary = String(it.summary || '').replace(/\r?\n+/g, ' ').trim();
            if (!summary) summary = entry.rawText.split('\n')[0].trim();

            if (entry.needSelfSum) {
              var n = entry.node;
              if (!n.ct) n.ct = n.t || Date.now();
              n.aiOrig = entry.rawText;
              if (entry.rawHtml) n.aiOrigHtml = entry.rawHtml;
              else delete n.aiOrigHtml;
              n.text = summary;
              n.aiSum = summary;
              if (n.html) delete n.html;
              n.aiSrc = entry.srcKey;
              n.aiSrcDate = nodeDateKey(n);
              n.aiSrcHash = entry.hash;
              n.t = Date.now();
              touchedDocs.set(jDoc.id, jDoc);
              summarized++;
            }

            if (Array.isArray(it.extraTargets) && it.extraTargets.length) {
              var existingByDoc = Object.create(null);
              entry.existingCross.forEach(function (h) { if (h && h.doc) existingByDoc[h.doc.id] = h; });
              var ctTs = Number(entry.node.ct || entry.node.t || Date.now());
              var dk = nodeDateKey(entry.node);
              var extras = parseItemTargets({ targets: it.extraTargets, summary: summary }, crossSet, entry.rawText);
              extras.forEach(function (tg) {
                var td = crossSet[tg.docId];
                if (!td) return;
                upsertFiledEntry(
                  td, jDoc, entry.srcKey, dk, entry.hash,
                  entry.rawText, entry.rawHtml, tg.summary, ctTs,
                  existingByDoc[tg.docId] || null
                );
                touchedDocs.set(td.id, td);
                crossFiled++;
              });
            }
          });
          return { ok: true };
        });
      });
    }, Promise.resolve({ ok: true })).then(function (finalRes) {
      if (!finalRes.ok) return finalRes;
      return { ok: true, skippedActive: skippedActive, summarized: summarized, crossFiled: crossFiled, touchedDocs: touchedDocs };
    });
  }

  function runAiCategorize(forceAll) {
    if (S.aiBusy) return;
    var doc = cur();
    if (!doc || !doc.daily) {
      toast('请在每日例行日记中使用归类');
      return;
    }

    var journals = S.docs.filter(function (d) { return d && d.journal && !d.deleted; });
    if (!journals.length) {
      toast('还没有日记本，先点侧栏「日记」旁的 + 创建一个');
      return;
    }

    var journalById = Object.create(null);
    journals.forEach(function (j) { journalById[j.id] = j; });

    S.aiBusy = true;
    renderHeader();

    classifyDailyDocAsync(doc, journals, { forceAll: !!forceAll, subsetOnly: false, silent: false }).then(function (r) {
      S.aiBusy = false;
      if (!r || !r.ok) {
        renderHeader();
        toast('归类失败：' + ((r && r.error) || '未知错误'));
        return;
      }
      if (r.empty) {
        renderHeader();
        toast('这篇日记里还没有内容可归类');
        return;
      }
      if (r.allDone) {
        renderHeader();
        var now = Date.now();
        if (now - S.aiLastAllDoneAt < 6500) {
          S.aiLastAllDoneAt = 0;
          runAiCategorize(true);
        } else {
          S.aiLastAllDoneAt = now;
          toast('这篇日记已全部归类，6秒内再点一次可重新整理');
        }
        return;
      }
      S.aiLastAllDoneAt = 0;

      r.touchedDocs.forEach(function (td) {
        sortJournalNodes(td);
        touch(td);
      });

      if (r.touchedDocs.size > 0) {
        save(true);
        scheduleSync();
        renderList();
      }

      var groups = Object.keys(r.groupCounts).map(function (id) {
        return { docId: id, title: (journalById[id] && journalById[id].title) || '无标题', count: r.groupCounts[id] };
      });
      S.aiBanner = {
        dailyId: doc.id,
        matched: r.matched,
        unmatched: r.unmatched,
        groups: groups
      };
      renderHeader();

      if (r.matched > 0) {
        var names = groups.map(function (g) { return '「' + g.title + '」'; }).join('');
        toast('已归类 ' + r.matched + ' 条至' + names + (r.unmatched > 0 ? '，' + r.unmatched + ' 条未匹配' : ''));
      } else {
        toast('未找到匹配的日记本，可在日记本标题旁补充描述');
      }
    }).catch(function (err) {
      S.aiBusy = false;
      renderHeader();
      toast('归类出错：' + (err && err.message ? err.message : '未知错误'));
    });
  }

  function runAutoAiCheck(opts) {
    opts = opts || {};
    if (S.aiBusy) {
      if (opts.manual) toast('正在归类整理中，请稍候');
      return;
    }
    var now = Date.now();
    if (!opts.manual && S.lastEdit && (now - S.lastEdit) < AI_IDLE_GUARD_MS) {
      clearTimeout(aiAutoDeferTimer);
      aiAutoDeferTimer = setTimeout(function () { runAutoAiCheck(opts); }, 60000);
      return;
    }

    var journals = S.docs.filter(function (d) { return d && d.journal && !d.deleted; });
    var dailies = S.docs.filter(function (d) { return d && d.daily && !d.deleted; })
      .sort(function (a, b) { return String(b.daily || '').localeCompare(String(a.daily || '')); });
    if (!journals.length) {
      if (opts.manual) toast('还没有创建日记本，先点侧栏 + 号创建一个吧');
      return;
    }

    var st = readAiAutoState();
    var isFirstFull = !st.fullScanDone || !!opts.forceFull;
    var guardMs = opts.manual ? 0 : AI_IDLE_GUARD_MS;

    var tasks = [];
    var seenDailyIds = Object.create(null);

    if (isFirstFull) {
      // 第一次：遍历全部每日会话 + 全部 +号创建的日记本
      dailies.forEach(function (d) {
        seenDailyIds[d.id] = true;
        tasks.push({ docId: d.id, fn: function () {
          return classifyDailyDocAsync(d, journals, { forceAll: false, subsetOnly: false, silent: true, skipActiveEditMs: guardMs });
        } });
      });
      journals.forEach(function (j) {
        tasks.push({ docId: j.id, fn: function () {
          return organizeJournalDocAsync(j, journals, { forceAll: false, silent: true, skipActiveEditMs: guardMs });
        } });
      });
    } else {
      // 后续每 3 小时：检查更新过的日记、更新/未整理的日记本、以及新创建/改过描述的带描述日记本
      var newDescribedJournals = journals.filter(function (j) {
        return String(j.desc || '').trim().length > 0 && st.journalDescMap[j.id] !== journalDescSig(j);
      });

      dailies.forEach(function (d) {
        var prevU = Number(st.docFingerprints[d.id] || 0);
        if (Number(d.updatedAt || 0) > prevU) {
          seenDailyIds[d.id] = true;
          tasks.push({ docId: d.id, fn: function () {
            return classifyDailyDocAsync(d, journals, { forceAll: false, subsetOnly: false, silent: true, skipActiveEditMs: guardMs });
          } });
        }
      });

      if (newDescribedJournals.length) {
        dailies.forEach(function (d) {
          if (seenDailyIds[d.id]) return;
          tasks.push({ docId: d.id, fn: function () {
            return classifyDailyDocAsync(d, newDescribedJournals, { forceAll: false, subsetOnly: true, silent: true, skipActiveEditMs: guardMs });
          } });
        });
      }

      journals.forEach(function (j) {
        var prevU = Number(st.docFingerprints[j.id] || 0);
        var updated = Number(j.updatedAt || 0) > prevU;
        if (updated || newDescribedJournals.length) {
          tasks.push({ docId: j.id, fn: function () {
            return organizeJournalDocAsync(j, journals, {
              forceAll: false,
              silent: true,
              skipActiveEditMs: guardMs,
              subsetCrossJournals: updated ? null : newDescribedJournals
            });
          } });
        }
      });
    }

    if (!tasks.length) {
      var reorderedOnly = new Map();
      journals.forEach(function (j) {
        if (sortJournalNodes(j)) {
          touch(j);
          reorderedOnly.set(j.id, j);
        }
      });
      if (reorderedOnly.size > 0) {
        save(true);
        scheduleSync();
        renderList();
        var active0 = cur();
        var editingNow0 = !!(document.activeElement && document.activeElement.classList && document.activeElement.classList.contains('ta'));
        if (active0 && reorderedOnly.has(active0.id) && !editingNow0) {
          renderOutline();
        }
        reorderedOnly.forEach(function (td, id) {
          st.docFingerprints[id] = Number(td.updatedAt || 0);
        });
      }
      st.lastRunAt = Date.now();
      saveAiAutoState(st);
      if (opts.manual) {
        toast(reorderedOnly.size > 0 ? ('已按日期顺序整理 ' + reorderedOnly.size + ' 个日记本') : '所有会话已是最新，暂无需要整理的内容');
      }
      return;
    }

    S.aiBusy = true;
    renderHeader();
    if (opts.manual) toast(isFirstFull ? '开始首次全量遍历整理…' : '正在检测并整理更新内容…');

    var allTouched = new Map();
    var skippedDocIds = Object.create(null);
    var totalFiled = 0;
    var totalSum = 0;
    var hadError = false;

    tasks.reduce(function (chain, item) {
      return chain.then(function () {
        return item.fn().then(function (r) {
          if (!r || !r.ok) { hadError = true; return; }
          if (r.skippedActive && item.docId) skippedDocIds[item.docId] = true;
          if (r.filed) totalFiled += r.filed;
          if (r.crossFiled) totalFiled += r.crossFiled;
          if (r.summarized) totalSum += r.summarized;
          if (r.touchedDocs) r.touchedDocs.forEach(function (td, id) { allTouched.set(id, td); });
        }).catch(function () { hadError = true; });
      });
    }, Promise.resolve()).then(function () {
      S.aiBusy = false;

      var reorderedCount = 0;
      allTouched.forEach(function (td) {
        if (sortJournalNodes(td)) reorderedCount++;
        touch(td);
      });
      journals.forEach(function (j) {
        if (!allTouched.has(j.id) && sortJournalNodes(j)) {
          allTouched.set(j.id, j);
          touch(j);
          reorderedCount++;
        }
      });

      if (allTouched.size > 0) {
        save(true);
        scheduleSync();
        renderList();
        var active = cur();
        var editingNow = !!(document.activeElement && document.activeElement.classList && document.activeElement.classList.contains('ta'));
        if (active && allTouched.has(active.id) && !editingNow) {
          renderOutline();
        }
      }
      renderHeader();

      if (!hadError) {
        st.fullScanDone = true;
        st.lastRunAt = Date.now();
        var fps = {};
        var jMap = {};
        S.docs.forEach(function (d) {
          if (!d || d.deleted) return;
          if (d.daily || d.journal) {
            fps[d.id] = skippedDocIds[d.id] ? Number(st.docFingerprints[d.id] || 0) : Number(d.updatedAt || 0);
          }
          if (d.journal && String(d.desc || '').trim()) jMap[d.id] = journalDescSig(d);
        });
        st.docFingerprints = fps;
        st.journalDescMap = jMap;
        saveAiAutoState(st);
      }

      if (totalFiled > 0 || totalSum > 0 || reorderedCount > 0) {
        var parts = [];
        if (totalFiled > 0) parts.push('归类 ' + totalFiled + ' 条');
        if (totalSum > 0) parts.push('总结 ' + totalSum + ' 条');
        if (reorderedCount > 0) parts.push('日期排序 ' + reorderedCount + ' 本');
        toast((opts.manual ? '整理完成：' : '定时整理完成：') + parts.join('，'));
      } else if (opts.manual) {
        toast(hadError ? '部分内容检测出错，稍后将自动重试' : '检测完成，暂无新增可整理内容');
      }
    }).catch(function () {
      S.aiBusy = false;
      renderHeader();
    });
  }

  function startAutoAiScheduler() {
    var checkIfDue = function () {
      if (S.aiBusy) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      var st = readAiAutoState();
      if (!st.fullScanDone || (Date.now() - st.lastRunAt >= AI_AUTO_INTERVAL)) {
        runAutoAiCheck({ manual: false });
      }
    };
    // 启动 15 秒后做首次检查（避开刚打开时的同步与加载）
    setTimeout(checkIfDue, 15000);
    // 每 10 分钟检查一次距上次是否已满 3 小时（兼容睡眠/切后台）
    setInterval(checkIfDue, 10 * 60 * 1000);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) setTimeout(checkIfDue, 5000);
    });
  }

  function renderDocsSheet(body) {
    $('#sheetTitle').textContent = '文档';

    var bar = el('div', 'docs-sheet-bar');
    var sw = el('div', 'docs-sheet-search');
    sw.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';
    var inp = document.createElement('input');
    inp.id = 'docsSheetInput';
    inp.placeholder = '搜索文档…';
    inp.spellcheck = false;
    inp.autocomplete = 'off';
    inp.value = S.docsQuery || '';
    sw.appendChild(inp);

    var addBtn = el('button', 'btn primary', '+ 新建');
    addBtn.type = 'button';
    addBtn.onclick = function () {
      var d = makeDoc({});
      save(true);
      scheduleSync();
      closeSheet();
      openDoc(d.id);
      closeDrawer();
      setTimeout(function () { $('#docTitle').focus(); $('#docTitle').select(); }, 40);
    };

    bar.appendChild(sw);
    bar.appendChild(addBtn);
    body.appendChild(bar);

    var listBox = el('div', 'docs-sheet-list');
    body.appendChild(listBox);

    function fillDocsList() {
      listBox.innerHTML = '';
      var all = normalDocsList();
      var q = String(S.docsQuery || '').trim();
      var list = q ? all.filter(function (d) { return matches(d, q); }) : all;
      if (!list.length) {
        listBox.appendChild(el('div', 'empty-tip', q ? '没找到相关文档' : '还没有普通文档，点右上角新建'));
        return;
      }
      list.forEach(function (d) { listBox.appendChild(docRow(d)); });
    }

    inp.addEventListener('input', function (e) {
      S.docsQuery = e.target.value;
      fillDocsList();
    });

    fillDocsList();
  }

  function renderSheet() {
    var body = $('#sheetBody');
    body.innerHTML = '';

    if (sheetKind === 'docs') {
      renderDocsSheet(body);
      return;
    }

    $('#sheetTitle').textContent = sheetKind === 'sync' ? '坚果云同步' : '设置';

    if (sheetKind !== 'sync') appendAppearance(body);

    if (IS_DESKTOP) {
      var info = S.info || {};
      appendNutstoreSection(body, CLOUD.desktopCfg || { configured: false, email: '', folder: 'gang', base: 'https://dav.jianguoyun.com/dav/', hasPass: false });

      body.appendChild(el('h4', null, '快捷键'));
      var k1 = el('div', 'row');
      k1.appendChild(el('span', 'k', '显示 / 隐藏窗口'));
      k1.appendChild(el('span', 'v', (info.hotkey || 'Ctrl+Alt+Space')));
      body.appendChild(k1);
      body.appendChild(el('div', 'hint', '关掉窗口只是收进托盘，不会退出；托盘图标点一下也能唤出。'));

      body.appendChild(el('h4', null, '数据'));
      var d1 = el('div', 'row');
      d1.appendChild(el('span', 'k', info.dataDir || ''));
      var dbtn = el('button', 'btn', '打开');
      dbtn.onclick = function () { window.api.openData(); };
      d1.appendChild(dbtn);
      body.appendChild(d1);
    } else if (IS_ANDROID) {
      var acfg = { configured: false, email: '', folder: 'gang', base: 'https://dav.jianguoyun.com/dav/', hasPass: false };
      try {
        if (window.Native && window.Native.getCloudConfig) {
          acfg = JSON.parse(window.Native.getCloudConfig() || '{}');
        }
      } catch (e) {}
      appendNutstoreSection(body, acfg);

      body.appendChild(el('h4', null, '每日文档'));
      body.appendChild(el('div', 'hint', '桌面小部件点一下，直接跳到今天的文档。每天只有一篇，按日期排。'));
    } else {
      body.appendChild(el('div', 'hint', '当前为浏览器预览模式。'));
    }
  }

  /* ================= 文档内查找（Ctrl+F） ================= */

  var FIND = { on: false, q: '', hits: [], idx: -1 };

  function findElements() {
    return {
      bar: $('#findBar'),
      input: $('#findInput'),
      count: $('#findCount')
    };
  }

  function openFind() {
    var f = findElements();
    if (!f.bar) return;
    f.bar.classList.add('show');
    FIND.on = true;
    var picked = '';
    try { picked = String(window.getSelection() || ''); } catch (e) { picked = ''; }
    picked = picked.trim();
    if (picked && picked.length <= 40 && picked.indexOf('\n') < 0 && f.input) f.input.value = picked;
    setTimeout(function () {
      if (!f.input) return;
      f.input.focus();
      f.input.select();
      if (f.input.value) runFind(f.input.value, 0);
    }, 30);
  }

  function closeFind() {
    var f = findElements();
    if (f.bar) f.bar.classList.remove('show');
    if (f.input) f.input.value = '';
    if (f.count) f.count.textContent = '';
    clearHits();
    FIND.on = false;
    FIND.q = '';
    FIND.hits = [];
    FIND.idx = -1;
  }

  function collectHits(doc, q) {
    var lower = String(q || '').toLowerCase();
    var out = [];
    if (!lower) return out;
    (function walk(arr) {
      for (var i = 0; i < (arr || []).length; i++) {
        var n = arr[i];
        var shown = isShowingOrig(n, doc) ? (n.aiOrig || '') : (n.text || '');
        var text = String(shown).toLowerCase();
        var at = 0;
        while (true) {
          var idx = text.indexOf(lower, at);
          if (idx < 0) break;
          out.push({ n: n, at: idx });
          at = idx + lower.length;
          if (at > text.length) break;
        }
        walk(n.children);
      }
    })(doc.nodes);
    return out;
  }

  /* 命中高亮：用 CSS Custom Highlight，不往正文里插标签，也不会被输入框抢焦点变灰 */
  var HL_HIT = 'gang-find';
  var HL_CUR = 'gang-find-cur';

  function hasHighlightAPI() {
    return typeof CSS !== 'undefined' && !!CSS.highlights && typeof Highlight === 'function';
  }

  function clearHits() {
    if (!hasHighlightAPI()) return;
    try {
      CSS.highlights.delete(HL_HIT);
      CSS.highlights.delete(HL_CUR);
    } catch (e) {}
  }

  function paintHits() {
    if (!hasHighlightAPI()) return false;
    var lower = FIND.q.toLowerCase();
    if (!lower) { clearHits(); return false; }

    var curHit = (FIND.idx >= 0 && FIND.hits[FIND.idx]) ? FIND.hits[FIND.idx] : null;
    var curId = curHit ? curHit.n.id : '';
    var curAt = curHit ? curHit.at : -1;

    var plain = [];
    var cur = [];
    var els = document.querySelectorAll('#outline .ta');
    for (var k = 0; k < els.length; k++) {
      var el = els[k];
      var row = el.closest('.node');
      var id = row ? row.dataset.id : '';
      var text = String(el.textContent || '').toLowerCase();
      var at = 0;
      while (true) {
        var idx = text.indexOf(lower, at);
        if (idx < 0) break;
        var rg = rangeIn(el, idx, idx + lower.length);
        if (rg) {
          if (id === curId && idx === curAt) cur.push(rg);
          else plain.push(rg);
        }
        at = idx + lower.length;
        if (at > text.length) break;
      }
    }
    try {
      CSS.highlights.set(HL_HIT, new Highlight(...plain));
      CSS.highlights.set(HL_CUR, new Highlight(...cur));
    } catch (e) { return false; }
    return true;
  }

  function findPath(arr, id, parents) {
    for (var i = 0; i < (arr || []).length; i++) {
      var n = arr[i];
      if (n.id === id) return parents;
      var got = findPath(n.children || [], id, parents.concat([n]));
      if (got) return got;
    }
    return null;
  }

  // 把纯文本偏移换成 DOM Range
  function rangeIn(el, from, to) {
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    var acc = 0, node, startN = null, startO = 0, endN = null, endO = 0;
    while ((node = walker.nextNode())) {
      var len = node.nodeValue.length;
      if (!startN && acc + len > from) { startN = node; startO = from - acc; }
      if (acc + len >= to) { endN = node; endO = to - acc; break; }
      acc += len;
    }
    if (!startN || !endN) return null;
    try {
      var r = document.createRange();
      r.setStart(startN, Math.max(0, startO));
      r.setEnd(endN, Math.max(0, Math.min(endO, endN.nodeValue.length)));
      return r;
    } catch (e) { return null; }
  }

  function updateFindCount() {
    var f = findElements();
    if (!f.count) return;
    f.count.textContent = FIND.hits.length ? (FIND.idx + 1) + '/' + FIND.hits.length : '';
  }

  function goFind(step) {
    var doc = cur();
    if (!doc || !FIND.q) return;
    var f = findElements();
    FIND.q = f.input ? f.input.value : FIND.q;
    if (!FIND.q) { clearHits(); FIND.hits = []; FIND.idx = -1; updateFindCount(); return; }

    var lower = FIND.q.toLowerCase();
    if (!FIND.hits.length) FIND.hits = collectHits(doc, lower);
    if (!FIND.hits.length) {
      FIND.idx = -1;
      clearHits();
      updateFindCount();
      toast('这篇里没有「' + FIND.q + '」');
      return;
    }

    if (FIND.idx < 0) FIND.idx = step < 0 ? FIND.hits.length - 1 : 0;
    else FIND.idx = (FIND.idx + step + FIND.hits.length) % FIND.hits.length;

    var hit = FIND.hits[FIND.idx];
    var path = findPath(doc.nodes, hit.n.id, []);
    var changed = false;
    (path || []).forEach(function (p) {
      if (p.collapsed) { p.collapsed = false; changed = true; }
    });
    if (S.zoom.length) { S.zoom = []; changed = true; }
    if (changed) renderOutline();

    var el = document.querySelector('.node[data-id="' + hit.n.id + '"] .ta');
    if (el) {
      var row = el.closest('.node');
      if (row) row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }

    if (!paintHits() && el) {
      // 老内核没有 Highlight API，退回浏览器选区
      var rg = rangeIn(el, hit.at, hit.at + lower.length);
      if (rg) {
        var s = window.getSelection();
        s.removeAllRanges();
        s.addRange(rg);
      }
    }
    updateFindCount();
  }

  function runFind(q, step) {
    FIND.q = String(q || '');
    FIND.hits = [];
    FIND.idx = -1;
    var doc = cur();
    if (!doc || !FIND.q) { clearHits(); updateFindCount(); return; }
    FIND.hits = collectHits(doc, FIND.q);
    if (!FIND.hits.length) { clearHits(); updateFindCount(); return; }
    goFind(step || 0);
  }

  /* ================= 杂项 UI ================= */

  var toastTimer = null;
  function toast(msg) {
    var t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 1900);
  }

  function openDrawer() { document.body.classList.add('drawer-open'); }
  function closeDrawer() { document.body.classList.remove('drawer-open'); }

  /* ================= 事件绑定 ================= */

  function bind() {
    $('#outline').addEventListener('input', onInput);
    $('#outline').addEventListener('keydown', onKeyDown);
    $('#outline').addEventListener('click', onClick);
    // 点行内小图看原图（捕获阶段，拦在编辑器的聚焦之前）
    $('#outline').addEventListener('click', function (e) {
      var t = e.target;
      if (!t || t.tagName !== 'IMG') return;
      var iid = t.getAttribute('data-i');
      if (!iid) return;
      e.preventDefault();
      e.stopPropagation();
      // 顺手把光标放到图后面：关掉大图后按退格就能删
      try {
        var rg = document.createRange();
        rg.setStartAfter(t);
        rg.collapse(true);
        var s = window.getSelection();
        s.removeAllRanges();
        s.addRange(rg);
        rememberSel();
      } catch (err) {}
      openImgView(t.getAttribute('src'), iid);
    }, true);
    $('#outline').addEventListener('dblclick', onDblClick);
    $('#outline').addEventListener('paste', onPaste);

    // 跨段选择：捕获阶段，抢在浏览器把选区夹回一条之前
    document.addEventListener('mousedown', selDown, true);
    document.addEventListener('mousemove', selMove, true);
    document.addEventListener('mouseup', selUp, true);
    document.addEventListener('copy', onCopy, true);
    document.addEventListener('cut', onCut, true);
    // 选区被浏览器夹掉了就再设回来；用户真去改文档（按键、点击）时已经在别处清掉
    document.addEventListener('selectionchange', function () {
      rememberSel();
      if (!XSEL.on || XSEL.down) return;
      var s = window.getSelection();
      if (!s) return;
      if (!s.rangeCount || s.isCollapsed) reassertXSel();
    });

    $('#docTitle').addEventListener('input', function (e) {
      var doc = cur();
      if (!doc) return;
      doc.title = e.target.value;
      syncTitleMirror();
      touch(doc);
      save();
      scheduleSync();
      clearTimeout(renderList._t);
      renderList._t = setTimeout(renderList, 300);
      var root = $('#crumb button');
      if (root) root.textContent = doc.title || '无标题';
    });
    $('#docTitle').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        var doc = cur();
        if (doc && doc.nodes[0]) applyFocus({ id: doc.nodes[0].id, caret: 0 });
        else if (doc) { doc.nodes.push(newNode()); renderAll({ id: doc.nodes[0].id }); }
      }
    });

    var docDescEl = $('#docDesc');
    if (docDescEl) {
      docDescEl.addEventListener('input', function (e) {
        var doc = cur();
        if (!doc || !doc.journal) return;
        doc.desc = e.target.value;
        doc.descT = Date.now();
        autosizeDesc();
        touch(doc);
        save();
        scheduleSync();
      });
      docDescEl.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          var doc = cur();
          if (doc && doc.nodes[0]) applyFocus({ id: doc.nodes[0].id, caret: 0 });
          else if (doc) { doc.nodes.push(newNode()); renderAll({ id: doc.nodes[0].id }); }
        }
      });
    }

    var btnDocs = $('#btnDocs');
    if (btnDocs) {
      btnDocs.addEventListener('click', function () {
        haptic(9);
        S.docsQuery = '';
        openSheet('docs');
      });
    }

    var btnAiSort = $('#btnAiSort');
    if (btnAiSort) {
      btnAiSort.addEventListener('click', function () {
        haptic(12);
        runAiCategorize(false);
      });
    }

    var btnAiView = $('#btnAiView');
    if (btnAiView) {
      btnAiView.addEventListener('mousedown', function (e) { e.preventDefault(); });
      btnAiView.addEventListener('click', function () {
        haptic(9);
        toggleDocViewMode();
      });
    }

    $('#q').addEventListener('input', function (e) {
      S.query = e.target.value.trim();
      renderList();
    });

    var btnNewDoc = $('#btnNewDoc');
    if (btnNewDoc) {
      btnNewDoc.addEventListener('click', function () {
        var d = makeDoc({});
        save(true);
        scheduleSync();
        openDoc(d.id);
        closeDrawer();
        setTimeout(function () { $('#docTitle').focus(); $('#docTitle').select(); }, 30);
      });
    }

    var btnNewJournal = $('#btnNewJournal');
    if (btnNewJournal) {
      btnNewJournal.addEventListener('click', function () {
        var d = makeDoc({ journal: true });
        save(true);
        scheduleSync();
        openDoc(d.id);
        closeDrawer();
        setTimeout(function () { $('#docTitle').focus(); $('#docTitle').select(); }, 30);
      });
    }

    $('#btnToday').addEventListener('click', function () {
      var d = cur();
      if (d && d.daily === todayKey()) {
        toast('已经在今天的文档里了');
        return;
      }
      openDaily();
      closeDrawer();
      toast('已跳到今天');
    });
    $('#todayCard').addEventListener('click', function () { openDaily(); closeDrawer(); });

    function toggleFoldAll() {
      var doc = cur();
      if (!doc) return;
      haptic(10);
      var hasKids = false;
      (function walk(a) {
        (a || []).forEach(function (n) {
          if (n.children && n.children.length) hasKids = true;
          walk(n.children);
        });
      })(doc.nodes);
      if (!hasKids) {
        toast('这篇还没有下级，先在一条里按 Tab 缩进');
        return;
      }
      var anyOpen = false;
      (function walk1(a) {
        (a || []).forEach(function (n) {
          if (n.children && n.children.length) {
            if (!n.collapsed) anyOpen = true;
            n.collapsed = true;
            walk1(n.children);
          }
        });
      })(doc.nodes);
      var willOpen = !anyOpen;
      if (willOpen) {
        (function walk2(a) {
          (a || []).forEach(function (n) { n.collapsed = false; walk2(n.children); });
        })(doc.nodes);
      }
      markEdit();
      renderOutline();
      toast(willOpen ? '已全部展开' : '已全部折叠');
    }
    var btnFold = $('#btnFold');
    if (btnFold) btnFold.addEventListener('click', toggleFoldAll);

    // 电脑端顶栏快捷键说明浮层
    function closeKeysPanel() {
      var kp = $('#keysPanel');
      var bk = $('#btnKeys');
      if (kp) kp.classList.remove('show');
      if (bk) bk.classList.remove('on');
    }
    function renderKeysPanel() {
      var body = $('#keysBody');
      if (!body) return;
      body.innerHTML = '';
      var hk = (S.info && S.info.hotkey) || 'Ctrl+Alt+Space';
      var items = [
        ['切换整理 / 原文', 'Ctrl+Y'],
        ['文内查找', 'Ctrl+F'],
        ['滑到文档底部', 'Ctrl+↓'],
        ['折叠 / 展开当前条', 'Ctrl+Enter'],
        ['折叠 / 展开全部', 'Ctrl+Shift+Enter'],
        ['选中加粗', 'Ctrl+B'],
        ['撤销 / 重做', 'Ctrl+Z / Shift+Z'],
        ['全选整篇', 'Ctrl+A'],
        ['新起一条', 'Enter'],
        ['缩进 / 退回', 'Tab / Shift+Tab'],
        ['聚焦当前条', '双击圆点'],
        ['打开设置', 'Ctrl+,'],
        ['显示 / 隐藏窗口', hk]
      ];
      items.forEach(function (it) {
        var row = document.createElement('div');
        row.className = 'keys-row';
        var label = document.createElement('span');
        label.textContent = it[0];
        var kw = document.createElement('span');
        kw.className = 'keys-k';
        var kbd = document.createElement('kbd');
        kbd.textContent = it[1];
        kw.appendChild(kbd);
        row.appendChild(label);
        row.appendChild(kw);
        body.appendChild(row);
      });
    }
    var btnKeys = $('#btnKeys');
    if (btnKeys) {
      btnKeys.addEventListener('mousedown', function (e) { e.preventDefault(); });
      btnKeys.addEventListener('click', function (e) {
        e.stopPropagation();
        var kp = $('#keysPanel');
        if (!kp) return;
        var open = !kp.classList.contains('show');
        if (open) {
          var wp = $('#wpPanel');
          if (wp) wp.classList.remove('show');
          renderKeysPanel();
          kp.classList.add('show');
          btnKeys.classList.add('on');
        } else {
          closeKeysPanel();
        }
      });
    }
    var keysClose = $('#keysClose');
    if (keysClose) keysClose.addEventListener('click', closeKeysPanel);
    document.addEventListener('mousedown', function (e) {
      var kp = $('#keysPanel');
      if (!kp || !kp.classList.contains('show')) return;
      if (kp.contains(e.target) || (e.target.closest && e.target.closest('#btnKeys'))) return;
      closeKeysPanel();
    });

    // 一键滑到文档最底部（自定义快速缓动，时长约为浏览器默认平滑滚动的 1/3）
    var bottomAnim = 0;
    function stopBottomAnim() {
      if (bottomAnim) {
        cancelAnimationFrame(bottomAnim);
        bottomAnim = 0;
      }
    }
    function scrollToBottom() {
      var t = $('#scroll');
      if (!t) return;
      stopBottomAnim();
      haptic(10);
      var start = t.scrollTop;
      var target = Math.max(0, t.scrollHeight - t.clientHeight);
      var dist = target - start;
      if (dist <= 1) return;
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        t.scrollTo({ top: target, behavior: 'instant' });
        return;
      }
      var dur = Math.round(Math.max(100, Math.min(200, Math.sqrt(dist) * 2.8)));
      var t0 = performance.now();
      function step(now) {
        var p = Math.min(1, (now - t0) / dur);
        var ease = 1 - Math.pow(1 - p, 3);
        var curTarget = Math.max(0, t.scrollHeight - t.clientHeight);
        t.scrollTo({ top: start + (curTarget - start) * ease, behavior: 'instant' });
        if (p < 1) {
          bottomAnim = requestAnimationFrame(step);
        } else {
          bottomAnim = 0;
        }
      }
      bottomAnim = requestAnimationFrame(step);
    }
    var scEl = $('#scroll');
    if (scEl) {
      scEl.addEventListener('wheel', stopBottomAnim, { passive: true });
      scEl.addEventListener('touchstart', stopBottomAnim, { passive: true });
      scEl.addEventListener('mousedown', stopBottomAnim, { passive: true });
    }
    var btnBottom = $('#btnBottom');
    if (btnBottom) {
      btnBottom.addEventListener('click', scrollToBottom);
    }

    $('#btnSettings').addEventListener('click', function () { openSheet('settings'); });
    $('#btnNight').addEventListener('click', toggleDark);
    $('#syncLine').addEventListener('click', function () { openSheet('sync'); });
    $('#sheetMask').addEventListener('click', closeSheet);
    $('#sheetClose').addEventListener('click', closeSheet);
    $('#btnMenu').addEventListener('click', openDrawer);
    $('#btnSidebar').addEventListener('click', toggleSidebar);
    $('#mask').addEventListener('click', closeDrawer);

    // 手机上的缩进 / 退回：记住最后编辑的那条，点按钮不抢焦点
    document.addEventListener('focusin', function (e) {
      var t = e.target;
      if (t && t.classList && t.classList.contains('ta')) lastTa = t;
    });
    function touchShift(out) {
      var ta = document.activeElement;
      if (!ta || !ta.classList || !ta.classList.contains('ta')) ta = lastTa;
      if (!ta) { toast('先点一条再缩进'); return; }
      haptic(12);
      shiftIndent(ta, out);
    }
    [['#btnIndent', false], ['#btnOutdent', true]].forEach(function (x) {
      var b = $(x[0]);
      if (!b) return;
      b.addEventListener('pointerdown', function (e) { e.preventDefault(); });
      b.addEventListener('mousedown', function (e) { e.preventDefault(); });
      b.addEventListener('click', function () { touchShift(x[1]); });
    });

    // 文档内查找
    var fb = $('#findBar');
    if (fb) {
      var fIn = $('#findInput');
      fIn.addEventListener('input', function () { runFind(fIn.value, 0); });
      fIn.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          goFind(e.shiftKey ? -1 : 1);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          closeFind();
        }
      });
      $('#findPrev').addEventListener('click', function () { goFind(-1); });
      $('#findNext').addEventListener('click', function () { goFind(1); });
      $('#findClose').addEventListener('click', closeFind);
    }
    var bf = $('#btnFind');
    if (bf) {
      bf.addEventListener('mousedown', function (e) { e.preventDefault(); });
      bf.addEventListener('click', function () {
        if (FIND.on) closeFind();
        else openFind();
      });
    }

    // 插图：点按钮选文件、Ctrl+V 粘贴、把图拖进窗口，三种都行
    var bImg = $('#btnImg');
    if (bImg) {
      bImg.addEventListener('mousedown', function (e) { e.preventDefault(); });
      bImg.addEventListener('click', function () {
        imgTarget = currentImgNodeId();
        var fi = $('#imgFile');
        if (!fi) return;
        fi.value = '';
        fi.click();
      });
    }
    var fImg = $('#imgFile');
    if (fImg) {
      fImg.addEventListener('change', function () {
        var files = Array.prototype.slice.call(fImg.files || []);
        if (files.length) addImages(files);
        fImg.value = '';
      });
    }
    var imgViewEl = $('#imgView');
    if (imgViewEl) imgViewEl.addEventListener('click', closeImgView);
    var imgDelBtn = $('#imgViewDel');
    if (imgDelBtn) imgDelBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      deleteViewImg();
    });
    document.addEventListener('dragover', function (e) {
      if (e.dataTransfer && e.dataTransfer.types && e.dataTransfer.types.length) e.preventDefault();
    });
    document.addEventListener('drop', function (e) {
      var dt = e.dataTransfer;
      if (!dt || !dt.files || !dt.files.length) return;
      var imgs = Array.prototype.slice.call(dt.files).filter(function (f) {
        return /^image\//i.test(f.type || '');
      });
      if (!imgs.length) return;
      e.preventDefault();
      imgTarget = currentImgNodeId();
      addImages(imgs);
      imgTarget = null;
    });

    // 文档菜单点别处收起
    document.addEventListener('mousedown', function (e) {
      var menu = $('#docMenu');
      if (!menu || !menu.classList.contains('show')) return;
      if (menu.contains(e.target) || (e.target.closest && e.target.closest('.more-btn'))) return;
      closeDocMenu();
    });

    // 快捷键
    document.addEventListener('keydown', function (e) {
      var tag = (e.target && e.target.tagName) || '';
      var inField = tag === 'INPUT' || tag === 'TEXTAREA';
      var kz = String(e.key || '').toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && kz === 'y') {
        if (toggleDocViewMode()) {
          e.preventDefault();
          return;
        }
      }
      if ((e.ctrlKey || e.metaKey) && !inField) {
        if (kz === 'z' && !e.shiftKey) { e.preventDefault(); undoNow(); return; }
        if (kz === 'y' || (kz === 'z' && e.shiftKey)) { e.preventDefault(); redoNow(); return; }
      }
      if ((e.ctrlKey || e.metaKey) && e.key === ',') { e.preventDefault(); openSheet('settings'); return; }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); openFind(); return; }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key === 'Enter') {
        e.preventDefault();
        toggleFoldAll();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key === 'ArrowDown') {
        e.preventDefault();
        scrollToBottom();
        return;
      }
      if (e.key === 'Escape') {
        if ($('#keysPanel') && $('#keysPanel').classList.contains('show')) { closeKeysPanel(); return; }
        if ($('#imgView') && $('#imgView').classList.contains('show')) { closeImgView(); return; }
        if (XSEL.on) {
          clearCrossSel();
          var sx = window.getSelection();
          if (sx) sx.removeAllRanges();
          return;
        }
        var menu = $('#docMenu');
        if (menu && menu.classList.contains('show')) { closeDocMenu(); return; }
        if (FIND.on) { closeFind(); return; }
        if ($('#sheet').classList.contains('show')) { closeSheet(); return; }
        closeDrawer();
      }
    });

    $('#scroll').addEventListener('scroll', function () {
      var t = $('#scroll');
      var top = t.scrollTop;
      document.querySelector('.topbar').classList.toggle('scrolled', top > 4);
    }, { passive: true });
  }

  /* ================= 启动 ================= */

  function tickToday() {
    $('#todayDate').textContent = dateLabel(todayKey());
    if (S.curId) {
      var d = cur();
      if (d && d.daily) renderHeader();
    }
  }

  function boot() {
    if (IS_DESKTOP) document.documentElement.classList.add('is-desktop');
    if (IS_ANDROID) document.documentElement.classList.add('is-android');
    readCFG();
    if (IS_ANDROID) {
      try { NATIVE_DARK = !!window.Native.isSystemDark(); } catch (e) {}
    }
    applyCFG();
    watchSystem();
    tickToday();
    loadAll(function () {
      bind();
      var initialTarget = '';
      if (IS_ANDROID) {
        try {
          if (window.Native && window.Native.consumePendingOpen) {
            initialTarget = String(window.Native.consumePendingOpen() || '');
          }
        } catch (e) {}
      }
      if (initialTarget && initialTarget !== '__DAILY__') {
        window.__gangOpenDoc(initialTarget);
      } else {
        openDaily();
      }
      renderList();
      setInterval(tickToday, 60000);
      startAutoAiScheduler();

      if (IS_ANDROID) {
        try {
          if (window.Native && window.Native.cloudConfigured && window.Native.cloudConfigured()) {
            setSync('sync', '同步坚果云…');
            setTimeout(function () { syncNow(false); }, 300);
          } else {
            setSync('idle', '未配置坚果云');
          }
        } catch (e) {}
      } else if (IS_DESKTOP) {
        window.api.info().then(function (info) { S.info = info; });
        if (window.api.cloud) {
          window.api.cloud.config().then(function (c) { CLOUD.desktopCfg = c; });
          window.api.cloud.status().then(function (st) {
            if (st) setSync(st.state === 'off' ? 'idle' : st.state, st.text || '坚果云');
          });
          window.api.cloud.onStatus(function (st) {
            CLOUD.desktopStatus = st;
            if (st) setSync(st.state === 'off' ? 'idle' : st.state, st.text || '坚果云');
          });
        }
        window.api.onRemote(function (docs) { applyRemote(docs); });
        window.api.onOpenDaily(function () { openDaily(); });
      } else {
        setSync('idle', '本机模式');
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
