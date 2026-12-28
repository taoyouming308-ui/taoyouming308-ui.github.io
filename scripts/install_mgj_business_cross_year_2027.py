#!/usr/bin/env python3
"""Bounded two-file cutover for the 2027 date extension; no DB/network writes.

Run only from the reviewed current main after the release gates and actual
closed-store check. The existing detail and consumption locks stay held
through the separately authorized/verified database phase and file swap.
Neither cron nor persisted business state is modified by this installer.
"""
import argparse
import fcntl
import hashlib
import json
import os
import secrets
import shutil
import stat
import tempfile
import time
from contextlib import ExitStack
from pathlib import Path
try:
    from scripts import install_mgj_business_detail_2026 as existing
except ModuleNotFoundError:
    import install_mgj_business_detail_2026 as existing

OLD = {
    'run_mgj_business_detail_2026.py': 'b1b8ae6a49c9f53426149ac7e580657af0d807ff63b87c9a445a0b88a569f26d',
    'audit_mgj_daily_report_source.py': 'e85d6fdec64bfbe351354f23cf4792a673c776644dfa9481e1055fde1a7ce838',
}
NEW = {
    'run_mgj_business_detail_2026.py': '3a192d369f9808d559bbd286bce397546f07d0e915a3d41067bd63fd0503bbae',
    'audit_mgj_daily_report_source.py': '9ebe84a58be40e6a212289fbdcfe67d37f2f3ac9edf2a3de053e2cd755f180f6',
}
STATE = 'mgj_business_detail_2026_state.json'


def digest(path):
    if path.is_symlink() or not path.is_file():
        raise ValueError('missing_or_unsafe_file:' + path.name)
    return hashlib.sha256(path.read_bytes()).hexdigest()


def atomic_bytes(target, data, mode):
    fd, name = tempfile.mkstemp(dir=target.parent, prefix='.' + target.name + '.crossyear-')
    try:
        with os.fdopen(fd, 'wb') as stream:
            os.fchmod(stream.fileno(), mode)
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, target)
        fd_dir = os.open(target.parent, os.O_RDONLY)
        try:
            os.fsync(fd_dir)
        finally:
            os.close(fd_dir)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def private_write(path, text):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'w') as stream:
        stream.write(text)
        stream.flush()
        os.fsync(stream.fileno())


def verify_cron(cron, runtime):
    runner = runtime / 'run_mgj_business_detail_2026.py'
    log = runtime.parent / 'mgj_business_detail_2026.log'
    _, changed = existing.cron_candidate(cron, runner, log)
    if changed:
        raise ValueError('existing_schedule_not_exact')


def verify_sources(source, runtime):
    for name, sha in NEW.items():
        if digest(source / name) != sha:
            raise ValueError('canonical_candidate_mismatch:' + name)
        compile((source / name).read_bytes(), name, 'exec')
    for name in existing.FILES:
        if name not in OLD and digest(source / name) != digest(runtime / name):
            raise ValueError('unrelated_runtime_drift:' + name)
    actual = {name: digest(runtime / name) for name in OLD}
    if actual not in (OLD, NEW):
        raise ValueError('unknown_or_mixed_runtime_preimage')
    return actual


def cutover(source, runtime, lock_paths, backup, read_cron, await_decision, timeout=180):
    if not 45 <= timeout <= 300:
        raise ValueError('invalid_timeout')
    # Existing diagnostic installer uses this same lock order. No locking file
    # creation or cron replacement. Fail closed if either writer is active.
    with ExitStack() as stack:
        handles = []
        for path in lock_paths:
            fd = os.open(path, os.O_RDWR | os.O_NOFOLLOW)
            stack.callback(os.close, fd)
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            st = os.fstat(fd)
            if not stat.S_ISREG(st.st_mode):
                raise ValueError('invalid_lock')
            handles.append((path, fd, st.st_dev, st.st_ino))
        deadline = time.monotonic() + timeout
        cron = read_cron()
        verify_cron(cron, runtime)
        actual = verify_sources(source, runtime)
        if actual == NEW:
            return {'status': 'already_installed'}
        state = runtime.parent / STATE
        digest(state)
        if not isinstance(json.loads(state.read_text()).get('pairs'), dict):
            raise ValueError('invalid_state')
        backup.mkdir(mode=0o700)  # existing path is a hard failure
        preimages = {}
        for src in [*(runtime / name for name in OLD), state]:
            dst = backup / src.name
            before = digest(src)
            shutil.copy2(src, dst)
            os.chmod(dst, 0o600)
            if digest(dst) != before:
                raise ValueError('backup_verification_failed')
            preimages[src.name] = {'sha256': before, 'mode': stat.S_IMODE(src.stat().st_mode)}
        private_write(backup / 'crontab.before', cron)
        token = secrets.token_hex(16)
        private_write(backup / 'ready.json', json.dumps({
            'token': token, 'pid': os.getpid(), 'deadline_epoch': time.time() + max(0, deadline-time.monotonic()),
            'files': preimages, 'desired': NEW,
        }))
        # Only the release coordinator, after independent DB verification,
        # supplies the exact token. No marker means no replacement.
        if not await_decision(backup, token, deadline):
            return {'status': 'not_installed', 'backup': str(backup)}
        if time.monotonic() >= deadline - 20:
            raise ValueError('lock_budget_exhausted')
        for path, fd, dev, ino in handles:
            st = os.stat(path, follow_symlinks=False)
            if (st.st_dev, st.st_ino) != (dev, ino) or os.fstat(fd).st_ino != ino:
                raise ValueError('lock_replaced')
        if read_cron() != cron or digest(state) != preimages[STATE]['sha256'] or verify_sources(source, runtime) != OLD:
            raise ValueError('state_schedule_or_runtime_changed')
        for name in OLD:
            if digest(backup / name) != OLD[name]:
                raise ValueError('backup_changed')
        payloads = {name: (source / name).read_bytes() for name in NEW}
        if any(hashlib.sha256(data).hexdigest() != NEW[name] for name, data in payloads.items()):
            raise ValueError('candidate_changed_after_verification')
        updated = []
        try:
            for name in OLD:
                # Include target before replacement so a post-replace fsync
                # failure is recovered too.
                updated.append(name)
                atomic_bytes(runtime / name, payloads[name], preimages[name]['mode'])
                if digest(runtime / name) != NEW[name]:
                    raise ValueError('runtime_readback_failed')
            if verify_sources(source, runtime) != NEW or read_cron() != cron or digest(state) != preimages[STATE]['sha256']:
                raise ValueError('postcutover_verification_failed')
        except BaseException:
            failures = []
            for name in reversed(updated):
                try:
                    atomic_bytes(runtime / name, (backup / name).read_bytes(), preimages[name]['mode'])
                    if digest(runtime / name) != OLD[name]:
                        raise ValueError('rollback_readback_failed')
                except Exception:
                    failures.append(name)
            if failures:
                raise RuntimeError('runtime_recovery_required:' + ','.join(failures)) from None
            raise
        return {'status': 'installed', 'backup': str(backup), 'verified_files': list(NEW), 'cron_changed': False}


def wait_for_verified_database(backup, token, deadline):
    decision = backup / 'database-verified'
    abort = backup / 'abort'
    while time.monotonic() < deadline - 20:
        if abort.exists():
            return False
        if decision.exists():
            if decision.is_symlink() or decision.read_text().strip() != token:
                raise ValueError('invalid_database_verification_marker')
            return True
        time.sleep(0.25)
    return False


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument('--prepare', action='store_true')
    parser.add_argument('--backup', type=Path)
    parser.add_argument('--timeout', type=int, default=180)
    args = parser.parse_args(argv)
    if not args.prepare:
        print('dry-run: scoped date-extension cutover; no runtime reads or writes')
        return 0
    root = Path.home() / '.hermes'
    if not args.backup or args.backup.parent.resolve() != root.resolve():
        parser.error('--backup must be a fresh private child of ~/.hermes')
    result = cutover(Path(__file__).resolve().parent, root / 'scripts',
                     (root / 'mgj_business_detail_2026.lock', Path('/tmp/mgj_daily_consumption.lock')),
                     args.backup, existing.read_cron, wait_for_verified_database, args.timeout)
    print(json.dumps(result), flush=True)
    return 0 if result['status'] in ('installed', 'already_installed') else 2


if __name__ == '__main__':
    raise SystemExit(main())
