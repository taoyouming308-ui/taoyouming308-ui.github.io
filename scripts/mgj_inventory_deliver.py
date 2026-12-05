#!/usr/bin/env python3
"""Deliver one current, verified inventory envelope to its fixed ingest endpoint."""

import argparse
from datetime import datetime, timezone
import hashlib
import http.client
import json
from pathlib import Path
import ssl
import sys

try:
    from scripts.mgj_inventory_outbox import private_read, parse_json, verify_state
    from scripts.mgj_inventory_source import STORE_MAPPINGS, InventoryFailure
except ModuleNotFoundError:
    from mgj_inventory_outbox import private_read, parse_json, verify_state
    from mgj_inventory_source import STORE_MAPPINGS, InventoryFailure

PROJECT_HOST = 'pdssrmpeiuwvxzsgschm.supabase.co'
INGEST_PATH = '/functions/v1/mgj-inventory-ingest'

def deliver(store, outbox, trust, local_port=None):
    scope = STORE_MAPPINGS[store]
    current = outbox / scope['companyId'] / scope['storeId'] / 'inventory-read-v2' / 'current.json'
    batch, canonical = verify_state(private_read(current), trust, scope, datetime.now(timezone.utc).timestamp())
    envelope = parse_json(canonical)
    expected = {
        'storeId': scope['storeId'], 'readBatchId': batch['readBatchId'],
        'payloadSha256': hashlib.sha256(envelope['payload'].encode('ascii')).hexdigest(),
    }
    if local_port is None:
        connection = http.client.HTTPSConnection(PROJECT_HOST, timeout=7, context=ssl.create_default_context())
    else:
        connection = http.client.HTTPConnection('127.0.0.1', port=local_port, timeout=7)
    try:
        # http.client neither follows redirects nor uses proxy or credential env vars.
        connection.request('POST', INGEST_PATH, body=canonical, headers={
            'Content-Type': 'application/json', 'Accept': 'application/json',
            'X-MGJ-Inventory-Store': scope['storeId'],
        })
        response = connection.getresponse()
        if response.status != 200:
            if response.status == 409:
                raise InventoryFailure('relay_conflict')
            if response.status == 410:
                raise InventoryFailure('relay_expired')
            raise InventoryFailure('relay_not_confirmed')
        raw = response.read(4097)
        if len(raw) > 4096:
            raise InventoryFailure('relay_receipt_unverified')
        receipt = parse_json(raw)
        if not isinstance(receipt, dict) or set(receipt) != set(expected) | {'result'} or any(
            receipt.get(key) != value for key, value in expected.items()
        ) or receipt['result'] not in ('accepted', 'unchanged'):
            raise InventoryFailure('relay_receipt_unverified')
        return dict(receipt, store=store, cloudDelivered=local_port is None)
    finally:
        connection.close()

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--store', choices=STORE_MAPPINGS, required=True)
    parser.add_argument('--outbox', type=Path, required=True)
    parser.add_argument('--trust-config', type=Path, required=True)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument('--local-port', type=int, help='synthetic loopback test endpoint only')
    target.add_argument('--production', action='store_true', help='explicit hosted delivery after activation is authorized')
    args = parser.parse_args()
    if args.local_port is not None and not 1 <= args.local_port <= 65535:
        parser.error('local port must be between 1 and 65535')
    try:
        trust = parse_json(private_read(args.trust_config, 4096))
        receipt = deliver(args.store, args.outbox, trust, args.local_port)
    except (InventoryFailure, OSError, ValueError, http.client.HTTPException) as error:
        known = {'inventory_state_expired', 'relay_conflict', 'relay_expired', 'relay_not_confirmed', 'relay_receipt_unverified'}
        reason = str(error) if isinstance(error, InventoryFailure) and str(error) in known else 'relay_not_confirmed'
        print(json.dumps({'result': 'unconfirmed', 'reason': reason}))
        return 1
    except Exception:
        print(json.dumps({'result': 'unconfirmed', 'reason': 'relay_not_confirmed'}))
        return 1
    print(json.dumps(receipt))
    return 0

if __name__ == '__main__':
    sys.exit(main())
