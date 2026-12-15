/* Fit the original report layout to the available width; browser zoom stays available. */
(function () {
  'use strict';
  var selector = '.sheet-scroll,.daily-grid-scroll,.archive-wrap,.salary-paper-scroll,.history-grid-wrap';
  var originals = new WeakMap(), widths = new WeakMap(), frame = 0;
  var pending = new Set(), pendingAll = false;
  var observer = typeof ResizeObserver === 'function' ? new ResizeObserver(function (entries) {
    entries.forEach(function (entry) {
      var width = entry.target.clientWidth;
      if (widths.get(entry.target) !== width) { widths.set(entry.target, width); schedule([entry.target]); }
    });
  }) : null;
  // Switch the existing report between full layout and actual-size reading.
  // Never clone a table: its current input values, validators and events stay intact.
  var controls = new WeakMap();
  function readingScale(wrapper, available, natural) {
    if (!wrapper.matches('#monthly-sheet,.daily-grid-scroll,.salary-paper-scroll,#petty-cash-report-table .archive-wrap')) return false;
    var control = controls.get(wrapper);
    if (natural <= available + 1) {
      if (control) control.hidden = true;
      wrapper.removeAttribute('data-reading');
      return false;
    }
    if (!control) {
      control = document.createElement('div');
      control.className = 'report-reading-tools';
      control.innerHTML = '<span>整表预览</span><button type="button" aria-pressed="false">放大阅读</button>';
      wrapper.parentNode.insertBefore(control, wrapper);
      controls.set(wrapper, control);
      control.lastElementChild.onclick = function () {
        if (wrapper.hasAttribute('data-reading')) wrapper.removeAttribute('data-reading');
        else wrapper.setAttribute('data-reading', 'true');
        apply([wrapper]);
      };
    }
    if (control.nextElementSibling !== wrapper) wrapper.parentNode.insertBefore(control, wrapper);
    if (control.hidden) control.hidden = false;
    var reading = wrapper.hasAttribute('data-reading'), button = control.lastElementChild;
    if (button.getAttribute('aria-pressed') !== String(reading)) {
      button.setAttribute('aria-pressed', String(reading));
      button.textContent = reading ? '查看整表' : '放大阅读';
      control.firstElementChild.textContent = reading ? '左右滑动查看各列' : '整表预览';
    }
    return reading;
  }
  function apply(targets) {
    var wrappers = targets ? Array.from(targets).filter(function (wrapper) {
      return wrapper && wrapper.matches && wrapper.matches(selector);
    }) : Array.from(document.querySelectorAll(selector));
    wrappers.forEach(function (wrapper) {
      var table = wrapper.querySelector('table');
      if (!table) {
        var control = controls.get(wrapper);
        if (control && !control.hidden) control.hidden = true;
        return;
      }
      if (!wrapper.getClientRects().length || wrapper.clientWidth <= 0) return;
      var previousLeft = wrapper.scrollLeft;
      if (!originals.has(table)) originals.set(table, { width: table.style.width, zoom: table.style.zoom });
      var original = originals.get(table);
      table.style.zoom = '1';
      table.style.transform = '';
      table.style.width = original.width;
      var style = getComputedStyle(wrapper);
      var available = wrapper.clientWidth - parseFloat(style.paddingLeft || 0) - parseFloat(style.paddingRight || 0) - 2;
      var natural = Math.max(table.offsetWidth, table.scrollWidth);
      if (available <= 0 || natural <= 0) return;
      var reading = readingScale(wrapper, available, natural);
      if (window.matchMedia && window.matchMedia('(orientation: landscape) and (max-height: 620px)').matches &&
          document.body.classList.contains('report-focus')) reading = false;
      var scale = reading ? 1 : Math.min(1, available / natural);
      table.style.width = natural + 'px';
      if (table.classList.contains('sheet-table') || table.classList.contains('daily-grid')) {
        // WebKit enforces a minimum rendered font size under CSS zoom, so it
        // can enlarge glyphs without enlarging these fixed columns. Scale the
        // laid-out monthly/daily sheet as a whole, keeping every digit intact.
        var stage = table.parentElement;
        if (!stage.classList.contains('report-fit-stage')) {
          stage = document.createElement('div'); stage.className = 'report-fit-stage';
          table.parentElement.insertBefore(stage, table); stage.appendChild(table);
        }
        stage.style.cssText = 'position:relative;overflow:hidden;width:' + (natural * scale) + 'px;height:' + (table.offsetHeight * scale + 1) + 'px';
        table.style.position = 'absolute'; table.style.left = '0'; table.style.top = '0';
        table.style.transformOrigin = 'top left'; table.style.transform = 'scale(' + scale + ')';
        wrapper.scrollLeft = reading ? previousLeft : 0;
        if (observer && !widths.has(wrapper)) { widths.set(wrapper, wrapper.clientWidth); observer.observe(wrapper); }
        return;
      }
      if (table.classList.contains('salary-paper')) {
        // Safari enforces a minimum rendered font size under CSS zoom. The
        // 21-column salary sheet then remains wider than the viewport even
        // though zoom is reduced. Scale the whole laid-out sheet geometrically
        // so every column stays visible; native pinch zoom remains enabled.
        var salaryStage = table.parentElement;
        if (!salaryStage.classList.contains('report-fit-stage')) {
          salaryStage = document.createElement('div'); salaryStage.className = 'report-fit-stage';
          table.parentElement.insertBefore(salaryStage, table); salaryStage.appendChild(table);
        }
        salaryStage.style.cssText = 'position:relative;overflow:hidden;width:' + (natural * scale) + 'px;height:' + (table.offsetHeight * scale + 1) + 'px';
        table.style.position = 'absolute'; table.style.left = '0'; table.style.top = '0';
        table.style.transformOrigin = 'top left'; table.style.transform = 'scale(' + scale + ')';
        wrapper.scrollLeft = reading ? previousLeft : 0;
        if (observer && !widths.has(wrapper)) { widths.set(wrapper, wrapper.clientWidth); observer.observe(wrapper); }
        return;
      }
      table.style.zoom = String(scale);
      // Native date/select controls can increase an auto-layout table's minimum
      // width after zoom. Measure that final layout too, without clipping cells.
      for (var attempt = 0; !reading && attempt < 3; attempt++) {
        var rendered = Math.max(table.getBoundingClientRect().width, table.scrollWidth * scale);
        if (rendered <= available + 0.5) break;
        scale *= available / rendered;
        table.style.zoom = String(scale);
      }
      wrapper.scrollLeft = reading ? previousLeft : 0;
      if (observer && !widths.has(wrapper)) { widths.set(wrapper, wrapper.clientWidth); observer.observe(wrapper); }
    });
  }
  function schedule(targets) {
    if (Array.isArray(targets) || targets instanceof Set) targets.forEach(function (target) { pending.add(target); });
    else pendingAll = true;
    if (frame) return;
    frame = requestAnimationFrame(function () {
      frame = 0;
      var all = pendingAll, targetsToApply = pending;
      pending = new Set(); pendingAll = false;
      apply(all ? null : targetsToApply);
    });
  }
  window.ZysyrReportFit = { apply: apply, schedule: schedule };
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', schedule);
  function start() {
    function addAffected(element, descendants) {
      if (!element || !element.isConnected) return;
      var owner = element.closest(selector);
      if (owner) { pending.add(owner); return; }
      if (descendants && element.childElementCount) {
        element.querySelectorAll(selector).forEach(function (wrapper) { pending.add(wrapper); });
      }
    }
    new MutationObserver(function (records) {
      // The fit stage we just measured moves the same table inside the wrapper.
      // Ignore those moves and coalesce bulk cell edits within each table.
      var tables = new Set();
      records.forEach(function (record) {
        var target = record.target;
        if (!target.isConnected) return;
        if (record.type === 'childList' && (
            target.classList.contains('report-fit-stage') ||
            (record.addedNodes.length === 1 && record.addedNodes[0].classList &&
             record.addedNodes[0].classList.contains('report-fit-stage')) ||
            (!record.addedNodes.length && record.removedNodes.length === 1 &&
             record.removedNodes[0].parentElement &&
             record.removedNodes[0].parentElement.classList.contains('report-fit-stage')))) return;
        var table = target.closest('table');
        if (table) { tables.add(table); return; }
        addAffected(target, record.type === 'attributes');
        if (record.type === 'childList' && !pending.has(target)) {
          record.addedNodes.forEach(function (node) { if (node.nodeType === 1) addAffected(node, true); });
        }
      });
      tables.forEach(function (table) { addAffected(table, false); });
      if (pending.size && !frame) schedule(pending);
    }).observe(document.getElementById('app') || document.body,
      { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
    schedule();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
