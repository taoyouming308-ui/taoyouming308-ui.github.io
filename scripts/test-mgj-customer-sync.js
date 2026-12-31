// Real signature validation, synthetic data only; never contacts production.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {stripTypeScriptTypes} = require('node:module');
const {generateKeyPairSync,sign,webcrypto} = require('node:crypto');
const keys = generateKeyPairSync('ed25519');
const publicKey = keys.publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('base64');
const calls=[];let handler, existing=[], writeRows=[], dailyReceipt={written:1,count:1};
const tasks=[],warnings=[];
let reconcile=async()=>Response.json({scanned:2,added:1,profiles:1});
const source = fs.readFileSync('supabase/functions/mgj-customer-sync/index.ts','utf8').replace(/const PUBLIC_KEY_BASE64 = "[^"]+";/,`const PUBLIC_KEY_BASE64 = "${publicKey}";`);
const ctx = vm.createContext({console:{warn:(...args)=>warnings.push(args)},Request,Response,TextEncoder,TextDecoder,Uint8Array,Date,JSON,Number,Array,Error,DOMException,AbortSignal,atob,crypto:webcrypto,
  EdgeRuntime:{waitUntil:task=>tasks.push(task)},
  Deno:{env:{get:k=>k==='SUPABASE_URL'?'https://test.invalid':'synthetic-secret'},serve:f=>{handler=f;}},
  fetch:async(url,init)=>{calls.push({url,init});
    if(url.endsWith('/rpc/mgj_reconcile_profile_history'))return reconcile();
    return new Response(JSON.stringify(String(url).includes('/rpc/')?dailyReceipt:init.method?writeRows:String(url).includes('select=shop_name')?existing:[]),{status:200});}});
vm.runInContext(stripTypeScriptTypes(source),ctx);
async function send(payload,{unsigned=false,old=false,domain='mgj-customer-sync\n'}={}){
  const body=JSON.stringify(payload),ts=String(Math.floor(Date.now()/1000)-(old?300:0));
  const headers=unsigned?{}:{'x-customer-sync-ts':ts,'x-customer-sync-signature':sign(null,Buffer.from(domain+ts+'.'+body),keys.privateKey).toString('base64url')};
  return handler(new Request('https://test.invalid',{method:'POST',body,headers}));
}
(async()=>{
  const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  const booking={operation:'booking_phones',start:today,end:today,end_inclusive:true,limit:500};
  for(const options of [{unsigned:true},{old:true},{domain:''}])assert.equal((await send(booking,options)).status,401);
  assert.equal(calls.length,0,'invalid signatures never touch database');
  for(const payload of [{operation:'delete'}, {...booking,table:'staff'}, {...booking,start:'1900-01-01'}, {...booking,start:'2026-02-31'}, {...booking,limit:50000}, {operation:'profile_read',phone:'x&limit=1000'}])assert.equal((await send(payload)).status,400);
  assert.equal(calls.length,0,'invalid scopes never touch database');
  const walkin={operation:'walkin_reconcile',receipt:'00000000-0000-4000-8000-000000000001',shop:'自由手艺人',day:today,digest:'a'.repeat(64),customer:'98765',label:'合成示例'};
  for(const operation of ['walkin_candidate','walkin_reconcile']) {
    const payload=operation==='walkin_candidate'?{operation}:walkin;
    for(const options of [{unsigned:true},{old:true},{domain:'mgj-booking-sync\n'}])
      assert.equal((await send(payload,options)).status,401);
  }
  for(const bad of [{...walkin,shop:'其他店'},{...walkin,day:'2000-01-01'},
      {...walkin,receipt:'x'},{...walkin,digest:'phone'},{...walkin,customer:'x'},
      {...walkin,label:''},{...walkin,amount:100},{operation:'walkin_candidate',phone:'13000000001'}])
    assert.equal((await send(bad)).status,400);
  assert.equal(calls.length,0,'invalid walk-in identity requests cannot touch the database');
  const oldReceipt=dailyReceipt;dailyReceipt=[{outcome:'already_present'}];
  assert.equal((await send(walkin)).status,200);
  assert.match(calls.at(-1).url,/rpc\/mgj_reconcile_walkin$/);
  assert.deepEqual(JSON.parse(calls.at(-1).init.body),{p_receipt:walkin.receipt,p_shop:walkin.shop,p_day:today,p_digest:walkin.digest,p_source_id:walkin.customer,p_label:walkin.label});
  dailyReceipt=[];assert.equal((await send({operation:'walkin_candidate'})).status,200);
  assert.match(calls.at(-1).url,/rpc\/mgj_next_new_walkin$/);
  dailyReceipt=oldReceipt;
  assert.equal((await send(booking)).status,200);
  assert.match(calls.at(-1).url,/shop_id=in\.\(1009951,1837032\)/);
  assert.match(calls.at(-1).url,/select=customer_phone&/);
  assert.equal((await send({operation:'profile_read',phone:'13800000000'})).status,200);
  assert.match(calls.at(-1).url,/phone=eq\.13800000000/);
  assert.match(calls.at(-1).url,/shop_name.in/);
  assert.equal((await send({operation:'profile_scan',cursor:12,limit:500})).status,200);
  assert.match(calls.at(-1).url,/id=gt\.12/);
  const profile={phone:'13800000000',name:'测试客户',shop_name:'自由手艺人',barber_name:'测试',total_visits:1,total_consumption:100,last_visit_date:today,notes:'保留备注',last_updated:new Date().toISOString(),card_packages:[{name:'套餐',left:2}],service_history:[{source_id:'fake',date:today}]};
  const write={operation:'profile_write',phone:profile.phone,profile,create:true};
  writeRows=[profile];
  assert.equal((await send(write)).status,200);
  assert.equal(calls.at(-1).init.method,'POST');
  assert.deepEqual(JSON.parse(calls.at(-1).init.body),profile,'arrays and notes preserved');
  existing=[{shop_name:'自由手艺人',last_updated:null,service_history:[]}];
  assert.equal((await send(write)).status,409,'stale create never upserts over existing profile');
  assert.equal((await send({...write,create:false})).status,200);
  assert.equal(calls.at(-1).init.method,'PATCH');
  assert.match(calls.at(-1).url,/phone=eq\.13800000000/);
  assert.match(calls.at(-1).url,/last_updated=is.null/);
  const stamp='2026-01-01T00:01:02.345678+08:00';
  const archived={archive_source:'mgj_project_v1',source_id:'321',id:'321',bill_no:'X123',shop:profile.shop_name,date:today,time:'09:25',amount:100,items:[{name:'剪发'}]};
  const update=service_history=>send({...write,create:false,profile:{...profile,service_history}});
  const patched=()=>JSON.parse(calls.at(-1).init.body);
  existing=[{shop_name:profile.shop_name,last_updated:stamp,service_history:[archived]}];
  assert.equal((await update([])).status,200,'stale full history cannot erase a projected bill');
  assert.equal(new URL(calls.at(-1).url).searchParams.get('last_updated'),'eq.'+stamp);
  assert.deepEqual(patched().service_history,[archived]);
  assert.equal(patched().last_visit_date,today+' 09:25','cannot roll the latest archived visit back');
  assert.equal(patched().total_visits,profile.total_visits);
  assert.equal(patched().total_consumption,profile.total_consumption);
  assert.deepEqual(patched().card_packages,profile.card_packages);
  const rich={...archived,items:[{name:'剪发',price:100}],comment:'补充',archive_source:undefined};
  const old={source_id:'old',date:'2024-01-01'};
  assert.equal((await update([old])).status,200);
  assert.deepEqual(patched().service_history,[archived,old]);
  const fallback={id:'X123',bill_no:'X123',shop:profile.shop_name};
  assert.equal((await update([rich,fallback,archived])).status,200);
  assert.deepEqual(patched().service_history,[{...rich,archive_source:archived.archive_source}]);
  assert.equal((await update([{id:'X123'}])).status,200);
  assert.deepEqual(patched().service_history,[archived],'legacy bill number used as the only ID');
  assert.equal((await update([archived,rich,old,old])).status,200);
  assert.deepEqual(patched().service_history,[{...rich,archive_source:archived.archive_source},old,old],
    'keep one enriched bill and leave unrelated legacy duplicates untouched');
  const ref={bill_no:'X123',shop:profile.shop_name,comment:'按单号补充'};
  assert.equal((await update([ref])).status,200);
  assert.deepEqual(patched().service_history,[{...archived,...ref}]);
  const otherShop={...ref,source_id:'789',shop:'向里造型'};
  assert.equal((await update([otherShop])).status,200);
  assert.equal(patched().service_history.length,2,'same number in another shop is not the same bill');
  for (const conflict of [{source_id:'789'},{id:'789'},{bill_no:'X456'},{amount:99},{shop:'向里造型'},{date:'2024-10-01'}]) {
    const before=calls.length;
    assert.equal((await update([{...rich,...conflict}])).status,409);
    assert.equal(calls.length,before+1,'conflicting source only reads, never writes');
  }
  writeRows=[];
  assert.equal((await update([])).status,409,'concurrent change: reject, never retry without CAS');
  writeRows=[profile];
  existing[0].last_updated=profile.last_updated;
  assert.equal((await update([])).status,200);
  assert.ok(Date.parse(patched().last_updated)>Date.parse(profile.last_updated),'CAS token advances even within one second');
  existing[0].last_updated=patched().last_updated;
  assert.equal((await update([])).status,409,'a previously signed stale payload cannot overwrite a newer write');
  existing=[{shop_name:'其他门店'}];
  const count=calls.filter(c=>c.init.method).length;
  assert.equal((await send({...write,create:false})).status,400);
  assert.equal(calls.filter(c=>c.init.method).length,count,'unknown store master never modified');
  for(const p of [{...profile,shop_name:'其他门店'},{...profile,id:999},{...profile,phone:'13800000001'},{...profile,total_consumption:-1}])assert.equal((await send({...write,profile:p})).status,400);
  assert.equal(calls.filter(c=>c.init.method).length,count);
  const bill={source_id:'123',bill_no:'synthetic',customer_name:'合成',customer_phone:'13800000000',shop_name:'自由手艺人',service_date:today,service_time:'10:30',amount:100.12,staff:['合成'],items:[{name:'剪发'}],service_types:[]};
  const snapshot={operation:'daily_consumption_write',shop:bill.shop_name,date:today,fetched_at:new Date().toISOString(),source_count:1,services:[bill]};
  const initial=calls.length;
  for(const options of [{unsigned:true},{old:true},{domain:'mgj-booking-sync\n'}])assert.equal((await send(snapshot,options)).status,401);
  for(const bad of [{...snapshot,source_count:2},{...snapshot,shop:'其他门店'},{...snapshot,services:[{...bill,service_date:'2020-01-01'}]},{...snapshot,services:[{...bill,shop_name:'向里造型'}]},{...snapshot,source_count:2,services:[bill,bill]},{...snapshot,fetched_at:'2020-01-01'},{...snapshot,services:[{...bill,amount:-1}]},{...snapshot,table:'staff'}])assert.equal((await send(bad)).status,400);
  assert.equal(calls.length,initial,'invalid snapshot cannot reach database');
  let finish;
  const normal=reconcile;
  reconcile=()=>new Promise(resolve=>{finish=resolve;});
  const deadline=setTimeout(()=>{throw Error('background check blocked daily snapshot')},2500);
  const result=await send(snapshot);
  clearTimeout(deadline);
  assert.equal(result.status,200);
  assert.deepEqual(await result.json(),dailyReceipt,'unchanged receipt while consumer is still waiting');
  assert.match(calls[initial].url,/rpc\/write_mgj_daily_consumption$/);
  assert.equal(JSON.parse(calls[initial].init.body).p_shop,'自由手艺人');
  assert.equal(tasks.length,1);
  assert.match(calls.at(-1).url,/rpc\/mgj_reconcile_profile_history$/);
  assert.equal(calls.at(-1).init.method,'POST');
  assert.deepEqual(JSON.parse(calls.at(-1).init.body),{p_shop:bill.shop_name,p_day:today});
  finish(await normal());
  await tasks[0];
  assert.deepEqual(warnings,[]);
  for(const fail of [async()=>{throw Error('sensitive');},async()=>Response.json({error:'sensitive'},{status:503}),async()=>Response.json({})]){
    reconcile=fail;
    assert.deepEqual(await (await send(snapshot)).json(),dailyReceipt);
    await tasks.at(-1);
  }
  assert.deepEqual(warnings,Array(3).fill(['mgj_profile_history_deferred']));
  reconcile=normal;
  const taskCount=tasks.length;
  dailyReceipt={written:0,count:1};
  assert.equal((await send(snapshot)).status,409,'older snapshot cannot overwrite');
  dailyReceipt={written:1,count:0};
  const yesterday=new Date(+new Date(today)-86400000).toISOString().slice(0,10);
  assert.equal((await send({...snapshot,date:yesterday,source_count:0,services:[]})).status,200);
  assert.equal(tasks.length,taskCount,'neither stale nor prior-day write triggers another check');
  assert.equal((await send({...snapshot,source_count:0,services:[]})).status,200,'verified empty day is a valid snapshot');
  assert.equal(tasks.length,taskCount+1,'today retries even on an empty day');
  const history={...snapshot,operation:'daily_consumption_backfill_2026',date:'2026-01-01',source_count:0,services:[]};
  assert.equal((await send(history)).status,200,'explicit approved history uses the same private snapshot RPC');
  assert.equal((await send(history,{unsigned:true})).status,401);
  const beforeInvalidHistory=calls.length;
  for(const date of ['2025-12-31','2026-09-26','2026-09-27','2026-12-31','2027-01-01'])assert.equal((await send({...history,date})).status,400,'history must not expand scope or race today/yesterday');
  assert.equal((await send({...history,shop:'其他门店'})).status,400);
  assert.equal((await send({...history,operation:'daily_consumption_write'})).status,400,'regular live writer keeps its 31-day bound');
  assert.equal(calls.length,beforeInvalidHistory);
  assert.equal((await send({...history,date:'2026-09-25'})).status,200);
  assert.equal(tasks.length,taskCount+1,'historical imports do not launch the automatic repair');
  await Promise.all(tasks);
  ctx.EdgeRuntime.waitUntil=()=>{throw Error('synthetic scheduling failure');};
  assert.deepEqual(await (await send({...snapshot,source_count:0,services:[]})).json(),dailyReceipt);
  assert.deepEqual(warnings,Array(4).fill(['mgj_profile_history_deferred']));
  console.log('Private customer sync: signatures, domain/expiry, table/field/shop/phone scope, no delete, exact write count, conflict and array preservation passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
