// Server-only boundary. A reader is an internal dependency, never request data.
// No production reader is installed by this candidate.
const nonempty = x => typeof x === 'string' && x.trim().length > 0 && x.length <= 200;
const decimal = (x, signed = true) => typeof x === 'string' && x.length <= 64 && (signed ? /^-?\d+(?:\.\d+)?$/ : /^\d+(?:\.\d+)?$/).test(x);
const time = x => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(x) ? Date.parse(x) : NaN;
function lessEqual(a,b) {
  const scale = Math.max((a.split('.')[1] || '').length, (b.split('.')[1] || '').length);
  const n = x => { const [whole, fraction=''] = x.split('.'); return BigInt(whole + fraction.padEnd(scale,'0')); };
  return n(a) <= n(b);
}
export function unavailableInventory(storeId, status='pending') {
  return {source:'meiguanjia',storeId,status,complete:false,rows:[],updatedAt:null,validUntil:null,
    message:status==='failed'?'库存读取失败，数量未知':status==='stale'?'来源库存已过期，数量未知':'美管加库存只读来源尚未接通，数量未知'};
}
export function assertInventoryReadAccess(session, store) {
  if (!session?.auth_account_id || session.staff_report_readonly ||
      !['finance','shareholder','store_manager'].includes(session.operations_role)) throw Error('当前账号无权读取美管加库存');
  if (!nonempty(store?.id) || !nonempty(store?.company_id) ||
      !Array.isArray(session.auth_store_records) || !session.auth_store_records.some(s=>s.id===store.id && s.company_id===store.company_id && s.status!=='inactive')) throw Error('门店库存读取范围未授权');
}
export async function readMgjInventory({session,store,reader=null,mapping=null,now=Date.now,timeoutMs=12000}) {
  assertInventoryReadAccess(session,store);
  // Client mode=real, an arbitrary URL, or a supplied snapshot cannot enable this path.
  if (!reader || mapping?.verified!==true || mapping.storeId!==store.id || !nonempty(mapping.mgjShopId)) return unavailableInventory(store.id);
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([
      collectPages(reader,mapping,now,controller.signal),
      new Promise((_,reject)=>{ timer=setTimeout(()=>{controller.abort();reject(Error('inventory_deadline'));},timeoutMs); }),
    ]);
  } catch { return unavailableInventory(store.id,'failed'); }
  finally { clearTimeout(timer); }
}
async function collectPages(reader,scope,now,signal) {
  const rows=[], ids=new Set(), cursors=new Set();
  let cursor=null, header=null;
  for (let pageNumber=0;pageNumber<100;pageNumber++) {
    if (signal.aborted) throw Error('inventory_aborted');
    const page=await reader({storeId:scope.storeId,mgjShopId:scope.mgjShopId,cursor,signal});
    if (signal.aborted) throw Error('inventory_aborted');
    if (!page || page.source!=='meiguanjia' || page.mode!=='real' || page.status!=='success' ||
        page.storeId!==scope.storeId || page.mgjShopId!==scope.mgjShopId || !nonempty(page.snapshotId) ||
        !Number.isFinite(time(page.updatedAt)) || !Number.isFinite(time(page.validUntil)) ||
        time(page.updatedAt)>now() || time(page.validUntil)<=time(page.updatedAt) ||
        !Number.isSafeInteger(page.total) || page.total<0 || page.total>50000 ||
        !Array.isArray(page.rows) || page.rows.length>500 ||
        !(page.nextCursor===null || nonempty(page.nextCursor))) throw Error('invalid_inventory_page');
    if (time(page.validUntil)<=now()) return unavailableInventory(scope.storeId,'stale');
    const signature=JSON.stringify([page.snapshotId,page.updatedAt,page.validUntil,page.total]);
    if (header && signature!==header.signature) throw Error('inventory_snapshot_changed');
    header={signature,updatedAt:page.updatedAt,validUntil:page.validUntil,total:page.total,snapshotId:page.snapshotId};
    for (const row of page.rows) {
      if (!row || row.storeId!==scope.storeId || row.mgjShopId!==scope.mgjShopId ||
          !nonempty(row.mgjProductId) || ids.has(row.mgjProductId) || !nonempty(row.name) || !nonempty(row.unit) ||
          !(row.quantity===null || decimal(row.quantity)) || !(row.safetyStock===null || decimal(row.safetyStock,false))) throw Error('invalid_inventory_row');
      ids.add(row.mgjProductId);
      // Allowlist projection: no costs, credentials, or arbitrary source fields escape.
      rows.push({productId:`mgj:${scope.mgjShopId}:${row.mgjProductId}`,mgjProductId:row.mgjProductId,
        name:row.name,unit:row.unit,quantity:row.quantity,safetyStock:row.safetyStock,
        lowStock:row.quantity===null || row.safetyStock===null?null:lessEqual(row.quantity,row.safetyStock)});
    }
    if (rows.length>page.total) throw Error('inventory_count_mismatch');
    if (page.nextCursor===null) {
      if (rows.length!==page.total) throw Error('inventory_incomplete');
      if (time(header.validUntil)<=now()) return unavailableInventory(scope.storeId,'stale');
      return {source:'meiguanjia',storeId:scope.storeId,mgjShopId:scope.mgjShopId,status:'success',complete:true,
        snapshotId:header.snapshotId,updatedAt:header.updatedAt,validUntil:header.validUntil,total:rows.length,rows,
        message:'全量读取完成；以美管加为唯一库存主账'};
    }
    if (!page.rows.length || cursors.has(page.nextCursor)) throw Error('inventory_cursor_loop');
    cursors.add(page.nextCursor);cursor=page.nextCursor;
  }
  throw Error('inventory_page_limit');
}
