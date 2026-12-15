/* Only already-authorized voucher image bytes live here. No persistent storage. */
(function (root) {
  'use strict';
  var live = new Set(), observer, closeZoom;
  function watch() {
    if (!observer && root.MutationObserver) {
      observer = new MutationObserver(function () {
        live.forEach(function (entry) { if (!entry.host.isConnected || (!entry.close && !entry.host.contains(entry.image))) entry.dispose(); });
      });
      observer.observe(document.body, { subtree: true, childList: true });
    }
  }
  function release(scope) {
    live.forEach(function (entry) {
      if (!scope || scope === entry.host || scope.contains(entry.host)) entry.dispose();
    });
  }
  function enlarge(entry) {
    if (!entry.ready || !entry.host.isConnected) return;
    if (closeZoom) closeZoom();
    var image = entry.image, parent = image.parentNode, dialog = document.createElement('dialog');
    var native = typeof dialog.showModal === 'function';
    if (!native) dialog = document.createElement('div');
    dialog.className = 'voucher-zoom-dialog';
    dialog.setAttribute('aria-label', '放大的原始凭证');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.innerHTML = '<div style="text-align:right;margin-bottom:10px"><button type="button" class="secondary">关闭放大</button></div><div class="voucher-zoom-scroll"></div>';
    var close = dialog.querySelector('button'), focus = document.activeElement;
    var previousOverflow = document.body.style.overflow;
    function key(event) {
      if (event.key === 'Escape') { event.preventDefault(); finish(); }
      if (!native && event.key === 'Tab') { event.preventDefault(); close.focus(); }
    }
    function finish() {
      if (closeZoom !== finish) return;
      closeZoom = null; entry.close = null;
      document.removeEventListener('keydown', key, true);
      if (entry.host.contains(parent)) parent.appendChild(image);
      parent.style.minHeight = '';
      if (!native) document.body.style.overflow = previousOverflow;
      dialog.remove();
      if (focus && focus.isConnected) focus.focus();
    }
    entry.close = closeZoom = finish;
    close.onclick = finish;
    dialog.addEventListener('close', finish);
    document.addEventListener('keydown', key, true);
    document.body.appendChild(dialog);
    // Move the loaded element. A second request could outlive its signed URL.
    parent.style.minHeight = parent.offsetHeight + 'px';
    dialog.querySelector('.voucher-zoom-scroll').appendChild(image);
    if (native) {
      try { dialog.showModal(); } catch (_) { native = false; }
    }
    if (!native) {
      document.body.style.overflow = 'hidden';
      dialog.style.cssText = 'display:block;position:fixed;top:0;left:0;margin:0;box-sizing:border-box;width:100%;height:100%;max-width:none;max-height:none;background:#fff;z-index:2147483646';
    }
    close.focus();
  }

  // Word pages can carry megabytes of base64. Keep it out of the HTML parser
  // and avoid creating another full-size binary string on small devices.
  async function objectSource(src, current) {
    var match = /^data:(image\/(?:jpeg|png|webp|gif));base64,/i.exec(src);
    if (!match || src.length < 65536 || !root.URL || !URL.createObjectURL || !root.Blob) return '';
    var chunks = [], start = Date.now(), step = 32768;
    for (var i = match[0].length; i < src.length; i += step) {
      if (!current()) return '';
      var raw = atob(src.slice(i, i + step)), bytes = new Uint8Array(raw.length);
      for (var n = 0; n < bytes.length; n++) bytes[n] = raw.charCodeAt(n);
      chunks.push(bytes);
      if (Date.now() - start > 8) {
        await new Promise(function (resolve) { setTimeout(resolve, 0); });
        start = Date.now();
      }
    }
    return current() ? URL.createObjectURL(new Blob(chunks, {type:match[1]})) : '';
  }

  function mount(host, image, src, options) {
    options = options || {};
    var zoom = options.zoom, note = options.note, timer, object = '', disposed = false, settled = false;
    var finish, done = new Promise(function (resolve) { finish = resolve; });
    var entry = {host:host, image:image, dispose:dispose, ready:false};
    function current() {
      return !disposed && host.isConnected && (host.contains(image) || entry.close) && (!options.active || options.active());
    }
    function clearObject() {
      if (object) { URL.revokeObjectURL(object); object = ''; }
    }
    function dispose() {
      if (disposed) return;
      disposed = true;
      if (entry.close) entry.close();
      clearTimeout(timer);
      image.onload = image.onerror = null;
      if (zoom) zoom.onclick = null;
      image.removeAttribute('src');
      clearObject(); live.delete(entry); finish(false);
      if (!live.size && observer) { observer.disconnect(); observer = null; }
    }
    function complete(ok) {
      if (settled) return;
      if (!current()) { dispose(); return; }
      clearTimeout(timer);
      settled = true; entry.ready = ok;
      image.onload = image.onerror = null;
      src = '';
      if (note) {
        note.textContent = ok ? '' : '照片暂时无法显示，请重新读取原件。';
        note.hidden = ok;
      }
      image.hidden = !ok;
      if (!ok) { image.removeAttribute('src'); clearObject(); }
      if (zoom) { zoom.disabled = !ok; zoom.hidden = !ok; zoom.style.display = ok ? '' : 'none'; }
      finish(ok);
      if (options.onReady) options.onReady(ok);
    }
    live.add(entry); watch();
    image.decoding = 'async';
    image.setAttribute('referrerpolicy', 'no-referrer');
    if (note) { note.hidden = false; note.textContent = '正在加载凭证照片…'; }
    if (zoom) { zoom.disabled = true; zoom.onclick = function () { enlarge(entry); }; }
    image.onload = function () { complete(image.naturalWidth > 0); };
    image.onerror = function () {
      if (!current()) { dispose(); return; }
      if (object) { clearObject(); image.src = src; return; }
      complete(false);
    };
    timer = setTimeout(function () { complete(false); }, 25000);
    if (/^data:/i.test(src) && src.length >= 65536) {
      objectSource(src, current).catch(function () { return ''; }).then(function (url) {
        if (!current() || settled) { if (url) URL.revokeObjectURL(url); dispose(); return; }
        object = url; image.src = url || src;
      });
    } else image.src = src;
    return done;
  }
  root.addEventListener('zysyr:report-session-ended', function () { release(); });
  root.ZysyrVoucherImages = {mount:mount, release:release};
})(window);
