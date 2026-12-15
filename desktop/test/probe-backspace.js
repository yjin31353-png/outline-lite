// 探针：点图 → 关掉 → 退格删图 → 撤回
(function () {
  return (async function () {
    var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    var curTa = function () { return document.querySelector('#outline .ta'); };
    var imgCount = function () { return document.querySelectorAll('#outline .ta img[data-i]').length; };
    await wait(300);

    var out = {};
    var ta = curTa();
    ta.focus();
    document.execCommand('insertText', false, 'AB');
    await wait(120);

    var tn = ta.firstChild;
    var rg = document.createRange();
    rg.setStart(tn, 1);
    rg.collapse(true);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(rg);
    await wait(60);

    var c = document.createElement('canvas');
    c.width = 300; c.height = 200;
    var g = c.getContext('2d');
    g.fillStyle = '#3399ff'; g.fillRect(0, 0, 300, 200);
    var blob = await new Promise(function (res) { c.toBlob(res, 'image/png'); });
    var file = new File([blob], 'probe.png', { type: 'image/png' });
    var dt = new DataTransfer();
    dt.items.add(file);
    var inp = document.getElementById('imgFile');
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change'));
    await wait(900);

    out.count1 = imgCount();
    out.html1 = ta.innerHTML.replace(/data:image\/[a-z]+;base64,[^"]+/gi, 'DATA');

    var img = ta.querySelector('img[data-i]');
    if (img) img.click();
    await wait(220);
    out.viewOpen = document.getElementById('imgView').classList.contains('show');
    var s1 = window.getSelection();
    var r1 = s1 && s1.rangeCount ? s1.getRangeAt(0) : null;
    out.caretWhere = r1 ? (r1.startContainer === ta ? 'ta@' + r1.startOffset : (r1.startContainer.nodeType === 3 ? 'text@' + r1.startOffset : 'other')) : 'none';

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wait(220);
    out.viewClosed = !document.getElementById('imgView').classList.contains('show');

    var ta2 = curTa();
    ta2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
    await wait(350);
    out.count2 = imgCount();
    out.text2 = curTa().textContent;
    out.html2 = curTa().innerHTML;

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    await wait(650);
    out.count3 = imgCount();

    await wait(400);
    return JSON.stringify({ ok: true, out: out });
  })();
})();
