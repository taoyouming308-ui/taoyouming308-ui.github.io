'use strict';
const assert = require('node:assert/strict');

// Follow test-frontdesk-minimal.js's API fixtures. Bookings are a read-only
// upstream snapshot; the form writes independent frontdesk reception records.
module.exports = async ({page, origin, step}) => {
  const store = '兼容测试门店';
  const user = {username:'模拟前台', role:'admin', position:'前台', store, stores:[store], can_import:true};
  const staff = Array.from({length:10}, (_,i) => '测试师' + String.fromCharCode(65+i));
  const booking = (id, barber, time) => ({
    id, shop_name:store, customer_name:'合成客'+id, customer_phone:'0000000'+String(id).padStart(4,'0'),
    time_label:time, barber_name:barber, service_name:'剪发'
  });
  const bookings = [booking(1,staff[0],'10:00'),booking(2,staff[1],'11:00')];
  const peak = Array.from({length:120}, (_,i) =>
    booking(100+i,staff[i%10],(10+Math.floor(i/10))+':00'));
  const calls = [], reception = new Map();
  const $ = selector => page.locator(selector);
  const events = $('.schedule-event');
  const date = $('#today-date');
  let today, peakDate;
  await page.route('**/functions/v1/frontdesk-api', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const req = route.request().postDataJSON();
    const {operation, business_date, phone_suffix='', date_from='', date_to=''} = req;
    calls.push(req);
    const reply = json => route.fulfill({json});
    if (operation === 'login') return reply({session_token:'synthetic-only', user});
    if (operation === 'session') return reply({user});
    if (operation === 'registration_options') return reply({stores:[store]});
    if (req.store !== store) return route.fulfill({status:400,json:{error:'Wrong test store'}});
    switch (operation) {
      case 'dashboard': {
        const busy = req.date === peakDate;
        if (!busy && req.date !== today) break;
        return reply({
          store, date:req.date, barbers:busy ? staff : staff.slice(0,2), technicians:[], assistants:[],
          bookings:busy ? peak : [...bookings,{barber_name:staff[0],time_label:'12:00'}],
          services:[], consumption_complete:true, synced_at:new Date().toISOString(),
          reception:[...reception.values()].filter(row => row.business_date===req.date)
        });
      }
      case 'business_details': return reply({available:false,store,date:req.date});
      case 'customer_detail': return reply({store, customer_scope:req.customer_scope,
        customer:{name:req.name,phone:req.phone}, summary:{visits:0}, packages:[], timeline:[], hair_records:[]});
      case 'today_customer_save': {
        if (business_date !== today || (req.id && !reception.has(req.id))) break;
        const id = req.id || 'test-'+(reception.size+1);
        const {operation:op,session_token:token,...fields} = req;
        const saved = {...fields,id};
        reception.set(id,saved);
        return reply({saved});
      }
      case 'ledger_records': {
        const rows = [...reception.values()].map(r => ({
          ...r, row_type:'today', source:'当日接待', record_id:r.id, service_items:r.service_intent, notes:r.reception_notes
        }));
        // Second stylist to distinguish actual filtering from an already narrow result.
        rows.push({row_type:'today',source:'当日接待',record_id:'other',business_date:today,customer_name:'另一位',barber_name:staff[0]});
        return reply({store,business_date,phone_suffix,date_from,date_to,rows});
      }
      case 'import_batches': return reply({batches:[]});
    }
    return route.fulfill({status:400,json:{error:'Unplanned mock request'}});
  });

  async function count(n) {
    await page.waitForFunction(size => document.querySelectorAll('.schedule-event').length===size &&
      !document.querySelector('#today-list').inert, n);
    assert.equal(await $('#kpi-bookings').textContent(), String(n));
  }
  async function bounded() {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1),
      'Unexpected full-page horizontal scrolling');
  }
  async function reachable(locator) {
    await locator.scrollIntoViewIfNeeded();
    await locator.click({trial:true});
    assert(await locator.evaluate(el => {
      const r=el.getBoundingClientRect();
      return r.width>0 && r.height>0 && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }), 'Control center is obscured');
  }
  const byStaff = name => $('.overview-row').filter({hasText:name}).locator('.overview-event strong');
  await step('前台登录、当日预约、空档与发型师分组', async () => {
    await page.goto(origin+'/frontdesk.html');
    today = await date.inputValue();
    assert.match(today,/^\d{4}-\d{2}-\d{2}$/);
    peakDate = new Date(Date.parse(today)+86400000).toISOString().slice(0,10);
    await $('#login-user').fill('preview');
    await $('#login-pass').fill('synthetic');
    await $('#login-btn').click();
    await count(2);
    assert.deepEqual(await byStaff(staff[0]).allTextContents(),['10:00 合成客1']);
    assert.deepEqual(await byStaff(staff[1]).allTextContents(),['11:00 合成客2']);
    await bounded();
  });
  await step('预约上游快照：新增、改期换师、撤销后刷新不重复', async () => {
    bookings.push(booking(3,staff[1],'11:30'));
    await $('#refresh-btn').click();
    await count(3);
    assert.deepEqual(await byStaff(staff[1]).allTextContents(),['11:00 合成客2','11:30 合成客3']);
    bookings[2] = booking(3,staff[0],'15:00');
    await $('#refresh-btn').click();
    await events.filter({hasText:'15:00 合成客3'}).waitFor();
    assert.deepEqual(await byStaff(staff[0]).allTextContents(),['10:00 合成客1','15:00 合成客3']);
    assert.deepEqual(await byStaff(staff[1]).allTextContents(),['11:00 合成客2']);
    bookings.pop();
    await $('#refresh-btn').click();
    await count(2);
    assert.equal(await events.filter({hasText:'合成客3'}).count(),0);
  });
  await step('详细时间轴、可约占位、左右滚动范围', async () => {
    await $('#schedule-mode').click();
    await $('.schedule-grid').waitFor();
    assert.deepEqual(await events.locator('strong').allTextContents(),['10:00 合成客1','11:00 合成客2']);
    assert.equal(await $('.schedule-slot.available[data-time="12:00"]').count(),1);
    await bounded();
    await $('#schedule-right').click();
    await page.waitForFunction(() => document.querySelector('#today-list').scrollLeft>=510);
    await $('#schedule-left').click();
    await page.waitForFunction(() => document.querySelector('#today-list').scrollLeft<=1);
    await $('#schedule-mode').click();
  });
  const card = $('.overview-event').filter({hasText:'合成客1'});
  async function edit() {
    await card.click();
    await $('#customer-drawer .edit-today-record').click();
    assert.equal(await $('#today-customer-name').inputValue(),'合成客1');
    assert.equal(await $('#today-source').inputValue(),'appointment');
  }
  async function save(expected) {
    await reachable($('#today-save-btn'));
    await $('#today-save-btn').click();
    await $('#today-form-overlay').waitFor({state:'hidden'});
    await page.locator('.overview-event[aria-label*="'+expected+'"]').waitFor();
    // Booking and reception must merge without double counting.
    await count(2);
    assert.equal(await card.count(),1);
    assert.equal(reception.size,1);
  }
  await step('预约详情与新增当日接待：同顾客合并', async () => {
    await edit();
    await bounded();
    assert.equal(await $('#today-time').inputValue(),'10:00');
    await $('#today-notes').fill('示例备注 ABC');
    await save('等待接待');
    assert.equal(reception.get('test-1').customer_phone,bookings[0].customer_phone);
  });
  await step('接待改时换师、取消状态、回读原记录', async () => {
    await edit();
    assert.equal(await $('#today-notes').inputValue(),'示例备注 ABC');
    await $('#today-barber').fill(staff[1]);
    await $('#today-time').fill('14:30');
    await $('#today-status').selectOption('arrived');
    await save('已经到店');
    assert.deepEqual(await byStaff(staff[1]).allTextContents(),['11:00 合成客2','14:30 合成客1']);
    await edit();
    assert.equal(await $('#today-time').inputValue(),'14:30');
    await $('#today-status').selectOption('cancelled');
    await save('取消/未到');
    assert.equal(reception.get('test-1').status,'cancelled');
    assert.deepEqual(calls.filter(c => c.operation==='today_customer_save').map(c=>c.id),['','test-1','test-1']);
  });
  await step('客户数据表按发型师搜索、清空恢复', async () => {
    // A previous save may have rendered the same table before the tab's own refresh.
    const displayed = n => $('#ledger-count').filter({hasText:'显示 '+n+' 条 / 共 2 条'}).waitFor();
    await $('[data-view="import"]').click();
    await displayed(2);
    await $('#ledger-search').fill(staff[1]);
    await displayed(1);
    assert.deepEqual(await $('#ledger-table .table-edit').evaluateAll(els=>els.map(el=>el.dataset.record)),['test-1']);
    await $('#ledger-search').clear();
    await displayed(2);
    assert.equal(await $('#ledger-table .table-edit').count(),2);
    await bounded();
    await $('[data-view="today"]').click();
    await count(2);
  });
  await step('切日与高峰总览：10 人 120 单、纵向滚动及遮挡', async () => {
    await date.fill(peakDate);
    await count(120);
    const cards = await $('.overview-row').evaluateAll(rows => rows.map(row =>
      [...row.querySelectorAll('.overview-event strong')].map(el => el.textContent)));
    assert.deepEqual(cards,staff.map(name => peak.filter(b=>b.barber_name===name)
      .map(b=>b.time_label+' '+b.customer_name)));
    await bounded();
    assert(await $('#today-list').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Overview needs horizontal scroll');
    await reachable(events.last());
    await events.last().click();
    await $('#customer-drawer .customer-title h3').waitFor();
    assert.equal(await $('#customer-drawer .customer-title h3').textContent(),'合成客219');
    await $('#customer-drawer [data-close]').click();
  });
  await step('高峰时间轴一致、切回原日后状态隔离', async () => {
    await $('#schedule-mode').click();
    await $('.schedule-grid').waitFor();
    assert.deepEqual((await events.locator('strong').allTextContents()).sort(),
      peak.map(b=>b.time_label+' '+b.customer_name).sort());
    await bounded();
    await $('#schedule-mode').click();
    await date.fill(today);
    await count(2);
    assert.match(await card.getAttribute('aria-label'),/14:30 合成客1 .*取消\/未到/);
    assert.deepEqual([...new Set(calls.filter(c=>c.operation==='dashboard').map(c=>c.date))],[today,peakDate]);
  });
};
