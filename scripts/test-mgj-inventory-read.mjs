// Synthetic server-boundary tests. No credentials, network or production data.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readMgjInventory,assertInventoryReadAccess} from '../supabase/functions/_shared/mgj-inventory-read.mjs';
const store={id:'store-a',company_id:'company-a',name:'测试门店'};
const session={auth_account_id:'account-a',operations_role:'finance',auth_store_records:[store]};
const mapping={storeId:store.id,mgjShopId:'shop-a',verified:true};
const now=()=>Date.parse('2026-11-17T03:00:00Z');
const row=(id='1',quantity='0')=>({storeId:store.id,mgjShopId:mapping.mgjShopId,mgjProductId:id,name:'合成商品',unit:'原单位',quantity,safetyStock:'0',cost:'private',token:'private'});
const page=(rows=[row()],overrides={})=>({source:'meiguanjia',mode:'real',status:'success',storeId:store.id,mgjShopId:mapping.mgjShopId,snapshotId:'snapshot-a',updatedAt:'2026-11-17T02:59:00Z',validUntil:'2026-11-17T03:04:00Z',total:rows.length,rows,nextCursor:null,...overrides});
const read=(reader,extra={})=>readMgjInventory({session,store,mapping,reader,now,...extra});

test('server verified identity and store/company scope precede any source read',async()=>{
  let calls=0;
  for(const bad of [{...session,auth_account_id:''},{...session,operations_role:'employee'},{...session,staff_report_readonly:true},{...session,auth_store_records:[]},{...session,auth_store_records:[{...store,company_id:'another'}]}]) {
    await assert.rejects(read(async()=>{calls++;return page();},{session:bad}),/无权|未授权/);
  }
  assert.equal(calls,0);
  for(const role of ['finance','shareholder','store_manager'])assert.doesNotThrow(()=>assertInventoryReadAccess({...session,operations_role:role},store));
});
test('default and unverified mapping stay pending; client claims cannot enable a reader',async()=>{
  let calls=0;const reader=async()=>{calls++;return page();};
  for(const extra of [{mapping:null},{mapping:{...mapping,verified:false}},{mapping:{...mapping,storeId:'another'}},{reader:null}]) {
    const result=await read(reader,extra);assert.equal(result.status,'pending');assert.deepEqual(result.rows,[]);
  }
  assert.equal(calls,0);
});
test('zero, unknown, negative balances, exact decimals and original units are distinct; cost excluded',async()=>{
  const result=await read(async()=>page([row('1','0'),row('2',null),row('3','-0.0001'),{...row('4','9007199254740993.0001'),safetyStock:'9007199254740993.0000'}]));
  assert.equal(result.status,'success');assert.deepEqual(result.rows.map(x=>x.quantity),['0',null,'-0.0001','9007199254740993.0001']);
  assert.deepEqual(result.rows.map(x=>x.lowStock),[true,null,true,false]);
  assert.equal(result.rows[0].unit,'原单位');assert.equal(result.rows[0].productId,'mgj:shop-a:1');
  assert(!JSON.stringify(result).includes('private'));assert(!('cost' in result.rows[0]));
});
test('1205 rows are read in full with immutable snapshot metadata',async()=>{
  let calls=0;const all=Array.from({length:1205},(_,i)=>row(String(i)));
  const result=await read(async({cursor,signal,storeId,mgjShopId})=>{
    assert(!signal.aborted);assert.equal(storeId,store.id);assert.equal(mgjShopId,mapping.mgjShopId);calls++;
    const offset=cursor===null?0:Number(cursor),end=Math.min(all.length,offset+500);
    return page(all.slice(offset,end),{total:all.length,nextCursor:end===all.length?null:String(end)});
  });
  assert.equal(calls,3);assert.equal(result.total,1205);assert.equal(result.complete,true);
});
test('partial count, duplicate IDs, cross-store rows and malformed numbers fail with no quantities',async()=>{
  for(const bad of [page([row()],{total:2}),page([row(),row()]),page([{...row(),storeId:'store-b'}]),page([{...row(),mgjShopId:'shop-b'}]),page([{...row(),quantity:''}]),page([{...row(),quantity:0}]),page([{...row(),unit:''}]),page([{...row(),safetyStock:undefined}]),page([row()],{mode:'simulation'}),page([row()],{mgjShopId:'shop-b'})]){
    const result=await read(async()=>bad);assert.equal(result.status,'failed');assert.deepEqual(result.rows,[]);
  }
});
test('snapshot change and cursor loops discard every previously read page',async()=>{
  for(const change of [{snapshotId:'another'},{updatedAt:'2026-11-17T02:58:00Z'},{total:3},{nextCursor:'next'}]){
    let calls=0;
    const result=await read(async()=>++calls===1?page([row('1')],{total:2,nextCursor:'next'}):page([row('2')],{total:2,...change}));
    assert.equal(result.status,'failed');assert.deepEqual(result.rows,[]);
  }
});
test('failure, expired/future time and a timed out read never leak old quantities',async()=>{
  const fail=await read(async()=>{throw Error('secret internal failure');});assert.equal(fail.status,'failed');assert(!JSON.stringify(fail).includes('secret'));
  const stale=await read(async()=>page([row()],{validUntil:'2026-11-17T02:59:30Z'}));assert.equal(stale.status,'stale');assert.deepEqual(stale.rows,[]);
  const future=await read(async()=>page([row()],{updatedAt:'2026-11-17T03:01:00Z'}));assert.equal(future.status,'failed');
  let signal;const timeout=await read(async(input)=>{signal=input.signal;return new Promise(()=>{});},{timeoutMs:5});
  assert.equal(timeout.status,'failed');assert.equal(signal.aborted,true);assert.deepEqual(timeout.rows,[]);
});
test('an explicitly complete empty source is different from unavailable inventory',async()=>{
  const result=await read(async()=>page([]));assert.equal(result.status,'success');assert.equal(result.total,0);assert.equal(result.complete,true);
});
