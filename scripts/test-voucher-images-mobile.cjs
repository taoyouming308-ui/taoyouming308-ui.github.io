/* Synthetic only. Fulfil the real report app locally, including its image requests. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
const origin = 'http://127.0.0.1:48670';
const root = path.resolve(__dirname, '..');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
async function run(engine) {
  const browser = await engine.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
    const errors = [], requests = [];
    page.setDefaultTimeout(7000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route(/^https?:/, async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin || route.request().method() !== 'GET') return route.abort();
      if (url.pathname.startsWith('/test-photo/')) {
        requests.push(url.pathname);
        if (url.pathname.endsWith('/broken')) return route.fulfill({ status: 403, body: '' });
        return route.fulfill({ body: png, contentType: 'image/png', headers: { 'Cache-Control': 'no-store' } });
      }
      const file = path.resolve(root, '.' + url.pathname);
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ path: file });
    });
    await page.goto(origin + '/operations.html?preview=1&role=finance');
    await page.locator('#monthly-sheet').waitFor();
    await page.evaluate(() => {
      window.IntersectionObserver = undefined;
      if (window.HTMLDialogElement) HTMLDialogElement.prototype.showModal = undefined;
      window.open = () => null;
      window.calls = [];
      state.data.monthly_report.historical = true;
      state.data.monthly_report.vouchers = Array.from({ length: 6 }, (_, i) => ({
        id: 'doc-' + i, original_filename: 'scan.png', mime_type: 'image/png', evidence_kind: 'supporting_document'
      }));
      isLocalPreview = () => false;
      api = async (op, payload) => {
        if (op !== 'history_import_file_url') throw new Error('Unexpected operation ' + op);
        calls.push(payload.id);
        const id = payload.id === 'doc-1' && calls.length === 2 ? 'broken' : payload.id;
        return { filename: 'scan.png', url: location.origin + '/test-photo/' + id, expires_in: 300 };
      };
      renderAll();
      renderMonthlyAuditControls();
    });
    await page.waitForFunction(() => document.querySelector('#report-state [data-open-history-file]')?.dataset.privatePrefetched === 'true');
    const gallery = page.locator('#voucher-gallery-content');
    await page.evaluate(() => document.querySelector('#report-state [data-open-history-file]').click());
    await gallery.locator('[data-zoom]:enabled').waitFor();
    assert.deepEqual(await page.evaluate(() => calls), ['doc-0'], 'one prefetch, reused on blocked popup');
    const before = requests.length;
    await gallery.locator('[data-zoom]').tap();
    await page.locator('.voucher-zoom-dialog img').waitFor();
    await page.locator('.voucher-zoom-dialog button').tap();
    await gallery.locator('[data-zoom] img').waitFor();
    assert.equal(requests.length, before, 'zoom must not fetch a new image');
    await page.evaluate(() => {
      closeVoucherGallery();
      document.querySelectorAll('#report-state [data-open-history-file]')[1].click();
    });
    await page.waitForFunction(() => document.querySelector('#voucher-gallery-content [data-photo-status]')?.textContent.includes('重新读取'));
    await gallery.locator('[data-retry]').click();
    await gallery.locator('[data-zoom]:enabled').waitFor();
    assert.deepEqual(await page.evaluate(() => calls), ['doc-0', 'doc-1', 'doc-1']);
    await page.evaluate(() => {
      closeVoucherGallery();
      window.fixture = document.createElement('main');
      fixture.style.cssText = 'position:fixed;inset:0;z-index:10000;overflow:auto;background:white';
      document.body.appendChild(fixture);
      const style = document.createElement('style');
      style.textContent = 'main .voucher-file-preview{min-height:370px}';
      document.head.appendChild(style);
      window.reads = [];
      const files = Array.from({ length: 16 }, (_, i) => ({ id: 'expense-' + i, filename: 'receipt.png' }));
      monthlyVoucherView.loadCards(files, fixture, fixture, () => true, async item => {
        reads.push(item.id);
        return { ...item, file_url: location.origin + '/test-photo/' + item.id };
      });
    });
    await page.waitForFunction(() => document.querySelectorAll('main .voucher-file-preview [data-zoom]:enabled').length >= 2);
    await page.waitForTimeout(200);
    const initial = await page.evaluate(() => reads.length);
    assert.ok(initial >= 2 && initial <= 3, 'load only nearby expense cards: ' + initial);
    await page.evaluate(() => { fixture.scrollTop = fixture.scrollHeight; });
    await page.waitForFunction(() => reads.includes('expense-15'));
    assert.equal(await page.evaluate(() => reads.includes('expense-8')), false, 'skip distant cards');
    const result = await page.evaluate(async () => {
      monthlyVoucherView.cancelCards(fixture);
      fixture.innerHTML = '';
      const canvas = document.createElement('canvas');
      canvas.width = 3600; canvas.height = 2400;
      const g = canvas.getContext('2d');
      g.fillStyle = '#eee'; g.fillRect(0, 0, 3600, 2400);
      g.fillStyle = '#222';
      for (let i = 0; i < 75; i++) g.fillText('TEST RECEIPT 123 '.repeat(25), 10, 30 * i + 17);
      const data = canvas.toDataURL('image/jpeg', 0.93);
      canvas.width = 1;
      const revoked = [], revoke = URL.revokeObjectURL.bind(URL);
      URL.revokeObjectURL = u => { revoked.push(u); revoke(u); };
      const file = { filename: 'test.docx', image_manifest: ['image1.jpeg', 'image2.jpeg'],
        images: [{ filename: 'image1.jpeg', data_url: data }] };
      const pages = [];
      let resolveLate;
      const load = async (_, name) => {
        pages.push(name);
        if (pages.length === 1) throw Error('offline');
        if (pages.length === 3) return new Promise(resolve => { resolveLate = resolve; });
        return { ...file, images: [{ filename: name, data_url: data }] };
      };
      await monthlyVoucherView.fileView(file, fixture, () => {}, null, load);
      const img = fixture.querySelector('img'), src = img.src;
      const stat = { width: img.naturalWidth, blob: src.startsWith('blob:'), size: fixture.innerHTML.length };
      await fixture.querySelector('[data-step="1"]').onclick();
      stat.onError = fixture.querySelector('[data-count]').textContent;
      await fixture.querySelector('[data-retry]').onclick();
      stat.after = fixture.querySelector('[data-count]').textContent;
      stat.released = revoked.includes(src);
      fixture.querySelector('[data-step="-1"]').click();
      fixture.textContent = 'closed';
      resolveLate(file);
      await new Promise(resolve => setTimeout(resolve, 30));
      return { ...stat, pages, clean: fixture.textContent === 'closed' && revoked.length === 2 };
    });
    assert.deepEqual(result, { width: 3600, blob: true, size: result.size, onError: '1 / 2', after: '2 / 2',
      released: true, pages: ['image2.jpeg', 'image2.jpeg', 'image1.jpeg'], clean: true });
    assert.ok(result.size < 4096, 'large image bytes stay out of the rendered markup');
    const photoStart = requests.length;
    await page.evaluate(async () => {
      fixture.textContent = '';
      await monthlyVoucherView.fileView({
        filename: 'original.jpg', file_url: location.origin + '/test-photo/full',
        preview_url: location.origin + '/test-photo/small'
      },fixture,()=>{});
    });
    assert.deepEqual(requests.slice(photoStart), ['/test-photo/small'], 'do not fetch the original until zoom');
    await page.locator('main [data-zoom][data-preview]').tap();
    await page.locator('.voucher-zoom-dialog img[src$="/full"]').waitFor();
    await page.locator('.voucher-zoom-dialog button').tap();
    await page.locator('main [data-zoom]:not([data-preview]) img[src$="/full"]').waitFor();
    assert.deepEqual(requests.slice(photoStart), ['/test-photo/small','/test-photo/full']);
    await page.evaluate(async () => {
      await monthlyVoucherView.fileView({
        filename: 'original.jpg', file_url: location.origin + '/test-photo/recover',
        preview_url: location.origin + '/test-photo/broken'
      },fixture,()=>{});
    });
    await page.locator('main [data-zoom]:enabled img[src$="/recover"]').waitFor();
    const priority = await page.evaluate(async () => {
      ZysyrVoucherImages.release(fixture);
      fixture.textContent = '';
      const calls = [];
      let unlock;
      const hold = new Promise(resolve => { unlock = resolve; });
      const files = Array.from({length:8}, (_,id)=>({id, filename:'test.jpg'}));
      fixture.scrollTop = 0;
      monthlyVoucherView.loadCards(files,fixture,fixture,()=>true,async item=>{
        calls.push(item.id);
        if (item.id === 0) await hold;
        return {...item,file_url:location.origin + '/test-photo/peek-' + item.id};
      });
      await new Promise(resolve=>setTimeout(resolve,70));
      fixture.scrollTop = fixture.scrollHeight;
      await new Promise(resolve=>setTimeout(resolve,350));
      const started = calls.slice();
      monthlyVoucherView.cancelCards(fixture);
      unlock();
      await new Promise(resolve=>setTimeout(resolve,50));
      return {started, after:calls, stale:fixture.querySelectorAll('img').length};
    });
    assert.equal(priority.started[0],0);
    assert.ok(priority.started.some(i=>i>=6),'a stalled photo cannot block the new viewport');
    assert.ok(!priority.started.includes(3),'skip intermediate originals');
    assert.deepEqual(priority.after,priority.started);
    assert.equal(priority.stale,0);
    assert.deepEqual(errors, []);
    console.log(engine.name(), 'mobile voucher tests passed', { initial, ...result });
  } finally { await browser.close(); }
}
(async () => { for (const engine of [webkit, chromium]) await run(engine); })().catch(error => { console.error(error); process.exitCode = 1; });
