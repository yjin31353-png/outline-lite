// 探针 v16：打开壁纸面板，看布局
(function () {
  setTimeout(function () {
    var b = document.getElementById('btnWall');
    if (b) b.click();
  }, 300);
  return JSON.stringify({ ok: true });
})();
