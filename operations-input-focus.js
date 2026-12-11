/* Native input focus for report cells. No value, permission or save handling. */
(function () {
  'use strict';
  var reports = '#monthly-sheet,#daily-grid,#daily-detail-grid';
  var fields = 'input[data-monthly-cell],input[data-monthly-text-cell],input[data-daily-cell],input[data-new-cell],input[data-row-label-input]';
  document.addEventListener('click', function (event) {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    var target = event.target;
    if (!target || !target.closest || !target.closest(reports)) return;
    // Links, trace buttons and other controls retain their own click behavior.
    if (target.closest('button,a,select,label,summary,[contenteditable]')) return;
    if (target.matches('input,textarea') && !target.matches(fields)) return;
    var cell = target.closest('td'), input;
    if (!cell) return;
    var candidates = cell.querySelectorAll(fields);
    if (candidates.length !== 1) return;
    input = candidates[0];
    if (input.disabled || input.readOnly || input.matches(':disabled') || input.closest('[inert]') || !input.getClientRects().length) return;
    if (document.activeElement === input) return;
    // A drag selection is not an instruction to enter a neighboring cell.
    var selection = window.getSelection();
    if (selection && !selection.isCollapsed) return;
    // Mouse hit testing can land on a scaled cell's border/padding instead of
    // its input. Keep this synchronous with the click, including on iPad.
    // Do not prevent default, select all, synthesize input, or change values.
    input.focus({ preventScroll: true });
  }, true); // Capture also covers monthly inputs that stop click bubbling.
})();
