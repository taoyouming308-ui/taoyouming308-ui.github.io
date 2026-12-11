// Synthetic server/source boundary tests. No live actors, network or records.
import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {readMgjInventory,assertInventoryReadAccess,projectMgjReadBatch} from '../supabase/functions/_shared/mgj-inventory-read.mjs';
import {createVerifiedMgjInventoryReader} from '../supabase/functions/_shared/mgj-inventory-envelope.mjs';
const store={id:'store-a',company_id:'company-a',name:'测试门店',status:'active'};
const session={auth_account_id:'account-a',operations_role:'finance',auth_store_records:[store]};
const mapping={storeId:store.id,companyId:store.company_id,mgjShopId:'1001',verified:true};
const now=()=>Date.parse('2026-12-03T01:00:00Z');
const row=(id='1',quantity='0')=>({storeId:store.id,mgjShopId:mapping.mgjShopId,mgjProductId:id,name:'合成商品',unit:'原单位',quantity,safetyStock:'0',cost:'private',cookies:'private'});
const batch=(rows=[row()],extra={})=>({schemaVersion:2,source:'meiguanjia',status:'success',storeId:store.id,companyId:store.company_id,mgjShopId:mapping.mgjShopId,readBatchId:'batch-a',
 readStartedAt:'2026-12-03T00:59:00Z',observedAt:'2026-12-03T00:59:30Z',sourceUpdatedAt:null,atomicSnapshot:false,consistency:'before_after_match',consistencyFields:['id','name','num','unit'],declaredTotal:rows.length,beforeCount:rows.length,afterCount:rows.length,rows,...extra});
const read=(reader,extra={})=>readMgjInventory({session,store,mapping,reader,now,...extra});

test('verified account and active same-company store authorization precede source reads',async()=>{
 let calls=0;
 for(const bad of [{...session,auth_account_id:''},{...session,operations_role:'employee'},{...session,staff_report_readonly:true},{...session,auth_store_records:[]},{...session,auth_store_records:[{...store,company_id:'other'}]},{...session,auth_store_records:[{...store,status:'inactive'}]}])await assert.rejects(read(async()=>{calls++;return batch();},{session:bad}),/无权|未授权/);
 assert.equal(calls,0);for(const role of ['finance','shareholder','store_manager'])assert.doesNotThrow(()=>assertInventoryReadAccess({...session,operations_role:role},store));
});
test('unconfigured source or unverified company/store mapping stays pending',async()=>{
 let calls=0;const reader=async()=>{calls++;return batch();};
 for(const extra of [{mapping:null},{mapping:{...mapping,verified:false}},{mapping:{...mapping,companyId:'other'}},{mapping:{...mapping,storeId:'other'}},{reader:null}]){const r=await read(reader,extra);assert.equal(r.status,'pending');assert.deepEqual(r.rows,[]);}assert.equal(calls,0);
});
test('source exact decimals, unknown unit/quantity, genuine zero and negative inventory survive without costs',async()=>{
 const r=await read(async()=>batch([row('1','0'),{...row('2',null),unit:null},row('3','-0.0001'),{...row('4','9007199254740993.0001'),safetyStock:'9007199254740993.0000'}]));
 assert.equal(r.status,'success');assert.deepEqual(r.rows.map(x=>x.quantity),['0',null,'-0.0001','9007199254740993.0001']);assert.equal(r.rows[1].unit,null);
 assert.deepEqual(r.rows.map(x=>x.lowStock),[false,null,false,false]);assert.deepEqual(r.rows.map(x=>x.negativeStock),[false,null,true,false]);
 assert.deepEqual(r.rows.map(x=>x.alarmStatus),['disabled','unknown','negative','normal']);assert(!JSON.stringify(r).includes('private'));
});
test('source alarm uses strict less-than and positive threshold; negative inventory is independent',async()=>{
 const rows=[{...row('1','3'),safetyStock:'3'},{...row('2','2.999999'),safetyStock:'3'},row('3','0'),row('4','-1'),{...row('5','0'),safetyStock:null}];
 const r=await read(async()=>batch(rows));assert.deepEqual(r.rows.map(x=>x.lowStock),[false,true,false,false,null]);assert.equal(r.rows[3].alarmStatus,'negative');
});
test('1205 rows require one complete reconciled batch, never a claimed partial page',async()=>{
 const rows=Array.from({length:1205},(_,i)=>row(String(i+1)));const r=await read(async()=>batch(rows));assert.equal(r.total,1205);assert.equal(r.complete,true);
 for(const extra of [{declaredTotal:1206},{beforeCount:1204},{afterCount:1204},{consistency:'unchecked'},{atomicSnapshot:true}]){const bad=await read(async()=>batch(rows,extra));assert.equal(bad.status,'failed');assert.deepEqual(bad.rows,[]);}
});
test('duplicate IDs, cross-store/companies, malformed values and fabricated source time fail closed',async()=>{
 for(const b of [batch([row(),row()]),batch([{...row(),storeId:'other'}]),batch([{...row(),mgjShopId:'2002'}]),batch([{...row(),quantity:''}]),batch([{...row(),quantity:0}]),batch([{...row(),unit:''}]),batch([{...row(),safetyStock:undefined}]),batch([row()],{companyId:'other'}),batch([row()],{sourceUpdatedAt:'2026-12-03T00:59:00Z'})]){const r=await read(async()=>b);assert.equal(r.status,'failed');assert.deepEqual(r.rows,[]);}
});
test('observation interval stays distinct from unknown source update time and fixed TTL uses oldest read',async()=>{
 const r=await read(async()=>batch());assert.equal(r.sourceUpdatedAt,null);assert.equal(r.atomicSnapshot,false);assert.equal(r.readBatchId,'batch-a');assert.equal(r.validUntil,'2026-12-03T01:04:00.000Z');assert(!('snapshotId' in r));
 const stale=await read(async()=>batch(),{now:()=>Date.parse('2026-12-03T01:04:00Z')});assert.equal(stale.status,'stale');assert.deepEqual(stale.rows,[]);
 for(const extra of [{observedAt:'2026-12-03T01:00:01Z'},{observedAt:'2026-12-03T00:58:00Z'},{readStartedAt:'2026-12-03T00:56:00Z'},{readStartedAt:'2026-02-30T00:59:00Z'}])assert.equal((await read(async()=>batch([row()],extra))).status,'failed');
});
test('source lock deferral, failure and hard timeout clear all quantities',async()=>{
 const state=batch([],{status:'deferred',reason:'source_busy'});
 const deferred=await read(async()=>state);assert.equal(deferred.status,'deferred');assert.deepEqual(deferred.rows,[]);
 for(const extra of [{rows:[row()]},{companyId:'other'},{readStartedAt:null},{reason:'private details'}])assert.equal((await read(async()=>({...state,...extra}))).status,'failed');
 const old=await read(async()=>state,{now:()=>Date.parse('2026-12-03T01:05:00Z')});assert.equal(old.status,'stale');assert.deepEqual(old.rows,[]);
 const failed=await read(async()=>{throw Error('private failure');});assert.equal(failed.status,'failed');assert(!JSON.stringify(failed).includes('private'));
 let signal;const timed=await read(async input=>{signal=input.signal;return new Promise(()=>{});},{timeoutMs:5});assert.equal(timed.status,'failed');assert(signal.aborted);
});
test('explicit complete empty source is different from unavailable',async()=>{const r=await read(async()=>batch([]));assert.equal(r.status,'success');assert.equal(r.total,0);});
const key=generateKeyPairSync('ed25519'),other=generateKeyPairSync('ed25519');const keyId='synthetic-source';
const envelope=(data,privateKey=key.privateKey,domain='mgj-inventory-read-v2\n')=>{const body=Buffer.from(JSON.stringify(data));return{version:2,keyId,payload:body.toString('base64url'),signature:sign(null,Buffer.concat([Buffer.from(domain+keyId+'\n'),body]),privateKey).toString('base64url')};};
const readerFor=e=>createVerifiedMgjInventoryReader({readEnvelope:async()=>e,keyId,publicKey:key.publicKey.export({format:'jwk'}).x});
test('source signature verified against server-pinned public key before accepting quantities',async()=>{const r=await read(readerFor(envelope(batch())));assert.equal(r.status,'success');});
test('tampering, wrong signing key/domain, substituted key ID and excessive body all rejected',async()=>{
 const good=envelope(batch());
 for(const e of [{...good,payload:Buffer.from(JSON.stringify(batch([row('1','999')]))).toString('base64url')},envelope(batch(),other.privateKey),envelope(batch(),key.privateKey,'mgj-customer-sync\n'),{...good,keyId:'client-key'},{...good,payload:'A'.repeat(3*1024*1024)}]){const r=await read(readerFor(e));assert.equal(r.status,'failed');assert.deepEqual(r.rows,[]);}
});
test('correctly signed cross-store data or expired replay never passes server projection',async()=>{
 assert.equal((await read(readerFor(envelope(batch([row()],{mgjShopId:'2002'}))))).status,'failed');
 const old=await read(readerFor(envelope(batch())),{now:()=>Date.parse('2026-12-04T01:00:00Z')});assert.equal(old.status,'stale');assert.deepEqual(old.rows,[]);
});
