// 探针：壁纸模式下顶栏 / 查找条 / 滚动条的透明度
(function () {
  return (async function () {
    var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    var h = document.documentElement;

    // 造一个壁纸环境（不动真实设置，只改当前页面的属性和变量）
    h.setAttribute('data-wall', '1');
    h.style.setProperty('--paper', '0.82');
    var wall = document.getElementById('wall');
    wall.style.background = 'linear-gradient(120deg,#6b7fd7,#c9a0dc 45%,#f2c48d)';
    wall.style.opacity = '1';

    // 撑高内容，制造滚动
    var fill = document.createElement('div');
    fill.style.height = '3000px';
    document.querySelector('.page').appendChild(fill);
    await wait(100);
    var sc = document.getElementById('scroll');
    sc.scrollTop = 300;
    await wait(150);

    // 打开文档内查找条
    document.getElementById('btnFind').click();
    await wait(150);

    var out = {};
    var bar = document.querySelector('.topbar');
    out.tbarScrolled = bar.classList.contains('scrolled');
    out.tbarBg = getComputedStyle(bar).backgroundColor;
    out.tbarBackdrop = getComputedStyle(bar).backdropFilter;
    var fb = document.getElementById('findBar');
    out.findShown = getComputedStyle(fb).display;
    out.findBg = getComputedStyle(fb).backgroundColor;
    out.scrollbarWidth = getComputedStyle(sc).scrollbarWidth;
    var th = getComputedStyle(sc, '::-webkit-scrollbar-thumb');
    out.thumbBg = th.backgroundColor;
    out.thumbBorder = th.borderTopWidth;
    out.wall = h.getAttribute('data-wall');
    out.paper = getComputedStyle(h).getPropertyValue('--paper').trim();
    return JSON.stringify({ ok: true, out: out });
  })();
})();
