'use strict';
// Synthetic analysis API only. All network requests outside this fixture are blocked.
const { chromium, webkit } = require(process.env.CODEX_PW_MODULE || 'playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '..');
const origin = 'http://127.0.0.1:48184';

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
    await page.evaluate(async () => {
      showView('analysis');
      window.calls = [];
      window.shop = '一店';
      currentStore = () => shop;
      isLocalPreview = () => false;
      window.fixture = {
        monthly_reports: ['m1','m2'].map((id,i) => ({id,version:i+1,status:'locked'})),
        permissions: { request_analysis:true, create_question:true, respond_question:true },
        questions: ['q1','q2'].map(id => ({id,title:id,status:'open'}))
      };
      api = async (op,payload) => {
        if (op === 'analysis_center') return fixture;
        calls.push({op,payload});
        if (window.hold) await new Promise(resolve => { window.release = resolve; });
        if (window.fail) throw Error('模拟失败');
        return {};
      };
      await loadAnalysis();
    });
    const first = page.locator('[data-question-reply="q1"]');
    const second = page.locator('[data-question-reply="q2"]');
    const value = selector => page.locator(selector).inputValue();
    const refresh = () => page.evaluate(() => loadAnalysis());
    await page.selectOption('#analysis-report','m2');
    await page.selectOption('#question-report','m2');
    await page.fill('#analysis-reason','原因');
    await page.fill('#question-title','未完成');
    await page.fill('#question-body','正文');
    await first.locator('input').fill('一');
    await second.locator('input').fill('二');
    await first.locator('button').click();
    await page.waitForFunction(() => calls.length === 1);
    assert.deepEqual([await first.locator('input').inputValue(),await second.locator('input').inputValue(),
      await value('#analysis-report'),await value('#question-report')],['','二','m2','m2']);
    assert.equal(await value('#question-title'),'未完成');
    assert.equal(await value('#analysis-reason'),'原因');
    await page.evaluate(() => {window.hold=true;});
    await second.locator('button').click();
    await refresh();
    assert.ok(await second.locator('button').isDisabled());
    await second.locator('input').fill('改后');
    await page.evaluate(() => {hold=false;release();});
    await second.locator('button:enabled').waitFor();
    assert.equal(await second.locator('input').inputValue(),'改后');
    await page.evaluate(() => {window.fail=true;});
    await second.locator('button').click();
    await refresh();
    assert.equal(await second.locator('input').inputValue(),'改后');
    await page.evaluate(() => {fail=false;hold=true;});
    await page.click('#question-form button');
    await page.fill('#question-body','新正文');
    await page.evaluate(() => {hold=false;release();});
    await page.locator('#question-form button:enabled').waitFor();
    assert.equal(await value('#question-body'),'新正文');
    assert.doesNotMatch(await page.textContent('#question-result'), /正在/);
    await page.click('#question-form button');
    await page.locator('#question-form button:enabled').waitFor();
    assert.equal(await value('#question-body'),'');
    assert.equal(await value('#question-report'),'m2');
    assert.equal(await page.evaluate(() => calls.at(-1).payload.monthly_report_id),'m2');
    await page.click('#ai-analysis-form button');
    await page.locator('#ai-analysis-form button:enabled').waitFor();
    assert.doesNotMatch(await page.textContent('#analysis-request-result'), /正在/);
    assert.equal(await value('#analysis-report'),'m2');
    await page.evaluate(() => {fixture.monthly_reports.pop();});
    await refresh();
    await refresh();
    assert.equal(await value('#analysis-report'),'');
    assert.equal(await value('#question-report'),'');
    await page.fill('#question-title','隔离');
    await page.evaluate(() => {shop='二店';});
    await refresh();
    assert.equal(await second.locator('input').inputValue(),'');
    assert.equal(await value('#question-title'),'');
    await second.locator('input').fill('不共享');
    await page.evaluate(() => {state.session='different-session';});
    await refresh();
    assert.equal(await second.locator('input').inputValue(),'');
    assert.deepEqual(errors,[]);
    console.log(engine.name() + ': analysis drafts OK');
  } finally { await browser.close(); }
}
(async () => {for (const engine of [chromium,webkit]) await check(engine);})()
  .catch(error => {console.error(error);process.exitCode=1;});
