'use strict';
// Full perm-app shell. Reuse the synthetic protocols from test-employee-round3
// and test-customer-design-integration-browser, without replacing app code.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const lessons = require('../../docs/aesthetic-training/feed.v1.json').items
  .slice().sort((a,b)=>b.date.localeCompare(a.date));
const cases = lessons.map(x=>({id:x.id,date:x.date,title:x.title,
  version:createHash('sha256').update(JSON.stringify(x)).digest('hex')}));
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWZkAAAAASUVORK5CYII=';
const user = {id:1,username:'合成员工',store:'自由手艺人',position:'发型师'};
const booking = {id:900001,customer_name:'合成客户',customer_phone:'13800000000',
  barber_name:user.username,time_label:'09:00',service_name:'合成洗剪吹',source:'meiguanjia'};
const profile = {id:9001,phone:booking.customer_phone,name:booking.customer_name,
  shop_name:user.store,summary_scope:'synced_store_records',total_visits:1,total_consumption:88,
  card_packages:[{id:'sample',name:'剪发卡',package_name:'合成五次剪发卡',left:4,total:5,shop:user.store,expire_date:'2099-12-31'}],
  service_history:[{id:'bill-test',date:'2026-09-26',time:'09:00',amount:88,items:[{name:'合成洗剪吹'}],staff:[user.username],shop:user.store,bill_no:'TEST-1'}]};
const steps = ['style','person','length','features','layers','bangs','curls','care'];
const zones = ['bangs','top','ear_front','ear_back','middle','bottom'];

async function fixtures(page,origin) {
  const versions=[],uploads=[],saves=[];
  await page.addInitScript(person=>{
    localStorage.setItem('booking-session',JSON.stringify({...person,
      session_token:'synthetic-only-compat-stylist-employee',loggedAt:Date.now()}));
    localStorage.setItem('install_guide_done','1');
  },user);
  await page.route('**/*',async route=>{
    const req=route.request(), url=new URL(req.url()), path=url.pathname;
    const respond=json=>route.fulfill({json});
    if (url.origin===origin) return route.fallback();
    if (req.method()==='GET') {
      if (url.hostname==='synthetic.invalid' && path.startsWith('/storage/v1/object/sign/customer-design-originals/') && uploads.length) {
        return route.fulfill({body:Buffer.from(uploads[0].data_base64,'base64'),contentType:uploads[0].mime_type});
      }
      if ((url.hostname==='taoyouming308-ui.github.io' && path.startsWith('/img/showcase_')) ||
          (url.hostname==='synthetic.invalid' && /^\/[01]\.png$/.test(path))) {
        return route.fulfill({body:Buffer.from(png,'base64'),contentType:'image/png'});
      }
      if (path==='/rest/v1/showcase_images') return respond(['短发','锁骨发'].map((category,i)=>({
        category,id:2-i,image_url:'https://synthetic.invalid/'+i+'.png',status:'approved',
        ai_analysis:{style_name:'合成'+category}
      })));
      if (path==='/rest/v1/staff') return respond([user]);
      if (['/rest/v1/hair_records','/rest/v1/hair_analysis_queue','/rest/v1/perm_data'].includes(path)) return respond([]);
    }
    if (req.method()!=='POST' || !path.startsWith('/functions/v1/')) return route.fallback();
    const b=req.postDataJSON();
    if (path.endsWith('/staff-access-api') && b.operation==='report_access') return respond({enabled:false});
    if (path.endsWith('/aesthetic-study')) {
      if (b.operation==='bootstrap') return respond({user,server_time:Date.now(),cases,rows:[]});
      if (b.operation==='sync') return respond({accepted:b.events.map(x=>x.event_id)});
    }
    if (!path.endsWith('/employee-bookings-api')) return route.fallback();
    switch (b.operation) {
      case 'session': return respond({user});
      case 'today_bookings': {
        const bookings={date:b.date,store:user.store,barber:user.username,rows:[{...booking,date:b.date}]};
        return respond(b.include_identity ? {bookings,verified_employee:{...user,expires_at:new Date(Date.now()+3600000).toISOString()}} : bookings);
      }
      case 'customer_profiles': return respond({rows:[profile]});
      case 'customer_hair_records': return respond({rows:[]});
      case 'customer_design_history': return respond({versions,visit_key:b.visit_key,customer_profile_id:profile.id,
        latest_version_id:versions[0]?.id||null,can_write:true,writable:true,editable:true,read_only:false,shop_name:user.store,store:user.store});
      case 'customer_design_photo_urls': return respond({assets:b.asset_ids.map(id=>({id,
        url:'https://synthetic.invalid/storage/v1/object/sign/customer-design-originals/'+id+'.png?token=test'}))});
      case 'customer_design_upload': {
        uploads.push(b);
        const asset={id:'00000000-0000-4000-8000-000000000901',stage:b.stage,angle:b.angle,mime_type:b.mime_type,byte_size:Buffer.from(b.data_base64,'base64').length};
        return respond({asset});
      }
      case 'customer_design_save': {
        saves.push(b);
        const version={id:'00000000-0000-4000-8000-000000000801',version_no:1,booking_id:b.booking_id,
          visit_key:b.visit_key,booking_date:b.booking_date,created_at:new Date().toISOString(),baseline:b.baseline,
          optimized:b.optimized,reasons:b.reasons,execution:b.execution,process:b.process,review:b.review,status:b.status,
          source:'manual',author:{name:user.username},shop_name:user.store,
          photos:b.photo_ids.map(id=>({id,stage:uploads[0]?.stage,angle:uploads[0]?.angle,mime_type:'image/png'}))};
        versions.unshift(version);
        return respond({saved:true,version,latest_version_id:version.id});
      }
      default: return route.fallback();
    }
  });
  return {uploads,saves};
}

module.exports=async function({page,origin,step}) {
  const {uploads,saves}=await fixtures(page,origin);
  const at=selector=>page.locator(selector);
  const image=async selector=>{
    await at(selector).scrollIntoViewIfNeeded();
    await page.waitForFunction(s=>{const img=document.querySelector(s);return img?.complete && img.naturalWidth>0;},selector);
  };
  const fit=async selector=>{
    const delta=await at(selector).evaluate(el=>Math.max(el.scrollWidth-el.clientWidth,el.getBoundingClientRect().right-innerWidth));
    assert(delta<=2,selector+' overflow: '+delta+'px');
  };
  const openPlan=()=>at('#booking-list .bi-plan-btn').click();
  const closePlan=()=>at('#plan-modal .close-btn').click();
  await step('首页加载、预约列表和客户详情',async()=>{
    await page.goto(origin+'/perm-app.html',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.querySelector('#app-startup').hidden && !document.querySelector('#identity-recovery'));
    await at('.studio-bookings').click();
    const row=at('#booking-list .booking-item');
    assert.equal(await row.locator('.bi-name').innerText(),booking.customer_name);
    assert.equal(await row.locator('.bi-time').innerText(),booking.time_label);
    assert.equal(await row.locator('.bi-service-text').innerText(),booking.service_name);
    await fit('#booking-list');
    await openPlan();
    await at('#plan-modal .customer-read-scope').selectOption('store');
  });
  await step('本店顾客档案、消费和卡项',async()=>{
    const body=at('.plan-customer-body');
    await body.getByText(/合成五次剪发卡/).first().waitFor();
    const text=await body.innerText();
    assert(text.includes('剩4/5次') && text.includes('¥88') && text.includes('2026-09-26'));
    await fit('#plan-modal .box');
    await at('.cda [data-action="record"]').click();
    assert.equal(await at('[data-meta="booking_date"]').getAttribute('readonly'),'');
  });
  await step('弹窗纵向滚动、保存按钮遮挡与空表校验',async()=>{
    const button=at('.cda-save-row button[type="submit"]');
    await button.scrollIntoViewIfNeeded();
    assert(await button.evaluate(el=>{
      const box=el.closest('#plan-modal .box');
      const rect=el.getBoundingClientRect();
      return box.scrollTop>0 && el.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
    }),'Design modal must scroll and allow clicking the save control');
    await button.click();
    assert((await at('.cda-draft-feedback').innerText()).includes('请填写设计'));
    assert.equal(saves.length,0);
    assert.equal(uploads.length,0);
  });
  await step('八步设计与六区执行逐项编辑',async()=>{
    for (const [i,key] of steps.entries()) {
      const part=at('.cda-editor-steps details').nth(i);
      if (await part.getAttribute('open')===null) await part.locator('summary').click();
      await part.locator('[data-group="baseline"][data-key="'+key+'"]').fill('设计-'+key);
    }
    for (const [i,key] of zones.entries()) {
      const part=at('.cda-zone-editor').nth(i);
      await part.locator('summary').click();
      await part.locator('[data-zone="'+key+'"][data-key="target"]').fill('目标-'+key);
    }
    assert.equal(await at('.cda-editor-steps details[open]').count(),8);
    assert.equal(await at('.cda-zone-editor[open]').count(),6);
    await fit('#plan-modal .box');
  });
  await step('原图选择、预览、上传和单次保存',async()=>{
    await at('[data-upload="stage"]').selectOption('before');
    await at('[data-upload="angle"]').selectOption('front');
    await at('[data-upload="file"]').setInputFiles({name:'sample.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
    await image('.cda-editor img[alt^="原始照片"]');
    await at('.cda-save-row button[type="submit"]').click();
    await at('.cda-history .cda-version').waitFor();
    assert.equal(uploads.length,1);
    assert.equal(uploads[0].data_base64,png);
    assert.equal(uploads[0].stage,'before');
    assert.equal(uploads[0].angle,'front');
    assert.equal(uploads[0].visit_key,'booking:'+booking.id);
    assert.equal(saves.length,1);
    assert.equal(String(saves[0].booking_id),String(booking.id));
    assert.equal(saves[0].customer_profile_id,profile.id);
    assert.equal(saves[0].customer_scope,'store');
    assert.deepEqual(saves[0].photo_ids,['00000000-0000-4000-8000-000000000901']);
    await closePlan();
  });
  await step('设计档案重开、逐项回读与查看原图',async()=>{
    await openPlan();
    const version=at('.cda-history .cda-version');
    await version.waitFor();
    for (const [i,key] of steps.entries()) assert((await version.locator('.cda-eight .cda-compare').nth(i).innerText()).includes('设计-'+key));
    for (const [i,key] of zones.entries()) assert((await version.locator('.cda-zone').nth(i).innerText()).includes('目标-'+key));
    await version.locator('.cda-photo-open').click();
    await image('dialog.cda-viewer[open] img');
    await at('dialog.cda-viewer button').click();
    await closePlan();
    await at('.home-btn-bottom').click();
    assert.equal(saves.length,1);
  });
  await step('发质分析表从预约选客、填写色度',async()=>{
    await at('.studio-hair').click();
    await at('.hair-booking-pick').click();
    await at('#hair-booking-picker-list [data-booking-id="900001"]').click();
    assert.equal(await at('#hair-form-name').inputValue(),booking.customer_name);
    assert.equal(await at('#hair-form-phone').inputValue(),booking.customer_phone);
    await at('[data-group="color_level_root"] [data-value="3-4"]').click();
    await at('[data-group="color_level_root"] .active[data-value="3-4"]').waitFor();
  });
  await step('自由换算、关闭弹窗保留表单',async()=>{
    await at('.hair-tools-entry button').click();
    for (const [key,value] of Object.entries({tga:'3',ca:'1',amount:'100'})) await at('#calc-'+key).fill(value);
    await at('#calc-btn').click();
    const text=await at('#calc-result').innerText();
    assert(text.includes('75.0 g') && text.includes('25.0 g'));
    await at('#hair-calculator-dialog [data-close]').click();
    assert.equal(await at('#hair-form-name').inputValue(),booking.customer_name);
    assert.equal(await at('[data-group="color_level_root"] .active').getAttribute('data-value'),'3-4');
    await at('.hair-modal-close').click();
  });
  await step('审美训练历史切换、图文加载与标记学完',async()=>{
    await at('.studio-study').click();
    await at('#hair-learning-chooser button').click();
    const select=at('.training-history select');
    assert.equal(await at('.academy-detail h3').innerText(),lessons[0].title);
    assert.equal(await select.locator('option').count(),lessons.length);
    await select.selectOption(lessons[1].id);
    await page.waitForFunction(title=>document.querySelector('.academy-detail h3')?.textContent===title && window.AestheticStudy.ready(),lessons[1].title);
    await image('.training-figure img');
    await at('[data-complete]').click();
    await at('[data-complete][aria-pressed="true"]').waitFor();
    await fit('.academy-detail');
    await at('.home-btn-bottom').click();
  });
  await step('作品灵感分类、灯箱放大与返回',async()=>{
    await at('.carousel-box').click();
    await at('#thumb-grid .thumb-item').nth(1).waitFor();
    await at('#filter-nav [data-filter="短发"]').click();
    assert.equal(await at('#thumb-grid .thumb-item').count(),1);
    await at('#thumb-grid .thumb-item').click();
    await image('#lightbox.show .showcase-img');
    assert((await at('#lightbox h3').innerText()).includes('合成短发'));
    await at('#lightbox .back-btn').click();
    assert(!await at('#lightbox').isVisible());
    await fit('#thumb-grid');
  });
};
