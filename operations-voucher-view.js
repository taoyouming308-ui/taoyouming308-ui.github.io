/* Private originals stay in memory and are discarded when leaving the view. */
(function (root) {
  'use strict';
  root.createZysyrVoucherView = function (options) {
    var photos = root.ZysyrVoucherImages, core = root.ZysyrVoucherPreview, esc = options.escape, generation = 0, previewObserver = null;
    function isMonthlyReportAttachment(file) {
      if (!file || file.evidence_kind !== 'supporting_document') return false;
      var monthlyLinks = (Array.isArray(file.trace_links) ? file.trace_links : []).filter(function (link) {
        return /^monthly-report:/i.test(String(link && link.source_locator || ''));
      });
      if (!monthlyLinks.length) return false;
      // Keep a file if it was also explicitly attached to this expense/page.
      // trace_source_locator can fall back to the bundle's monthly-report
      // locator; trace_source_locators contains only exact page locators.
      var exactLocators = [].concat(file.trace_source_locators || []).filter(Boolean);
      return file.trace_link_level !== 'page_confirmed' && exactLocators.length === 0;
    }
    function fileView(file, host, retry, linkImage, loadPage, active) {
      if (active && !active()) return;
      photos.release(host);
      var selected = core.selectImages(file), url = core.safeURL(file.file_url), name = file.filename || file.original_filename || '原始凭证';
      var images = selected.images.map(function (item) { return core.safeURL(item.data_url); }).filter(Boolean);
      if (!images.length && !selected.missing && url && core.kind(file) === 'image') images.push(url);
      var manifest = Array.isArray(file.image_manifest) ? file.image_manifest : [];
      var exactPage = file.trace_link_level === 'page_confirmed';
      var pages = exactPage ? core.exactImageFilenames(file).filter(function (name) { return manifest.indexOf(name) >= 0; }) : manifest;
      var pageCount = pages.length || images.length;
      var requestedPageIndex = Number.isInteger(Number(file.image_index)) ? Math.max(0, Number(file.image_index)) : 0;
      var pageIndex = exactPage ? Math.max(0, pages.indexOf((selected.images[0] || {}).filename)) : Math.min(requestedPageIndex, Math.max(0, pageCount - 1));
      var html = '<h4>' + esc(name) + '</h4>';
      if (file.trace_link_level === 'bundle_only') html += '<div class="candidate-warning">当前关联范围：本月整包凭证，尚未确认哪张对应当前金额。以下展示整包原图，不代表每张都计入该金额。</div>';
      else if (file.trace_link_level === 'page_confirmed') html += '<div class="help">以下为已关联到该金额的原图。</div>';
      if (Number(file.trace_missing_exact_count)) html += '<div class="candidate-warning">仍有组成明细未精确关联单张原图，不能据此认定凭证齐全。</div>';
      if (selected.missing) html += '<div class="candidate-warning">已登记的原图位置无法全部找到，请核对关联。未以整包图片替代精确凭证。</div>';
      if (file.preview_error) html += '<div class="candidate-warning">这份原件暂时未能读取：' + esc(file.preview_error) + '。可在此重试，不影响其他原件。</div>';
      if (images.length) {
        var displayPage = manifest.length === images.length && images.length > 1 ? pageIndex : 0;
        var displayedItem = exactPage ? (selected.images[0] || {}).filename : (manifest.length ? manifest[pageIndex] : (selected.images[0] || {}).filename);
        var locator = String(displayedItem || '').split('/').pop();
        var linkButton = !exactPage && linkImage && locator ? '<button type="button" class="secondary" disabled data-link-history-page="' + esc(locator) + '">人工确认这张对应当前明细</button>' : '';
        html += '<div class="voucher-gallery-controls"'+(pageCount<=1?' style="display:none"':'')+'><button type="button" class="ghost" data-step="-1"' + (pageIndex <= 0 ? ' disabled' : '') + '>上一张</button><span data-count aria-live="polite">' + (pageIndex + 1) + ' / ' + pageCount + '</span><button type="button" class="ghost" data-step="1"' + (pageIndex >= pageCount - 1 ? ' disabled' : '') + '>下一张</button></div><div class="voucher-gallery-list" tabindex="0" aria-label="原始凭证图片，可左右滑动">';
        html += '<figure class="voucher-gallery-item"><button type="button" class="voucher-image-open" data-zoom="0" aria-label="放大第 ' + (pageIndex + 1) + ' 张原始凭证"><img alt="原始凭证第 ' + (pageIndex + 1) + ' 张"></button><div data-photo-status class="help" role="status"></div><figcaption>原图 ' + (pageIndex + 1) + ' / ' + pageCount + '</figcaption>' + linkButton + '</figure></div>';
      } else if (url && core.kind(file) === 'pdf') html += '<iframe class="voucher-pdf-preview" title="' + esc(name) + ' PDF 原件预览" src="' + esc(url) + '"></iframe><div class="help">若浏览器不支持 PDF 内嵌预览，可使用下方备用原文件入口。</div>';
      else if (!file.preview_error && !selected.missing) html += '<div class="help">这份附件没有可直接显示的图片或 PDF；保留原文件供核对，不将其冒充消费凭证截图。</div>';
      html += '<div class="trace-actions"><button type="button" class="ghost" data-retry>重新读取原件</button></div>';
      if (url) html += '<details class="trace-source-details"><summary>备用：打开原文件</summary><a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(name) + '</a></details>';
      host.setAttribute('data-original-preview', '');
      host.innerHTML = html;
      host.querySelector('[data-retry]').onclick = retry;
      host.querySelectorAll('[data-link-history-page]').forEach(function (button) {
        button.onclick = async function () {
          button.disabled = true;
          try {
            var result = await linkImage(button.dataset.linkHistoryPage);
            if (result === false) { button.disabled = false; return; }
            button.textContent = '已确认关联，正在刷新…';
          } catch (error) {
            button.disabled = false;
            button.insertAdjacentHTML('afterend', '<span class="candidate-warning">' + esc(error.message || '关联失败') + '</span>');
          }
        };
      });
      if (!images.length) return;
      var strip = host.querySelector('.voucher-gallery-list');
      var link = host.querySelector('[data-link-history-page]');
      var note = host.querySelector('[data-photo-status]');
      // A page response contains only the requested photo. Retain the locators,
      // not the embedded data, when stepping between pages.
      var source = Object.assign({}, file);
      delete source.images;
      bindSlides(host, strip, source, retry, linkImage, loadPage, pages, pageIndex, active);
      return photos.mount(host, strip.querySelector('img'), images[displayPage] || images[0], {
        preview: !link && url && images[displayPage] === url && !host.closest('[data-library-preview]')
          ? core.safeURL(file.preview_url) : '',
        zoom: strip.querySelector('[data-zoom]'), note: note, active: active,
        onReady: function (ok) { if (link) link.disabled = !ok; }
      });
    }
    function bindSlides(host, strip, file, retry, linkImage, loadPage, manifest, pageIndex, active) {
      if (!manifest.length || typeof loadPage !== 'function') return;
      var busy = false, note = host.querySelector('[data-photo-status]'), refresh = host.querySelector('[data-retry]');
      function current() { return host.contains(strip) && host.isConnected && (!active || active()); }
      async function read(next) {
        if (busy || !current() || next < 0 || next >= manifest.length) return;
        busy = true;
        refresh.disabled = true;
        note.hidden = false;
        note.textContent = '正在读取第 ' + (next + 1) + ' 张原图…';
        try {
          var result = await loadPage(file, manifest[next]);
          if (!current()) return;
          if (result.preview_error) throw new Error(result.preview_error);
          return fileView(Object.assign({}, file, result, {image_index:next}), host, retry, linkImage, loadPage, active);
        } catch (error) {
          if (!current()) return;
          busy = false;
          refresh.disabled = false;
          note.hidden = false;
          note.textContent = '第 ' + (next + 1) + ' 张读取失败，' + (error.message || '请重试');
          refresh.textContent = '重试第 ' + (next + 1) + ' 张';
          refresh.onclick = function () { return read(next); };
        }
      }
      refresh.onclick = function () { return read(pageIndex); };
      host.querySelectorAll('[data-step]').forEach(function (button) {
        button.onclick = function () { return read(pageIndex + Number(button.dataset.step)); };
      });
      strip.onkeydown = function (event) {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          read(pageIndex + (event.key === 'ArrowLeft' ? -1 : 1));
        }
      };
    }

    // The main drawer and the historical expense overlay have independent lifetimes.
    function cancelCards(container) {
      if (container.voucherQueue) container.voucherQueue.disconnect();
      container.voucherQueue = null;
      photos.release(container);
      container.querySelectorAll('[data-original-preview]').forEach(function (host) {
        host.textContent = '';
        host.removeAttribute('data-original-preview');
      });
    }
    function loadCards(files, container, scope, active, load) {
      cancelCards(scope);
      var hosts = files.map(function () {
        var host = document.createElement('section');
        host.className = 'trace-card voucher-file-preview';
        if (files.length > 1) host.classList.add('voucher-series');
        host.innerHTML = '<div class="voucher-gallery-loading">滚动到此处后自动加载原件</div>';
        container.appendChild(host);
        return host;
      });
      function current() { return container.isConnected && active() && scope.voucherQueue === queue; }
      function show(file, index) {
        var item = files[index], host = hosts[index];
        async function retry() {
          if (!current()) return;
          photos.release(host);
          host.textContent = '正在重新读取本笔凭证…';
          var result;
          try { result = await load(item); }
          catch (error) { result = Object.assign({}, item, {preview_error:error.message}); }
          if (current()) return show(result, index);
        }
        return fileView(file, host, retry, null, function (_, filename) { return load(item, filename); }, current);
      }
      var queue = core.loadVisibleFiles(files, hosts, function (item, index) {
        hosts[index].querySelector('.voucher-gallery-loading').textContent = '正在读取本笔原图…';
        return load(item);
      }, show, current);
      scope.voucherQueue = queue;
    }
    async function mount(data, address, context, body) {
      if (previewObserver) { previewObserver.disconnect(); previewObserver = null; }
      if (['income', 'salary', 'total', 'fixed', 'purchase_summary'].includes(data.item_category)) { generation++; return; }
      var request = ++generation, details = document.createElement('details'), workbenchCards = Array.from(body.querySelectorAll('.monthly-simple-workbench'));
      if (!workbenchCards.length) workbenchCards = Array.from(body.querySelectorAll('.monthly-inline-editor,.business-detail-card'));
      details.className = 'trace-source-details voucher-trace-details';
      workbenchCards.forEach(function (card) { card.remove(); });
      details.innerHTML = '<summary>需要时查看金额来源、组成明细和修改记录</summary>';
      while (body.firstChild) details.appendChild(body.firstChild);
      var gallery = document.createElement('section'); gallery.className = 'monthly-voucher-preview';
      var target = data.target || {}, header = '<div class="voucher-gallery-summary"><strong>' + esc(target.label || '月报金额') + ' · ' + options.amount(target.numeric_value == null ? target.display_value : target.numeric_value) + '</strong><small>已关联原件直接显示在下方。多张图片可左右滑动查看，点击图片可放大。原件不等于已核对，缺口会单独提示。</small><details class="trace-source-details"><summary>查看原表定位</summary><div>月报原表单元格 ' + esc(address) + '。这是 Excel 定位，不是凭证编号。</div></details></div>';
      gallery.innerHTML = header + '<div class="voucher-gallery-loading">正在收集组成项目的原始凭证…</div>';
      body.appendChild(gallery); workbenchCards.forEach(function (card) { body.appendChild(card); }); body.appendChild(details);
      function active() { return request === generation && gallery.isConnected && options.isCurrent(context); }
      try {
        var collected = await core.collect(data, address, function (cell) { return options.trace(cell, context); }, {
          active: active,
          fetchTraceBatch: typeof options.traceBatch === 'function' ? function (cells) { return options.traceBatch(cells, context); } : undefined
        });
        if (!active()) return;
        // Monthly report scans are month-level source documents, not the
        // receipt for every individual ledger item linked to that report.
        var voucherEvidence = collected.evidence.filter(function (file) { return !isMonthlyReportAttachment(file); });
        var warnings = [];
        if (collected.failures.length) warnings.push(collected.failures.length + ' 个组成项目读取失败，当前预览不完整');
        if (collected.truncated) warnings.push('组成项目较多，本次尚未读取全部，不能标记凭证齐全');
        if (collected.unresolved) warnings.push(collected.unresolved + ' 个公式缺少可解析的组成项目');
        if (collected.missing_leaves) warnings.push(collected.missing_leaves + ' 个非零组成项目尚未关联凭证');
        gallery.innerHTML = (voucherEvidence.length ? '<div class="voucher-gallery-summary"><strong>' + esc(target.label || '月报金额') + ' · ' + options.amount(target.numeric_value == null ? target.display_value : target.numeric_value) + '</strong></div>' : header) + (warnings.length ? '<div class="candidate-warning">' + esc(warnings.join('；')) + '。<button class="ghost" data-retry-trace>重新读取</button></div>' : '') + (voucherEvidence.length ? '' : '<div class="help">已读取 ' + collected.leaf_count + ' 个组成项目，关联本笔凭证 ' + voucherEvidence.length + ' 份。月报原图请从月报表入口查看。</div>');
        var retryTrace = gallery.querySelector('[data-retry-trace]'); if (retryTrace) retryTrace.onclick = function () { options.reopen(address); };
        if (data.expense_library_error) gallery.insertAdjacentHTML('beforeend', '<div class="candidate-warning">凭证库读取失败：' + esc(data.expense_library_error) + '。请关闭后重试。</div>');
        if (!voucherEvidence.length && root.ZysyrExpenseVoucherWorkspace) root.ZysyrExpenseVoucherWorkspace.mountLibrary(gallery, data, address, context, fileView);
        if (!voucherEvidence.length) {
          gallery.insertAdjacentHTML('beforeend', '<div class="candidate-warning">当前金额没有关联可预览的原始凭证。可以从凭证上传库选择已有凭证，或直接上传凭证；组成明细仍保留在下方，按需展开。</div>');
          return;
        }
        var target = data.target || {};
        var canLinkPage = Boolean(data.historical && data.mode !== 'formula' && data.can_upload_vouchers
          && target.historical_ledger_entry_id && target.historical_import_row_id);
        var hosts = voucherEvidence.map(function (file) {
          var host = document.createElement('section'); host.className = 'trace-card voucher-file-preview';
          if (voucherEvidence.length > 1) host.classList.add('voucher-series');
          var scope = file.trace_link_level === 'bundle_only'
            ? '<div class="candidate-warning">当前关联范围：本月整包凭证，尚未确认哪张对应当前金额。以下展示整包原图，不代表每张都计入该金额。</div>'
            : file.trace_link_level === 'page_confirmed' ? '<div class="help">以下为已关联到该金额的原图。</div>' : '';
          host.innerHTML = '<h4>' + esc(file.original_filename || '原始凭证') + '</h4>' + scope + '<div class="voucher-gallery-loading">滚动到此处后自动加载原件</div>';
          gallery.appendChild(host); return host;
        });
        if (root.ZysyrExpenseVoucherWorkspace) root.ZysyrExpenseVoucherWorkspace.mountLibrary(gallery, data, address, context, fileView);
        function show(file, index) {
          var evidenceId = file.id;
          return fileView(file, hosts[index], async function () {
            if (!active()) return;
            photos.release(hosts[index]);
            hosts[index].innerHTML = '<div class="voucher-gallery-loading">正在重新读取…</div>';
            try { var result = await options.load(voucherEvidence[index], context, data.historical); if (active()) show(result, index); }
            catch (error) { if (active()) show(Object.assign({}, voucherEvidence[index], { preview_error: error.message }), index); }
          }, canLinkPage && file.trace_link_level === 'bundle_only' ? async function (filename) {
            if (!active()) throw new Error('页面已切换，请重新打开当前金额');
            var reason = window.prompt('请先放大核对原图确实对应“' + (target.label || address) + '”这笔，再填写核对说明。系统不会按金额自动配对。');
            if (!reason || !reason.trim()) return false;
            await options.linkHistoryPage({ store: context.store, ledger_entry_id: target.historical_ledger_entry_id,
              evidence_id: evidenceId, source_locator: 'word/media/' + filename, reason: reason.trim() });
            if (active()) options.reopen(address);
          } : null, function (sourceFile, imageFilename) {
            return options.load(voucherEvidence[index], context, data.historical, imageFilename);
          }, active);
        }
        var observed = core.loadVisibleFiles(voucherEvidence, hosts,
          function (file, index) {
            hosts[index].querySelector('.voucher-gallery-loading').textContent = '正在读取本笔原图…';
            return options.load(file, context, data.historical);
          }, show, active);
        previewObserver = observed;
      } catch (error) {
        if (active()) gallery.innerHTML = header + '<div class="candidate-warning">凭证预览读取失败：' + esc(error.message) + '。下方追溯与修改记录仍可核对。</div>';
      }
    }
    return { mount: mount, loadCards: loadCards, cancelCards: cancelCards, cancel: function () { generation++; if (previewObserver) { previewObserver.disconnect(); previewObserver = null; } }, fileView: fileView };
  };
})(window);
