// Real employee page, synthetic API responses only. Verify shortcuts do not create or rebind work.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const origin = 'https://local.invalid';
const user = {username:'测试发型师', store:'自由手艺人', position:'发型师'};
const engine = process.env.STARTUP_BROWSER || 'chromium';

(async () => {
  const browser = await require('playwright')[engine].launch({headless:true});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}, hasTouch:true, isMobile:true, serviceWorkers:'block'});
    page.setDefaultTimeout(6000);
    const errors = [], calls = [], writes = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(person => {
      localStorage.setItem('install_guide_done','1');
      localStorage.setItem('booking-session',JSON.stringify({...person,loggedAt:Date.now(),session_token:'synthetic-local-review-session-only'}));
    },user);
    let delayed;
    await page.route('**/*',async route => {
      const request = route.request(), url = new URL(request.url());
      const reply = obj => route.fulfill(obj).catch(()=>{});
      if (url.origin === origin) {
        const file = path.resolve(root,'.'+url.pathname);
        if (!file.startsWith(root+path.sep) || !fs.existsSync(file)) return reply({status:404,body:''});
        const types = {'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css'};
        return reply({body:fs.readFileSync(file), contentType:types[path.extname(file)] || 'text/plain'});
      }
      if (request.method()==='GET') return reply({json:[]});
      const data = request.postDataJSON();
      if (data.operation==='session') return reply({json:{user}});
      if (data.operation==='report_access') return reply({json:{enabled:false}});
      if (data.operation==='bootstrap') return reply({status:503,json:{error:'fixture'}});
      if (data.operation==='today_bookings') {
        const rows = ['101','102','103'].map((id,i)=>({
          id, customer_name:'测试顾客',customer_phone:'13000000000', date:data.date, barber_name:user.username,
          time_label:['10:00','13:00','17:00'][i],service_name:'烫发'
        }));
        return reply({json:{rows,store:user.store,barber:user.username,date:data.date}});
      }
      if (data.operation==='booking_hair_status') {
        calls.push(data.booking_id);
        const queue = data.booking_id==='102' ? [{status:'pending',booking_id:'102'}] : [];
        return reply({json:{verified:true,rows:[],queue}});
      }
      if (url.pathname.endsWith('/hair_analysis_queue')) {
        writes.push(data.booking_id);
        delayed = () => reply({status:201,body:''});
        return;
      }
      errors.push('unexpected write '+url.pathname);
      return reply({status:403,json:{}});
    });
    await page.goto(origin+'/perm-app.html',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>!document.querySelector('#identity-recovery') && document.querySelector('#app-startup').hidden);
    await page.locator('.studio-bookings').click();
    const tag = id => page.locator('.bi-hair-tag[data-booking-id="'+id+'"]');
    await tag('101').waitFor();
    assert.deepEqual(calls,[]);
    await tag('101').click();
    await page.waitForFunction(()=>document.querySelector('.bi-hair-tag').dataset.offerNew==='1');
    assert.deepEqual(writes,[]);
    await page.evaluate(()=>window.loadHairTagStatuses());
    assert.equal(await tag('101').getAttribute('data-offer-new'),null);
    await tag('102').click();
    const field = page.locator('#hair-form-name');
    await field.waitFor();
    assert.equal(await field.inputValue(),'测试顾客');
    assert.equal(await page.evaluate(()=>window._activeHairBookingContext.bookingId),'102');
    await field.fill('保留输入');
    await page.waitForTimeout(350);
    assert.equal(await field.inputValue(),'保留输入');
    assert.deepEqual(writes,[]);
    const jump = name => page.locator('studio-hair-nav').getByRole('button',{name,exact:true}).click();
    const row = page.locator('[data-group="color_level_root"] .chip');
    assert.equal(await row.count(),5);
    await row.first().click();
    const modal = page.locator('#hair-analysis-modal');
    const index = page.locator('studio-hair-nav');
    const start = await modal.evaluate(el=>el.scrollTop);
    await jump('照片');
    await page.waitForFunction(()=>document.querySelector('studio-hair-nav [aria-current]')?.textContent==='照片');
    await page.locator('.hair-jump-back').click();
    assert(Math.abs(await modal.evaluate(el=>el.scrollTop)-start)<3);
    for (const [title,key] of [['护理','care'],['客户','client'],['诊断','diagnosis'],['设计','design'],['方案','plan'],['参数','parameters'],['评定','result']]) {
      await jump(title);
      const pos = await modal.locator('[data-part="'+key+'"]').boundingBox();
      const strip = await index.boundingBox();
      assert(pos.y>=strip.y+strip.height-1 && pos.y<770, title+' heading is unobstructed at '+pos.y);
    }
    // Locator.click() may first scroll a sticky control back to its unpinned position.
    // Tap the actual visible controls from a partially scrolled form on a narrow phone.
    await page.setViewportSize({width:320,height:640});
    await modal.evaluate(el=>{el.scrollTop=430});
    const tapVisible = async locator => {
      const box = await locator.boundingBox();
      assert(box && box.y>=0 && box.y+box.height<=640 && box.x>=0 && box.x+box.width<=320);
      await page.touchscreen.tap(box.x+box.width/2, box.y+box.height/2);
    };
    await page.waitForFunction(()=>document.querySelector('#hair-analysis-modal').scrollTop===430);
    await tapVisible(index.getByRole('button',{name:'照片',exact:true}));
    await page.waitForFunction(()=>document.querySelector('studio-hair-nav [aria-current]')?.textContent==='照片');
    assert(await modal.evaluate(el=>el.scrollTop)>930);
    await tapVisible(page.locator('.hair-jump-back'));
    assert(Math.abs(await modal.evaluate(el=>el.scrollTop)-430)<3);
    await page.setViewportSize({width:390,height:844});
    assert.equal(await field.inputValue(),'保留输入');
    assert(await row.first().evaluate(el=>el.classList.contains('active')));
    await page.evaluate(()=>window.closeHairAnalysisModal());
    await tag('103').click();
    await page.waitForFunction(()=>document.querySelector('[data-booking-id="103"].bi-hair-tag').dataset.offerNew==='1');
    await tag('103').click();
    await page.waitForTimeout(80);
    assert.deepEqual(writes,[103]);
    await page.locator('.home-btn-bottom').click();
    await page.locator('.studio-hair').click();
    await field.fill('另一个表单');
    await delayed();
    await page.waitForTimeout(360);
    assert.equal(await field.inputValue(),'另一个表单');
    assert.equal(await page.evaluate(()=>window._activeHairBookingContext),null);
    await page.evaluate(()=>window.applyHairArchiveReadOnlyMode());
    assert(!await index.isVisible());
    assert(!await page.locator('.hair-jump-back').isVisible());
    assert.deepEqual(calls,['101','102','103','103']);
    assert.deepEqual(errors,[]);
    console.log(engine+' passed: same-day booking scope, explicit create, late reply, 8 jumps, return position, preserved fields, read-only archive');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
