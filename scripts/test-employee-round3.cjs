// Delayed script loads, compact training and local-only JPEG processing.
// Synthetic employee and images. No application or database network requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const playwright = require('playwright');
const origin = 'https://preview.invalid';
const user = {username:'甲',store:'模拟店',position:'发型师'};
const feed = require('../docs/aesthetic-training/feed.v1.json');
const lessons = feed.items.slice().sort((a,b)=>b.date.localeCompare(a.date));
const catalog = lessons.map(x=>({id:x.id,date:x.date,title:x.title,
  version:crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex')}));

async function test(engine) {
  const browser = await playwright[engine].launch({headless:true});
  const page = await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
  page.setDefaultTimeout(8500);
  const errors = [], files = [];
  let resumeCalc, resumeStudy, resumeHistory, history = 'fail', corrupt = false;
  const calc = new Promise(resolve=>resumeCalc=resolve);
  const daily = new Promise(resolve=>resumeStudy=resolve);
  const slow = new Promise(resolve=>resumeHistory=resolve);
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(person=>{
    localStorage.setItem('booking-session',JSON.stringify({...person,session_token:'synthetic',loggedAt:Date.now()}));
    localStorage.setItem('install_guide_done','1');
  },user);
  await page.route('**/*',async route=>{
    const req = route.request(), url = new URL(req.url());
    if (['blob:','data:'].includes(url.protocol)) return route.continue();
    const file = decodeURIComponent(url.pathname.substring(1));
    const send = data=>route.fulfill(data).catch(()=>{});
    if (url.origin===origin || file.startsWith('img/')) {
      files.push(file);
      if (file==='hair-calculator-dialog.js') await calc;
      if (file==='aesthetic-daily.js') await daily;
      if (file.endsWith('/current.v1.json')) return send({json:corrupt ? {...lessons[0],title:'错版'} : lessons[0]});
      if (file.startsWith('docs/aesthetic-training/lessons/')) {
        const entry = catalog.find(x=>file.endsWith('/'+x.id+'.json'));
        if (!entry || url.searchParams.get('v')!==entry.version) errors.push('unknown lesson or wrong hash');
        if (history==='fail') return send({status:404,body:''});
        if (history==='slow' && entry?.id===lessons[1].id) await slow;
        if (history==='stale') return send({json:{...lessons[1],title:'错版'}});
      }
      if (file.endsWith('/feed.v1.json')) {
        if (history==='fail') return send({status:503,body:'failed'});
      }
      if (file.includes('..') || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send({status:404,body:''});
      return send({path:file});
    }
    const op = req.method()==='POST' ? req.postDataJSON().operation : '';
    if (op==='bootstrap') return send({json:{user:{...user,id:1},server_time:Date.now(),cases:catalog,rows:[]}});
    if (op==='session') return send({json:{user}});
    if (op==='report_access') return send({json:{enabled:false}});
    if (op==='sync') return send({json:{accepted:[]}});
    if (req.method()!=='GET') errors.push('unexpected write '+op);
    return send({json:[]});
  });
  const open = async()=>{
    await page.goto(origin+'/perm-app.html',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.querySelector('#app-startup').hidden &&
      !document.querySelector('#identity-recovery') && window.AestheticStudy?.catalog?.().length);
  };
  try {
    await open();
    assert(!files.some(p=>p.includes('training/')));
    await page.locator('.studio-hair').click();
    await page.locator('.hair-tools-entry button').first().click();
    resumeCalc();
    await page.locator('#hair-calculator-dialog[open]').waitFor();
    await page.keyboard.press('Escape');
    const photo=await page.evaluate(async()=>{
      const canvas=document.createElement('canvas');
      canvas.width=1200; canvas.height=600;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#e05040';ctx.fillRect(0,0,1200,600);
      const sample=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg'));
      const file=new File([sample,new Uint8Array(550000)],'example.jpg',{type:'image/jpeg'});
      const input=()=>({files:[file]});
      uploadHairServicePhoto(input(),'before');
      const worker=!!document.querySelector('#hair-service-before-preview').stopPhoto;
      removeHairServicePhoto('before');
      const picture=async()=>{
        uploadHairServicePhoto(input(),'after');
        const start=performance.now();
        while(!window._hairServiceAfterPhoto){
          if(performance.now()-start>4000) throw Error('photo timed out');
          await new Promise(requestAnimationFrame);
        }
        const img=new Image(); img.src=window._hairServiceAfterPhoto; await img.decode();
        ctx.drawImage(img,0,0);
        const pixel=ctx.getImageData(2,2,1,1).data;
        removeHairServicePhoto('after');
        return [img.naturalWidth,img.naturalHeight,pixel[0]>190&&pixel[1]<120];
      };
      const threaded=await picture();
      const WorkerClass=window.Worker;
      window.Worker=undefined;
      const fallback=await picture();
      window.Worker=WorkerClass;
      return {worker,threaded,fallback,removed:!window._hairServiceBeforePhoto};
    });
    if(engine==='chromium') assert(photo.worker);
    assert(photo.removed);
    assert.deepEqual(photo.threaded,[720,360,true]);
    assert.deepEqual(photo.fallback,photo.threaded);
    await page.locator('.hair-modal-close').click();
    await page.locator('.studio-study').click();
    resumeStudy();
    const select=page.locator('.training-history select');
    const heading=()=>page.locator('.academy-detail h3').innerText();
    await select.waitFor({state:'attached'});
    assert.equal(await heading(),lessons[0].title);
    assert.equal(await select.locator('option').count(),lessons.length);
    assert(!files.some(f=>f.endsWith('/feed.v1.json')));
    const choose=id=>select.evaluate((el,id)=>{el.value=id;el.dispatchEvent(new Event('change',{bubbles:true}));},id);
    const displayed=lesson=>page.waitForFunction(x=>{
      const article=document.querySelector('.academy-detail');
      return article?.querySelector('h3').textContent===x.title &&
        article.querySelector('select').value===x.id &&
        article.querySelector('img')?.getAttribute('src')===x.image &&
        !article.querySelector('[data-history-status]');
    },{id:lesson.id,title:lesson.title,image:lesson.image});
    await choose(lessons[1].id);
    await page.waitForFunction(()=>document.querySelector('[data-history-status]')?.textContent.includes('保留'));
    assert.equal(await heading(),lessons[0].title);
    history='slow';
    await choose(lessons[1].id);
    assert(files.includes(lessons[1].image),'image starts before lesson text finishes');
    assert(await page.locator('[data-complete]').isDisabled());
    await choose(lessons.at(-1).id);
    await displayed(lessons.at(-1));
    const slowDone=page.waitForEvent('requestfinished',req=>req.url().includes('/lessons/'+lessons[1].id+'.json'));
    resumeHistory();
    await slowDone;
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    assert.equal(await heading(),lessons.at(-1).title);
    assert.equal(files.filter(f=>f.endsWith('/feed.v1.json')).length,1);
    await choose(lessons[0].id);
    assert.equal(await heading(),lessons[0].title);
    history='stale';
    await choose(lessons[1].id);
    await displayed(lessons[1]);
    assert.equal(files.filter(f=>f.endsWith('/feed.v1.json')).length,2);
    history='ok';files.length=0;
    await page.evaluate(()=>sessionStorage.clear());
    await open();
    await page.locator('.studio-study').click();
    await displayed(lessons[0]);
    for (const lesson of lessons.slice(1)) {
      await choose(lesson.id);
      await displayed(lesson);
    }
    await choose(lessons[1].id);
    await displayed(lessons[1]);
    assert.equal(files.filter(f=>f.includes('/lessons/')).length,lessons.length-1);
    assert(!files.some(f=>f.endsWith('/feed.v1.json')));
    console.log(engine,'verified selection and reuse across',lessons.length,'lessons');
    corrupt=true;history='ok';files.length=0;
    await page.evaluate(()=>sessionStorage.clear());
    await open();
    await page.locator('.studio-study').click();
    await select.waitFor({state:'attached'});
    assert.equal(await heading(),lessons[0].title);
    assert(files.some(f=>f.endsWith('/current.v1.json')) && files.some(f=>f.endsWith('/feed.v1.json')));
    assert.deepEqual(errors,[]);
    console.log(engine,'delayed calculator and study, compact + history/retry/races, stale hash fallback, worker and fallback photos passed');
  } finally { await browser.close(); }
}
(async()=>{ for (const engine of ['chromium','webkit']) await test(engine); })().catch(e=>{console.error(e);process.exitCode=1;});
