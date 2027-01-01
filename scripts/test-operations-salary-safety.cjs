'use strict';
// In-memory pages, responses and files only. Even unmocked requests cannot leave this browser.
const {chromium} = require(process.env.CODEX_PW_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const origin = 'http://127.0.0.1:48671';

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      const file = path.resolve(root, '.' + url.pathname);
      if (url.origin !== origin || route.request().method() !== 'GET' ||
          !file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.abort();
      return route.fulfill({path:file});
    });
    await page.goto(origin + '/operations.html?preview=1&role=finance&store=测试二店');
    await page.locator('#monthly-sheet').waitFor();
    await page.evaluate(async () => {
      await showView('salary-report');
      const data = previewSalarySheetData();
      data.historical = data.sheet.historical = true;
      data.sheet.status = 'locked';
      data.permissions = {read:true};
      data.rows = [
        Object.freeze({id:'source1', historical:true, employee_name:'甲', employee_id:null,
          base_salary:5000, gross_pay:5200, total_deductions:100, net_pay:5100}),
        Object.freeze({id:'source2', historical:true, employee_name:'乙', employee_id:'e',
          base_salary:1000, gross_pay:1000, total_deductions:1000, net_pay:0})
      ];
      state.salarySheet.data = data;
      renderSalaryReport();
    });
    assert.match(await page.innerText('#salary-report-summary'), /2 人/);
    assert.equal(await page.innerText('#salary-sheet-net-summary'), '5,100.00');
    assert.match(await page.innerText('.salary-paper-title'), /测试二店工资表/);
    assert.equal(await page.innerText('.salary-total td:nth-child(20)'), '5,100.00');
    assert.equal(await page.innerText('[data-salary-row-trace="source2"][data-salary-field="net_pay"]'), '0.00');
    await page.evaluate(() => openSalarySheetRowTrace('source1','net_pay'));
    assert.match(await page.innerText('#trace-content'), /5,200.00 \/ 100.00 \/ 5,100.00/);
    await page.evaluate(() => {
      $('trace-backdrop').classList.add('hidden');
      state.salarySheet.data = previewSalarySheetData();
      renderSalaryReport();
      window.isLocalPreview = () => false;
      window.prompt = () => '合成样本';
      window.pendingSalary = [];
      window.api = (op, body) => new Promise((resolve,reject) => pendingSalary.push({op,body,resolve,reject}));
    });
    const amount = page.locator('[data-salary-row="preview-salary-row-1"][data-salary-field="base_salary"]');
    await amount.fill('12.345');
    assert.equal(await page.evaluate(() => saveSalarySheet(false)), false);
    assert.equal(await page.evaluate(() => pendingSalary.length), 0);
    await amount.fill('6100');
    assert.equal(await page.innerText('.salary-total td:nth-child(3)'), '6,100.00');
    assert.equal(await page.innerText('#salary-sheet-net-summary'), '49,330.83');
    await page.evaluate(() => {
      window.savePending = saveSalarySheet(false);
      saveSalarySheet(false);
    });
    assert.deepEqual(await page.evaluate(() => pendingSalary.map(c => c.op)), ['salary_sheet_save']);
    await amount.fill('6200');
    assert.equal(await page.evaluate(() => {
      pendingSalary.shift().resolve(previewSalarySheetData());
      return savePending;
    }), false);
    assert.equal(await amount.inputValue(), '6200');
    assert(await page.evaluate(() => state.salarySheet.dirty));
    const chooser = page.waitForEvent('filechooser');
    await page.click('#salary-original-upload');
    await (await chooser).setFiles({name:'fixture.pdf', mimeType:'application/pdf', buffer:Buffer.from('synthetic')});
    await page.waitForFunction(() => pendingSalary[0]?.op === 'salary_sheet_attachment_upload');
    await page.evaluate(() => {
      const reply = previewSalarySheetData();
      reply.attachments[0].original_filename = 'fixture.pdf';
      pendingSalary.shift().resolve(reply);
    });
    await page.getByText('fixture.pdf',{exact:true}).waitFor();
    assert.equal(await amount.inputValue(), '6200');
    assert(await page.evaluate(() => state.salarySheet.dirty));
    assert.equal(await page.evaluate(() => {
      const save = saveSalarySheet(false);
      pendingSalary.shift().reject(Error('模拟保存失败'));
      return save;
    }), false);
    assert.equal(await amount.inputValue(), '6200');
    assert(await page.evaluate(() => state.salarySheet.dirty));
    assert.equal(await page.evaluate(() => {
      const save = saveSalarySheet(false), call = pendingSalary.shift();
      call.resolve({...previewSalarySheetData(),rows:call.body.rows});
      return save;
    }), true);
    assert(!(await page.evaluate(() => state.salarySheet.dirty)));
    assert.equal(await amount.inputValue(), '6200');
    await amount.fill('6210');
    await page.evaluate(() => { window.lockPending = confirmSalarySheet(); });
    await amount.fill('6220');
    await page.evaluate(async () => {
      const call = pendingSalary.shift();
      if (call.op !== 'salary_sheet_save') throw Error('锁定前没有先保存');
      call.resolve({...previewSalarySheetData(), rows:call.body.rows});
      await lockPending;
      if (pendingSalary.length) throw Error('新编辑尚未保存就发起锁定');
    });
    assert.equal(await amount.inputValue(), '6220');
    assert(await page.evaluate(() => state.salarySheet.dirty));
    await page.evaluate(async () => {
      const saving = saveSalarySheet(false), call = pendingSalary.shift();
      const different = previewSalarySheetData();
      different.sheet.id = 'other';
      call.resolve(different);
      if (await saving) throw Error('接受了错误的工资单');
    });
    assert.equal(await amount.inputValue(), '6220');
    assert(await page.evaluate(() => state.salarySheet.dirty));
    await amount.fill('6300');
    await page.evaluate(async () => {
      const saving = saveSalarySheet(false);
      $('month').value = Array.from($('month').options).find(o => o.value !== $('month').value).value;
      prepareSecondaryScope('salary',secondaryScope());
      $('salary-report-status').textContent = 'new period';
      pendingSalary.shift().resolve(previewSalarySheetData());
      await saving;
    });
    assert.equal(await page.innerText('#salary-report-status'), 'new period');
    assert.equal(await page.evaluate(() => state.salarySheet.data), null);
    assert.deepEqual(errors, []);
    console.log('Salary safety: history, store title, totals, overlapping saves, attachments, retry and period-switch isolation passed.');
  } finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1;});
