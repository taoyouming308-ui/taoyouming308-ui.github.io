// Real PostgreSQL SQL, actual HTTP handler and source CLI, synthetic key/data only.
import assert from 'node:assert/strict';
import {execFileSync, execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash, generateKeyPairSync, randomUUID, sign} from 'node:crypto';
import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createInventoryIngestHandler, configuredMgjInventorySource} from '../supabase/functions/_shared/mgj-inventory-relay.mjs';
import {readMgjInventory} from '../supabase/functions/_shared/mgj-inventory-read.mjs';

const run = promisify(execFile);
const name = 'mgj-inventory-test-' + process.pid + '-' + Date.now();
const repo = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mgj-inventory-relay-'));
const python = process.env.ZYSYR_HOOK_PYTHON || 'python3';
const migration = fs.readFileSync('supabase/migrations/20261203041335_mgj_inventory_snapshot_relay.sql', 'utf8');
const ziyou = {id: 'ea7e281f-a254-4664-bb03-cf1acf48d79d', company_id: '02463a53-dfdb-4291-b04d-dd1d85f9d998', status: 'active'};
const xiangli = {...ziyou, id: '8d057980-ff8f-4b2c-9c7f-4dd23a568f35'};
const key = generateKeyPairSync('ed25519');
const keyId = 'synthetic-relay';
const publicKey = key.publicKey.export({format: 'jwk'}).x;
const config = {supabaseUrl: 'https://pdssrmpeiuwvxzsgschm.supabase.co', serviceKey: 'synthetic-service', keyId, publicKey};
const q = value => "'" + String(value).replaceAll("'", "''") + "'";
const db = async (sql, role = 'postgres') => {
  const {stdout} = await run('docker', ['exec', name, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt',
    '-c', 'SET ROLE ' + role + ';', '-c', sql], {timeout: 8000, maxBuffer: 5 * 1024 * 1024});
  return stdout.trim();
};
const input = data => [data.storeId, data.readBatchId, data.readStartedAt, data.observedAt];
const envelope = (data, raw = JSON.stringify(data), signer = key.privateKey) => {
  const body = Buffer.from(raw);
  return {version: 2, keyId, payload: body.toString('base64url'),
    signature: sign(null, Buffer.concat([Buffer.from('mgj-inventory-read-v2\n' + keyId + '\n'), body]), signer).toString('base64url')};
};
const writeSql = (params, signed) =>
  'select public.mgj_inventory_accept_v2(' + [...params, JSON.stringify(signed)].map(q).join(',') + ');';
const anchor = Date.now();
function state(from, to, status = 'success', store = ziyou) {
  const mgjShopId = store === ziyou ? '1009951' : '1837032';
  const common = {schemaVersion: 2, source: 'meiguanjia', status, storeId: store.id, companyId: store.company_id,
    mgjShopId, readBatchId: randomUUID(), readStartedAt: new Date(anchor + from).toISOString(),
    observedAt: new Date(anchor + to).toISOString(), sourceUpdatedAt: null, atomicSnapshot: false, rows: []};
  if (status !== 'success') return {...common, reason: 'source_busy'};
  return {...common, consistency: 'before_after_match', consistencyFields: ['id', 'name', 'num', 'unit'],
    declaredTotal: 1, beforeCount: 1, afterCount: 1,
    rows: [{storeId: store.id, mgjShopId, mgjProductId: '41', name: '合成库存', unit: null, quantity: '-0.010000', safetyStock: '0'}]};
}

let transportCalls = 0;
async function rpc(url, options) {
  assert.equal(options.method, 'POST');
  assert.equal(options.headers.Authorization, 'Bearer synthetic-service');
  assert.equal(options.redirect, 'error');
  transportCalls++;
  const body = JSON.parse(options.body);
  if (url.endsWith('/rpc/mgj_inventory_latest_v2')) {
    const result = await db('select public.mgj_inventory_latest_v2(' + q(body.p_store_id) + ');', 'service_role');
    return Response.json(result ? JSON.parse(result) : null);
  }
  assert(url.endsWith('/rpc/mgj_inventory_accept_v2'));
  const result = await db(writeSql([body.p_store_id, body.p_batch_id, body.p_started_at, body.p_observed_at], body.p_envelope), 'service_role');
  return Response.json(result);
}
const handler = createInventoryIngestHandler({...config, enabled: true, fetchImpl: rpc});
const browserRead = (store = ziyou, session = {auth_account_id: 'synthetic', operations_role: 'finance', auth_store_records: [store]}) =>
  readMgjInventory({session, store, ...configuredMgjInventorySource({...config, store, fetchImpl: rpc})});

let dropNextReceipt = false;
const server = createServer(async (request, response) => {
  try {
    assert.equal(request.url, '/functions/v1/mgj-inventory-ingest');
    assert.equal(request.headers.authorization, undefined);
    const result = await handler(new Request('http://127.0.0.1' + request.url, {
      method: request.method, headers: request.headers, body: Readable.toWeb(request), duplex: 'half',
    }));
    if (dropNextReceipt && result.ok) {
      dropNextReceipt = false;
      response.destroy();
      return;
    }
    response.writeHead(result.status, Object.fromEntries(result.headers));
    response.end(await result.text());
  } catch {
    response.writeHead(500).end();
  }
});

let started = false;
try {
  execFileSync('docker', ['run', '--rm', '-d', '--network', 'none', '--name', name,
    '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', 'postgres:17'], {stdio: 'pipe', timeout: 12000});
  started = true;
  for (let attempt = 1; ; attempt++) {
    try { await db('select 1'); break; }
    catch (error) { if (attempt >= 35) throw error; await new Promise(resolve => setTimeout(resolve, 200)); }
  }
  await db('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;');
  await db(migration);
  const first = state(-160000, -155000);
  const initial = envelope(first);
  for (const role of ['anon', 'authenticated']) {
    await assert.rejects(db(writeSql(input(first), initial), role), /permission denied/);
    await assert.rejects(db('select public.mgj_inventory_latest_v2(' + q(ziyou.id) + ');', role), /permission denied/);
    await assert.rejects(db('select * from mgj_inventory_private.latest_snapshot;', role), /permission denied/);
  }
  assert.equal((await browserRead()).status, 'pending');
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  const post = (value, storeId = ziyou.id) => fetch('http://127.0.0.1:' + port + '/functions/v1/mgj-inventory-ingest',
    {method: 'POST', body: JSON.stringify(value), headers: {'content-type': 'application/json', 'x-mgj-inventory-store': storeId}});

  const transportBefore = transportCalls;
  const secret = state(-154000, -151000);
  secret.rows[0].cost = 'synthetic-private';
  const other = generateKeyPairSync('ed25519');
  const tampered = {...initial, payload: Buffer.from('{}').toString('base64url')};
  const signedDuplicate = envelope(first, JSON.stringify(first).replace('"rows":', '"rows":[{"cost":1}],"rows":'));
  const wrongCompany = {...first, companyId: xiangli.id};
  const expired = state(-302000, -300000);
  for (const [value, storeId, code] of [
    [tampered, ziyou.id, 401], [envelope(first, undefined, other.privateKey), ziyou.id, 401],
    [initial, xiangli.id, 401], [envelope(wrongCompany), ziyou.id, 401],
    [envelope(secret), ziyou.id, 422], [signedDuplicate, ziyou.id, 401],
    [envelope(expired), ziyou.id, 410],
  ]) assert.equal((await post(value, storeId)).status, code);
  assert.equal(transportCalls, transportBefore);
  assert.equal((await createInventoryIngestHandler({...config, enabled: false, fetchImpl: rpc})(new Request('https://synthetic.invalid'))).status, 503);

  const outbox = path.join(temp, 'outbox');
  const sourceFile = path.join(temp, 'signed.json');
  const trust = path.join(temp, 'trust.json');
  fs.writeFileSync(sourceFile, JSON.stringify(initial), {mode: 0o600});
  fs.writeFileSync(trust, JSON.stringify({keyId, publicKey}), {mode: 0o600});
  await run(python, ['-B', 'scripts/mgj_inventory_outbox.py', '--store', 'ziyou', '--envelope', sourceFile,
    '--trust-config', trust, '--outbox', outbox], {cwd: repo, timeout: 5000});
  const args = ['-B', 'scripts/mgj_inventory_deliver.py', '--store', 'ziyou', '--outbox', outbox,
    '--trust-config', trust, '--local-port', String(port)];
  for (const outcome of ['accepted', 'unchanged']) {
    const result = JSON.parse((await run(python, args, {cwd: repo, timeout: 10000})).stdout);
    assert.equal(result.result, outcome);
    assert.equal(result.readBatchId, first.readBatchId);
    assert.equal(result.payloadSha256, createHash('sha256').update(initial.payload).digest('hex'));
    assert.equal(result.cloudDelivered, false);
  }
  const view = await browserRead();
  assert.equal(view.status, 'success');
  assert.equal(view.rows[0].quantity, '-0.010000');
  assert.equal(view.rows[0].unit, null);
  const authorizedReads = transportCalls;
  await assert.rejects(browserRead(ziyou, {auth_account_id: 'a', operations_role: 'finance', auth_store_records: [xiangli]}), /未授权/);
  assert.equal(transportCalls, authorizedReads);

  const rivalA = state(-130000, -110000, 'failed');
  const rivalB = state(-120000, -115000, 'deferred');
  const rivals = await Promise.all([post(envelope(rivalA)), post(envelope(rivalB))]);
  assert.deepEqual(rivals.map(reply => reply.status).sort(), [200, 409]);
  const winner = rivals[0].status === 200 ? rivalA : rivalB;
  const unavailable = await browserRead();
  assert.equal(unavailable.status, winner.status);
  assert.deepEqual(unavailable.rows, []);
  assert.equal((await post(initial)).status, 409);
  const exactRetry = await post(envelope(winner));
  assert.equal((await exactRetry.json()).result, 'unchanged');
  const altered = {...winner, reason: 'different_reason'};
  assert.equal((await post(envelope(altered))).status, 409);
  assert.equal(await db(writeSql(input(expired), envelope(expired)), 'service_role'), 'expired');
  const second = state(-100000, -95000, 'deferred', xiangli);
  const secondStore = await Promise.all([post(envelope(second), xiangli.id), post(envelope(second), xiangli.id)]);
  assert.deepEqual((await Promise.all(secondStore.map(r => r.json()))).map(r => r.result).sort(), ['accepted', 'unchanged']);
  assert.equal((await browserRead(xiangli)).status, 'deferred');
  assert.equal((await browserRead()).status, winner.status);

  // Lose the HTTP response after the newer failure is committed. The source
  // cannot claim delivery until the exact same envelope is acknowledged.
  const failed = state(-80000, -75000, 'failed');
  fs.writeFileSync(sourceFile, JSON.stringify(envelope(failed)));
  await run(python, ['-B', 'scripts/mgj_inventory_outbox.py', '--store', 'ziyou', '--envelope', sourceFile,
    '--trust-config', trust, '--outbox', outbox], {cwd: repo, timeout: 5000});
  dropNextReceipt = true;
  await assert.rejects(run(python, args, {cwd: repo, timeout: 10000}), error =>
    JSON.parse(error.stdout).result === 'unconfirmed');
  assert.equal((await browserRead()).status, 'failed');
  assert.equal(JSON.parse((await run(python, args, {cwd: repo, timeout: 10000})).stdout).result, 'unchanged');
  assert.equal((await browserRead(xiangli)).status, 'deferred');
  const staleView = await readMgjInventory({session: {auth_account_id: 'a', operations_role: 'finance', auth_store_records: [ziyou]},
    store: ziyou, ...configuredMgjInventorySource({...config, store: ziyou, fetchImpl: rpc}), now: () => anchor + 300000});
  assert.equal(staleView.status, 'stale');
  assert.deepEqual(staleView.rows, []);
  console.log('Inventory relay passed: source CLI → loopback HTTP → isolated PG17 → scoped readback, ACL, signature and tampering, two-store scope, concurrent overlap/first insert, lost receipt and retry, failure states and expiry.');
} finally {
  server.close();
  if (started) execFileSync('docker', ['rm', '-f', '-v', name], {stdio: 'pipe', timeout: 12000});
  fs.rmSync(temp, {recursive: true, force: true}); // Only this test's dir.
}
