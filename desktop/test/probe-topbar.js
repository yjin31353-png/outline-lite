// 探针 v13：窄窗口时顶栏右侧按钮是否压到系统窗口按钮上
(function () {
  return (async function () {
    var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    function envPx(name) {
      var d = document.createElement('div');
      d.style.cssText = 'position:fixed;top:-99px;left:-99px;height:1px;width:env(' + name + ',0px);';
      document.body.appendChild(d);
      var w = d.getBoundingClientRect().width;
      d.remove();
      return w;
    }
    await wait(250);

    var out = {};
    out.w = window.innerWidth;
    out.h = window.innerHeight;
    var x = envPx('titlebar-area-x'), tw = envPx('titlebar-area-width');
    out.env = { x: Math.round(x), w: Math.round(tw) };
    out.sysStart = Math.round(x + tw);
    out.sysWidth = Math.round(window.innerWidth - (x + tw));

    var bar = document.querySelector('.topbar');
    var acts = document.querySelector('.top-actions');
    var br = bar.getBoundingClientRect(), ar = acts.getBoundingClientRect();
    out.barHeight = Math.round(br.height);
    out.padRight = getComputedStyle(bar).paddingRight;
    out.actionsRight = Math.round(ar.right);
    out.actionsWidth = Math.round(ar.width);
    out.overlapPx = Math.round(ar.right - out.sysStart);
    out.btns = Array.prototype.map.call(acts.querySelectorAll('.icon-btn'), function (b) {
      var r = b.getBoundingClientRect();
      return b.id + ':' + Math.round(r.left) + '-' + Math.round(r.right) + (r.right > (x + tw) ? '!' : '');
    });
    out.menuVisible = getComputedStyle(document.getElementById('btnMenu')).display;
    return JSON.stringify(out);
  })();
})();
