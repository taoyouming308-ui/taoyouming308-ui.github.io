import {createVerifiedMgjInventoryReader} from './mgj-inventory-envelope.mjs';
import {projectMgjReadBatch} from './mgj-inventory-read.mjs';

const COMPANY = '02463a53-dfdb-4291-b04d-dd1d85f9d998';
const STORES = new Map([
  ['ea7e281f-a254-4664-bb03-cf1acf48d79d', '1009951'],
  ['8d057980-ff8f-4b2c-9c7f-4dd23a568f35', '1837032'],
]);
const MAX_ENVELOPE = 3 * 1024 * 1024;
const BATCH_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const COMMON_FIELDS = ['schemaVersion', 'source', 'status', 'storeId', 'companyId', 'mgjShopId',
  'readBatchId', 'readStartedAt', 'observedAt', 'sourceUpdatedAt', 'atomicSnapshot', 'rows'];
const SUCCESS_FIELDS = ['consistency', 'consistencyFields', 'declaredTotal', 'beforeCount', 'afterCount'];
const ROW_FIELDS = ['storeId', 'mgjShopId', 'mgjProductId', 'name', 'unit', 'quantity', 'safetyStock'];

function mappingFor(storeId) {
  const mgjShopId = STORES.get(storeId);
  return mgjShopId ? {storeId, companyId: COMPANY, mgjShopId, verified: true} : null;
}

function rpcClient({supabaseUrl, serviceKey, fetchImpl}) {
  const url = new URL(supabaseUrl);
  if (url.href !== 'https://pdssrmpeiuwvxzsgschm.supabase.co/' || !serviceKey) {
    throw Error('inventory_source_unconfigured');
  }
  return async (name, args, signal) => {
    const response = await fetchImpl(url.origin + '/rest/v1/rpc/' + name, {
      method: 'POST', redirect: 'error', cache: 'no-store', signal,
      headers: {apikey: serviceKey, Authorization: 'Bearer ' + serviceKey,
        'Content-Type': 'application/json', Accept: 'application/json'},
      body: JSON.stringify(args),
    });
    if (!response.ok) throw Error('inventory_relay_unavailable');
    // Some gateways represent a NULL result as a successful response with no body.
    return response.status === 204 ? null : boundedJson(response.body, signal);
  };
}

async function boundedJson(body, signal) {
  if (!body) throw Error('inventory_body_missing');
  const reader = body.getReader();
  const parts = [];
  let length = 0;
  const abort = () => { reader.cancel().catch(() => {}); };
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, {once: true});
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.length;
      if (length > MAX_ENVELOPE) {
        abort();
        throw Error('inventory_body_too_large');
      }
      parts.push(part.value);
    }
    if (signal.aborted) throw Error('inventory_aborted');
  } finally {
    signal.removeEventListener('abort', abort);
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
}

export function configuredMgjInventorySource({
  store, supabaseUrl, serviceKey, publicKey, keyId, fetchImpl = globalThis.fetch, webCrypto = globalThis.crypto,
}) {
  if (!publicKey || !keyId) return null;
  const mapping = mappingFor(store?.id);
  if (!mapping || store.company_id !== COMPANY) throw Error('inventory_source_scope_unconfigured');
  const rpc = rpcClient({supabaseUrl, serviceKey, fetchImpl});
  const readEnvelope = async scope => {
    if (scope.storeId !== mapping.storeId || scope.companyId !== mapping.companyId || scope.mgjShopId !== mapping.mgjShopId) {
      throw Error('inventory_source_scope_mismatch');
    }
    return rpc('mgj_inventory_latest_v2', {p_store_id: scope.storeId}, scope.signal);
  };
  return {mapping, reader: createVerifiedMgjInventoryReader({readEnvelope, publicKey, keyId, webCrypto})};
}

function exactFields(value, fields) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

function validateIncoming(batch, mapping, now) {
  if (!batch) throw Error('inventory_batch_missing');
  const fields = batch.status === 'success' ? SUCCESS_FIELDS : ['reason'];
  if (!exactFields(batch, [...COMMON_FIELDS, ...fields]) || typeof batch.readBatchId !== 'string'
    || !BATCH_ID.test(batch.readBatchId) || !Array.isArray(batch.rows)
    || batch.rows.length > 5000 || !batch.rows.every(row => exactFields(row, ROW_FIELDS)
      && typeof row.mgjProductId === 'string' && /^[1-9][0-9]{0,29}$/.test(row.mgjProductId))) {
    throw Error('invalid_inventory_batch');
  }
  return projectMgjReadBatch(batch, mapping, now).status;
}

function json(value, status) {
  return Response.json(value, {status, headers: {'Cache-Control': 'no-store'}});
}

// Gateway JWT is optional for this function. The source signature is mandatory.
export function createInventoryIngestHandler({
  enabled, supabaseUrl, serviceKey, publicKey, keyId, fetchImpl = globalThis.fetch, webCrypto = globalThis.crypto, now = Date.now,
}) {
  if (!enabled || !publicKey || !keyId || !serviceKey) {
    return async () => json({error: 'source_not_configured'}, 503);
  }
  const rpc = rpcClient({supabaseUrl, serviceKey, fetchImpl});

  return async request => {
    if (request.method !== 'POST') return json({error: 'method_not_allowed'}, 405);
    const mapping = mappingFor(request.headers.get('x-mgj-inventory-store'));
    if (!mapping) return json({error: 'unknown_store'}, 400);
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
    let envelope, batch;
    try {
      if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
        return json({error: 'unsupported_content_type'}, 415);
      }
      envelope = await boundedJson(request.body, signal);
      const verify = createVerifiedMgjInventoryReader({readEnvelope: async () => envelope, keyId, publicKey, webCrypto, requireCanonicalBody: true});
      batch = await verify({...mapping, signal});
    } catch {
      return json({error: 'unverified_source'}, 401);
    }
    try {
      if (validateIncoming(batch, mapping, now()) === 'stale') return json({error: 'state_expired'}, 410);
    } catch {
      return json({error: 'invalid_state'}, 422);
    }
    try {
      const result = await rpc('mgj_inventory_accept_v2', {
        p_store_id: mapping.storeId, p_batch_id: batch.readBatchId, p_started_at: batch.readStartedAt,
        p_observed_at: batch.observedAt, p_envelope: envelope,
      }, signal);
      if (result === 'conflict') return json({error: 'newer_or_overlapping_state'}, 409);
      if (result === 'expired') return json({error: 'state_expired'}, 410);
      if (result !== 'accepted' && result !== 'unchanged') throw Error('inventory_unexpected_rpc_result');
      const digest = await webCrypto.subtle.digest('SHA-256', new TextEncoder().encode(envelope.payload));
      const payloadSha256 = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
      return json({result, storeId: mapping.storeId, readBatchId: batch.readBatchId, payloadSha256}, 200);
    } catch {
      return json({error: 'relay_unavailable'}, 502);
    }
  };
}
