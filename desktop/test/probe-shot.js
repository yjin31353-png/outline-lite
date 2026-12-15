// 探针 v11：把字号拉到 22，给截图看排版会不会崩
(function () {
  document.documentElement.style.setProperty('--fs', '22px');
  document.documentElement.style.setProperty('--lh', '1.66');
  return JSON.stringify({ ok: true });
})();
