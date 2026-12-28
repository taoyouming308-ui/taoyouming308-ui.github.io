import {execFileSync,spawn} from 'node:child_process';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const src=fs.readFileSync('scripts/test-zysyr-frontdesk-autofill-db.js','utf8');
const company='02463a53-dfdb-4291-b04d-dd1d85f9d998',free='ea7e281f-a254-4664-bb03-cf1acf48d79d',xiang='8d057980-ff8f-4b2c-9c7f-4dd23a568f35',actor='00000000-0000-4000-8000-000000000009';
const clock="2027-01-02T03:00:00Z";
const q=v=>"'"+String(v).replaceAll("'","''")+"'";
function subst(s){return s.replaceAll('${company}',company).replaceAll('${free}',free).replaceAll('${xiang}',xiang).replaceAll('${actor}',actor);}
const setup1=subst(src.slice(src.indexOf('create role anon;'),src.indexOf(" ${fs.readFileSync('supabase/migrations/20260927173455")));
const setup2=subst(src.slice(src.indexOf('alter table public.zysyr_daily_sheet_cells add column confidence'),src.indexOf("`);\n sql(fs.readFileSync('supabase/migrations/20260930045230")));
const migrations=['20260927173455_zysyr_daily_electronic_source_candidates.sql','20260927210938_mgj_frontdesk_business_detail_snapshots.sql','20260928005448_zysyr_frontdesk_daily_autofill.sql','20260928084952_zysyr_daily_autofill_precise_v2.sql','20260928094856_zysyr_daily_autofill_cash_evidence_v3.sql','20260928141730_zysyr_daily_cash_candidate_v4.sql','20260930034900_zysyr_daily_project_routes_v5.sql','20260930040928_zysyr_daily_bank_card_v6.sql','20260930045230_zysyr_daily_source_protection_v7.sql','20260930104817_zysyr_daily_earned_card_v8.sql','20261001124358_zysyr_daily_project_completeness_v9.sql','20261002020000_zysyr_daily_exact_catalog_v10.sql','20261120030318_zysyr_daily_sheet_fill_blanks.sql'];
const base=JSON.parse(execFileSync(process.env.ZYSYR_HOOK_PYTHON || process.env.PYTHON || 'python3',['-c','import json;from scripts.test_mgj_business_detail import normalized;print(json.dumps(normalized()))'],{encoding:'utf8'}));
const headers=['日期','总额','现金','银联','支付宝','微信支付','大众点评','商场卡','合作券','口碑','抖音','总额','划卡','划赠送金','划分期赠送金','总额','代金券','欠款','免单','红包','优惠券','商城订单','线上积分抵扣','门店积分抵扣'];
function electronic(day,shop){const period=Date.parse(day+'T00:00:00Z'),row=[day,...Array(23).fill('0')];row[1]='45';for(let i=2;i<=10;i++)row[i]=String(i-1);row[11]='60';row[12]='10';row[13]='20';row[14]='30';row[15]='36';for(let i=16;i<=23;i++)row[i]=String(i-15);return{shop_id:shop,business_date:day,query:{parentShopId:1103470,shopId:'1103470',shopIds:[shop],period:period+'_'+period,incomeType:['1'],depcode:'-1'},content:{head:headers,headTop:[{rowspan:'2',text:'日期'},{colspan:'10',text:'现金类'},{colspan:4,text:'划卡类'},{colspan:9,text:'其他非现类'}],data:[row],columns:Array(24).fill(null),config:{title:'门店营业日汇总'}}};}
function payload(shop,day,fee){const bill=structuredClone(base);bill.business_date=day;bill.shop_id=shop;bill.source_posted_amount_cents=10000;bill.items=[{...bill.items[0],source_item_id:'7',item_name:'健康烫发980',amount_cents:10000}];bill.employee_allocations=[{...bill.employee_allocations[0],employee_id:'11',employee_name:'合成发型师',source_item_id:'7',source_role:'设计师',performance_cents:fee,source_project_count:1},{...bill.employee_allocations[0],source_allocation_id:'8',employee_id:'22',employee_name:'合成技师',source_item_id:'7',source_role:'C级技师',performance_cents:9000,source_project_count:2}];bill.payments=bill.payments.map(p=>({...p,amount_cents:p.source_field==='pay'?10000:0,known:true,source_label:({pay:'支付宝',weixin:'微信',dianpin:'大众点评'})[p.source_field]||''}));return{contract_version:'mgj-business-day-v1',shop_id:shop,business_date:day,source_scope:'project_consumption',bills:[bill]};}

const setup3=subst(src.slice(src.indexOf('alter table public.zysyr_daily_sheet_cell_changes\n   add column revision'),src.indexOf("`);\n for(const migration of ['20260920110534")));
const correctionMigrations=['20260920110534_daily_review_explicit_blank.sql','20260924010116_zysyr_daily_expected_revision_gate.sql','20261121065005_daily_draft_source_correction.sql'];
const freeze=s=>s.replace(/\b(now|clock_timestamp)\(\)/gi,"(TIMESTAMPTZ '"+clock+"')");
const scope=s=>s.replaceAll("date '2026-12-31'","date '2027-12-31'").replaceAll("date '2027-01-01'","date '2028-01-01'");
const candidatePath='supabase/migrations/20261228021148_mgj_business_cross_year_2027.sql';
const rollbackPath='scripts/fixtures/mgj-cross-year-rollback-no-2027-data.sql';
const docker=args=>execFileSync('docker',args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:10*1024*1024});
async function withDB(mode,fn){
 const name='zysyr-crossyear-gate-'+process.pid+'-'+mode+'-'+Date.now();
 const psql=['exec','-i',name,'psql','-X','-h','127.0.0.1','-U','postgres','-v','ON_ERROR_STOP=1','-Atq'];
 const sql=input=>execFileSync('docker',psql,{input,encoding:'utf8',stdio:['pipe','pipe','pipe'],maxBuffer:10*1024*1024}).trim();
 const json=input=>JSON.parse(sql(input).split('\n').filter(Boolean).at(-1));
 const parallel=input=>new Promise((resolve,reject)=>{const p=spawn('docker',psql,{stdio:['pipe','pipe','pipe']});let out='',err='';p.stdout.on('data',x=>out+=x);p.stderr.on('data',x=>err+=x);p.on('error',reject);p.on('close',code=>code===0?resolve(JSON.parse(out.trim().split('\n').at(-1))):reject(new Error(err)));p.stdin.end(input)});
 const reject=(s,p)=>assert.throws(()=>sql(s),e=>p.test(String(e.stderr||e)));
 let started=false;
 try{
 docker(['run','--rm','-d','--network','none','--name',name,'--tmpfs','/var/lib/postgresql/data:rw','-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:17']);started=true;
 for(let i=0;i<80;i++){try{sql('select 1');break;}catch(e){if(i===79)throw e;await new Promise(r=>setTimeout(r,250))}}
 assert(JSON.parse(docker(['inspect','--format','{{json .Mounts}}',name])).every(m=>m.Type!=='volume'));
 assert.equal(docker(['inspect','--format','{{.HostConfig.NetworkMode}}',name]).trim(),'none');
 console.log(mode,sql('select version()'));
 const transform=mode==='exact'?s=>s:mode==='baseline-clock'?freeze:s=>freeze(scope(s));
 sql(setup1);
 for(const path of migrations){
   if(path.includes('source_protection_v7'))sql(setup2);
   if(path.includes('fill_blanks'))sql('create table public.zysyr_daily_reports(company_id uuid,store_id uuid,report_date date,status text)');
   sql(transform(fs.readFileSync('supabase/migrations/'+path,'utf8')));
 }
 sql(setup3);
 for(const path of correctionMigrations)sql(transform(fs.readFileSync('supabase/migrations/'+path,'utf8')));
 await fn({sql,json,parallel,reject});
 }finally{if(started)docker(['rm','-f','-v',name]);}
}
const shops=[['自由手艺人','1009951',free],['向里造型','1837032',xiang]];
const days=['2026-12-31','2027-01-01'];
function p(shop,day,fee=10000){const x=payload(shop,day,fee);x.bills[0].items[0].item_code=shop==='1009951'?'316':'324';x.bills[0].items[0].item_name=shop==='1009951'?'烫发980':'健康烫发980';return x;}
const service='set role service_role; ';
const ingest=(name,shop,day,fee=10000)=>service+'select public.mgj_ingest_business_details('+q(name)+','+q(day)+','+q(clock)+','+q(JSON.stringify(p(shop,day,fee)))+'::jsonb);';
const source=(store,shop,day)=>service+'select public.zysyr_ingest_daily_electronic_source('+q(company)+','+q(store)+','+q(day)+",'projects_daily_summary',"+q(clock)+','+q(JSON.stringify(electronic(day,shop)))+'::jsonb);';
function list(sql,name,day){sql('insert into public.mgj_daily_consumption values('+q(name)+','+q(day)+','+q('[{"source_id":"42","amount":100}]')+');')}
function count(sql){return Number(sql('select count(*) from public.zysyr_daily_sheet_drafts'))}
await withDB('exact',async({sql,reject})=>{
 sql(fs.readFileSync(candidatePath,'utf8'));
 assert.equal(sql("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','zysyr_daily_electronic_private') and p.prosrc like '%2027-12-31%'"),'7');
 reject(fs.readFileSync(candidatePath,'utf8'),/CROSS_YEAR_GUARD_CHANGED/);
 const id=sql("insert into public.zysyr_daily_sheet_drafts(company_id,store_id,report_date,ocr_provider,ocr_model,edit_revision,created_by_user_id,updated_by_user_id) values("+[company,xiang,'2027-01-01','synthetic','synthetic'].map(q).join(',')+",0,"+q(actor)+","+q(actor)+") returning id;");
 reject(fs.readFileSync(rollbackPath,'utf8'),/ROLLBACK_REFUSED_2027_DATA_EXISTS/);
 assert.equal(sql("select count(*) from public.zysyr_daily_sheet_drafts where id="+q(id)), '1');
 sql("delete from public.zysyr_daily_sheet_drafts where id="+q(id)); // synthetic data only
 sql(fs.readFileSync(rollbackPath,'utf8'));
 assert.equal(sql("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','zysyr_daily_electronic_private') and p.prosrc like '%2026-12-31%'"),'7');
 console.log('exact production-derived candidate and reverse guard accepted; repeat rejected, preserved future row and restored unchanged guards');
});
await withDB('baseline-clock',async({sql,json,reject})=>{
 for(const [name,shop,store] of shops){
  list(sql,name,days[0]);assert(json(ingest(name,shop,days[0])).accepted);assert(json(source(store,shop,days[0])).inserted);
  list(sql,name,days[1]);reject(ingest(name,shop,days[1]),/BUSINESS_INVALID_SCOPE/);reject(source(store,shop,days[1]),/DAILY_ELECTRONIC_DATE_INVALID/);
 }
 assert.equal(count(sql),2);console.log('same fixed clock, old range blocks Jan1 for both shops');
});
await withDB('candidate-clock',async({sql,json,parallel,reject})=>{
 for(const [name,shop,store] of shops)for(const day of days)list(sql,name,day);
 const jobs=shops.flatMap(([name,shop,store])=>days.map(day=>[name,shop,store,day]));
 for(const [name,shop,store,day] of jobs){
  const a=await Promise.all([parallel(ingest(name,shop,day)),parallel(ingest(name,shop,day))]);
  assert(a.every(x=>x.accepted));assert.equal(a[0].snapshot_id,a[1].snapshot_id);assert.equal(a.filter(x=>x.deduplicated===true).length,1);
  const e=await Promise.all([parallel(source(store,shop,day)),parallel(source(store,shop,day))]);
  assert.equal(e[0].snapshot_id,e[1].snapshot_id);
  const rd=json(service+'select public.mgj_read_business_details('+q(name)+','+q(day)+');');assert(rd.available);assert.equal(rd.shop,name);assert.equal(rd.date,day);assert.equal(rd.bills[0].shop_id,shop);assert.equal(rd.source_list_changed,false);
  console.log(name,day,'concurrent detail/electronic pair same snapshot',a[0].snapshot_id);
 }
 assert.equal(count(sql),4);assert.equal(sql('select count(*) from public.mgj_business_detail_heads'),'4');assert.equal(sql('select count(*) from public.mgj_business_detail_snapshots'),'4');
 assert.equal(sql('select count(*) from public.zysyr_daily_electronic_heads'),'4');assert.equal(sql('select count(*) from public.zysyr_daily_electronic_snapshots'),'4');
 const grouped=json("select jsonb_agg(to_jsonb(x)) from (select store_id,report_date,status,(select count(*) from public.zysyr_daily_sheet_cells c where c.draft_id=d.id) cells from public.zysyr_daily_sheet_drafts d order by 1,2)x");
 assert(grouped.every(x=>x.status==='draft'&&x.cells>0));console.log('four distinct same-store/day drafts',JSON.stringify(grouped));
 for(const [name,shop,store] of shops){
  const es=json(service+'select public.zysyr_read_daily_electronic_source('+[company,store,...days,'projects_daily_summary'].map(q).join(',')+',null);');
  assert.deepEqual(es.items.map(x=>x.business_date),days);assert.equal(es.formal_ledger_amount_changed,false);
 }
 reject(ingest('自由手艺人','1009951','2027-01-03'),/BUSINESS_INVALID_SCOPE/);
 reject(source(free,'1009951','2027-01-03'),/DAILY_ELECTRONIC_DATE_INVALID/);
 reject(ingest('自由手艺人','1009951','2026-12-29'),/BUSINESS_LIST_MISSING/);
 assert.equal(json(service+"select public.mgj_autofill_daily_sheet('自由手艺人','2026-12-29');").status,'source_unavailable_or_changed');assert.equal(count(sql),4);
 sql('insert into public.test_locks values('+q(free)+','+q(days[1])+');');assert.equal(json(service+"select public.mgj_autofill_daily_sheet('自由手艺人','2027-01-01');").status,'period_locked');sql('delete from public.test_locks;');
 // A stale correction race on the already-existing Xiangli Jan1 draft with manual value.
 const d=json("select to_jsonb(d) from public.zysyr_daily_sheet_drafts d where store_id="+q(xiang)+" and report_date='2027-01-01'");
 const cell=json("select to_jsonb(c) from public.zysyr_daily_sheet_cells c where draft_id="+q(d.id)+" and section_code='stylist' and column_code='perm' and cell_role='staff_value' limit 1");
 assert(cell.id);
 sql("update public.zysyr_daily_sheet_cells set manual_override=true,corrected_numeric=90 where id="+q(cell.id));
 const before=json("select jsonb_agg(to_jsonb(c) order by id) from public.zysyr_daily_sheet_cells c where draft_id="+q(d.id));
 const correction=(token=null,ids=null)=>service+'select public.zysyr_correct_daily_draft_from_source('+[company,xiang,actor,d.id,days[1]].map(q).join(',')+','+d.edit_revision+','+(token===null?'null':q(token))+','+(ids===null?'null':'array['+ids.map(q).join(',')+']::uuid[]')+');';
 const preview=json(correction());assert.equal(preview.status,'preview');assert(preview.items.some(x=>x.cell_id===cell.id&&x.suggested_value===100));
 const races=await Promise.all([parallel(correction(preview.source_token,[cell.id])),parallel(correction(preview.source_token,[cell.id]))]);assert.equal(races.filter(x=>x.status==='saved').length,1);assert.equal(races.filter(x=>x.status==='draft_changed').length,1);
 const after=json("select jsonb_agg(to_jsonb(c) order by id) from public.zysyr_daily_sheet_cells c where draft_id="+q(d.id));assert.deepEqual(after.filter(x=>x.id!==cell.id),before.filter(x=>x.id!==cell.id));assert.equal(after.find(x=>x.id===cell.id).corrected_numeric,100);
 assert.equal(sql("select count(*) from public.zysyr_daily_sheet_cell_changes where draft_id="+q(d.id)+" and cell_id="+q(cell.id)), '1');
 sql("update public.zysyr_daily_sheet_drafts set status='confirmed' where id="+q(d.id));assert.equal(json(service+"select public.mgj_autofill_daily_sheet('向里造型','2027-01-01');").status,'confirmed_preserved');
 assert.equal(sql('select amount from public.legacy_income'),'2126');assert.equal(count(sql),4);
 console.log('candidate cross-year real PG multi-connection: duplicate work one snapshot, 4 distinct drafts, correct scope, future/missing/locked/confirmed protection, correction one winner, selected cell only, old ledger unchanged.');
});
