// Cross-language source signature compatibility; synthetic private temp files only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {generateKeyPairSync} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createVerifiedMgjInventoryReader} from '../supabase/functions/_shared/mgj-inventory-envelope.mjs';
import {readMgjInventory} from '../supabase/functions/_shared/mgj-inventory-read.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'mgj-inventory-signature-'));
const key=generateKeyPairSync('ed25519'),keyId='synthetic-interoperability';
// Fixed reviewed routing IDs, entirely synthetic inventory/account/key and no network.
const store={id:'ea7e281f-a254-4664-bb03-cf1acf48d79d',company_id:'02463a53-dfdb-4291-b04d-dd1d85f9d998',status:'active'};
const mapping={storeId:store.id,companyId:store.company_id,mgjShopId:'1009951',verified:true};
const session={auth_account_id:'synthetic-account',operations_role:'finance',auth_store_records:[store]};
const batch={schemaVersion:2,source:'meiguanjia',status:'success',storeId:store.id,companyId:store.company_id,mgjShopId:mapping.mgjShopId,readBatchId:'synthetic-batch',
 readStartedAt:'2026-12-03T00:59:00Z',observedAt:'2026-12-03T00:59:15Z',sourceUpdatedAt:null,atomicSnapshot:false,consistency:'before_after_match',consistencyFields:['id','name','num','unit'],declaredTotal:1,beforeCount:1,afterCount:1,
 rows:[{storeId:store.id,mgjShopId:mapping.mgjShopId,mgjProductId:'1',name:'合成汉字商品',quantity:'-0.001000',unit:null,safetyStock:'0'}]};
try{
 fs.writeFileSync(path.join(root,'key.pem'),key.privateKey.export({format:'pem',type:'pkcs8'}),{mode:0o600});fs.writeFileSync(path.join(root,'batch.json'),JSON.stringify(batch),{mode:0o600});
 const publicKey=key.publicKey.export({format:'jwk'}).x;
 const program=`import json,sys
from pathlib import Path
from scripts.mgj_inventory_collect import sign_inventory_batch
from scripts.mgj_inventory_outbox import stage_inventory
b=json.loads(Path(sys.argv[1]).read_text());e=sign_inventory_batch(b,sys.argv[2],sys.argv[3])
receipt=stage_inventory(json.dumps(e).encode(),{'keyId':sys.argv[3],'publicKey':sys.argv[4]},'ziyou',Path(sys.argv[5]),now=1796259600)
print(json.dumps({'receipt':receipt,'envelope':json.loads((Path(sys.argv[5])/b['companyId']/b['storeId']/'inventory-read-v2/current.json').read_text())}))`;
 const stage=data=>{
  fs.writeFileSync(path.join(root,'batch.json'),JSON.stringify(data));
  return JSON.parse(execFileSync(process.env.ZYSYR_HOOK_PYTHON||process.env.PYTHON||'python3',['-B','-c',program,path.join(root,'batch.json'),path.join(root,'key.pem'),keyId,publicKey,path.join(root,'outbox')],{encoding:'utf8',maxBuffer:1024*1024}));
 };
 const project=async(envelope,clock='2026-12-03T01:00:00Z')=>readMgjInventory({session,store,mapping,reader:createVerifiedMgjInventoryReader({keyId,publicKey,readEnvelope:async()=>envelope}),now:()=>Date.parse(clock)});
 const {envelope,receipt}=stage(batch);assert.equal(receipt.cloudDelivered,false);assert.equal(receipt.result,'staged');
 const result=await project(envelope);
 assert.equal(result.status,'success');assert.equal(result.rows[0].quantity,'-0.001000');assert.equal(result.rows[0].unit,null);assert.equal(result.rows[0].alarmStatus,'negative');
 const failed=state=>({schemaVersion:2,source:'meiguanjia',status:state,reason:'source_busy',storeId:store.id,companyId:store.company_id,mgjShopId:mapping.mgjShopId,
  readBatchId:'synthetic-'+state,readStartedAt:state==='deferred'?'2026-12-03T00:59:20Z':'2026-12-03T00:59:40Z',observedAt:state==='deferred'?'2026-12-03T00:59:30Z':'2026-12-03T00:59:50Z',sourceUpdatedAt:null,atomicSnapshot:false,rows:[]});
 for(const state of ['deferred','failed']){
  const staged=stage(failed(state));const unavailable=await project(staged.envelope);assert.equal(unavailable.status,state);assert.deepEqual(unavailable.rows,[]);
  const expired=await project(staged.envelope,'2026-12-03T01:05:00Z');assert.equal(expired.status,'stale');assert.deepEqual(expired.rows,[]);
 }
 console.log('Python signer → private atomic outbox → Node/WebCrypto verifier → scoped projection passed: success/deferred/failed/expiry (synthetic key/account/data; no network/cloud delivery).');
}finally{
 fs.rmSync(root,{recursive:true,force:true}); // Only this test's mkdtemp directory.
}
