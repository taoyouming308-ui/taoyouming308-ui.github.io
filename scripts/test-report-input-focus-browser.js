// Browser-event regression, not an iPad hardware-keyboard or OS IME test.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const root = path.resolve(__dirname, '..'), origin = 'http://127.0.0.1:43829';
const engines = process.argv.includes('--webkit') ? { webkit } : { chromium };
(async () => {
  for (const [name, engine] of Object.entries(engines)) {
    const browser = await engine.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1024, height: 768 }, hasTouch: true });
      const errors = [], external = [], writes = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        const scroll = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = function (options) {
          return scroll.call(this, typeof options === 'object' ? { ...options, behavior: 'instant' } : options);
        };
      });
      await page.route('**/*', route => {
        const request = route.request(), url = new URL(request.url());
        if (request.method() !== 'GET') { writes.push(request.method()); return route.abort(); }
        if (url.origin !== origin) { external.push(url.origin); return route.abort(); }
        const file = path.resolve(root, '.' + url.pathname);
        if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
        const contentType = file.endsWith('.html') ? 'text/html' : file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'application/octet-stream';
        return route.fulfill({ body: fs.readFileSync(file), contentType });
      });
      await page.goto(origin + '/operations.html?preview=1&role=finance&store=' + encodeURIComponent('设计示例门店'));
      await page.evaluate(() => initialSessionRestore);
      assert.equal(await page.locator('#app-startup').getAttribute('data-phase'), 'ready');
      await page.locator('#monthly-edit-toggle').click();
      const monthly = page.locator('#monthly-sheet input[data-monthly-cell]').first();
      await monthly.evaluate(el => { el.blur(); el.addEventListener('mousedown', event => event.preventDefault(), { once: true }); });
      await monthly.click();
      assert.equal(await monthly.evaluate(el => document.activeElement === el), true, 'monthly stopPropagation must not prevent focus fallback');
      await page.evaluate(() => { state.monthlyEditMode = false; clearMonthlyUnsaved(); });
      await page.evaluate(async () => { await showView('daily-report'); await openDailyReportDay('2026-04-01', 'preview-draft', null, false); });
      const amount = page.locator('#daily-detail-grid .daily-money-wrap input').first();
      await amount.click();
      assert.equal(await amount.evaluate(el => document.activeElement === el), true);
      await amount.press('ControlOrMeta+A');
      await page.keyboard.type('123.45', { delay: 20 });
      assert.equal(await amount.inputValue(), '123.45');
      assert.equal(await amount.evaluate(el => document.activeElement === el), true);
      const serialized = await page.evaluate(() => collectDailySheetCells(document.getElementById('daily-detail-grid')));
      assert.ok(serialized.some(cell => cell.manual_value === 123.45 || cell.manual_value === '123.45' || cell.value === '123.45' || cell.value === 123.45), 'keyboard value reaches existing save serialization');
      await amount.press('ArrowLeft'); await amount.press('Backspace');
      assert.equal(await amount.inputValue(), '123.5');
      await amount.press('Tab');
      assert.equal(await amount.evaluate(el => document.activeElement === el), false, 'Tab remains native');

      // Enlarge the same cell/input gap to make the hit-target regression
      // deterministic in CI as well as WebKit's fractional scaled borders.
      await page.evaluate(() => {
        const table = document.createElement('table'); table.id = 'focus-fixture';
        table.innerHTML = '<tbody><tr><td style="padding:16px"><input data-new-cell="1" value="7.50"></td></tr></tbody>';
        document.getElementById('daily-detail-grid').appendChild(table);
      });
      const field = page.locator('#focus-fixture input'), cell = page.locator('#focus-fixture td');
      async function gapClick(touch = false, inert = false) {
        await field.evaluate(el => el.blur()); await cell.scrollIntoViewIfNeeded();
        const r = await cell.boundingBox();
        const x = r.x + 4, y = r.y + r.height / 2;
        if (!inert) assert.equal(await page.evaluate(({x, y}) => document.elementFromPoint(x, y).tagName, {x, y}), 'TD');
        if (touch) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
      }
      await gapClick();
      assert.equal(await field.evaluate(el => document.activeElement === el), true, 'mouse cell background forwards native focus');
      assert.equal(await field.inputValue(), '7.50', 'focusing never changes values');
      await gapClick(true);
      assert.equal(await field.evaluate(el => document.activeElement === el), true, 'touch behavior remains supported');
      // Simulate a browser not doing native mousedown focus. This is fault
      // injection, NOT a simulation of a real iPad OS keyboard stack.
      await field.evaluate(el => { el.blur(); el.addEventListener('mousedown', event => event.preventDefault(), { once: true }); });
      await field.click();
      assert.equal(await field.evaluate(el => document.activeElement === el), true, 'click fallback also covers the input itself');
      await field.evaluate(el => { el.blur(); el.insertAdjacentHTML('afterend', '<button type="button" id="focus-trace">查看来源</button>'); });
      await page.locator('#focus-trace').click();
      assert.equal(await field.evaluate(el => document.activeElement === el), false, 'trace buttons are not redirected');
      await page.locator('#focus-trace').evaluate(el => el.remove());
      for (const state of ['readonly', 'disabled', 'inert', 'fieldset']) {
        await field.evaluate((el, state) => {
          el.blur(); el.readOnly = state === 'readonly'; el.disabled = state === 'disabled';
          el.closest('td').inert = state === 'inert';
          if (state === 'fieldset') { const box = document.createElement('fieldset'); box.disabled = true; el.replaceWith(box); box.appendChild(el); }
        }, state);
        await gapClick(false, state === 'inert');
        assert.equal(await field.evaluate(el => document.activeElement === el), false, state + ' cannot be bypassed');
        assert.equal(await field.inputValue(), '7.50');
      }
      await page.locator('#focus-fixture').evaluate(el => el.remove());
      assert.deepEqual(errors, []); assert.deepEqual(external, []); assert.deepEqual(writes, []);
      console.log(name + ': report mouse/touch focus, native typing/delete/Tab, save serialization and readonly/disabled/inert boundaries passed; real iPad/PWA not tested');
    } finally { await browser.close(); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
