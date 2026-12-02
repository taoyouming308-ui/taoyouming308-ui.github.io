// Private read-only source channel tests. Synthetic keys, sessions and storage only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {configuredMgjInventorySource} from '../supabase/functions/_shared/mgj-inventory-storage.mjs';
import {readMgjInventory} from '../supabase/functions/_shared/mgj-inventory-read.mjs';
const key=generateKeyPairSync('ed25519'),keyId='synthetic-only';
const store={id:'ea7e281f-a254-4664-bb03-cf1acf48d79d',company_id:'02463a53-dfdb-4291-b04d-dd1d85f9d998',name:'自由手艺人',status:'active'};
const session={auth_account_id:'synthetic-user',operations_role:'finance',auth_store_records:[store]};
const now=()=>Date.parse('2026-12-03T01:00:00Z');
const batch={schemaVersion:2,source:'meiguanjia',status:'success',storeId:store.id,companyId:store.company_id,mgjShopId:'1009951',readBatchId:'synthetic-batch',
 readStartedAt:'2026-12-03T00:59:00Z',observedAt:'2026-12-03T00:59:15Z',sourceUpdatedAt:null,atomicSnapshot:false,consistency:'before_after_match',consistencyFields:['id','name','num','unit'],declaredTotal:1,beforeCount:1,afterCount:1,
 rows:[{storeId:store.id,mgjShopId:'1009951',mgjProductId:'1',name:'合成商品',unit:null,quantity:'0',safetyStock:'0',inprice:'private-cost'}]};
const envelope=data=>{const raw=Buffer.from(JSON.stringify(data));return{version:2,keyId,payload:raw.toString('base64url'),signature:sign(null,Buffer.concat([Buffer.from('mgj-inventory-read-v2\n'+keyId+'\n'),raw]),key.privateKey).toString('base64url')};};
const config={store,supabaseUrl:'https://pdssrmpeiuwvxzsgschm.supabase.co',serviceKey:'synthetic-service-key',publicKey:key.publicKey.export({format:'jwk'}).x,keyId};
const context={storeId:store.id,companyId:store.company_id,mgjShopId:'1009951',signal:new AbortController().signal};
test('unprovisioned trust root is pending without storage or source requests',()=>{
 let calls=0;assert.equal(configuredMgjInventorySource({...config,publicKey:'',fetchImpl:()=>{calls++;}}),null);assert.equal(calls,0);
});
test('server-owned exact company/store path and origin; only private GET, no upload',async()=>{
 const calls=[];const source=configuredMgjInventorySource({...config,fetchImpl:async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify(envelope(batch)));}});
 const r=await readMgjInventory({session,store,reader:source.reader,mapping:source.mapping,now});
 assert.equal(r.status,'success');assert.equal(r.rows[0].unit,null);assert.equal(r.rows[0].quantity,'0');assert(!JSON.stringify(r).includes('private-cost'));
 assert.equal(calls.length,1);assert.equal(calls[0].options.method,'GET');assert.equal(calls[0].options.redirect,'error');assert.equal(calls[0].options.cache,'no-store');
 assert.equal(calls[0].url,'https://pdssrmpeiuwvxzsgschm.supabase.co/storage/v1/object/zysyr-reports/'+store.company_id+'/'+store.id+'/inventory-read-v2/current.json');
});
test('untrusted destinations and stores rejected before any fetch; no key exfiltration',async()=>{
 let calls=0;const fetchImpl=async()=>{calls++;throw Error('unexpected');};
 for(const supabaseUrl of ['http://pdssrmpeiuwvxzsgschm.supabase.co','https://evil.invalid','https://pdssrmpeiuwvxzsgschm.supabase.co/other','https://user@pdssrmpeiuwvxzsgschm.supabase.co'])assert.throws(()=>configuredMgjInventorySource({...config,supabaseUrl,fetchImpl}));
 assert.throws(()=>configuredMgjInventorySource({...config,store:{...store,company_id:'other'},fetchImpl}));
 const source=configuredMgjInventorySource({...config,fetchImpl});await assert.rejects(source.reader({...context,storeId:'other'}));assert.equal(calls,0);
});
test('bad signature, unavailable object and expired signed replay return no quantities',async()=>{
 for(const response of [()=>new Response('{}',{status:404}),()=>new Response(JSON.stringify({...envelope(batch),signature:'A'.repeat(86)}))]){
  const source=configuredMgjInventorySource({...config,fetchImpl:async()=>response()});const r=await readMgjInventory({session,store,...source,now});assert.equal(r.status,'failed');assert.deepEqual(r.rows,[]);
 }
 const source=configuredMgjInventorySource({...config,fetchImpl:async()=>new Response(JSON.stringify(envelope(batch)))});
 const r=await readMgjInventory({session,store,...source,now:()=>Date.parse('2026-12-04T01:00:00Z')});assert.equal(r.status,'stale');assert.deepEqual(r.rows,[]);
});
test('oversized body is canceled; a stalled body is aborted on hard read deadline',async()=>{
 let canceled=false;
 const stream=()=>new ReadableStream({start(c){c.enqueue(new Uint8Array(3*1024*1024+1));},cancel(){canceled=true;}});
 let source=configuredMgjInventorySource({...config,fetchImpl:async()=>new Response(stream())});
 let r=await readMgjInventory({session,store,...source,now});assert.equal(r.status,'failed');assert(canceled);
 canceled=false;
 source=configuredMgjInventorySource({...config,fetchImpl:async()=>new Response(new ReadableStream({cancel(){canceled=true;}}))});
 r=await readMgjInventory({session,store,...source,now,timeoutMs:5});assert.equal(r.status,'failed');assert(canceled);assert.deepEqual(r.rows,[]);
});
