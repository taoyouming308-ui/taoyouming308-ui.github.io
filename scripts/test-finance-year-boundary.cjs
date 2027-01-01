// Run the real source gates with a fixed Beijing clock, no credentials and no network.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const {stripTypeScriptTypes} = require('node:module');
const source = slug => fs.readFileSync('supabase/functions/'+slug+'/index.ts','utf8');
class Clock extends Date { static now(){ return Date.parse('2026-12-31T16:01:00Z'); } }
const context = {Date:Clock, AbortSignal, Deno:{env:{get:()=>''},serve:()=>{}}};
function gate(slug){
  return vm.runInNewContext(stripTypeScriptTypes(source(slug))+'\nvalidate', {...context});
}
const details = gate('mgj-business-detail-sync'), summary = gate('mgj-daily-report-sync');
const service = source('operations-api'), shop = '向里造型', sid='1837032';
const store = {name:shop,company_id:'02463a53-dfdb-4291-b04d-dd1d85f9d998',id:'8d057980-ff8f-4b2c-9c7f-4dd23a568f35'};
const calls = [];
const finance = vm.createContext({...context, requireFinanceCapability:s=>assert.equal(s.role,'finance'),
  selectedStoreInfo:async()=>store,cleanText:(v,n)=>String(v??'').trim().slice(0,n),uuidValue:()=>null,
  projectBusinessDay:v=>v,rest:async (path,opt)=>{
    const args = JSON.parse(opt.body); calls.push(path);
    return {ok:true,json:async()=>({shop,date:args.p_day,items:[],stage:'source_only',formal_ledger_amount_changed:false})};
  }});
for(const name of ['dailyElectronicSources','dailyBusinessDetails']){
  const start=service.indexOf('async function '+name+'(');
  assert.ok(start>0);
  vm.runInContext(stripTypeScriptTypes(service.slice(start, service.indexOf('\n}',start)+2)),finance);
}
function checks(date) {
  const stamp=Date.parse(date), common={shop,date,fetched_at:new Date(Clock.now()).toISOString()};
  const session={role:'finance'};
  return [
    ()=>details({...common,operation:'business_details_append',source:{contract_version:'mgj-business-day-v1',
      shop_id:sid,business_date:date,source_scope:'project_consumption',bills:[]}}).p_day,
    ()=>summary({...common,operation:'source_append',source_scope:'projects_daily_summary',source:{shop_id:sid,business_date:date,
      query:{parentShopId:'1103470',shopId:sid,shopIds:[sid],period:stamp+'_'+stamp,depcode:'-1',incomeType:['1']},
      content:{head:[],headTop:[],data:[[date,...Array(23).fill('')]],columns:[],config:{}}}}).p_business_date,
    async()=> (await finance.dailyElectronicSources({start_date:date,end_date:date},session)).end_date,
    async()=> (await finance.dailyBusinessDetails({date},session)).date,
  ];
}
(async()=>{
  for(const date of ['2026-12-31','2027-01-01']){
    const results=await Promise.allSettled(checks(date).map(async f=>f()));
    assert.deepEqual(results.map(r=>r.value||r.reason.message),Array(4).fill(date));
  }
  const range = d=>finance.dailyElectronicSources({start_date:d,end_date:'2027-01-01'},{role:'finance'});
  assert.equal((await range('2026-12-02')).automatic_posting_enabled,false);
  await assert.rejects(range('2026-12-01'));
  const before=calls.length;
  for(const day of ['2025-12-31','2026-02-29','2027-01-02','2027-01-01extra','2028-01-01']){
    for(const f of checks(day))await assert.rejects(async()=>f(),undefined,day);
  }
  assert.equal(calls.length,before);
  console.log('Beijing rollover: 2 validated writers + 2 read paths, scope and 31-day window OK');
})().catch(e=>{console.error(e);process.exitCode=1;});
