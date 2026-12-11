#!/usr/bin/env python3
"""Stage one verified signed inventory state in a PRIVATE LOCAL outbox.

No network, credentials, source reads, installation or scheduler. This is not
cloud delivery. A separately reviewed transport must preserve this ordering.
"""
import argparse
import base64
from datetime import datetime, timezone
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import tempfile

try:
    from scripts.mgj_inventory_source import STORE_MAPPINGS, InventoryFailure, decimal_text
except ModuleNotFoundError:
    from mgj_inventory_source import STORE_MAPPINGS, InventoryFailure, decimal_text

DOMAIN = b'mgj-inventory-read-v2\n'
MAX_ENVELOPE = 3 * 1024 * 1024
MAX_BODY = 2 * 1024 * 1024
COMMON = {'schemaVersion', 'source', 'status', 'storeId', 'companyId', 'mgjShopId',
          'readBatchId', 'readStartedAt', 'observedAt', 'sourceUpdatedAt', 'atomicSnapshot', 'rows'}
SUCCESS = {'consistency', 'consistencyFields', 'declaredTotal', 'beforeCount', 'afterCount'}
ROW = {'storeId', 'mgjShopId', 'mgjProductId', 'name', 'unit', 'quantity', 'safetyStock'}

def require(ok, reason):
    if not ok:
        raise InventoryFailure(reason)

def no_duplicate_keys(pairs):
    result = {}
    for k, v in pairs:
        require(k not in result, 'duplicate_json_key')
        result[k] = v
    return result

def parse_json(raw):
    return json.loads(raw, object_pairs_hook=no_duplicate_keys,
        parse_constant=lambda _: (_ for _ in ()).throw(InventoryFailure('invalid_json_number')))

def private_read(path, limit=MAX_ENVELOPE):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(stream.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and
                stat.S_IMODE(info.st_mode) == 0o600 and info.st_nlink == 1, 'private_file_unverified')
        raw = stream.read(limit + 1)
    require(len(raw) <= limit, 'inventory_file_too_large')
    return raw

def decode64(value, maximum):
    require(isinstance(value, str) and len(value) <= (maximum*4+2)//3 and
            re.fullmatch(r'[A-Za-z0-9_-]+', value), 'invalid_source_encoding')
    raw = base64.urlsafe_b64decode(value + '='*((-len(value)) % 4))
    require(len(raw) <= maximum and base64.urlsafe_b64encode(raw).rstrip(b'=').decode() == value,
            'invalid_source_encoding')
    return raw

def timestamp(value):
    require(isinstance(value, str) and re.fullmatch(
        r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?(?:Z|[+-][0-9]{2}:[0-9]{2})', value), 'invalid_inventory_time')
    return datetime.fromisoformat(value.replace('Z', '+00:00')).timestamp()

def verify_state(raw, trust, scope, now, fresh=True):
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
    envelope = parse_json(raw)
    require(isinstance(trust, dict) and set(trust) == {'keyId', 'publicKey'} and
            isinstance(trust['keyId'], str) and re.fullmatch(r'[A-Za-z0-9_-]{1,64}', trust['keyId']), 'invalid_inventory_trust')
    require(isinstance(envelope, dict) and set(envelope) == {'version', 'keyId', 'payload', 'signature'} and
            type(envelope['version']) is int and envelope['version'] == 2 and envelope['keyId'] == trust['keyId'], 'untrusted_inventory_source')
    key = decode64(trust['publicKey'], 32)
    signature, body = decode64(envelope['signature'], 64), decode64(envelope['payload'], MAX_BODY)
    require(len(key) == 32 and len(signature) == 64, 'untrusted_inventory_signature')
    Ed25519PublicKey.from_public_bytes(key).verify(signature, DOMAIN+trust['keyId'].encode()+b'\n'+body)
    batch = parse_json(body)
    require(isinstance(batch, dict), 'invalid_inventory_batch')
    status = batch.get('status')
    require(status in ('success', 'failed', 'deferred') and set(batch) == COMMON | (SUCCESS if status == 'success' else {'reason'}), 'inventory_field_not_allowed')
    require(type(batch['schemaVersion']) is int and batch['schemaVersion'] == 2 and batch['source'] == 'meiguanjia' and
            all(batch[k] == scope[k] for k in ['storeId', 'companyId', 'mgjShopId']) and
            isinstance(batch['readBatchId'], str) and 0 < len(batch['readBatchId']) <= 200 and
            batch['sourceUpdatedAt'] is None and batch['atomicSnapshot'] is False, 'inventory_scope_unverified')
    start, observed = timestamp(batch['readStartedAt']), timestamp(batch['observedAt'])
    require(0 <= observed-start <= 120 and observed <= now, 'invalid_inventory_time')
    require(not fresh or now < start+300, 'inventory_state_expired')
    rows = batch['rows']
    require(isinstance(rows, list) and len(rows) <= 5000, 'invalid_inventory_rows')
    if status != 'success':
        require(not rows and isinstance(batch['reason'], str) and re.fullmatch(r'[a-z_]{1,64}', batch['reason']), 'invalid_inventory_failure')
    else:
        require(batch['consistency'] == 'before_after_match' and batch['consistencyFields'] == ['id', 'name', 'num', 'unit'] and
                all(type(batch[k]) is int and batch[k] == len(rows) for k in ['declaredTotal', 'beforeCount', 'afterCount']), 'inventory_batch_incomplete')
        ids = set()
        for row in rows:
            require(isinstance(row, dict) and set(row) == ROW, 'inventory_field_not_allowed')
            require(row['storeId'] == scope['storeId'] and row['mgjShopId'] == scope['mgjShopId'] and
                    isinstance(row['mgjProductId'], str) and re.fullmatch(r'[1-9][0-9]{0,29}', row['mgjProductId']) and
                    row['mgjProductId'] not in ids and isinstance(row['name'], str) and row['name'].strip() and len(row['name']) <= 200 and
                    (row['unit'] is None or isinstance(row['unit'], str) and row['unit'].strip() and len(row['unit']) <= 200), 'invalid_inventory_row')
            ids.add(row['mgjProductId'])
            for key, signed in [('quantity', True), ('safetyStock', False)]:
                require(row[key] is None or isinstance(row[key], str), 'invalid_source_quantity')
                require(row[key] is None or re.fullmatch(r'-?[0-9]+(?:\.[0-9]+)?' if signed else r'[0-9]+(?:\.[0-9]+)?', row[key]), 'invalid_source_quantity')
                decimal_text(row[key], signed)
    canonical = json.dumps(envelope, ensure_ascii=False, separators=(',', ':')).encode() + b'\n'
    return batch, canonical

def private_directory(path):
    try:
        os.mkdir(path, 0o700)
    except FileExistsError:
        pass
    info = path.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid() and stat.S_IMODE(info.st_mode) == 0o700,
            'outbox_directory_unverified')

def atomic_replace(path, data):
    """Only current.json changes; partial temp files never become readable state."""
    fd, name = tempfile.mkstemp(prefix='.inventory-', suffix='.tmp', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, path)
        directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        if os.path.exists(name):
            os.unlink(name)  # Only our own temporary filename.

def stage_inventory(raw, trust, store, root, now=None):
    """One host-local serialized replacement, no cloud CAS or delivery claim."""
    require(store in STORE_MAPPINGS, 'inventory_scope_unverified')
    now = datetime.now(timezone.utc).timestamp() if now is None else now
    scope = STORE_MAPPINGS[store]
    require(len(raw) <= MAX_ENVELOPE, 'inventory_file_too_large')
    batch, canonical = verify_state(raw, trust, scope, now)
    root = Path(root).absolute()
    require(not root.resolve().is_relative_to((Path.home()/'.hermes').resolve()) and
            not root.resolve().is_relative_to(Path(__file__).resolve().parent.parent), 'outbox_runtime_path_rejected')
    private_directory(root)
    fd = os.open(root/'.writer.lock', os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    with os.fdopen(fd, 'r+b', buffering=0) as lock:
        info = os.fstat(lock.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and info.st_nlink == 1 and
                stat.S_IMODE(info.st_mode) == 0o600, 'outbox_lock_unverified')
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise InventoryFailure('outbox_writer_busy') from None
        folder = root
        for component in [scope['companyId'], scope['storeId'], 'inventory-read-v2']:
            folder = folder/component
            private_directory(folder)
        current = folder/'current.json'
        digest = hashlib.sha256(canonical).hexdigest()
        receipt = {'localOnly': True, 'cloudDelivered': False, 'store': store, 'status': batch['status'],
                   'readBatchId': batch['readBatchId'], 'sha256': digest, 'rows': len(batch['rows'])}
        if current.exists() or current.is_symlink():
            old, old_bytes = verify_state(private_read(current), trust, scope, now, fresh=False)
            if old_bytes == canonical:
                return dict(receipt, result='unchanged')
            require(batch['readBatchId'] != old['readBatchId'] and
                    timestamp(batch['readStartedAt']) > timestamp(old['observedAt']), 'outbox_older_or_overlapping_batch')
        atomic_replace(current, canonical)
        require(private_read(current) == canonical, 'outbox_readback_mismatch')
        return dict(receipt, result='staged')

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--envelope', type=Path, required=True)
    parser.add_argument('--trust-config', type=Path, required=True, help='0600 public-only JSON: keyId/publicKey')
    parser.add_argument('--store', choices=STORE_MAPPINGS, required=True)
    parser.add_argument('--outbox', type=Path, required=True)
    args = parser.parse_args()
    try:
        require(not any(p.resolve().is_relative_to(args.outbox.resolve()) for p in [args.envelope, args.trust_config]), 'outbox_input_alias_rejected')
        receipt = stage_inventory(private_read(args.envelope), parse_json(private_read(args.trust_config, 4096)), args.store, args.outbox)
    except Exception as error:
        # Crypto/OS exceptions may include private paths or bytes; never echo them.
        reason = str(error) if isinstance(error, InventoryFailure) and re.fullmatch(r'[a-z_]{1,64}', str(error)) else 'outbox_stage_failed'
        print(json.dumps({'localOnly': True, 'cloudDelivered': False, 'result': 'rejected', 'reason': reason}))
        return 1
    print(json.dumps(receipt))
    return 0

if __name__ == '__main__':
    raise SystemExit(main())
