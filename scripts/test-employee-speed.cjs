// Run with node scripts/test-employee-speed.cjs. Only local files and synthetic reads.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const origin = 'https://local.invalid';
const user = {username:'甲',store:'模拟店',position:'发型师'};
const session = {...user,expires_at:new Date(Date.now()+86400000).toISOString()};
const app = fs.readFileSync(path.join(root,'perm-app.html'),'utf8');
const cover = app.match(/<img class="active"[^>]*src="([^"]+)"/)[1];
const scripts = [...app.matchAll(/<script defer src="([^"]+)"/g)].slice(-5);
for (const url of [cover, ...scripts.map(m=>m[1])]) {
  assert(app.split('</head>')[0].includes('href="'+url+'"'), 'preload matches the runtime URL');
}
// The actual endpoint must always verify before reading and keep session data
// outside the incremental reply (even an unchanged one).
const api = fs.readFileSync(path.join(root,'supabase/functions/employee-bookings-api/index.ts'),'utf8');
const part = api.slice(api.indexOf('    const session = await requireEmployeeSession(payload);'),
                       api.indexOf('    if (operation === "customer_profiles")'));
const endpoint = vm.runInNewContext('(async function(payload, requireEmployeeSession, todayBookings, encodeReadSync){ const operation="today_bookings",json=x=>x;'+part+'})');
async function contract() {
  const result={rows:[]}, delta={unchanged:true};
  let reads=0;
  const execute=(body,auth=async()=>session)=>endpoint(body, auth, async(_,identity)=>{
    reads++; assert.equal(identity,session); return result;
  },async(hint,rows)=>{ assert.equal(rows,result);return delta; });
  await assert.rejects(execute({include_identity:true},async()=>{throw new Error('expired');}),/expired/);
  assert.equal(reads,0);
  assert.equal(await execute({}),result);
  assert.equal(await execute({read_sync:{}}),delta);
  for(const read_sync of [null,{}]) {
    const reply=await execute({include_identity:true,read_sync,verified_employee:{username:'冒名'}});
    assert.equal(reply.verified_employee,session);
    assert.equal(reply.bookings,read_sync ? delta : result);
  }
}
async function check(engine) {
  const browser = await require('playwright')[engine].launch({headless:true});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    page.setDefaultTimeout(7500);
    const errors=[], calls=[],files=[];
    let mode='current';
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(person=>{
      localStorage.setItem('install_guide_done','1');
      localStorage.setItem('booking-session', JSON.stringify({...person,session_token:'synthetic-only-employee-performance-test',loggedAt:Date.now()}));
    },user);
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if (url.protocol==='blob:' || url.protocol==='data:') return route.continue();
      const send=value=>route.fulfill(value).catch(()=>{});
      const json=value=>send({json:value});
      if (url.origin===origin || (url.origin===new URL(cover).origin && url.pathname.startsWith('/img/'))) {
        const p=decodeURIComponent(url.pathname.slice(1)), file=path.resolve(root,p);
        files.push(p);
        if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return send({status:404,body:''});
        return send({path:file});
      }
      const body=req.method()==='POST'?req.postDataJSON():{};
      const op=body.operation||url.pathname.split('/').pop();
      calls.push(op);
      if(op==='session')return json({user});
      if(op==='staff')return json([user,{...user,username:'乙',position:'助理'}].map(row=>({...row,active:true,employment_status:'active'})));
      if(op==='today_bookings'){
        const bookings={store:user.store,barber:user.username,date:body.date,rows:[{id:101,customer_name:'模拟预约',customer_phone:'13000000000',date:body.date,barber_name:user.username,time_label:'11:00',service_name:'烫发'}]};
        if (mode==='legacy'||!body.include_identity) return json(bookings);
        return json({verified_employee:mode==='mismatch'?{...session,store:'其他店'}:session,bookings});
      }
      if(op==='hair_records' && url.searchParams.get('limit')==='200'){
        const fields=url.searchParams.get('select').split(',');
        assert(!fields.includes('record_data'));
        assert(url.searchParams.get('or').includes('technician.like.*甲*'));
        const offset=Number(url.searchParams.get('offset'));
        return json(Array.from({length:offset?1:200},(_,i)=>({
          id:offset+i+1,barber:'丙',detail_technician:'乙, 甲',detail_seq:offset+i+1,
          customer_name:offset?'较早任务':'任务'+i,created_at:'2020-11-08',status:'待技师填写'
        })));
      }
      if(op==='bootstrap')return send({status:503,json:{error:'fixture'}});
      if(op==='report_access')return json({enabled:false});
      if(req.method()!=='GET')errors.push('unexpected write '+op);
      return json([]);
    });
    await page.goto(origin+'/perm-app.html');
    await page.waitForFunction(()=>document.querySelector('#app-startup').hidden&&!document.querySelector('#identity-recovery'));
    assert(!files.some(p=>p.endsWith('feed.v1.json')));
    assert.equal(files.filter(p=>/showcase_4[567]/.test(p)).length,1);
    await page.evaluate(()=>document.querySelector('.studio-hair').click());
    assert(await page.evaluate(()=>{
      const chip=document.querySelector('[data-group=color_level_root] .chip');
      chip.click();
      return chip.classList.contains('active');
    }));
    await page.locator('#hair-form-tech-container .chip').first().waitFor();
    await page.locator('.hair-modal-close').click();
    await page.evaluate(()=>{
      document.querySelector('.studio-hair').click();
      document.querySelector('#hair-form-name').value='保留输入';
    });
    await page.waitForFunction(()=>document.querySelector('#hair-form-tech-container .chip'));
    assert.equal(calls.filter(op=>op==='staff').length,1);
    const photo=path.join(root,decodeURIComponent(new URL(cover).pathname));
    await page.locator('#hair-service-before-album').setInputFiles({name:'fixture.jpg',mimeType:'image/jpeg',buffer:fs.readFileSync(photo)});
    await page.waitForFunction(()=>document.querySelector('#hair-service-before-preview img')?.naturalWidth>0);
    await page.evaluate(()=>removeHairServicePhoto('before'));
    assert.equal(await page.locator('#hair-service-before-preview img').count(),0);
    await page.locator('[data-view=tasks]').click();
    await page.getByText('加载更早的任务',{exact:true}).click();
    await page.getByText('较早任务',{exact:true}).waitFor();
    assert.equal(await page.locator('.hair-task-card').count(),201);
    await page.locator('[data-view=form]').click();
    assert.equal(await page.locator('#hair-form-name').inputValue(),'保留输入');
    await page.locator('.hair-modal-close').click();
    for(mode of ['current','legacy','mismatch']){
      const n=calls.length;
      await page.locator('.studio-bookings').click();
      if(mode==='mismatch'){
        await page.locator('#identity-modal').waitFor();
        assert.equal(await page.locator('#booking-list .booking-item').count(),0);
        break;
      }
      await page.waitForFunction(()=>document.querySelector('#booking-list')?._verifiedBookingScope);
      assert.deepEqual(calls.slice(n).filter(v=>['session','today_bookings'].includes(v)),mode==='current'?['today_bookings']:['today_bookings','session']);
      await page.locator('.home-btn-bottom').click();
      if(mode==='current'){
        await page.locator('.studio-study').click();
        await page.waitForFunction(()=>document.querySelector('#perm-academy-root img')?.naturalWidth>0);
        await page.locator('.home-btn-bottom').click();
        assert(!calls.includes('perm_data'));
        assert.equal(files.filter(p=>p.endsWith('feed.v1.json')).length,1);
      }
    }
    assert.deepEqual(errors,[]);
    console.log(engine,'PASS: delayed lessons/photos, immediate chip, directory reuse, photo, 201 tasks, draft, combined read, legacy and scope mismatch');
  } finally { await browser.close(); }
}
(async()=>{ await contract(); for(const engine of ['chromium','webkit'])await check(engine); })()
.catch(e=>{console.error(e);process.exitCode=1;});
