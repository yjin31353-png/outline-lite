// 探针：顶栏「滑到最底部」按钮
(function () {
  return (async function () {
    var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    await wait(300);

    var out = {};
    var btn = document.getElementById('btnBottom');
    out.exists = !!btn;
    if (btn) {
      var r = btn.getBoundingClientRect();
      out.box = Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height);
      out.display = getComputedStyle(btn).display;
      out.title = btn.title;
    }
    var acts = document.querySelector('.top-actions').getBoundingClientRect();
    var bar = document.querySelector('.topbar').getBoundingClientRect();
    out.actionsRight = Math.round(acts.right);
    out.barRight = Math.round(bar.right);
    out.overflowPx = Math.round(acts.right - bar.right);

    // 临时把内容撑高，验证能真的滚到底（不动任何数据）
    var fill = document.createElement('div');
    fill.style.height = '5000px';
    document.querySelector('.page').appendChild(fill);
    await wait(80);

    var t = document.getElementById('scroll');
    function waitBottom(maxMs) {
      return new Promise(function (resolve) {
        var t0 = performance.now();
        function tick() {
          var max = Math.round(t.scrollHeight - t.clientHeight);
          var cur = Math.round(t.scrollTop);
          var ms = Math.round(performance.now() - t0);
          if (Math.abs(cur - max) <= 2 || ms >= (maxMs || 1000)) {
            resolve({ top: cur, ms: ms, reached: Math.abs(cur - max) <= 2 });
            return;
          }
          requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      });
    }

    out.max = Math.round(t.scrollHeight - t.clientHeight);
    out.top0 = Math.round(t.scrollTop);
    if (btn) btn.click();
    var rBtn = await waitBottom(1000);
    out.top1 = rBtn.top;
    out.btnMs = rBtn.ms;
    out.reached = rBtn.reached;

    // 测试 Ctrl+↓ 在 document 上触发回到底部
    t.scrollTo({ top: 0, behavior: 'instant' });
    await wait(50);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', ctrlKey: true, bubbles: true, cancelable: true }));
    var rDoc = await waitBottom(1000);
    out.keyDocTop = rDoc.top;
    out.keyDocMs = rDoc.ms;
    out.keyDocReached = rDoc.reached;

    // 测试在 .ta 节点内（光标在文末）按 Ctrl+↓ 不跳行且能回到底部
    var ta0 = document.querySelector('#outline .ta');
    if (ta0) {
      ta0.focus();
      var r0 = document.createRange();
      r0.selectNodeContents(ta0);
      r0.collapse(false);
      var s0 = window.getSelection();
      s0.removeAllRanges();
      s0.addRange(r0);
      t.scrollTo({ top: 0, behavior: 'instant' });
      await wait(50);
      ta0.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', ctrlKey: true, bubbles: true, cancelable: true }));
      var rTa = await waitBottom(1000);
      out.keyTaTop = rTa.top;
      out.keyTaMs = rTa.ms;
      out.keyTaReached = rTa.reached;
      out.focusKept = document.activeElement === ta0;
    } else {
      out.keyTaReached = false;
      out.focusKept = false;
    }

    fill.remove();

    var fastEnough = out.btnMs <= 350 && out.keyDocMs <= 350 && out.keyTaMs <= 350;
    out.fastEnough = fastEnough;
    var ok = !!(out.exists && out.reached && out.keyDocReached && out.keyTaReached && out.focusKept && fastEnough && out.title && out.title.indexOf('Ctrl+↓') >= 0);
    return JSON.stringify({ ok: ok, out: out });
  })();
})();
