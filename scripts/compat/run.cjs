'use strict';
// One browser per engine, a new context per app and viewport. Never use a saved profile.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const pw = require('playwright');
const root = path.resolve(__dirname, '../..');
const origin = 'http://127.0.0.1:48184';
const sizes = { phone: [390, 844], tablet: [820, 1180], desktop: [1440, 900] };
const apps = ['stylist', 'frontdesk', 'finance'];
const engines = ['chromium', 'webkit'];
const args = process.argv.slice(2);
for (let i=0; i<args.length; i+=2) {
  assert(['--engine','--app','--device'].includes(args[i]) && args.indexOf(args[i])===i,
    'Usage: node scripts/compat/run.cjs [--app APP] [--engine ENGINE] [--device DEVICE]');
}
function subset(key, all) {
  const pos = args.indexOf('--' + key);
  if (pos < 0) return all;
  assert(all.includes(args[pos + 1]), 'Invalid --' + key);
  return [args[pos + 1]];
}
const plan = subset('engine', engines).flatMap(engine => subset('app', apps)
  .flatMap(app => subset('device', Object.keys(sizes)).map(device => ({ engine, app, device }))));
const out = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'three-app-compat-'));
const records = [];
const write = () => fs.writeFileSync(path.join(out,'results.json'), JSON.stringify({
  playwright: require('playwright/package.json').version, planned: plan.length,
  passed: records.filter(r=>r.status==='passed').length,
  failed: records.filter(r=>r.status==='failed').length,
  not_run: plan.length - records.filter(r=>r.status!=='not_run').length, records
}, null, 2), {mode: 0o600});
const clean = s => String(s).replace(/https?:\/\/[^\s"'<>]+/gi, '[url]')
  .replace(/[A-Za-z0-9_=-]{48,}/g, '[redacted]').slice(0,1200);

async function scenario(browser, row) {
  const {engine, app, device} = row;
  const [width,height] = sizes[device];
  const mobile = device !== 'desktop';
  const profile = mobile ? pw.devices[device==='phone'?'iPhone 13':'iPad (gen 7)'] : {};
  const viewport = {width,height};
  const context = await browser.newContext({
    ...profile, viewport, screen: viewport, isMobile:mobile, hasTouch:mobile,
    locale:'zh-CN', timezoneId:'Asia/Shanghai', serviceWorkers:'block',
    permissions:[], acceptDownloads:false
  });
  const prefix = path.join(out,[app,engine,device].join('-'));
  row.width=width; row.height=height; row.version=browser.version();
  const errors = row.errors;
  context.setDefaultTimeout(7000);
  context.setDefaultNavigationTimeout(13000);
  const failed = msg => { if(errors.length<20) errors.push(clean(msg)); };
  context.on('page', p => {
    p.on('pageerror', e => failed('Page: '+e.message));
    p.on('console', m => { if(m.type()==='error') failed('Console: '+m.text()); });
  });
  context.on('response', r => {if(r.status()>=400) failed('HTTP '+r.status()+' '+new URL(r.url()).pathname);});
  context.on('requestfailed', r => {
    const why = r.failure()?.errorText || 'failed';
    if (!/ERR_ABORTED|cancelled|canceled/i.test(why)) failed(why+' '+new URL(r.url()).pathname);
  });
  await context.routeWebSocket('**/*', ws => {failed('Unexpected WebSocket'); ws.close();});
  await context.route('**/*', async route => {
    const req=route.request(), u=new URL(req.url());
    // WebKit exposes in-memory image previews to routing. Never forward HTTP.
    if (u.protocol==='blob:' && u.origin===origin && req.method()==='GET') return route.continue();
    const file=path.resolve(root, '.'+decodeURIComponent(u.pathname));
    if (u.origin===origin && req.method()==='GET' && file.startsWith(root+path.sep) &&
        !/\/(\.|node_modules\/|backups\/)/.test(u.pathname) &&
        fs.existsSync(file) && fs.statSync(file).isFile() && fs.realpathSync(file).startsWith(root+path.sep))
      return route.fulfill({path:file});
    failed('Blocked unmocked '+req.method()+' '+u.pathname);
    return route.abort('blockedbyclient');
  });
  // Raw archives can contain request headers; CI only keeps the sanitized step timeline.
  const localTrace=!process.env.CI && !process.env.GITHUB_ACTIONS;
  if(localTrace) await context.tracing.start({screenshots:true,snapshots:true,sources:false});
  const page=await context.newPage();
  async function step(name, fn) {
    const info={name,status:'failed',start:new Date().toISOString()};
    row.steps.push(info);
    try {
      await fn();
      info.status='passed';
    } finally { info.durationMs=Date.now()-Date.parse(info.start); }
  }
  try {
    const run = require('./'+app+'.cjs');
    await run({page,context,origin,device,engine,step});
    assert(row.steps.length>0,'No checks registered');
    await step('页面渲染及视口宽度', async()=>{
      const info=await page.evaluate(()=>({
        rendered:document.body.getBoundingClientRect().height>0 && !!document.body.innerText.trim(),
        overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth
      }));
      assert(info.rendered,'Blank page');
      assert(info.overflow<=2,'Root horizontal overflow: '+info.overflow+'px');
    });
  } catch(e) {failed(e.stack||e);}
  finally {
    if(errors.length || process.env.COMPAT_PREVIEWS==='1')
      await page.screenshot({path:prefix+'.png',timeout:4000}).catch(e=>failed(e.message));
    if(localTrace) await context.tracing.stop(errors.length?{path:prefix+'.zip'}:{}).catch(e=>failed(e.message));
    await context.close();
  }
}

(async()=>{
  console.log('Isolated test results: '+out);
  for (const engine of subset('engine',engines)) {
    let browser, launchError;
    try { browser=await pw[engine].launch({headless:true}); }
    catch(e) {launchError=clean(e.message);}
    try {
      for (const spec of plan.filter(s=>s.engine===engine)) {
        const row={...spec,steps:[],errors:[],status:'not_run'};
        records.push(row);
        if (!browser) row.errors.push(launchError);
        else {
          try { await scenario(browser,row); }
          catch(e) {row.errors.push(clean(e.stack||e));}
          row.status=row.errors.length?'failed':'passed';
        }
        write();
        console.log([row.status,engine,spec.app,spec.device,row.steps.length, ...row.errors.slice(0,2)].join(' '));
      }
    } finally { if(browser) await browser.close(); }
  }
  if(records.length!==plan.length || records.some(r=>r.status!=='passed')) process.exitCode=1;
})().catch(e=>{console.error(clean(e.stack||e));process.exitCode=1;});
