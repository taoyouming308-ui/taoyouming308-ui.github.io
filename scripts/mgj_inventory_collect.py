#!/usr/bin/env python3
"""Finite private inventory collector. Never installed/scheduled by this script.

Only current observed read endpoints. Credentials stay in their existing 0600
session file. No relogin, retries, source writes, cloud writes or legacy key reuse.
"""
import argparse
import base64
import contextlib
from decimal import Decimal
from datetime import datetime, timezone
import fcntl
import hashlib
import json
import os
import re
from pathlib import Path
import subprocess
import time
import urllib.parse

try:
    from scripts.mgj_inventory_source import ACTIONS, STORE_MAPPINGS, InventoryDeferred, InventoryFailure, collect_inventory, unavailable_batch
except ModuleNotFoundError:
    from mgj_inventory_source import ACTIONS, STORE_MAPPINGS, InventoryDeferred, InventoryFailure, collect_inventory, unavailable_batch

HOME = Path.home() / '.hermes'
HOST = 'vip12.meiguanjia.net'
DOMAIN = b'mgj-inventory-read-v2\n'
def private_write(path, data):
    fd = os.open(path, os.O_CREAT | os.O_TRUNC | os.O_WRONLY, 0o600)
    os.fchmod(fd, 0o600)
    with os.fdopen(fd, 'wb') as f:
        f.write(data)

def read_ledger(path):
    try:
        return [json.loads(line) for line in path.read_text().splitlines()]
    except FileNotFoundError:
        return []

def source_priority():
    try:
        try:
            from scripts.sync_mgj_daily_electronic_sources import daily_sync_due, read_daily_sync_state
        except ModuleNotFoundError:
            from sync_mgj_daily_electronic_sources import daily_sync_due, read_daily_sync_state
        return daily_sync_due(read_daily_sync_state())
    except Exception:
        return True

def existing_source_lock(path):
    import stat
    fd = None
    try:
        fd = os.open(path, os.O_RDWR | getattr(os,'O_NOFOLLOW',0) | getattr(os,'O_CLOEXEC',0))
        opened, current = os.fstat(fd), Path(path).lstat()
        if not stat.S_ISREG(opened.st_mode) or opened.st_uid!=os.getuid() or opened.st_mode & 0o022 or opened.st_nlink!=1 or (opened.st_dev,opened.st_ino)!=(current.st_dev,current.st_ino):
            raise InventoryDeferred('source_lock_unverified')
        stream = os.fdopen(fd,'r+b',buffering=0)
        fd = None
        return stream
    except OSError:
        raise InventoryDeferred('source_lock_unavailable') from None
    finally:
        if fd is not None:
            os.close(fd)

@contextlib.contextmanager
def inventory_source_turn():
    """Join the frozen current arbiter protocol; only open existing lock inodes."""
    try:
        try:
            from scripts import mgj_source_turns as turns
        except ModuleNotFoundError:
            import mgj_source_turns as turns
        import stat
        runtime = HOME/'scripts'
        if hashlib.sha256((runtime/'mgj_source_turns.py').read_bytes()).digest()!=hashlib.sha256(Path(turns.__file__).read_bytes()).digest():
            raise InventoryDeferred('source_turn_unverified')
        booking = runtime/'sync_mgj_bookings.py'
        info = booking.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.getuid() or info.st_mode & 0o022 or hashlib.sha256(booking.read_bytes()).hexdigest()!=turns.EXPECTED_BOOKING_SHA256:
            raise InventoryDeferred('source_turn_unverified')
        lock_root = HOME/'mgj_source_turns'
        directory = lock_root.lstat()
        if not stat.S_ISDIR(directory.st_mode) or directory.st_uid!=os.getuid() or stat.S_IMODE(directory.st_mode)!=0o700:
            raise InventoryDeferred('source_turn_unverified')
        for name in ['booking-intent.lock','request.lock']:
            info=(lock_root/name).lstat()
            if stat.S_IMODE(info.st_mode)!=0o600:
                raise InventoryDeferred('source_turn_unverified')
        def acquire(lock):
            try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            except BlockingIOError:raise InventoryDeferred('source_turn_busy') from None
        def booking_pending():
            with existing_source_lock(lock_root/'booking-intent.lock') as intent:
                acquire(intent)
        # Match reviewed customer_request ordering: intent check, request lock,
        # intent recheck. Never hold intent while performing inventory traffic.
        booking_pending()
        with existing_source_lock(lock_root/'request.lock') as request:
            acquire(request)
            booking_pending()
            yield
    except InventoryFailure:
        raise
    except Exception:
        raise InventoryDeferred('source_turn_unverified') from None

class SourceTransport:
    def __init__(self, ledger, evidence_dir=None, priority=source_priority, session_path=None, lock_paths=None, turn_context=inventory_source_turn):
        self.ledger = Path(ledger)
        self.evidence_dir = Path(evidence_dir) if evidence_dir else None
        self.priority = priority
        self.turn_context = turn_context
        self.session_path = Path(session_path) if session_path else HOME / 'meiguanjia-config.json'
        self.session_identity = None
        self.last_end = None
        self.request_count = 0
        self.lock_paths = lock_paths or ['/tmp/sync_mgj_bookings.lock', '/tmp/sync_mgj_all.lock', '/tmp/mgj_daily_consumption.lock']

    def guard(self, deadline):
        if time.monotonic() + 1 >= deadline:
            raise InventoryDeferred('inventory_budget')
        if self.priority():
            raise InventoryDeferred('daily_sync_priority')
        if not 4 <= time.time() % 60 <= 47:
            raise InventoryDeferred('near_booking_tick')
        recent = [r for r in read_ledger(self.ledger) if 0 <= time.time()-r['epoch'] < 3600]
        if any(r.get('blocked') for r in recent):
            raise InventoryDeferred('inventory_source_cooldown')
        fail = HOME / 'mgj_data/.api_fail_count'
        call_log = HOME / 'mgj_data/.api_call_log'
        try:
            blocked = fail.exists() and int(fail.read_text().strip()) >= 3
            count = sum(0 <= time.time()-float(x) < 3600 for x in call_log.read_text().splitlines() if x.strip()) if call_log.exists() else 0
        except (OSError, ValueError):
            raise InventoryDeferred('source_state_unavailable') from None
        if blocked or count+len(recent) >= 20 or len(recent) >= 16:
            raise InventoryDeferred('source_rate_limit')

    def __call__(self, kind, payload, scope, deadline):
        if kind not in ACTIONS:
            raise InventoryFailure('non_read_action_rejected')
        self.guard(deadline)
        if self.last_end is not None:
            gap = 2 - (time.monotonic()-self.last_end)
            if gap > 0:
                time.sleep(min(gap, max(0, deadline-time.monotonic())))  # Outside all source/session locks.
        self.guard(deadline)
        with contextlib.ExitStack() as stack:
            for path in self.lock_paths:
                lock = stack.enter_context(existing_source_lock(path))
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    raise InventoryDeferred('source_busy') from None
            stack.enter_context(self.turn_context())
            self.guard(deadline)
            if self.session_path.stat().st_mode & 0o077:
                raise InventoryFailure('session_file_mode_unverified')
            cfg = json.loads(self.session_path.read_text())
            if cfg.get('server') != HOST or str(cfg.get('shop_id')) != '1009951' or not cfg.get('cookies'):
                raise InventoryFailure('source_session_unverified')
            identity = hashlib.sha256(cfg['cookies'].encode()).digest()
            if self.session_identity is not None and self.session_identity != identity:
                raise InventoryDeferred('session_changed_during_read')
            self.session_identity = identity
            headers = {'Cookie': cfg['cookies'], 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                'Origin': 'https://'+HOST, 'Referer': 'https://'+HOST+'/shair/components/stock/index.html#/stockBill',
                'X-Requested-With': 'XMLHttpRequest', 'Accept': 'application/json, text/plain, */*'}
            for part in cfg['cookies'].split(';'):
                key, sep, value = part.strip().partition('=')
                if sep and key == 'token':
                    headers['Token'] = value
            data = None
            if kind != 'metadata':
                headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8'
                data = urllib.parse.urlencode({'jsonObj': json.dumps(payload), 'shopid': scope['mgjShopId'] if kind == 'list' else '', '_t': str(int(time.time()*1000))}).encode()
            receipt = {'epoch': time.time(), 'kind': kind, 'shopId': scope['mgjShopId']}
            try:
                def quoted(value):
                    if not isinstance(value, str) or any(ord(c)<32 or ord(c)==127 for c in value):
                        raise InventoryFailure('invalid_source_header')
                    return '"'+value.replace('\\', '\\\\').replace('"', '\\"')+'"'
                config = 'url = '+quoted('https://'+HOST+'/shair/'+ACTIONS[kind])+'\n'
                config += ''.join('header = '+quoted(k+': '+v)+'\n' for k,v in headers.items())
                if data is not None:
                    config += 'data = '+quoted(data.decode())+'\n'
                # Credentials and body travel through stdin, never process arguments.
                # curl max-time and subprocess timeout both cap total wall-clock time.
                remaining = max(1, min(8, deadline-time.monotonic()))
                reply = subprocess.run(['/usr/bin/curl', '--silent', '--show-error', '--config', '-',
                    '--noproxy', HOST, '--proto', '=https', '--max-redirs', '0',
                    '--max-time', str(remaining), '--max-filesize', '8000000', '--write-out', '\n%{http_code}'],
                    input=config.encode(), capture_output=True, timeout=remaining+0.5)
                raw, separator, status = reply.stdout.rpartition(b'\n')
                code = int(status) if separator and len(status)==3 and status.isdigit() else 0
                if code in (401,403,429):
                    receipt['blocked'] = True
                if reply.returncode or code!=200 or len(raw)>8_000_000:
                    raise InventoryFailure('source_http_incomplete')
                result = json.loads(raw, parse_float=Decimal, parse_constant=lambda _: (_ for _ in ()).throw(ValueError('nonfinite_source_number')))
                receipt['sha256'] = hashlib.sha256(raw).hexdigest()
                if not isinstance(result, dict) or type(result.get('code')) is not int or result['code'] != 0:
                    receipt['blocked'] = True
                    raise InventoryFailure('source_not_accepted')
                if self.evidence_dir:
                    self.evidence_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
                    private_write(self.evidence_dir / (str(int(receipt['epoch']*1000))+'-'+kind+'.json'), raw)
                return result
            except InventoryFailure:
                raise
            except Exception:
                raise InventoryFailure('source_transport_incomplete') from None
            finally:
                self.last_end = time.monotonic()
                self.request_count += 1
                fd = os.open(self.ledger, os.O_CREAT | os.O_APPEND | os.O_WRONLY, 0o600)
                with os.fdopen(fd, 'a') as log:
                    log.write(json.dumps(receipt)+'\n')

def sign_inventory_batch(batch, key_path, key_id):
    from cryptography.hazmat.primitives import serialization
    key_path = Path(key_path).resolve()
    if key_path.is_relative_to(HOME.resolve()):
        raise InventoryFailure('existing_business_key_reuse_rejected')
    if key_path.stat().st_mode & 0o077:
        raise InventoryFailure('private_key_mode_unverified')
    key = serialization.load_pem_private_key(key_path.read_bytes(), password=None)
    return sign_inventory_with_key(batch, key, key_id)

def sign_inventory_with_key(batch, key, key_id):
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,64}', key_id):
        raise InventoryFailure('invalid_source_key_id')
    if not isinstance(key, Ed25519PrivateKey):
        raise InventoryFailure('invalid_source_key')
    raw = json.dumps(batch, ensure_ascii=False, separators=(',', ':')).encode()
    if len(raw) > 2*1024*1024:
        raise InventoryFailure('source_too_large')
    b64 = lambda x: base64.urlsafe_b64encode(x).rstrip(b'=').decode()
    return {'version': 2, 'keyId': key_id, 'payload': b64(raw), 'signature': b64(key.sign(DOMAIN+key_id.encode()+b'\n'+raw))}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--store', choices=STORE_MAPPINGS, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--ledger', type=Path, required=True)
    parser.add_argument('--evidence-dir', type=Path)
    signing = parser.add_mutually_exclusive_group()
    signing.add_argument('--signing-key', type=Path)
    signing.add_argument('--keychain-signer', action='store_true', help='read the dedicated pre-provisioned macOS signer')
    parser.add_argument('--key-id')
    args = parser.parse_args()
    if bool(args.signing_key) != bool(args.key_id):
        parser.error('signing-key and key-id must be supplied together')
    keychain_key, keychain_id = None, None
    if args.keychain_signer:
        try:
            try:
                from scripts.mgj_inventory_keychain import inspect_signer, public_identity
            except ModuleNotFoundError:
                from mgj_inventory_keychain import inspect_signer, public_identity
            keychain_key, _ = inspect_signer()
            keychain_id = public_identity(keychain_key)['keyId']
        except Exception:
            parser.error('dedicated Keychain signer unavailable; no source request was made')
    protected = HOME.resolve()
    destinations = [args.output, args.ledger] + ([args.evidence_dir] if args.evidence_dir else [])
    if any(p.resolve().is_relative_to(protected) for p in destinations) or args.output.resolve() == args.ledger.resolve() or (args.signing_key and any(p.resolve() == args.signing_key.resolve() for p in destinations)):
        parser.error('output/ledger/evidence must be separate private task paths, outside existing runtime/credential storage')
    args.output.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    args.ledger.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    transport = SourceTransport(args.ledger, args.evidence_dir)
    scope = STORE_MAPPINGS[args.store]
    started = datetime.now(timezone.utc).isoformat()
    try:
        with open('/tmp/mgj_inventory_read.lock', 'a') as own_lock:
            try:
                fcntl.flock(own_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise InventoryDeferred('inventory_reader_busy') from None
            batch = collect_inventory(transport, scope)
    except (InventoryFailure, OSError, ValueError) as error:
        status = 'deferred' if isinstance(error, InventoryDeferred) else 'failed'
        reason = str(error) if re.fullmatch(r'[a-z_]{1,64}', str(error)) else 'source_unavailable'
        batch = unavailable_batch(scope, status, reason, started, datetime.now(timezone.utc).isoformat())
    output = batch
    if keychain_key is not None:
        output = sign_inventory_with_key(batch, keychain_key, keychain_id)
    elif args.signing_key:
        output = sign_inventory_batch(batch, args.signing_key, args.key_id)
    private_write(args.output, (json.dumps(output, ensure_ascii=False)+'\n').encode())
    print(json.dumps({'status': batch['status'], 'store': args.store, 'rows': len(batch['rows']), 'requests': transport.request_count, 'signed': bool(args.signing_key or keychain_key), 'reason': batch.get('reason')}))

if __name__ == '__main__':
    main()
