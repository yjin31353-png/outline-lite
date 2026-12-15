// 同步执行的自检脚本：返回结果对象，主进程打印后退出
(function () {
  var errors = [];
  window.addEventListener('error', function (e) { errors.push(String(e.message)); });

  var log = [];
  function nodes() { return Array.prototype.slice.call(document.querySelectorAll('.node')); }
  function editors() { return nodes().map(function (n) { return n.querySelector('.ta'); }); }
  function places(el, off) {
    el.focus();
    var r = document.createRange();
    var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    var acc = 0, n, done = false;
    while ((n = w.nextNode())) {
      if (acc + n.nodeValue.length >= off) { r.setStart(n, off - acc); done = true; break; }
      acc += n.nodeValue.length;
    }
    if (!done) { r.selectNodeContents(el); r.collapse(false); } else { r.collapse(true); }
    var s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
  }
  function selectAll(el) {
    el.focus();
    var r = document.createRange();
    r.selectNodeContents(el);
    var s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
  }
  function key(el, k, opts) {
    el.dispatchEvent(new KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, cancelable: true }, opts || {})));
  }
  function typeInto(el, text) {
    el.focus();
    el.textContent = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function texts() { return editors().map(function (e) { return e.textContent; }); }
  function snap(tag) { log.push([tag, nodes().length, texts()]); }

  snap('0-initial');

  var e1 = editors()[0];
  typeInto(e1, 'AAA');
  snap('1-typed');

  e1 = editors()[0];
  places(e1, 3);
  key(e1, 'Enter');
  snap('2-enter-at-end');

  var e2 = editors()[1];
  typeInto(e2, 'BBB');
  e2 = editors()[1];
  places(e2, 0);
  key(e2, 'Enter');
  snap('3-enter-at-start');

  var e3 = editors()[2];
  places(e3, 0);
  key(e3, 'Tab');
  snap('4-tab-indent');

  e3 = editors()[2];
  places(e3, 0);
  key(e3, 'Tab', { shiftKey: true });
  snap('5-shift-tab');

  e3 = editors()[2];
  places(e3, 0);
  key(e3, 'Backspace');
  snap('6-backspace-merge');

  // 折叠 / 展开
  var firstBullet = nodes()[0].querySelector('.bullet');
  firstBullet.click();
  log.push(['7-fold', nodes().length, nodes()[0].className.indexOf('collapsed') >= 0]);
  firstBullet.click();
  log.push(['8-unfold', nodes().length]);

  // 加粗（快捷键 Ctrl+B，顶栏那个 B 按钮已经去掉）
  var boldBefore = editors()[0].innerHTML;
  selectAll(editors()[0]);
  key(editors()[0], 'b', { ctrlKey: true });
  var boldAfter = editors()[0].innerHTML;
  log.push(['9-bold', boldBefore, '->', boldAfter, 'selected', window.getSelection().toString()]);

  // 加粗后再敲字，数据是否还对
  var eB = editors()[0];
  places(eB, 1);
  key(eB, 'End');
  log.push(['10-after-bold', editors()[0].innerHTML]);

  // 标题
  var title = document.getElementById('docTitle');
  title.value = '自检标题';
  title.dispatchEvent(new Event('input', { bubbles: true }));
  log.push(['11-title', document.querySelector('.doc.active .t') && document.querySelector('.doc.active .t').textContent]);

  // 外观：字号 / 主题
  var cs = getComputedStyle(editors()[0]);
  log.push(['12-style', cs.fontSize, cs.lineHeight, document.documentElement.getAttribute('data-theme')]);
  document.documentElement.style.setProperty('--fs', '20px');
  log.push(['13-fs-change', getComputedStyle(editors()[0]).fontSize]);
  document.documentElement.style.setProperty('--fs', '15.5px');

  // 设置面板能打开、有外观区
  document.getElementById('btnSettings').click();
  var sheet = document.getElementById('sheet');
  log.push(['14-sheet', sheet.classList.contains('show'),
    document.querySelectorAll('#sheetBody .swatch').length,
    !!document.querySelector('#sheetBody input[type=range]')]);
  document.getElementById('sheetClose').click();

  return JSON.stringify({
    ok: errors.length === 0,
    errors: errors,
    log: log,
    docCount: document.querySelectorAll('.doc').length
  });
})();
