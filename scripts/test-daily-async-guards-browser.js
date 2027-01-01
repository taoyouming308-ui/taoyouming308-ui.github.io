// Isolated real client scripts; no account, network, recognition service or persisted data.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require(process.env.CODEX_PW_MODULE || 'playwright');

async function check(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => route.abort());
  await page.setContent(`
    <main id="view-daily-report"><div class="daily-month-bar"></div>
      <input id="month" value="2027-01"><input id="daily-month" value="2027-01">
      <button id="daily-detail-upload"></button><div id="daily-source-action-status"></div>
      <div><img id="daily-detail-image"></div><div id="archive"></div>
    </main>`);
  await page.evaluate(() => {
    const sheet = {
      draft: { id: 'd', report_date: '2027-01-01' }, permissions: { save_orientation: true },
      attachments: ['img1', 'img2'].map(id => ({ id, voucher_id: id, display_rotation_degrees: 0 })),
      original_archive: { state: 'archived', count: 1 },
      archived_originals: [{ request_id: 'arch', report_date: '2027-01-01', private_url: 'https://fixture.invalid/image',
        mime_type: 'image/png', original_filename: 'sample', display_rotation_degrees: 0 }]
    };
    window.state = { view: 'daily-report', user: { role: 'finance', can_import_photo_reports: true }, session: 'session',
      imports: { sheet }, dailyReportMonth: { month: '2027-01', permissions: { write: true }, days: [] } };
    window.store = 'A';
    window.currentStore = () => store;
    window.esc = String;
    window.toast = window.renderDailyDetailAttachments = window.renderDailySheet = window.renderMonthlyAuditControls =
      window.renderDailySheetDetail = window.renderDailyReportCalendar = () => {};
    window.isLocalPreview = () => false;
    window.events = [];
    window.loadDailyReportOverview = async () => { events.push('calendar'); };
    window.timers = new Map();
    let count = 0;
    window.setTimeout = (fn, delay) => { timers.set(++count, { fn, delay }); return count; };
    window.clearTimeout = id => timers.delete(id);
    window.tick = async () => {
      const first = timers.entries().next().value;
      if (first) { timers.delete(first[0]); await first[1].fn(); }
      await Promise.resolve();
    };
    window.fixture = (id, status = 'running') => ({ month: '2027-01', job: { id, status, period_month: '2027-01-01' },
      permissions: { write: true }, remaining_count: status === 'running' ? 1 : 0, items: [] });
  });
  for (const script of ['operations-daily-original-display.js', 'operations-daily-recognition.js']) {
    await page.addScriptTag({ path: path.join(__dirname, '..', script) });
  }
  const runs = await page.evaluate(async () => {
    async function run(mode) {
      timers.clear(); events.length = 0; store = 'A';
      window.api = async (op, payload) => {
        events.push(op + ':' + payload.store + ':' + (payload.job_id || '-'));
        if (op === 'daily_recognition_job_read') return fixture('jobA');
        if (op !== 'daily_recognition_job_next') throw Error('unexpected operation');
        if (mode === 'fail') throw Error('offline');
        if (mode === 'switch') { store = 'B'; return fixture('jobA'); }
        if (mode === 'actor') { state.user = { ...state.user }; state.session = 'other'; return fixture('jobA','completed'); }
        if (mode === 'transient') return { ...fixture('jobA'), item_result: { transient: true } };
        return fixture('jobA','completed');
      };
      renderDailyReportCalendar(state.dailyReportMonth);
      const operation = tick();
      const waits = [];
      if (mode === 'transient') {
        for (let n = 0; n < 5; n++) {
          await Promise.resolve(); await Promise.resolve();
          if (!timers.size) break;
          waits.push(timers.values().next().value.delay); await tick();
        }
      }
      await operation;
      const pending = Array.from(timers.values(), timer => timer.delay);
      if (mode === 'switch' || mode === 'fail') await tick();
      const result = { events: events.slice(), pending };
      if (mode === 'fail' || mode === 'transient') {
        result.waits = waits;
        events.length = 0;
        window.api = async op => { events.push(op); return fixture('jobA','completed'); };
        await document.getElementById('daily-recognize-month').onclick();
        result.recovery = events.slice();
      }
      return result;
    }
    return [await run('fail'), await run('switch'), await run('actor'), await run('ok'), await run('transient')];
  });
  const rotations = await page.evaluate(async () => {
    const sheet = state.imports.sheet;
    const calls = [];
    let release;
    window.api = (op, data) => new Promise(resolve => { release = resolve; calls.push([op, data.degrees]); });
    const frame = document.querySelector('.daily-rotation-tools');
    const turn = frame.querySelector('[data-turn="90"]'), save = frame.querySelector('[data-save-orientation]');
    setDailyImageOrientationContext('daily-detail-image', sheet.attachments[0], sheet);
    turn.click();
    let pending = save.onclick();
    turn.click();
    const locked = save.disabled;
    release(); await pending;
    const bound = [sheet.attachments[0].display_rotation_degrees, save.disabled, locked];
    pending = save.onclick();
    setDailyImageOrientationContext('daily-detail-image', sheet.attachments[1], sheet);
    turn.click();
    release(); await pending;
    const switched = [sheet.attachments[1].display_rotation_degrees, save.disabled];
    const host = document.getElementById('archive');
    ZysyrDailyOriginalDisplay.render(sheet, host, esc);
    const right = host.querySelector('[data-right]'), archiveSave = host.querySelector('[data-save]');
    right.click();
    pending = archiveSave.onclick();
    right.click();
    const archiveLocked = archiveSave.disabled;
    release(); await pending;
    const archive = [sheet.archived_originals[0].display_rotation_degrees, archiveSave.disabled, archiveLocked];
    pending = archiveSave.onclick();
    host.replaceChildren();
    release(); await pending;
    return { calls, bound, switched, archive, afterRemoval: sheet.archived_originals[0].display_rotation_degrees };
  });
  const pair = ['daily_recognition_job_read:A:-','daily_recognition_job_next:A:jobA'];
  const stop = { events: pair, pending: [] };
  assert.deepEqual({ runs, rotations, errors }, {
    runs: [{ ...stop, waits: [], recovery: ['daily_recognition_job_read'] }, stop, stop,
      { events: pair.concat('calendar'), pending: [] },
      { events: pair.concat(pair[1],pair[1]), pending: [], waits: [4000,4000], recovery: ['daily_recognition_job_read'] }],
    rotations: { calls: [['daily_attachment_orientation_save',90],['daily_attachment_orientation_save',180],
      ['daily_original_archive_orientation_save',90],['daily_original_archive_orientation_save',180]],
      bound: [90,false,true], switched: [0,false], archive: [90,false,true], afterRemoval: 90 },
    errors: []
  });
  console.log('Daily asynchronous recognition and rotation: timeout, store/account isolation, normal completion, late saves passed');
}

(async () => {
  const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { channel: 'chrome' } : {}) });
  try { await check(browser); } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
