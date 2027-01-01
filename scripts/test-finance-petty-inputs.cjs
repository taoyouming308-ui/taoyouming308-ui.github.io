'use strict';
// Local page and synthetic calls only. No real account, cash ledger or OCR.
const { chromium, webkit } = require(process.env.CODEX_PW_MODULE || 'playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '..');
const origin = 'http://127.0.0.1:48183';

async function check(engine) {
  const browser = await engine.launch({ headless: true });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url()), file = path.resolve(root, '.' + url.pathname);
      if (url.origin !== origin || route.request().method() !== 'GET' ||
          !file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.abort();
      return route.fulfill({ path: file });
    });
    await page.goto(origin + '/operations.html?preview=1&role=finance');
    await page.locator('#monthly-sheet table').waitFor();
    const salary = await page.evaluate(() => {
      const trace = { ...previewTraceData('C3'), item_category: 'salary' };
      return [false, true].map(allowed => {
        state.user.can_read_salary = allowed;
        renderCellTrace(trace);
        return !!document.querySelector('[data-source-report]');
      });
    });
    await page.evaluate(() => showView('finance-workbench'));
    await page.locator('#opening-balance-input').waitFor();
    assert.equal(await page.locator('#opening-balance-save').innerText(),'保存结余');
    assert.equal(await page.locator('#finance-ledger-save').innerText(),'登记收支');
    await page.evaluate(() => {
      window.calls = [];
      window.notifications = [];
      toast = message => notifications.push(message);
      isLocalPreview = () => false;
      api = async (op, payload) => { calls.push({op, payload}); return {}; };
      loadPettyCashReport = loadFinanceWorkbench = async () => {};
    });
    const month = await page.locator('#month').inputValue();
    const value = (selector, text) => page.locator('#' + selector).fill(text);
    const click = selector => page.locator('#' + selector).click();
    const sent = () => page.evaluate(() => calls.splice(0));
    for (const input of ['', '-2', '1.234', '1e3', '10000000000']) {
      await value('opening-balance-input', input);
      await click('opening-balance-save');
      assert.deepEqual(await sent(), [], 'invalid previous balance: ' + input);
    }
    for (const amount of ['0', '45.09']) {
      await value('opening-balance-input', amount);
      await click('opening-balance-save');
      const writes = await sent();
      assert.equal(writes.length, 1);
      assert.equal(writes[0].op, 'cash_opening_balance_save');
      assert.equal(writes[0].payload.amount, Number(amount));
    }
    await value('ledger-summary', '模拟支出');
    await value('ledger-date', month + '-03');
    for (const [debit, credit] of [['-1','50'], ['10','-3'], ['1.234',''], ['5','5'], ['','']]) {
      await value('ledger-debit',debit);
      await value('ledger-credit',credit);
      await click('finance-ledger-save');
      assert.deepEqual(await sent(), [], 'invalid debit/credit: ' + [debit, credit]);
    }
    await value('ledger-credit','24.80');
    await value('ledger-date',month === '2025-02' ? '2025-01-03' : '2025-02-03');
    await click('finance-ledger-save');
    assert.deepEqual(await sent(), []);
    assert.match(await page.evaluate(() => notifications.at(-1)), /月份|本月|切换/);
    assert.equal(await page.locator('#ledger-summary').inputValue(),'模拟支出');
    await value('ledger-date',month + '-03');
    await click('finance-ledger-save');
    const writes = await sent();
    assert.equal(writes.length,1);
    assert.equal(writes[0].op,'petty_cash_record');
    assert.equal(writes[0].payload.direction,'outflow');
    assert.equal(writes[0].payload.amount,24.8);
    assert.deepEqual(salary,[false,true], 'monthly drawer must use the salary route permission');
    await page.evaluate(() => {
      window.shop = '一店';
      currentStore = () => shop;
      state.user.can_match_expense_vouchers = true;
      state.pettyCash.data.permissions.batch_voucher = true;
      const date = $('month').value + '-05';
      window.fixture = () => ({
        month: $('month').value, summary: { total: 2, failed: 1, ready: 1 },
        items: ['a','b'].map(s => ({ id: shop + s, original_filename: s + '.jpg',
          candidate_fields: { amount: 20,document_date: date }, task_status:'succeeded' })),
        targets: [{ id:'r', target_kind:'formal', amount:20, transaction_date:date, summary:'模拟' }]
      });
      api = async (op, payload) => {
        calls.push({op,payload});
        if (op === 'expense_voucher_workspace') return fixture();
        if (op === 'expense_voucher_match_apply') {
          if (window.deny) throw Error('合成失败');
          if (window.hold) await new Promise(resolve => { window.release = resolve; });
          return {saved:{inserted:1}};
        }
        if (op === 'expense_voucher_reanalyze') return {queued:0};
        throw Error('Unexpected ' + op);
      };
      window.confirm = () => true;
      renderPettyCashReport();
    });
    const first = page.locator('[data-petty-batch-item]').first();
    const target = first.locator('[data-batch-target]');
    const confirm = first.locator('[data-petty-batch-confirm]');
    const action = '#expense-voucher-reanalyze';
    const reanalyze = () => page.locator(action).evaluate(el => el.onclick());
    const reanalyzed = async () => (await sent()).some(call => call.op === 'expense_voucher_reanalyze');
    await target.selectOption('formal:r');
    await page.evaluate(() => { window.deny = true; });
    await confirm.evaluate(el => el.onclick());
    await reanalyze();
    assert.equal(await reanalyzed(), false, 'failed edits must remain protected');
    await page.evaluate(() => { shop = '二店'; renderPettyCashReport(); });
    await page.locator('[data-petty-batch-item="二店a"]').waitFor();
    await reanalyze();
    assert.equal(await reanalyzed(), true, 'another store cannot block reanalysis');
    assert.ok(await page.locator('#expense-voucher-retry-failed').isEnabled());
    assert.ok(await page.locator('#petty-batch-confirm-exact').isEnabled());
    await page.evaluate(() => { shop = '一店'; window.deny = false; window.hold = true; renderPettyCashReport(); });
    await page.locator('[data-petty-batch-item="一店a"]').waitFor();
    assert.equal(await target.inputValue(), 'formal:r');
    await confirm.click();
    await page.waitForFunction(() => !!window.release);
    await first.locator('[data-batch-counterparty]').fill('后续补录');
    await page.evaluate(() => { window.hold = false; release(); });
    await page.waitForFunction(() => document.querySelector('[data-batch-counterparty]').value === '后续补录' &&
      document.querySelector('[data-petty-batch-confirm]').disabled === false);
    await reanalyze();
    assert.equal(await reanalyzed(),false,'edits made during save must be retained');
    await confirm.evaluate(el => el.onclick());
    await reanalyze();
    assert.equal(await reanalyzed(),true,'a confirmed input must not block later work');
    assert.deepEqual(errors,[]);
    console.log(engine.name(),'PASS: balances, dates, ledger, salary permission, matching, failed/pending edits and store isolation');
  } finally { await browser.close(); }
}
check(process.env.REPORT_FIT_WEBKIT ? webkit : chromium).catch(error => { console.error(error); process.exitCode = 1; });
