#!/usr/bin/env node
// Offline amount/unit reconciliation. Login and permission evidence is collected separately.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createVerifiedMgjInventoryReader} from '../supabase/functions/_shared/mgj-inventory-envelope.mjs';
import {inventoryTime, projectMgjReadBatch} from '../supabase/functions/_shared/mgj-inventory-read.mjs';

const COMPANY = '02463a53-dfdb-4291-b04d-dd1d85f9d998';
const STORES = new Map([
  ['ziyou', {storeId: 'ea7e281f-a254-4664-bb03-cf1acf48d79d', mgjShopId: '1009951', name: '自由手艺人'}],
  ['xiangli', {storeId: '8d057980-ff8f-4b2c-9c7f-4dd23a568f35', mgjShopId: '1837032', name: '向里造型'}],
]);
const ROLES = new Set(['shareholder', 'finance']);
const HEADER = ['schemaVersion', 'source', 'storeId', 'mgjShopId', 'status', 'complete', 'readBatchId',
  'readStartedAt', 'observedAt', 'sourceUpdatedAt', 'validUntil', 'atomicSnapshot', 'consistency', 'consistencyFields', 'total'];

function assert(ok, code) {
  if (!ok) throw Error(code);
}

function localJson(file, maximum, mustBePrivate) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const info = fs.fstatSync(fd);
    assert(info.isFile() && info.nlink === 1 && info.size <= maximum, 'unverified_local_evidence_file');
    if (mustBePrivate) assert(info.uid === process.getuid() && (info.mode & 0o777) === 0o600, 'private_evidence_file_required');
    const raw = Buffer.alloc(maximum + 1);
    let size = 0;
    while (size <= maximum) {
      const n = fs.readSync(fd, raw, size, raw.length - size);
      if (!n) break;
      size += n;
    }
    assert(size <= maximum, 'evidence_file_too_large');
    return JSON.parse(raw.subarray(0, size).toString('utf8'));
  } finally {
    fs.closeSync(fd);
  }
}

function sameRow(received, expected) {
  if (!received || typeof received !== 'object' || Array.isArray(received)) return false;
  const keys = Object.keys(expected);
  return Object.keys(received).length === keys.length && keys.every(key => received[key] === expected[key]);
}

async function verify(manifestFile) {
  const directory = fs.realpathSync(path.dirname(manifestFile));
  const config = localJson(manifestFile, 8192, true);
  assert(config.mode === 'rehearsal' || config.mode === 'formal-evidence', 'readback_mode_required');
  const trust = config.publicTrust;
  assert(trust && typeof trust.keyId === 'string' && typeof trust.publicKey === 'string', 'public_trust_required');
  if (config.mode === 'formal-evidence') {
    const publicBytes = Buffer.from(trust.publicKey, 'base64url');
    const fingerprint = createHash('sha256').update(publicBytes).digest('hex');
    assert(publicBytes.length === 32 && trust.publicKey === publicBytes.toString('base64url')
      && trust.keyId === 'mgj-inventory-prod-' + fingerprint.slice(0, 20)
      && trust.publicKeySha256 === fingerprint, 'production_signer_required');
  }
  assert(Array.isArray(config.checks) && config.checks.length === 4, 'four_role_store_checks_required');
  const file = (name, max) => {
    // One directory holds the explicitly exported evidence files. No external paths are followed.
    assert(typeof name === 'string' && /^[a-zA-Z0-9_-]{1,90}\.json$/.test(name), 'evidence_filename_invalid');
    return localJson(path.join(directory, name), max, true);
  };
  const checked = new Set();
  const results = [];
  for (const entry of config.checks) {
    const store = STORES.get(entry.store);
    assert(store && ROLES.has(entry.role), 'invalid_role_or_store_in_check');
    const label = entry.store + '/' + entry.role;
    assert(!checked.has(label), 'duplicate_role_store_check');
    checked.add(label);
    const readAt = inventoryTime(entry.readAt);
    assert(Number.isFinite(readAt) && readAt <= Date.now(), 'invalid_readback_time');

    const scope = {companyId: COMPANY, ...store, verified: true};
    const envelope = file(entry.envelopeFile, 3 * 1024 * 1024);
    const reader = createVerifiedMgjInventoryReader({...trust, readEnvelope: async () => envelope, requireCanonicalBody: true});
    const expected = projectMgjReadBatch(await reader(scope), scope, readAt);
    assert(expected.status === 'success', 'source_must_be_fresh_at_readback');

    const actual = file(entry.readbackFile, 4 * 1024 * 1024);
    assert(actual && actual.store === store.name && HEADER.every(key => JSON.stringify(actual[key]) === JSON.stringify(expected[key])),
      'readback_store_batch_or_status_mismatch');
    assert(Array.isArray(actual.rows) && actual.rows.length === expected.rows.length, 'readback_row_count_mismatch');
    const expectedById = new Map(expected.rows.map(row => [row.mgjProductId, row]));
    for (const row of actual.rows) {
      const match = expectedById.get(row?.mgjProductId);
      assert(match && sameRow(row, match), 'readback_product_quantity_or_unit_mismatch');
      expectedById.delete(row.mgjProductId);
    }
    results.push({store: store.name, operatorRole: entry.role, readAt: entry.readAt, readBatchId: expected.readBatchId,
      rows: expected.rows.length, unknownQuantity: expected.rows.filter(row => row.quantity === null).length,
      unknownUnit: expected.rows.filter(row => row.unit === null).length, validUntil: expected.validUntil});
  }
  return {status:'matched', mode:config.mode, verifiesLiveLogin:false, results};
}

if (process.argv.length !== 4 || process.argv[2] !== '--manifest') {
  console.log(JSON.stringify({status:'rejected', reason:'manifest_path_required'}));
  process.exitCode = 1;
} else {
  try {
    console.log(JSON.stringify(await verify(process.argv[3])));
  } catch (error) {
    // Never dump inventory rows, file content, paths or technical errors.
    const known = new Set(['unverified_local_evidence_file','private_evidence_file_required','evidence_file_too_large','readback_mode_required',
      'public_trust_required','production_signer_required','four_role_store_checks_required','evidence_filename_invalid','invalid_role_or_store_in_check',
      'duplicate_role_store_check','invalid_readback_time','source_must_be_fresh_at_readback','readback_store_batch_or_status_mismatch',
      'readback_row_count_mismatch','readback_product_quantity_or_unit_mismatch']);
    console.log(JSON.stringify({status:'rejected',reason:known.has(error.message)?error.message:'readback_evidence_unverified'}));
    process.exitCode = 1;
  }
}
