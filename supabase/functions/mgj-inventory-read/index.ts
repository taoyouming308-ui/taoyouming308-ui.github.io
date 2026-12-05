import {readMgjInventory, unavailableInventory} from '../_shared/mgj-inventory-read.mjs';
import {configuredMgjInventorySource} from '../_shared/mgj-inventory-relay.mjs';

type RecordJson = Record<string, unknown>;
const env = (name: string) => Deno.env.get(name) || '';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const json = (body: unknown, status = 200) => Response.json(body, {status, headers: cors});
const denied = () => json({code:'PERMISSION_DENIED',error:'当前账号无权读取所选门店库存'},403);
const invalid = () => json({code:'AUTH_SESSION_INVALID',error:'请重新登录经营账号'},403);
const unavailable = () => json({code:'AUTH_TEMPORARY',error:'库存认证服务暂时不可用，请稍后重试'},503);
const asRecord = (x: unknown): RecordJson | null =>
  x && typeof x === 'object' && !Array.isArray(x) ? x as RecordJson : null;
const records = (x: unknown): RecordJson[] =>
  Array.isArray(x) ? x.map(asRecord).filter((value): value is RecordJson => value !== null) : [];

function authorize(scope: RecordJson, storeName: string) {
  if (scope.auth_boundary !== 'supabase_auth_rls') return null;
  const actor = asRecord(scope.user);
  if (!actor || typeof actor.company_id !== 'string' || typeof actor.id !== 'string' || !actor.id) return null;

  const roles = records(scope.roles);
  const companyShareholder = roles.find(role => role.code === 'shareholder' && asRecord(role.scope)?.type === 'company');
  const role = companyShareholder || roles.find(role => role.code === 'finance')
    || roles.find(role => role.code === 'store_manager');
  const grant = asRecord(role?.scope);
  if (!role || !grant || !['company','store'].includes(String(grant.type))) return null;
  if (role.code === 'store_manager' && grant.type !== 'store') return null;

  const capabilities = records(scope.capabilities);
  const has = (code: string) => capabilities.some(value => value.code === code
    && records(value.scopes).some(item => item.type === grant.type
      && (grant.type === 'company' || item.store_id === grant.store_id)));
  const canRead = role.code === 'shareholder' ? has('dashboard.group.read')
    : has('dashboard.store.read') && (role.code !== 'finance' || has('daily_report.write'));
  if (!canRead) return null;

  const seats = records(scope.stores).filter(s => s.status === 'active' && s.company_id === actor.company_id
    && (grant.type === 'company' || s.id === grant.store_id));
  const matching = seats.filter(s => s.name === storeName);
  if (matching.length !== 1) return null;
  return {store:matching[0],session:{
    auth_account_id: actor.id, operations_role: role.code, auth_store_records: seats,
  }};
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === 'OPTIONS') return new Response(null,{status:204,headers:cors});
  if (request.method !== 'POST') return json({error:'仅支持 POST'},405);
  const supabaseUrl = env('SUPABASE_URL').replace(/\/$/,'');
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  if (supabaseUrl !== 'https://pdssrmpeiuwvxzsgschm.supabase.co' || !serviceKey) return unavailable();
  const authorization = request.headers.get('Authorization') || '';
  if (authorization.length > 8192 || !/^Bearer\s+[^\s]+$/i.test(authorization)) return invalid();

  let body: RecordJson | null;
  try {
    body = asRecord(await request.json());
  } catch {
    return json({error:'请求格式错误'},400);
  }
  if (!body || body.operation !== 'mgj_inventory_read' || typeof body.store !== 'string' || body.store.length > 100) {
    return json({error:'请求格式错误'},400);
  }
  if (Object.prototype.hasOwnProperty.call(body,'employee_session_token')) return denied();

  let scope: RecordJson | null;
  try {
    const auth = await fetch(supabaseUrl+'/functions/v1/operations-auth',{
      method:'POST',headers:{apikey:serviceKey,Authorization:authorization,'Content-Type':'application/json'},
      cache:'no-store',redirect:'error',signal:AbortSignal.any([request.signal,AbortSignal.timeout(5000)]),
    });
    if (auth.status === 401) return invalid();
    if (auth.status === 403) return denied();
    if (!auth.ok) return unavailable();
    scope = asRecord(await auth.json());
  } catch {
    return unavailable();
  }

  const access = scope && authorize(scope,body.store.trim());
  if (!access) return denied();
  const {store,session} = access;
  if (typeof store.id !== 'string') return denied();
  let data;
  try {
    const source = env('MGJ_INVENTORY_READ_ENABLED') === '1' ? configuredMgjInventorySource({
      store,supabaseUrl,serviceKey,publicKey:env('MGJ_INVENTORY_SOURCE_PUBLIC_KEY'),keyId:env('MGJ_INVENTORY_SOURCE_KEY_ID'),
    }) : null;
    data = await readMgjInventory({session,store,reader:source?.reader,mapping:source?.mapping});
  } catch {
    data = unavailableInventory(store.id,'failed');
  }
  return json({...data,store:store.name});
});
