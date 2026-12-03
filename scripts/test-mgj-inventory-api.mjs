// Exercise the actual HTTP dispatcher; synthetic sessions only, no production fetch.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {generateKeyPairSync,sign} from 'node:crypto';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {readMgjInventory,assertInventoryReadAccess,unavailableInventory} from '../supabase/functions/_shared/mgj-inventory-read.mjs';
import {configuredMgjInventorySource} from '../supabase/functions/_shared/mgj-inventory-relay.mjs';
const store={id:'ea7e281f-a254-4664-bb03-cf1acf48d79d',company_id:'02463a53-dfdb-4291-b04d-dd1d85f9d998',name:'合成门店',status:'active'};
let session={auth_account_id:'actor-a',operations_role:'finance',auth_stores:[store.name],auth_store_records:[store],auth_scope_type:'company'};
let sessionReads=0,network=0;
const settings={SUPABASE_URL:'https://pdssrmpeiuwvxzsgschm.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'synthetic-only'};
const scope=vm.createContext({Error,console,Request,Response,TextEncoder,readMgjInventory,assertInventoryReadAccess,unavailableInventory,configuredMgjInventorySource,
  Deno:{env:{get:key=>settings[key]||''},serve:fn=>scope.handler=fn},
  fetch:async()=>{network++;throw Error('unexpected network');}});
vm.runInContext(stripTypeScriptTypes(fs.readFileSync('supabase/functions/operations-api/index.ts','utf8').replace(/^import .*;\n/gm,'')),scope);
scope.requireSession=async()=>{sessionReads++;if(!session)throw Error('请重新登录');return session;};
const post=async(extra={})=>scope.handler(new Request('https://synthetic.invalid',{method:'POST',body:JSON.stringify({operation:'mgj_inventory_read',store:store.name,...extra})}));
let res=await post({mode:'real',reader:'spoof',mapping:{verified:true},source:'meiguanjia',rows:[{quantity:'999'}]});
assert.equal(res.status,200);const body=await res.json();assert.equal(body.status,'pending');assert.equal(body.storeId,store.id);assert.deepEqual(body.rows,[]);assert.equal(body.complete,false);
assert.equal(network,0);assert.equal(sessionReads,1);
const authorized=session;
for(const bad of [null,{...authorized,auth_account_id:''},{...authorized,operations_role:'cashier'},{...authorized,staff_report_readonly:true}]){
  session=bad;assert.equal((await post()).status,403);
}
session={...authorized,operations_role:'employee'};assert.equal((await post()).status,400);
session=authorized;assert.equal((await post({store:'未授权门店'})).status,400);
assert.equal(network,0);
// Configure only server-owned trust settings and a synthetic private relay state.
const keys=generateKeyPairSync('ed25519');settings.MGJ_INVENTORY_SOURCE_PUBLIC_KEY=keys.publicKey.export({format:'jwk'}).x;settings.MGJ_INVENTORY_SOURCE_KEY_ID='synthetic-only';
const keyId='synthetic-only',raw=Buffer.from(JSON.stringify({schemaVersion:2,source:'meiguanjia',status:'success',storeId:store.id,companyId:store.company_id,mgjShopId:'1009951',readBatchId:'test',readStartedAt:new Date(Date.now()-1000).toISOString(),observedAt:new Date(Date.now()-500).toISOString(),sourceUpdatedAt:null,atomicSnapshot:false,consistency:'before_after_match',consistencyFields:['id','name','num','unit'],declaredTotal:1,beforeCount:1,afterCount:1,rows:[{storeId:store.id,mgjShopId:'1009951',mgjProductId:'1',name:'合成商品',quantity:'0',unit:null,safetyStock:'0',inprice:'private'}]}));
const signState=data=>{const bytes=Buffer.from(JSON.stringify(data));return {version:2,keyId,payload:bytes.toString('base64url'),signature:sign(null,Buffer.concat([Buffer.from('mgj-inventory-read-v2\n'+keyId+'\n'),bytes]),keys.privateKey).toString('base64url')};};
let signed=signState(JSON.parse(raw));
let storageReads=0;
scope.configuredMgjInventorySource=config=>configuredMgjInventorySource({...config,fetchImpl:async(url,options)=>{storageReads++;assert.equal(options.method,'POST');assert(url.endsWith('/rpc/mgj_inventory_latest_v2'));return new Response(JSON.stringify(signed));}});
session=authorized;res=await post({mode:'real',object_path:'another/store',publicKey:'spoof',mgjShopId:'1837032'});assert.equal(res.status,200);
const accepted=await res.json();assert.equal(accepted.status,'success');assert.equal(accepted.rows[0].quantity,'0');assert.equal(accepted.rows[0].unit,null);assert(!JSON.stringify(accepted).includes('private'));assert.equal(storageReads,1);
session={...authorized,auth_account_id:''};assert.equal((await post()).status,403);assert.equal(storageReads,1,'denied actor must not reach private relay');
assert.equal(network,0);
session=authorized;settings.MGJ_INVENTORY_SOURCE_PUBLIC_KEY='malformed';
res=await post();assert.equal(res.status,200);const badConfig=await res.json();assert.equal(badConfig.status,'failed');assert.deepEqual(badConfig.rows,[]);assert(!JSON.stringify(badConfig).includes('malformed'));assert.equal(storageReads,1);
settings.MGJ_INVENTORY_SOURCE_PUBLIC_KEY=keys.publicKey.export({format:'jwk'}).x;
const failure={schemaVersion:2,source:'meiguanjia',status:'deferred',reason:'source_busy',storeId:store.id,companyId:store.company_id,mgjShopId:'1009951',readBatchId:'synthetic-deferred',
 readStartedAt:new Date(Date.now()-1000).toISOString(),observedAt:new Date(Date.now()-500).toISOString(),sourceUpdatedAt:null,atomicSnapshot:false,rows:[]};
for(const [data,want] of [[failure,'deferred'],[{...failure,status:'failed'},'failed'],[{...failure,readStartedAt:new Date(Date.now()-301000).toISOString(),observedAt:new Date(Date.now()-300500).toISOString()},'stale'],[{...failure,rows:[{quantity:'999'}]},'failed'],[{...failure,readStartedAt:null},'failed']]){
 signed=signState(data);res=await post();assert.equal(res.status,200);const result=await res.json();assert.equal(result.status,want);assert.deepEqual(result.rows,[]);assert(!JSON.stringify(result).includes('source_busy'));
}
assert.equal(network,0);
console.log('MGJ inventory actual HTTP dispatcher: session/store access, default pending, spoof rejection, signed private source, success/deferred/failed/expiry and empty unavailable rows passed; synthetic only, no production network/business writes');
