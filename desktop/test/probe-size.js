// 探针 v10：时间格式 + 字号联动
(function () {
  return (async function () {
    var log = [];
    var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    function fs(sel) {
      var el = document.querySelector(sel);
      return el ? getComputedStyle(el).fontSize : 'n/a';
    }
    function box(sel) {
      var el = document.querySelector(sel);
      if (!el) return 'n/a';
      var r = el.getBoundingClientRect();
      return Math.round(r.width) + 'x' + Math.round(r.height);
    }

    // 时间格式
    var rows = Array.prototype.slice.call(document.querySelectorAll('#docBlock .doc[data-id], #dailyBlock .doc[data-id]'));
    log.push(['time-labels', rows.map(function (r) {
      return { id: r.dataset.id, t: r.querySelector('.t').textContent, m: r.querySelector('.m').textContent };
    })]);
    log.push(['doc-meta', document.getElementById('docMeta').textContent]);

    // 当前字号
    var probe = { body: fs('body'), docT: fs('.doc .t'), docM: fs('.doc .m'), group: fs('.group-label'),
      crumb: fs('.crumb'), icon: box('.icon-btn'), sidebar: box('.sidebar'), title: fs('.doc-title') };
    log.push(['at-15.5', probe]);

    // 拉到 22
    document.documentElement.style.setProperty('--fs', '22px');
    await wait(120);
    var probe2 = { body: fs('body'), docT: fs('.doc .t'), docM: fs('.doc .m'), group: fs('.group-label'),
      crumb: fs('.crumb'), icon: box('.icon-btn'), sidebar: box('.sidebar'), title: fs('.doc-title') };
    log.push(['at-22', probe2]);

    // 再拉到 12
    document.documentElement.style.setProperty('--fs', '12px');
    await wait(120);
    var probe3 = { docT: fs('.doc .t'), icon: box('.icon-btn'), sidebar: box('.sidebar') };
    log.push(['at-12', probe3]);

    document.documentElement.style.setProperty('--fs', '15.5px');
    await wait(80);
    return JSON.stringify({ ok: true, log: log });
  })();
})();
