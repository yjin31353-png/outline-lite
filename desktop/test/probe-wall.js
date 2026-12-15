// 探针 v14：打开壁纸模式后重载（只写 on/source，其余走默认值）
(function () {
  try {
    localStorage.setItem('gang.wall', JSON.stringify({ on: true, source: 'dsh' }));
  } catch (e) {}
  setTimeout(function () { location.reload(); }, 120);
  return JSON.stringify({ ok: true });
})();
