/* Read-only voucher traversal. No accounting writes or persistent image cache. */
(function (root) {
  'use strict';
  function key(file) { return (file.evidence_source || 'history') + ':' + file.id; }
  function locators(file) {
    // Bundle-level links identify the monthly file, not a specific image in it.
    // Never pass their synthetic `bundle:<month>` locator into exact-page loading.
    if (!file || file.trace_link_level !== 'page_confirmed') return [];
    return Array.from(new Set([].concat(file.trace_source_locators || [], file.trace_source_locator || [])
      .filter(Boolean).filter(function (value) { return !/^bundle:/i.test(String(value)); })));
  }
  function exactImageFilenames(file) {
    return Array.from(new Set(locators(file).map(function (value) { return String(value).split('/').pop(); })
      .filter(function (name) { return /^image[\w.-]+$/i.test(name); })));
  }
  function merge(map, file) {
    var id = key(file), current = map.get(id);
    if (!current) { map.set(id, Object.assign({}, file)); return; }
    var exactLocators = Array.from(new Set(locators(current).concat(locators(file))));
    var merged = Object.assign({}, current, file, {
      trace_source_locators: exactLocators,
      trace_source_locator: exactLocators[0] || null,
      trace_missing_exact_count: Math.max(Number(current.trace_missing_exact_count || 0), Number(file.trace_missing_exact_count || 0))
    });
    // One confirmed page remains exact even when another component points only
    // to the same monthly bundle. Keep the missing-component warning separately.
    if (exactLocators.length) merged.trace_link_level = 'page_confirmed';
    else if (current.trace_link_level === 'bundle_only' || file.trace_link_level === 'bundle_only') merged.trace_link_level = 'bundle_only';
    map.set(id, merged);
  }
  async function collect(rootTrace, address, fetchTrace, options) {
    options = options || {};
    var limit = Math.min(Number(options.limit) || 240, 240), maxDepth = Math.min(Number(options.maxDepth) || 24, 24);
    var batchSize = Math.max(1, Math.min(Number(options.batchSize) || 8, 8));
    var active = options.active || function () { return true; }, fetchTraceBatch = options.fetchTraceBatch;
    var seen = new Set([address]), evidence = new Map(), queue = [], failures = [], leaves = 0, missingLeaves = 0, unresolved = 0;
    var depthTruncated = false;
    function accept(trace, depth) {
      (trace.evidence || []).forEach(function (file) { merge(evidence, file); });
      if (trace.mode === 'formula') {
        var refs = (trace.precedents || []).map(function (cell) { return cell.cell_address; }).filter(Boolean);
        if (!refs.length) unresolved++;
        else if (depth >= maxDepth) depthTruncated = true;
        else refs.forEach(function (ref) { queue.push({ address: ref, depth: depth + 1 }); });
      } else {
        leaves++;
        if (!(trace.evidence || []).length && Number((trace.target || {}).numeric_value)) missingLeaves++;
      }
    }
    accept(rootTrace, 0);
    while (queue.length && active()) {
      var batch = [];
      while (queue.length && batch.length < batchSize && seen.size < limit) {
        var next = queue.shift();
        if (seen.has(next.address)) continue;
        seen.add(next.address); batch.push(next);
      }
      if (!batch.length) break;
      if (typeof fetchTraceBatch === 'function') {
        try {
          var traces = await fetchTraceBatch(batch.map(function (item) { return item.address; }));
          batch.forEach(function (item) {
            var result = traces && traces[item.address];
            if (!result || result.error) { failures.push(item.address); return; }
            if (active()) accept(result.trace || result, item.depth);
          });
        } catch (_) { failures.push.apply(failures, batch.map(function (item) { return item.address; })); }
      } else {
        await Promise.all(batch.map(async function (item) {
          try { var trace = await fetchTrace(item.address); if (active()) accept(trace, item.depth); }
          catch (_) { failures.push(item.address); }
        }));
      }
    }
    return { evidence: Array.from(evidence.values()), leaf_count: leaves, missing_leaves: missingLeaves,
      failures: failures, unresolved: unresolved, truncated: depthTruncated || queue.some(function (item) { return !seen.has(item.address); }), cancelled: !active() };
  }
  function selectImages(file) {
    var all = file.images || [], wanted = locators(file).map(function (value) { return String(value).split('/').pop(); });
    if (file.trace_link_level !== 'page_confirmed') return { images: all, missing: false };
    // A finance-uploaded file is itself the exact evidence. Its audit locator is
    // a hash marker rather than a path inside a DOCX package.
    if (wanted.length && wanted.every(function (name) { return /^manual-upload:/i.test(name); }) &&
        kind(file) === 'image' && (all.length === 1 || safeURL(file.file_url))) {
      return { images: all, missing: false };
    }
    var found = all.filter(function (item) { return wanted.indexOf(String(item.filename || '').split('/').pop()) >= 0; });
    // The API returns one requested image plus the full document manifest.
    // Other confirmed pages in that manifest are lazy-loaded, not missing.
    var available = Array.isArray(file.image_manifest) ? file.image_manifest : all.map(function (item) { return String(item.filename || '').split('/').pop(); });
    var missing = !wanted.length || !found.length || wanted.some(function (name) { return available.indexOf(name) < 0; });
    // Never silently substitute a whole bundle for a confirmed page.
    return { images: found, missing: missing };
  }
  function safeURL(value) {
    value = String(value || '');
    return /^https?:\/\//i.test(value) || /^data:image\/(?:jpeg|png|webp|gif);base64,/i.test(value) ? value : '';
  }
  function kind(file) {
    var mime = file.mime_type || '', name = file.filename || file.original_filename || '';
    if (/^image\/(?:jpeg|png|webp|gif)$/i.test(mime) || /\.(?:jpe?g|png|webp|gif)$/i.test(name)) return 'image';
    if (mime === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf';
    return 'file';
  }
  async function loadFiles(files, load, onFile, active) {
    var cursor = 0;
    await Promise.all([0, 1, 2].map(async function () {
      while (cursor < files.length && active()) {
        var index = cursor++, file = files[index], result;
        try { result = await load(file); }
        catch (error) { result = Object.assign({}, file, { preview_error: error.message || '读取失败' }); }
        if (active()) onFile(result, index);
      }
    }));
  }
  function loadVisibleFiles(files, elements, load, onFile, active, Observer) {
    active = active || function () { return true; };
    Observer = Observer || root.IntersectionObserver;
    var states = files.map(function () { return 'idle'; }), queue = [], running = 0;
    var smallScreen = root.innerWidth && root.innerWidth <= 900;
    var mobile = smallScreen || (root.matchMedia && root.matchMedia('(pointer: coarse)').matches);
    var device = root.navigator || {}, network = device.connection || {};
    var constrained = network.saveData || /2g/.test(network.effectiveType || '') || (device.deviceMemory && device.deviceMemory <= 2);
    var slowTimer = 0, started = [], scrolling = false;
    var stopped = false, observer, frame = 0;
    var resolveDone, done = new Promise(function (resolve) { resolveDone = resolve; });
    function visible(element, margin) {
      if (!element.getBoundingClientRect) return true;
      if (margin == null) margin = 320;
      var rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.bottom > -margin && rect.top < root.innerHeight + margin;
    }
    function enqueue(index) {
      if (index < 0 || states[index] !== 'idle') return;
      states[index] = 'queued'; queue.push(index);
    }
    function observeEntries(entries) {
      entries.forEach(function (entry) {
        var index = elements.indexOf(entry.target);
        if (entry.isIntersecting || entry.intersectionRatio > 0) enqueue(index);
      });
      pump();
    }
    function scan() {
      frame = 0;
      if (stopped || !active()) return disconnect();
      elements.forEach(function (el, index) {
        if (states[index] === 'idle' && visible(el)) enqueue(index);
      });
      pump();
    }
    function scheduleScan() {
      if (!frame && !stopped) frame = root.requestAnimationFrame(scan);
    }
    function onScroll() {
      if (stopped) return;
      scrolling = true;
      if (!observer || (mobile && running === 1)) scheduleScan();
    }
    function disconnect() {
      if (stopped) return;
      stopped = true; queue.length = 0;
      if (observer) observer.disconnect();
      if (frame) root.cancelAnimationFrame(frame);
      clearTimeout(slowTimer);
      if (root.removeEventListener) {
        root.removeEventListener('scroll', onScroll, true);
        root.removeEventListener('resize', scheduleScan);
      }
      resolveDone();
    }
    function finishIfIdle() {
      if (!running && !queue.length && states.every(function (state) { return state === 'loaded'; })) disconnect();
    }
    function pump() {
      if (stopped || !active()) return disconnect();
      clearTimeout(slowTimer); slowTimer = 0;
      while (running < (mobile ? 2 : 3) && queue.length) {
        // A second slot is reserved for a visible card, never for prefetch.
        var foreground = mobile ? queue.findIndex(function (i) { return visible(elements[i], 0); }) : -1;
        if (mobile && running) {
          if (foreground < 0 || constrained) break;
          var elapsed = Date.now() - started[states.indexOf('loading')];
          if (!scrolling && elapsed < 240) {
            slowTimer = setTimeout(pump, 240 - elapsed);
            break;
          }
        }
        var next = queue.splice(Math.max(0, foreground), 1)[0];
        // The previous photo can push a queued placeholder far below the fold.
        if (!visible(elements[next])) { states[next] = 'idle'; continue; }
        if (observer) observer.unobserve(elements[next]);
        (function (index) {
          running++; states[index] = 'loading'; started[index] = Date.now(); scrolling = false;
          Promise.resolve().then(function () {
            if (!stopped && active()) return load(files[index], index);
          })
            .catch(function (error) { return Object.assign({}, files[index], { preview_error: error.message || '读取失败' }); })
            .then(function (result) {
              // A signed link arriving does not mean its image has finished loading.
              if (!stopped && active()) return onFile(result, index);
            })
            .finally(function () {
              states[index] = 'loaded'; running--; pump();
              if (!observer && root.requestAnimationFrame) scheduleScan();
            });
        })(next);
      }
      finishIfIdle();
    }
    if (typeof Observer === 'function') {
      try {
        observer = new Observer(observeEntries, { rootMargin: '320px 0px' });
        elements.forEach(function (element) { observer.observe(element); });
      } catch (_) { if (observer) observer.disconnect(); observer = null; }
    }
    if (root.addEventListener && root.requestAnimationFrame) {
      if (mobile || !observer) root.addEventListener('scroll', onScroll, true);
      if (!observer) root.addEventListener('resize', scheduleScan);
    }
    if (root.requestAnimationFrame) scheduleScan();
    else if (!observer) scan();
    finishIfIdle();
    return { disconnect: disconnect, done: done };
  }
  var api = { collect: collect, exactImageFilenames: exactImageFilenames, selectImages: selectImages, safeURL: safeURL, kind: kind, loadFiles: loadFiles, loadVisibleFiles: loadVisibleFiles, merge: merge };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ZysyrVoucherPreview = api;
})(typeof window !== 'undefined' ? window : globalThis);
