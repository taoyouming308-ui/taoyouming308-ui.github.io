/* Exercise the report navigation and reading controls with local fixtures only. */
'use strict';
const { chromium, webkit } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const origin = 'http://127.0.0.1:48183';
async function check(engine, width) {
  const browser = await engine.launch({headless:true});
  try {
    const page = await browser.newPage({ viewport:{width,height:width===320?568:844}, isMobile:width<900, hasTouch:width<900, serviceWorkers:'block' });
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route(/^https?:/,r=>{
      const url=new URL(r.request().url()),file=path.resolve(root,'.'+url.pathname);
      if(url.origin!==origin||r.request().method()!=='GET'||!file.startsWith(root+path.sep)||!fs.existsSync(file))return r.abort();
      return r.fulfill({path:file});
    });
    page.setDefaultTimeout(6500);
    await page.goto(origin+'/operations.html?preview=1&role=finance');
    await page.locator('#monthly-sheet table').waitFor();
    const tools=page.locator('#view-monthly .report-reading-tools button');
    await tools.waitFor();
    if(width<900){
      await page.locator('#monthly-jump').click();
      const box=await tools.boundingBox();
      assert.ok(box && box.y>=0 && box.y<innerLimit(width), 'jump to reading controls '+JSON.stringify(box));
    }
    await page.evaluate(()=>{window.initialSheet=document.querySelector('#monthly-sheet table');});
    await tools.click();
    const result=await page.evaluate(()=>{
      const wrap=document.querySelector('#monthly-sheet');
      wrap.scrollLeft=200;
      return {left:wrap.scrollLeft,inner:wrap.scrollWidth,outer:wrap.clientWidth,same:initialSheet===wrap.querySelector('table'),overflow:document.documentElement.scrollWidth-innerWidth};
    });
    assert.ok(result.inner>result.outer && result.left>0 && result.same && result.overflow<=1,JSON.stringify(result));
    await tools.click();
    assert.ok(await page.evaluate(()=>document.querySelector('#monthly-sheet').scrollLeft===0));
    await page.evaluate(()=>showView('daily-report'));
    assert.ok(await page.evaluate(()=>scrollY<2),'switching reports should not land midway through the calendar');
    const dates=page.locator('#daily-report-calendar [data-daily-day]');
    await dates.first().waitFor();
    const actual=()=>dates.evaluateAll(all=>all.map(c=>[c.dataset.dailyDay,c.textContent]));
    const before=await actual();
    await page.locator('#daily-layout').click();
    assert.deepEqual(await actual(),before);
    assert.equal(await page.locator('#daily-layout').getAttribute('aria-pressed'),'true');
    assert.ok((await dates.first().boundingBox()).width>width/2);
    await page.locator('#daily-layout').click();
    assert.deepEqual(await actual(),before);
    assert.ok(await page.evaluate(()=>Array.from(document.querySelectorAll('.day-figure')).every(e=>e.scrollWidth<=e.clientWidth+1)));
    for(const id of ['finance-workbench','salary-report']){
      await page.evaluate(name=>showView(name),id);
      const control=page.locator('#view-'+id+' .report-reading-tools button').first();
      await control.waitFor();
      await control.click();
      assert.equal(await control.getAttribute('aria-pressed'),'true');
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await control.click();
    }
    await page.evaluate(()=>showView('monthly'));
    const firstFocus=await page.evaluate(async()=>{
      document.getElementById('monthly-edit-toggle').click();
      await Promise.resolve();
      const first=document.querySelector('input[data-monthly-cell]');
      first.focus();
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      return first.isConnected&&document.activeElement===first;
    });
    assert.equal(firstFocus,true,'initial fit must not detach a focused monthly input');
    const input=page.locator('input[data-monthly-cell="C3"]');
    await input.fill('9123.45');
    await page.evaluate(()=>{window.editing=document.querySelector('input[data-monthly-cell="C3"]');});
    await tools.click();
    await tools.click();
    assert.deepEqual(await page.evaluate(()=>[editing.isConnected,editing.value,state.monthlyDirty.C3!=null]),[true,'9123.45',true]);
    assert.deepEqual(errors,[]);
    console.log(engine.name(),width,'PASS monthly zoom and edits, original dates and amounts, salary and expense reading');
  } finally { await browser.close(); }
}
function innerLimit(width){return width===320?520:770;}
(async()=>{for(const engine of [webkit,chromium])for(const width of [320,390,1280])await check(engine,width)})()
  .catch(e=>{console.error(e);process.exitCode=1;});
