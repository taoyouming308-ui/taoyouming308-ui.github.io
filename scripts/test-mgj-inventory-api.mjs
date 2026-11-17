// Exercise the actual HTTP dispatcher; synthetic sessions only, no production fetch.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {readMgjInventory} from '../supabase/functions/_shared/mgj-inventory-read.mjs';
const store={id:'store-a',company_id:'company-a',name:'合成门店',status:'active'};
let session={auth_account_id:'actor-a',operations_role:'finance',auth_stores:[store.name],auth_store_records:[store],auth_scope_type:'company'};
let sessionReads=0,network=0;
const scope=vm.createContext({Error,console,Request,Response,TextEncoder,readMgjInventory,
  Deno:{env:{get:()=> 'synthetic-only'},serve:fn=>scope.handler=fn},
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
console.log('MGJ inventory real HTTP dispatcher: server session/store checks, default pending, spoofed real-mode/reader/snapshot ignored, no source or business writes (synthetic only)');
