'use strict';
// Real page + its local preview data. No login, account, OCR, database or posting.
const assert = require('node:assert/strict');

module.exports = async function finance({page, context, origin, device, step}) {
  const $ = selector => page.locator(selector);
  const keyboard = page.keyboard;
  const preview = origin + '/operations.html?preview=1&role=finance';
  const voucher = origin + '/__compat/receipt.png';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  // A popup's first request goes to the context, not the opener's page route.
  await context.route(voucher, route => route.request().method() === 'GET'
    ? route.fulfill({contentType:'image/png',body:png}) : route.fallback());
  const fit = async () => {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert(overflow <= 2, 'Page outside viewport by ' + overflow + 'px');
  };
  // Some secondary modules have no sidebar entry in this build. Use the app's
  // own permission-checked navigation, not a synthetic link or forced click.
  async function view(name) {
    await page.evaluate(v => showView(v), name);
    await $('#view-' + name).waitFor();
    await fit();
  }
  const focused = el => el.evaluate(node => node === document.activeElement);
  async function editAmount(el) {
    // Do not use locator.press/fill to type: both may silently refocus the field.
    await el.click();
    assert(await focused(el), 'mouse did not focus the amount');
    await keyboard.press('ControlOrMeta+A');
    await keyboard.type('123.45', {delay:15});
    assert.equal(await el.inputValue(), '123.45');
    assert(await focused(el), 'focus lost during keyboard entry');
    await keyboard.press('ArrowLeft');
    await keyboard.press('Backspace');
    assert.equal(await el.inputValue(), '123.5');
    await keyboard.press('Tab');
    assert(!await focused(el), 'Tab was intercepted');
    if (device !== 'desktop') {
      await el.tap();
      assert(await focused(el), 'touch did not focus the same amount');
      await keyboard.press('ControlOrMeta+A');
      await keyboard.type('456.78');
      assert.equal(await el.inputValue(), '456.78');
    }
    await fit();
    return device === 'desktop' ? '123.5' : '456.78';
  }
  // Redirect only the transport. This keeps actual form validation, upload
  // source confirmation, serialization, UI rendering and focus handling.
  async function mockTransport() {
    await page.evaluate(url => {
      window.testCalls = [];
      window.testUnexpected = [];
      const originalRequest = apiRequest;
      window.restoreTransport = () => { apiRequest = originalRequest; };
      const overview = state.view === 'monthly' ? structuredClone(state.data) : null;
      const report = overview?.monthly_report;
      const findCell = address => report.display_data.cells.find(c => c.cell_address === address);
      apiRequest = async (op, body, noReplay) => {
        window.testCalls.push({op,body,noReplay});
        switch (op) {
          case 'monthly_editable_slots_prepare': return {prepared:0};
          case 'overview': return structuredClone(overview);
          case 'cell_trace': return {
            report:{id:report.id}, can_edit:true, target:structuredClone(findCell(body.cell_address)),
            monthly_adjustment:{revision:0}
          };
          case 'monthly_income_adjustment_save': {
            const cell = findCell(body.cell_address);
            cell.numeric_value = Number(body.after_amount);
            cell.display_value = String(cell.numeric_value);
            cell.editable_blank = false;
            report.display_data.values[cell.row_number-1][cell.column_number-1] = cell.numeric_value;
            // Write committed; no receipt reached the client. Readback, never re-post.
            throw new Error('模拟已保存但回执丢失');
          }
          case 'daily_sheet_read': return structuredClone(state.imports.sheet);
          case 'daily_sheet_month': return structuredClone(state.dailyReportMonth);
          case 'daily_recognition_job_read': return {job:null};
          case 'daily_sheet_save': {
            const next = structuredClone(state.imports.sheet);
            for (const change of body.cells) {
              const cell = next.cells.find(c => c.id === change.id);
              cell.effective_numeric = cell.corrected_numeric = Number(change.value);
              cell.manual_override = true;
            }
            next.draft.edit_revision++;
            return next;
          }
          case 'payroll_center': return previewPayrollData();
          case 'inventory_center': return previewInventoryData();
          case 'finance_workbench': return previewFinanceData();
          case 'petty_cash_report': return previewPettyCashReportData();
          case 'attendance_record':
          case 'purchase_order_save':
          case 'voucher_upload': return {saved:true};
          case 'voucher_url': return {url,expires_in:60};
          default:
            window.testUnexpected.push(op);
            throw new Error('Unmocked finance operation ' + op);
        }
      };
      // The built-in preview intentionally skips serialization on writes.
      // Switch to the mock transport only after preview authentication.
      history.replaceState(null, '', location.pathname);
    }, voucher);
  }
  async function oneCall(operation) {
    await page.waitForFunction(op => window.testCalls.some(row => row.op === op), operation);
    const calls = await page.evaluate(op => window.testCalls.filter(row => row.op === op), operation);
    assert.equal(calls.length, 1, operation + ' must not repeat');
    return calls[0].body;
  }
  async function restorePreview() {
    const unknown = await page.evaluate(url => {
      window.restoreTransport();
      history.replaceState(null, '', url);
      return window.testUnexpected;
    }, preview);
    assert.deepEqual(unknown, [], 'unexpected finance calls');
  }

  await step('月报加载、金额框鼠标焦点与键盘编辑', async () => {
    await page.goto(preview);
    await page.evaluate(() => initialSessionRestore);
    assert.equal(await $('#app-startup').getAttribute('data-phase'), 'ready');
    await mockTransport();
    assert(await page.evaluate(() => loadOverview()), 'monthly preflight failed');
    await $('#monthly-edit-toggle').click();
    const monthly = $('input[data-monthly-cell="G12"]');
    assert.equal(await monthly.inputValue(), '');
    const amount = await editAmount(monthly);
    assert.equal(await page.evaluate(() => state.monthlyDirty.G12.value), amount);
    assert.match(await $('#monthly-save-cells').innerText(), /1/);
  });
  await step('月报金额模拟回执丢失、回读确认不重复提交', async () => {
    const amount = await page.evaluate(() => state.monthlyDirty.G12.value);
    page.once('dialog', prompt => prompt.accept('模拟复核'));
    await $('#monthly-save-cells').click();
    await page.waitForFunction(() => !state.monthlySaving);
    const row = $('[data-monthly-save-cell="G12"]');
    assert.match(await row.innerText(), /后台已有该值（未重复提交）/);
    const payload = await oneCall('monthly_income_adjustment_save');
    assert(await page.evaluate(() => testCalls.find(c => c.op === 'monthly_income_adjustment_save').noReplay));
    assert.equal(payload.cell_address, 'G12');
    assert.equal(payload.after_amount, amount);
    assert.equal(await page.evaluate(() => monthlyHasUnsaved()), false);
    assert.equal(await page.evaluate(() => state.data.monthly_report.display_data.cells
      .find(c => c.cell_address === 'G12').numeric_value), Number(amount));
    await restorePreview();
  });
  const daily = $('#daily-detail-grid .daily-money-wrap input').first();
  let value;
  await step('日报月历进入草稿、鼠标与触摸聚焦、方向键和 Tab', async () => {
    await $('.nav [data-view="daily-report"]').click();
    await $('[data-daily-day$="-05"]').click();
    value = await editAmount(daily);
    assert(await $('#daily-detail-save-top').isEnabled());
  });
  await step('日报中英文备注、草稿提交与模拟回读', async () => {
    await $('.daily-more-options:has(#daily-detail-reason) summary').click();
    const reason = $('#daily-detail-reason');
    await reason.click();
    await keyboard.type('QA-');
    await keyboard.insertText('金额复核');
    assert.equal(await reason.inputValue(), 'QA-金额复核');
    const revision = await page.evaluate(() => {
      // An ID beginning with "preview" intentionally bypasses the API.
      state.imports.sheet.draft.id = 'test-day-05';
      return state.imports.sheet.draft.edit_revision;
    });
    await mockTransport();
    await $('#daily-detail-save-top').click();
    const payload = await oneCall('daily_sheet_save');
    assert.equal(payload.draft_id, 'test-day-05');
    assert.equal(payload.reason, 'QA-金额复核');
    assert.equal(payload.expected_revision, Number(revision));
    assert.deepEqual(payload.cells.map(c => [c.id,c.value]), [['preview-cell-1',value]]);
    assert.match(await $('#daily-detail-note').innerText(), /保存成功/);
    assert.equal(await page.evaluate(() => state.imports.sheet.draft.edit_revision), Number(revision) + 1);
    assert.equal(await page.evaluate(() => dailySheetDirtyCount()), 0);
    assert.equal(Number(await daily.inputValue()), Number(value));
    assert(await $('#daily-detail-save-top').isDisabled());
    await restorePreview();
  });
  await step('工资表提成变动、应发应扣实发重算及本地保存', async () => {
    await view('salary-report');
    const field = key => $('[data-salary-field="' + key + '"]').first();
    await field('performance_commission').fill('1000.50');
    // 6000 + 300 + 300 + 1000.50 - 200 - 1306.33
    assert.equal(await field('gross_pay').innerText(), '7,600.50');
    assert.equal(await field('total_deductions').innerText(), '1,506.33');
    assert.equal(await field('net_pay').innerText(), '6,094.17');
    await $('#salary-sheet-reason').fill('模拟校验');
    await $('#salary-sheet-save').click();
    assert.equal(await page.evaluate(() => state.salarySheet.data.rows[0].net_pay), 6094.17);
    assert.equal(await $('#salary-sheet-net-summary').innerText(), '6,094.17');
  });
  await step('工资中心提成、原表来源追溯抽屉', async () => {
    await view('payroll');
    await $('[data-payroll-component="commission"]').click();
    const trace = await $('#trace-content').innerText();
    assert.match(trace, /126,106\.17/);
    assert.match(trace, /35\.00%/);
    assert(trace.replaceAll(',', '').includes((126106.17 * 0.35).toFixed(2)));
    await $('#trace-close').click();
    await $('#trace-backdrop').waitFor({state:'hidden'});
  });
  await step('考勤类型、时间、凭证与提交内容', async () => {
    await mockTransport();
    await $('#attendance-date').fill('2026-04-02');
    await $('#attendance-type').selectOption('late');
    await $('#attendance-minutes').fill('8');
    await $('#attendance-note').fill('模拟迟到');
    await $('#attendance-vouchers').selectOption('preview-payroll-voucher');
    await $('#attendance-reason').fill('测试');
    await $('#attendance-form button[type=submit]').click();
    const payload = await oneCall('attendance_record');
    assert.equal(payload.attendance_type, 'late');
    assert.equal(payload.minutes, '8');
    assert.equal(payload.attendance_date, '2026-04-02');
    assert.deepEqual(payload.voucher_ids, ['preview-payroll-voucher']);
    await restorePreview();
  });
  await step('采购明细、单价和数量、进货草稿提交', async () => {
    await view('inventory');
    assert.match(await $('#receipt-order-line').innerText(), /PO-2026-04-001/);
    await mockTransport();
    await $('#purchase-order-number').fill('QA-01');
    await $('#purchase-order-date').fill('2026-04-02');
    await $('#purchase-quantity').fill('3');
    await $('#purchase-unit-cost').fill('10.25');
    await $('#purchase-reason').fill('测试');
    await $('#purchase-order-form button[type=submit]').click();
    const payload = await oneCall('purchase_order_save');
    assert.equal(payload.order_number, 'QA-01');
    assert.deepEqual(payload.lines,[{product_id:'preview-product',quantity:'3',unit_cost:'10.25'}]);
    await restorePreview();
  });
  await step('备用金余额、已关联凭证及日报原格追溯', async () => {
    await view('finance-workbench');
    await $('[data-petty-trace]').first().waitFor();
    assert.match(await $('#view-finance-workbench').innerText(), /363\.58/);
    await $('[data-petty-trace]').first().click();
    const trace = await $('#trace-content').innerText();
    assert.match(trace, /K31/);
    assert.match(trace, /日用品采购小票/);
    await $('#trace-close').click();
    await fit();
  });
  await step('本笔原凭证打开与图片显示', async () => {
    await mockTransport();
    const [popup] = await Promise.all([
      page.waitForEvent('popup'),
      $('[data-ledger-voucher-open]').first().click()
    ]);
    await popup.waitForURL(voucher);
    await popup.waitForFunction(() => document.images[0]?.naturalWidth > 0);
    assert.equal((await oneCall('voucher_url')).voucher_id, 'preview-petty-voucher');
    await popup.close();
  });
  await step('凭证选图、核对门店、模拟上传与字节完整性', async () => {
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), $('#ledger-voucher-upload').click()]);
    await picker.setFiles({name:'QA.png',mimeType:'image/png',buffer:png});
    const dialog = $('#upload-source-store-dialog');
    await dialog.locator('select').selectOption(await page.evaluate(() => currentStore()));
    await dialog.getByRole('button',{name:'确认上传'}).click();
    const payload = await oneCall('voucher_upload');
    assert.equal(payload.store, payload.source_store);
    assert.equal(payload.filename, 'QA.png');
    assert.equal(payload.mime_type, 'image/png');
    assert.equal(payload.base64, png.toString('base64'));
    assert.equal(payload.record_type, 'unassigned');
    await restorePreview();
  });
};
