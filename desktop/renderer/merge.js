/* 逐条合并：两份同一篇文档的节点树，按节点 id 合成一份。
   主进程（Node）和渲染进程（浏览器）共用这一份，UMD 写法。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GangMerge = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function ts(n) {
    var v = Number((n && n.t) || 0);
    return isFinite(v) ? v : 0;
  }

  function cloneNode(n) {
    var out = {
      id: String(n.id),
      text: String(n.text == null ? '' : n.text),
      children: (n.children || []).map(cloneNode),
      collapsed: !!n.collapsed
    };
    if (n.html) out.html = n.html;
    if (n.imgs && n.imgs.length) out.imgs = n.imgs.slice();
    if (n.imgT) out.imgT = n.imgT;
    if (n.t) out.t = n.t;
    if (n.ct) out.ct = n.ct;
    if (n.aiSum != null) out.aiSum = n.aiSum;
    if (n.aiOrig != null) out.aiOrig = n.aiOrig;
    if (n.aiOrigHtml != null) out.aiOrigHtml = n.aiOrigHtml;
    if (n.aiSrc) out.aiSrc = n.aiSrc;
    if (n.aiSrcDate) out.aiSrcDate = n.aiSrcDate;
    if (n.aiSrcHash) out.aiSrcHash = n.aiSrcHash;
    return out;
  }

  function registerAll(n, index) {
    index.set(n.id, n);
    var kids = n.children || [];
    for (var i = 0; i < kids.length; i++) registerAll(kids[i], index);
  }

  function indexTree(nodes) {
    var index = new Map();
    (function walk(arr) {
      for (var i = 0; i < (arr || []).length; i++) {
        index.set(arr[i].id, arr[i]);
        walk(arr[i].children);
      }
    })(nodes || []);
    return index;
  }

  // base 就地长大；other 里多出来的子树整棵搬过来
  function mergeArrays(base, other, index, state) {
    for (var i = 0; i < (other || []).length; i++) {
      var on = other[i];
      if (!on || !on.id) continue;
      var bn = index.get(on.id);

      if (bn) {
        var otherT = ts(on);
        var baseT = ts(bn);
        var otherText = String(on.text == null ? '' : on.text);
        var baseText = String(bn.text == null ? '' : bn.text);
        if (otherT > baseT && (otherText !== baseText || String(on.html || '') !== String(bn.html || '') || String(on.aiOrig || '') !== String(bn.aiOrig || ''))) {
          bn.text = otherText;
          if (on.html) bn.html = on.html;
          else delete bn.html;
          if (on.aiSum != null) bn.aiSum = on.aiSum;
          if (on.aiOrig != null) bn.aiOrig = on.aiOrig;
          if (on.aiOrigHtml != null) bn.aiOrigHtml = on.aiOrigHtml;
          if (on.aiSrc) bn.aiSrc = on.aiSrc;
          if (on.aiSrcDate) bn.aiSrcDate = on.aiSrcDate;
          if (on.aiSrcHash) bn.aiSrcHash = on.aiSrcHash;
          bn.t = otherT;
          state.hit = true;
        } else {
          if (bn.aiOrig == null && on.aiOrig != null) { bn.aiOrig = on.aiOrig; state.hit = true; }
          if (bn.aiOrigHtml == null && on.aiOrigHtml != null) { bn.aiOrigHtml = on.aiOrigHtml; state.hit = true; }
          if (bn.aiSum == null && on.aiSum != null) { bn.aiSum = on.aiSum; state.hit = true; }
          if (!bn.aiSrc && on.aiSrc) { bn.aiSrc = on.aiSrc; state.hit = true; }
          if (!bn.aiSrcDate && on.aiSrcDate) { bn.aiSrcDate = on.aiSrcDate; state.hit = true; }
          if (!bn.aiSrcHash && on.aiSrcHash) { bn.aiSrcHash = on.aiSrcHash; state.hit = true; }
        }
        // 图片单独按 imgT 合并：删图后 imgs 变空也要能同步过去
        var oImgT = Number(on.imgT || 0);
        var bImgT = Number(bn.imgT || 0);
        if (oImgT > bImgT) {
          if (Array.isArray(on.imgs) && on.imgs.length) bn.imgs = on.imgs.slice();
          else delete bn.imgs;
          bn.imgT = oImgT;
          if (otherT > baseT) bn.t = otherT;
          state.hit = true;
        }
        // 「这一条第一次写下内容」的时间：两端都有就取早的那个，只有一边有就照搬
        var oCt = Number(on.ct || 0);
        var bCt = Number(bn.ct || 0);
        if (!bCt && oCt > 0) bn.ct = oCt;
        else if (bCt > 0 && oCt > 0 && oCt < bCt) bn.ct = oCt;
        if (!bn.children) bn.children = [];
        mergeArrays(bn.children, on.children, index, state);
      } else {
        var cloned = cloneNode(on);
        base.push(cloned);
        registerAll(cloned, index);
        state.hit = true;
      }
    }
    return base;
  }

  // 把 other 的内容并进 base（就地修改 base），返回有没有实质变化
  function mergeNodeTrees(baseNodes, otherNodes) {
    var base = baseNodes || [];
    var index = indexTree(base);
    var state = { hit: false };
    mergeArrays(base, otherNodes || [], index, state);
    return state.hit;
  }

  // 文档级图片表：两边各存一份，取并集（同一 id 以 base 为准）
  function mergeImages(base, other) {
    if (!other || !other.imgs) return false;
    var hit = false;
    if (!base.imgs) base.imgs = {};
    Object.keys(other.imgs).forEach(function (k) {
      if (!base.imgs[k]) { base.imgs[k] = other.imgs[k]; hit = true; }
    });
    return hit;
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function dateKeyFromTs(ms) {
    var d = new Date(ms);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function nodeHasContent(n) {
    return !!(n && (String(n.text || '').trim() || (n.html && /<img\b/i.test(n.html))));
  }

  function nodeDateKey(n) {
    if (!nodeHasContent(n)) return '';
    if (n.aiSrcDate && /^\d{4}-\d{2}-\d{2}$/.test(n.aiSrcDate)) return n.aiSrcDate;
    var v = Number(n.ct || n.t || 0);
    if (!v || !isFinite(v)) return '';
    return dateKeyFromTs(v);
  }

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

  // 同一层级按日期倒序排：新日期在上、旧日期在下；同一天保持原顺序，顶部空行留在最上面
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
        if (!lastDay) leadingEmpty.push(n);
        else byDay.get(lastDay).push(n);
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

  // 两份同一篇文档：以 updatedAt 新的为骨架，把另一份独有的条目并进去
  function mergeDoc(local, remote) {
    if (!local) return { doc: remote, changed: false };
    if (!remote) return { doc: local, changed: false };

    var localT = Number(local.updatedAt || 0);
    var remoteT = Number(remote.updatedAt || 0);
    var localNewer = localT >= remoteT;
    var base = localNewer ? local : remote;
    var other = localNewer ? remote : local;

    if (!base.journal && other.journal) base.journal = true;

    // 日记本描述按 descT 合并
    var bDescT = Number(base.descT || 0);
    var oDescT = Number(other.descT || 0);
    var descHit = false;
    if (oDescT > bDescT || (!base.desc && other.desc && !bDescT)) {
      base.desc = other.desc || '';
      if (oDescT) base.descT = oDescT;
      descHit = true;
    }

    if (!base.nodes) base.nodes = [];
    var hit = mergeNodeTrees(base.nodes, other.nodes || []);
    if (base.journal && sortSiblingListByDate(base.nodes)) hit = true;
    if (mergeImages(base, other)) hit = true;
    if (descHit) hit = true;

    // 合并过的版本要比两边都"新一点点"，这样另一端下次同步会接受，
    // 但对齐之后两边时间戳相等，不会再互相覆盖。
    var bumpT = Math.max(localT, remoteT);
    if (hit) {
      base.updatedAt = bumpT + 1;
    } else {
      base.updatedAt = bumpT;
    }

    return { doc: base, changed: hit };
  }

  return {
    mergeDoc: mergeDoc,
    mergeNodeTrees: mergeNodeTrees,
    sortJournalNodes: function (doc) {
      if (!doc || !doc.journal || !Array.isArray(doc.nodes) || !doc.nodes.length) return false;
      return sortSiblingListByDate(doc.nodes);
    },
    ts: ts
  };
});
