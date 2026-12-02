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
const store={id:'synthetic-store',company_id:'synthetic-company',status:'active'};
const mapping={storeId:store.id,companyId:store.company_id,mgjShopId:'1001',verified:true};
const session={auth_account_id:'synthetic-account',operations_role:'finance',auth_store_records:[store]};
const batch={schemaVersion:2,source:'meiguanjia',status:'success',storeId:store.id,companyId:store.company_id,mgjShopId:'1001',readBatchId:'synthetic-batch',
 readStartedAt:'2026-12-03T00:59:00Z',observedAt:'2026-12-03T00:59:15Z',sourceUpdatedAt:null,atomicSnapshot:false,consistency:'before_after_match',consistencyFields:['id','name','num','unit'],declaredTotal:1,beforeCount:1,afterCount:1,
 rows:[{storeId:store.id,mgjShopId:'1001',mgjProductId:'1',name:'合成汉字商品',quantity:'-0.001000',unit:null,safetyStock:'0'}]};
try{
 fs.writeFileSync(path.join(root,'key.pem'),key.privateKey.export({format:'pem',type:'pkcs8'}),{mode:0o600});fs.writeFileSync(path.join(root,'batch.json'),JSON.stringify(batch),{mode:0o600});
 const program="import json,sys;from pathlib import Path;from scripts.mgj_inventory_collect import sign_inventory_batch;print(json.dumps(sign_inventory_batch(json.loads(Path(sys.argv[1]).read_text()),sys.argv[2],sys.argv[3])))";
 const raw=execFileSync(process.env.ZYSYR_HOOK_PYTHON||process.env.PYTHON||'python3',['-B','-c',program,path.join(root,'batch.json'),path.join(root,'key.pem'),keyId],{encoding:'utf8',maxBuffer:1024*1024});
 const envelope=JSON.parse(raw);
 const reader=createVerifiedMgjInventoryReader({keyId,publicKey:key.publicKey.export({format:'jwk'}).x,readEnvelope:async()=>envelope});
 const result=await readMgjInventory({session,store,mapping,reader,now:()=>Date.parse('2026-12-03T01:00:00Z')});
 assert.equal(result.status,'success');assert.equal(result.rows[0].quantity,'-0.001000');assert.equal(result.rows[0].unit,null);assert.equal(result.rows[0].alarmStatus,'negative');
 console.log('Python signer → Node/WebCrypto verifier → scoped server projection passed (synthetic key/account/data; no network).');
}finally{
 for(const file of ['key.pem','batch.json'])if(fs.existsSync(path.join(root,file)))fs.unlinkSync(path.join(root,file));fs.rmdirSync(root);
}
