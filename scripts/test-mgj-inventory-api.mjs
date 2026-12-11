// Actual HTTP dispatcher and Auth scope mapping. All credentials and transport are synthetic.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {generateKeyPairSync, sign} from 'node:crypto';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {readMgjInventory, assertInventoryReadAccess, unavailableInventory} from '../supabase/functions/_shared/mgj-inventory-read.mjs';
import {configuredMgjInventorySource} from '../supabase/functions/_shared/mgj-inventory-relay.mjs';

const free = {id:'ea7e281f-a254-4664-bb03-cf1acf48d79d',company_id:'02463a53-dfdb-4291-b04d-dd1d85f9d998',name:'自由手艺人',status:'active'};
const inner = {...free, id:'8d057980-ff8f-4b2c-9c7f-4dd23a568f35',name:'向里造型'};
const outsider = {...inner, id:'foreign-id', company_id:'foreign-company', name:'其他公司'};
const settings = {SUPABASE_URL:'https://pdssrmpeiuwvxzsgschm.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'synthetic-only'};
const makeScope = (code, type, localStore) => {
  const scope = {type, store_id:localStore?.id ?? null};
  const allowed = {
    finance: ['dashboard.store.read','daily_report.write'],
    shareholder: ['dashboard.group.read'],
    store_manager: ['dashboard.store.read'],
    employee: ['employee.self.read'],
  };
  return {auth_boundary:'supabase_auth_rls',
    user:{id:'synthetic-account',company_id:free.company_id,employee_id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'},
    roles:[{code,scope}],capabilities:allowed[code].map(code=>({code,scopes:[scope]})),stores:[free,inner]};
};
let actor = makeScope('finance','company');
let authStatus = 200, authCalls = 0, relayCalls = [];
const scope = vm.createContext({Error, console, Request, Response, TextEncoder, readMgjInventory, assertInventoryReadAccess,
  unavailableInventory, configuredMgjInventorySource,
  Deno:{env:{get:key=>settings[key]||''},serve:fn=>scope.handler=fn},AbortSignal,
  fetch:async (url, options) => {
    assert.equal(url,settings.SUPABASE_URL+'/functions/v1/operations-auth');
    assert.equal(options.method,'POST');
    assert.equal(options.headers.Authorization,'Bearer synthetic-modern-session');
    authCalls++;
    return Response.json(actor,{status:authStatus});
  }});
vm.runInContext(stripTypeScriptTypes(fs.readFileSync('supabase/functions/mgj-inventory-read/index.ts','utf8').replace(/^import .*;\n/gm,'')),scope);
let legacyCalls = 0;
scope.requireSession = scope.staffReportSession = async () => {
  legacyCalls++;
  throw Error('unexpected legacy session path');
};
const post = async (extra={}, modern=true) => scope.handler(new Request('https://synthetic.invalid',{
  method:'POST',headers:modern ? {authorization:'Bearer synthetic-modern-session'} : {},
  body:JSON.stringify({operation:'mgj_inventory_read',store:free.name,...extra}),
}));
const expect = async (reply, http, status, rowStore) => {
  assert.equal(reply.status,http);
  const data = await reply.json();
  if (status) assert.equal(data.status,status);
  if (rowStore) assert.equal(data.storeId,rowStore.id);
  if (http===200) {
    assert.equal(reply.headers.get('Cache-Control'),'no-store');
    if (status!=='success') assert.deepEqual(data.rows,[]);
  }
  return data;
};
await expect(await post({mode:'real',reader:'spoof',rows:[{quantity:'999'}]}),200,'pending',free);
assert.equal(authCalls,1);assert.equal(relayCalls.length,0);

const keys=generateKeyPairSync('ed25519'),keyId='synthetic-only';
settings.MGJ_INVENTORY_SOURCE_PUBLIC_KEY=keys.publicKey.export({format:'jwk'}).x;
settings.MGJ_INVENTORY_SOURCE_KEY_ID=keyId;
await expect(await post(),200,'pending',free);
assert.equal(relayCalls.length,0,'disabled read must not reach the relay even with trust preconfigured');
settings.MGJ_INVENTORY_READ_ENABLED='1';
const readState=(store,status='success',expired=false)=>{
  const start=Date.now()-(expired?301000:1000);
  const common={schemaVersion:2,source:'meiguanjia',status,storeId:store.id,companyId:store.company_id,
    mgjShopId:store===free?'1009951':'1837032',readBatchId:'synthetic-batch',
    readStartedAt:new Date(start).toISOString(),observedAt:new Date(start+500).toISOString(),
    sourceUpdatedAt:null,atomicSnapshot:false,rows:[]};
  if(status!=='success') return {...common,reason:'source_busy'};
  return {...common,consistency:'before_after_match',consistencyFields:['id','name','num','unit'],declaredTotal:1,beforeCount:1,afterCount:1,
    rows:[{storeId:store.id,mgjShopId:common.mgjShopId,mgjProductId:'1',name:'合成商品',quantity:store===free?'0':'-2.000',unit:null,safetyStock:'0'}]};
};
const signState=data=>{
  const bytes=Buffer.from(JSON.stringify(data));
  return {version:2,keyId,payload:bytes.toString('base64url'),signature:sign(null,Buffer.concat([Buffer.from('mgj-inventory-read-v2\n'+keyId+'\n'),bytes]),keys.privateKey).toString('base64url')};
};
const batches = new Map([free,inner].map(store=>[store.id,signState(readState(store))]));
scope.configuredMgjInventorySource = config=>configuredMgjInventorySource({...config,fetchImpl:async(url,options)=>{
  assert.equal(options.method,'POST');
  assert.equal(url,settings.SUPABASE_URL+'/rest/v1/rpc/mgj_inventory_latest_v2');
  const args=JSON.parse(options.body);
  assert.deepEqual(Object.keys(args),['p_store_id']);relayCalls.push(args.p_store_id);
  return Response.json(batches.get(args.p_store_id) ?? null);
}});

for(const role of ['finance','shareholder']){
  actor=makeScope(role,'company');
  for(const [store,quantity] of [[free,'0'],[inner,'-2.000']]){
    const data=await expect(await post({store:store.name,storeId:outsider.id,publicKey:'spoof',session_token:'transition-value'}),200,'success',store);
    assert.equal(data.rows[0].quantity,quantity);assert.equal(data.rows[0].unit,null);
  }
}
for(const own of [free,inner]){
  const other=own===free?inner:free;
  actor=makeScope('store_manager','store',own);
  await expect(await post({store:own.name}),200,'success',own);
  const reached=relayCalls.length;
  await expect(await post({store:other.name}),403);
  assert.equal(relayCalls.length,reached);
}

const reached=relayCalls.length;
for(const candidate of [makeScope('employee','store',free),{...makeScope('finance','company'),capabilities:[]},
  {...makeScope('finance','company'),stores:[{...free,status:'disabled'},inner]},
  {...makeScope('finance','company'),stores:[outsider]}]){
  actor=candidate;
  await expect(await post({store:actor.stores[0].name}),403);
}
actor=makeScope('finance','company');
const authBefore=authCalls;
await expect(await post({session_token:'legacy-only'},false),403);
await expect(await post({employee_session_token:'staff-only'}),403);
assert.equal(authCalls,authBefore);
authStatus=401;await expect(await post({session_token:'fallback-legacy'}),403);
authStatus=503;await expect(await post({session_token:'fallback-legacy'}),503);
authStatus=200;
assert.equal(relayCalls.length,reached);
assert.equal(legacyCalls,0);

settings.MGJ_INVENTORY_SOURCE_PUBLIC_KEY='malformed';
await expect(await post(),200,'failed',free);
assert.equal(relayCalls.length,reached);
settings.MGJ_INVENTORY_SOURCE_PUBLIC_KEY=keys.publicKey.export({format:'jwk'}).x;
for(const [data,status] of [[readState(free,'deferred'),'deferred'],[readState(free,'failed'),'failed'],
  [readState(free,'success',true),'stale'],[readState(inner),'failed']]){
  batches.set(free.id,signState(data));
  await expect(await post(),200,status,free);
}
console.log('Inventory HTTP acceptance passed: modern Auth mapping, company roles and two store scopes, no legacy session path, and signed readback/failure/expiry.');
