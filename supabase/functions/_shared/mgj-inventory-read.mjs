// Server-only projection. Reader/mapping are code dependencies, never request fields.
export const MGJ_INVENTORY_MAX_AGE_MS = 300000;
export const MGJ_INVENTORY_MAX_READ_MS = 120000;
export const MGJ_INVENTORY_MAX_ROWS = 5000;
const nonempty = x => typeof x === 'string' && x.trim().length > 0 && x.length <= 200;
const decimal = (x,signed=true) => typeof x === 'string' && x.length <= 64 && (signed?/^-?\d+(?:\.\d+)?$/:/^\d+(?:\.\d+)?$/).test(x);
export function inventoryTime(x) {
  if (typeof x!=='string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(x)) return NaN;
  if (new Date(x.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)!==x.slice(0,10) || Number(x.slice(11,13))>23) return NaN;
  return Date.parse(x);
}
function compare(a,b) {
  const scale=Math.max((a.split('.')[1]||'').length,(b.split('.')[1]||'').length);
  const n=x=>{const [whole,fraction='']=x.split('.');return BigInt(whole+fraction.padEnd(scale,'0'));};
  return n(a)<n(b)?-1:n(a)>n(b)?1:0;
}
export function unavailableInventory(storeId,status='pending') {
  return {schemaVersion:2,source:'meiguanjia',storeId,status,complete:false,rows:[],sourceUpdatedAt:null,observedAt:null,readStartedAt:null,validUntil:null,atomicSnapshot:false,
    message:status==='failed'?'库存读取失败，数量未知':status==='stale'?'库存读取结果已过期，数量未知':status==='deferred'?'现有同步优先，库存读取暂缓，数量未知':'美管加库存只读来源尚未接通，数量未知'};
}
export function assertInventoryReadAccess(session,store) {
  if (!session?.auth_account_id || session.staff_report_readonly || !['finance','shareholder','store_manager'].includes(session.operations_role)) throw Error('当前账号无权读取美管加库存');
  if (!nonempty(store?.id) || !nonempty(store?.company_id) || !Array.isArray(session.auth_store_records) ||
      !session.auth_store_records.some(s=>s.id===store.id && s.company_id===store.company_id && s.status==='active')) throw Error('门店库存读取范围未授权');
}
export function projectMgjReadBatch(batch,scope,now=Date.now()) {
  if (['failed','deferred'].includes(batch?.status)) {
    if (batch.schemaVersion!==2 || batch.source!=='meiguanjia' || batch.storeId!==scope.storeId || batch.companyId!==scope.companyId || batch.mgjShopId!==scope.mgjShopId ||
        !nonempty(batch.readBatchId) || !Array.isArray(batch.rows) || batch.rows.length || batch.sourceUpdatedAt!==null || batch.atomicSnapshot!==false || typeof batch.reason!=='string' || !/^[a-z_]{1,64}$/.test(batch.reason)) throw Error('invalid_inventory_failure');
    const start=inventoryTime(batch.readStartedAt),observed=inventoryTime(batch.observedAt);
    if (!Number.isFinite(start) || !Number.isFinite(observed) || observed<start || observed>now || observed-start>MGJ_INVENTORY_MAX_READ_MS) throw Error('invalid_inventory_time');
    return unavailableInventory(scope.storeId,start+MGJ_INVENTORY_MAX_AGE_MS<=now?'stale':batch.status);
  }
  if (!batch || batch.schemaVersion!==2 || batch.source!=='meiguanjia' || batch.status!=='success' || batch.atomicSnapshot!==false || batch.consistency!=='before_after_match' || JSON.stringify(batch.consistencyFields)!==JSON.stringify(['id','name','num','unit']) ||
      batch.storeId!==scope.storeId || batch.companyId!==scope.companyId || batch.mgjShopId!==scope.mgjShopId || !nonempty(batch.readBatchId) ||
      !Number.isSafeInteger(batch.declaredTotal) || batch.declaredTotal<0 || batch.declaredTotal>MGJ_INVENTORY_MAX_ROWS ||
      !Array.isArray(batch.rows) || batch.rows.length!==batch.declaredTotal || batch.beforeCount!==batch.declaredTotal || batch.afterCount!==batch.declaredTotal) throw Error('invalid_inventory_batch');
  const start=inventoryTime(batch.readStartedAt),observed=inventoryTime(batch.observedAt);
  if (!Number.isFinite(start) || !Number.isFinite(observed) || observed<start || observed>now || observed-start>MGJ_INVENTORY_MAX_READ_MS || batch.sourceUpdatedAt!==null) throw Error('invalid_inventory_time');
  // TTL is a server policy, measured from the oldest read, not source metadata.
  const validUntil=start+MGJ_INVENTORY_MAX_AGE_MS;
  if (validUntil<=now) return unavailableInventory(scope.storeId,'stale');
  const ids=new Set();
  const rows=batch.rows.map(row=>{
    if (!row || row.storeId!==scope.storeId || row.mgjShopId!==scope.mgjShopId || !nonempty(row.mgjProductId) || !/^\d+$/.test(row.mgjProductId) || ids.has(row.mgjProductId) ||
        !nonempty(row.name) || !(row.unit===null || nonempty(row.unit)) || !(row.quantity===null || decimal(row.quantity)) || !(row.safetyStock===null || decimal(row.safetyStock,false))) throw Error('invalid_inventory_row');
    ids.add(row.mgjProductId);
    const negativeStock=row.quantity===null?null:compare(row.quantity,'0')<0;
    const lowStock=row.quantity===null || row.safetyStock===null?null:compare(row.safetyStock,'0')>0 && compare(row.quantity,row.safetyStock)<0;
    return {productId:`mgj:${scope.mgjShopId}:${row.mgjProductId}`,mgjProductId:row.mgjProductId,name:row.name,unit:row.unit,quantity:row.quantity,safetyStock:row.safetyStock,lowStock,negativeStock,
      alarmStatus:negativeStock?'negative':lowStock?'low':lowStock===null?'unknown':compare(row.safetyStock,'0')===0?'disabled':'normal'};
  });
  return {schemaVersion:2,source:'meiguanjia',storeId:scope.storeId,mgjShopId:scope.mgjShopId,status:'success',complete:true,readBatchId:batch.readBatchId,
    readStartedAt:batch.readStartedAt,observedAt:batch.observedAt,sourceUpdatedAt:null,validUntil:new Date(validUntil).toISOString(),atomicSnapshot:false,consistency:'before_after_match',consistencyFields:['id','name','num','unit'],
    total:rows.length,rows,message:'全量ID、名称、数量与单位前后核对一致；预警阈值取自分页；非原子读取；以美管加为唯一库存主账'};
}
/**
 * @param {{
 *   session: Record<string, unknown>,
 *   store: Record<string, unknown>,
 *   reader?: ((scope: {storeId: string, companyId: string, mgjShopId: string, signal: AbortSignal}) => Promise<unknown>) | null,
 *   mapping?: {storeId: string, companyId: string, mgjShopId: string, verified: boolean} | null,
 *   now?: () => number,
 *   timeoutMs?: number
 * }} options
 */
export async function readMgjInventory({session,store,reader=null,mapping=null,now=Date.now,timeoutMs=15000}) {
  assertInventoryReadAccess(session,store);
  if (typeof reader!=='function' || mapping?.verified!==true || mapping.storeId!==store.id || mapping.companyId!==store.company_id || !nonempty(mapping.mgjShopId)) return unavailableInventory(store.id);
  const controller=new AbortController();let timer;
  try {
    const batch=await Promise.race([
      reader({storeId:store.id,companyId:store.company_id,mgjShopId:mapping.mgjShopId,signal:controller.signal}),
      new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('inventory_deadline'));},timeoutMs);}),
    ]);
    if (controller.signal.aborted) throw Error('inventory_aborted');
    if (batch === null) return unavailableInventory(store.id);
    return projectMgjReadBatch(batch,mapping,now());
  } catch { return unavailableInventory(store.id,'failed'); }
  finally { clearTimeout(timer); }
}
