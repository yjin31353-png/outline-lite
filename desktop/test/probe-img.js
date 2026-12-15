// 探针：行内图片（插在字中间 / 小图 / 点开放大 / 删除 / 撤回）
(function () {
  return (async function () {
    var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    var curTa = function () { return document.querySelector('#outline .ta'); };
    var imgCount = function () { return document.querySelectorAll('#outline .ta img[data-i]').length; };
    await wait(300);

    var out = {};
    out.btn = !!document.getElementById('btnImg');
    out.view = !!document.getElementById('imgView');
    out.delBtn = !!document.getElementById('imgViewDel');

    var ta = curTa();
    if (!ta) return JSON.stringify({ ok: false, err: 'no node' });
    ta.focus();
    document.execCommand('insertText', false, 'AB');
    await wait(120);

    // 光标放到 A 和 B 中间
    var tn = ta.firstChild;
    var rg = document.createRange();
    rg.setStart(tn, 1);
    rg.collapse(true);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(rg);
    await wait(80);

    var c = document.createElement('canvas');
    c.width = 300; c.height = 200;
    var g = c.getContext('2d');
    g.fillStyle = '#3399ff'; g.fillRect(0, 0, 300, 200);
    g.fillStyle = '#fff'; g.font = '30px sans-serif'; g.fillText('probe', 85, 115);
    var blob = await new Promise(function (res) { c.toBlob(res, 'image/png'); });
    var file = new File([blob], 'probe.png', { type: 'image/png' });

    var dt = new DataTransfer();
    dt.items.add(file);
    var inp = document.getElementById('imgFile');
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change'));
    await wait(900);

    var img = ta.querySelector('img[data-i]');
    out.inline = !!img;
    out.text = ta.textContent;
    out.html = ta.innerHTML.replace(/data:image\/[a-z]+;base64,[^"]+/gi, 'DATA');
    out.srcHead = img ? String(img.getAttribute('src') || '').slice(0, 23) : '';
    out.box = img ? Math.round(img.getBoundingClientRect().width) + 'x' + Math.round(img.getBoundingClientRect().height) : '';

    if (img) img.click();
    await wait(220);
    out.viewOpen = document.getElementById('imgView').classList.contains('show');
    out.viewSrc = String(document.getElementById('imgViewPic').getAttribute('src') || '').slice(0, 23);

    document.getElementById('imgViewDel').click();
    await wait(320);
    out.afterDel = imgCount();
    out.viewClosed = !document.getElementById('imgView').classList.contains('show');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    await wait(700);
    out.afterUndo = imgCount();
    var back = document.querySelector('#outline .ta img[data-i]');
    out.undoSrc = back ? String(back.getAttribute('src') || '').slice(0, 23) : '';

    // 再插一张到末尾，确认能连着插
    var ta2 = curTa();
    ta2.focus();
    var rg2 = document.createRange();
    rg2.selectNodeContents(ta2);
    rg2.collapse(false);
    sel.removeAllRanges();
    sel.addRange(rg2);
    await wait(80);
    var dt2 = new DataTransfer();
    dt2.items.add(file);
    inp.files = dt2.files;
    inp.dispatchEvent(new Event('change'));
    await wait(900);
    out.total = imgCount();

    await wait(500);
    return JSON.stringify({ ok: true, out: out });
  })();
})();
