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
    var preview = options.preview && options.preview !== src ? options.preview : '';
    var original = preview ? src : '', full, previewTimer;
    var zoom = options.zoom, note = options.note, timer, object = '', disposed = false, settled = false;
    var finish, done = new Promise(function (resolve) { finish = resolve; });
    var entry = {host:host, image:image, dispose:dispose, ready:false};
    function current() {
      return !disposed && host.isConnected && (host.contains(image) || entry.close) && (!options.active || options.active());
    }
    function clearObject() {
      if (object) { URL.revokeObjectURL(object); object = ''; }
    }
    function stopUpgrade() {
      if (!full) return;
      clearTimeout(timer);
      full.onload = full.onerror = null;
      full.removeAttribute('src');
      full = null;
    }
    function openPhoto() {
      if (!current() || !entry.ready || full) return;
      if (!original) return enlarge(entry);
      // Never label a thumbnail as the original. Keep the small image while loading.
      var large = full = new Image();
      large.referrerPolicy = 'no-referrer';
      zoom.disabled = true;
      if (note) { note.hidden = false; note.textContent = '正在读取高清原图…'; }
      function failed() {
        stopUpgrade();
        if (!current()) return dispose();
        zoom.disabled = false;
        if (note) note.textContent = '暂时无法放大，请重新读取原件。';
      }
      large.onerror = failed;
      large.onload = function () {
        if (!current()) return dispose();
        if (!large.naturalWidth) return failed();
        clearTimeout(timer);
        full = null; large.onload = large.onerror = null;
        large.alt = image.alt;
        image.parentNode.replaceChild(large, image);
        image = entry.image = large;
        original = '';
        zoom.disabled = false; zoom.removeAttribute('data-preview');
        if (note) { note.hidden = true; note.textContent = ''; }
        enlarge(entry);
      };
      timer = setTimeout(failed, 25000);
      large.src = original;
    }
    function dispose() {
      if (disposed) return;
      disposed = true;
      if (entry.close) entry.close();
      clearTimeout(timer); clearTimeout(previewTimer); stopUpgrade();
      image.onload = image.onerror = null;
      if (zoom) zoom.onclick = null;
      image.removeAttribute('src');
      clearObject(); live.delete(entry); finish(false);
      if (!live.size && observer) { observer.disconnect(); observer = null; }
    }
    function complete(ok) {
      if (settled) return;
      if (!current()) { dispose(); return; }
      clearTimeout(timer); clearTimeout(previewTimer);
      settled = true; entry.ready = ok;
      image.onload = image.onerror = null;
      src = '';
      if (note) {
        note.textContent = ok ? (original ? '预览图 · 点图查看高清原件' : '') : '照片暂时无法显示，请重新读取原件。';
        note.hidden = ok && !original;
      }
      image.hidden = !ok;
      if (!ok) { image.removeAttribute('src'); clearObject(); }
      if (zoom) { zoom.disabled = !ok; zoom.hidden = !ok; zoom.style.display = ok ? '' : 'none'; }
      finish(ok);
      if (options.onReady) options.onReady(ok && !original);
    }
    live.add(entry); watch();
    image.decoding = 'async';
    image.setAttribute('referrerpolicy', 'no-referrer');
    if (note) { note.hidden = false; note.textContent = '正在加载凭证照片…'; }
    if (zoom) { zoom.disabled = true; zoom.onclick = openPhoto; }
    function useOriginal() {
      if (!original || settled || disposed) return;
      clearTimeout(previewTimer);
      if (!current()) return dispose();
      if (zoom) zoom.removeAttribute('data-preview');
      original = '';
      image.src = src;
    }
    image.onload = function () { complete(image.naturalWidth > 0); };
    image.onerror = function () {
      if (!current()) { dispose(); return; }
      if (original) return useOriginal();
      if (object) { clearObject(); image.src = src; return; }
      complete(false);
    };
    timer = setTimeout(function () { complete(false); }, 25000);
    if (preview) {
      if (zoom) zoom.setAttribute('data-preview', 'true');
      previewTimer = setTimeout(useOriginal, 2500);
      image.src = preview;
    } else if (/^data:/i.test(src) && src.length >= 65536) {
      objectSource(src, current).catch(function () { return ''; }).then(function (url) {
        if (!current() || settled) { if (url) URL.revokeObjectURL(url); dispose(); return; }
        object = url; image.src = url || src;
      });
    } else image.src = src;
    return done;
  }
  // Scope and link expiration stay with the signed-link reader.
  function createScanGallery(options) {
    var privateLinkCache=options.cache,privateLinkKey=options.key,loadPrivateLink=options.load;
    var secondaryScope=options.scope,closeVoucherGallery=options.close;
    function $(id){ return document.getElementById(id); }
    function primePrivateLink(operation,payload,preloadImage){
      return loadPrivateLink(operation,payload).then(function(result){
        var key=privateLinkKey(operation,payload),entry=privateLinkCache.get(key);
        if(!entry||entry.result!==result)return null;
        if(preloadImage&&!entry.preloaded&&result.url){
          entry.preloaded=true;
          var image=entry.image=new Image();
          image.decoding='async';image.fetchPriority='low';image.referrerPolicy='no-referrer';
          image.onload=image.onerror=function(event){
            entry.image=null;image.onload=image.onerror=null;
            if(event.type==='error'&&privateLinkCache.get(key)===entry)privateLinkCache.delete(key)
          };
          image.src=result.url
        }
        return result
      }).catch(function(){return null})
    }
    function showPrivatePhoto(operation,payload,result){
      var body=$('voucher-gallery-content'),host=document.createElement('section'),scope=secondaryScope();
      closeVoucherGallery();
      $('voucher-gallery-title').textContent='原始凭证';
      $('voucher-gallery-backdrop').classList.remove('hidden');$('voucher-gallery-backdrop').setAttribute('aria-hidden','false');
      body.appendChild(host);
      function active(){return host.isConnected&&scope===secondaryScope()}
      function display(file){return options.fileView(file,host,retry,null,null,active)}
      async function retry(){
        if(!active())return;
        privateLinkCache.delete(privateLinkKey(operation,payload));
        release(host);
        host.textContent='正在重新读取原件…';
        try{var next=await loadPrivateLink(operation,payload);display({filename:next.filename,file_url:next.url})}
        catch(error){display({filename:result.filename,preview_error:error.message})}
      }
      display({filename:result.filename,file_url:result.url})
    }
    // Prepare only the next scan's scoped link. Never start a second full download.
    function prepareNextScan(source,scope){
      var next=source&&source.nextMonthlyScan;
      if(!next||!next.isConnected||!source.isConnected||!options.monthly()||scope!==secondaryScope())return;
      if(navigator.connection&&navigator.connection.saveData)return;
      primePrivateLink('history_import_file_url',{file_kind:next.dataset.historyFileKind||'evidence',id:next.dataset.openHistoryFile},false)
    }
    return {prime:primePrivateLink, show:showPrivatePhoto, prepareNext:prepareNextScan};
  }
  root.addEventListener('zysyr:report-session-ended', function () { release(); });
  root.ZysyrVoucherImages = {mount:mount, release:release, createScanGallery:createScanGallery};
})(window);
