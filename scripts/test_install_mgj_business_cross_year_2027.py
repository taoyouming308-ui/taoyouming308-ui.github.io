import fcntl
import hashlib
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts import install_mgj_business_cross_year_2027 as release


class CrossYearInstallTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.source = self.root / 'source'
        self.runtime = self.root / 'runtime' / 'scripts'
        self.source.mkdir()
        self.runtime.mkdir(parents=True)
        self.backup = self.root / 'backup'
        self.locks = [self.root / 'detail.lock', self.root / 'consumption.lock']
        for lock in self.locks:
            lock.touch()
        self.state = self.runtime.parent / release.STATE
        self.state.write_text(json.dumps({'pairs': {'2026-synthetic': {'finalized': True}}}))
        self.original_state = self.state.read_bytes()
        self.original = {}
        self.candidate = {}
        for name in release.existing.FILES:
            old_data = f'# old {name}\n'.encode()
            new_data = f'# new {name}\n'.encode() if name in release.OLD else old_data
            (self.runtime / name).write_bytes(old_data)
            (self.runtime / name).chmod(0o640)
            (self.source / name).write_bytes(new_data)
            self.original[name] = old_data
            self.candidate[name] = new_data
        old = {n: hashlib.sha256(self.original[n]).hexdigest() for n in release.OLD}
        new = {n: hashlib.sha256(self.candidate[n]).hexdigest() for n in release.NEW}
        self.old = old
        self.new = new
        mocks = patch.multiple(release, OLD=old, NEW=new)
        mocks.start()
        self.addCleanup(mocks.stop)
        self.cron = '# unrelated\n' + release.existing.MARKER + '\n' + '\n'.join(
            line.format(runner=self.runtime / 'run_mgj_business_detail_2026.py',
                        log=self.runtime.parent / 'mgj_business_detail_2026.log')
            for line in release.existing.CRON
        ) + '\n'

    def run_cutover(self, decide=lambda *_: True):
        return release.cutover(self.source, self.runtime, self.locks, self.backup,
                               lambda: self.cron, decide, 90)

    def assert_runtime(self, wanted):
        self.assertEqual(self.state.read_bytes(), self.original_state)
        for name, data in wanted.items():
            self.assertEqual((self.runtime / name).read_bytes(), data)
            self.assertEqual((self.runtime / name).stat().st_mode & 0o777, 0o640)

    def test_exact_two_files_and_backups(self):
        untouched = {n: (self.runtime / n).stat().st_ino for n in self.original if n not in self.old}
        def decision(backup, token, deadline):
            for path in self.locks:
                with path.open('r+') as contender:
                    with self.assertRaises(BlockingIOError):
                        fcntl.flock(contender, fcntl.LOCK_EX | fcntl.LOCK_NB)
            for name in self.old:
                self.assertEqual((backup / name).read_bytes(), self.original[name])
            self.assertEqual((backup / release.STATE).read_bytes(), self.original_state)
            self.assertEqual((backup / 'crontab.before').read_text(), self.cron)
            self.assertEqual(json.loads((backup / 'ready.json').read_text())['token'], token)
            self.assertEqual(backup.stat().st_mode & 0o777, 0o700)
            return True
        result = self.run_cutover(decision)
        self.assertEqual(result['status'], 'installed')
        self.assertEqual(set(result['verified_files']), set(self.old))
        self.assert_runtime(self.candidate)
        for name, inode in untouched.items():
            self.assertEqual((self.runtime / name).stat().st_ino, inode)
        self.assertEqual(self.run_cutover()['status'], 'already_installed')

    def test_no_database_verification_no_replacement(self):
        self.assertEqual(self.run_cutover(lambda *_: False)['status'], 'not_installed')
        self.assert_runtime(self.original)

    def test_lock_contention_no_backup_or_replacement(self):
        for lock in self.locks:
            with lock.open('r+') as handle:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                with self.assertRaises(BlockingIOError):
                    self.run_cutover()
        self.assertFalse(self.backup.exists())
        self.assert_runtime(self.original)

    def test_unknown_or_mixed_preimage_no_replacement(self):
        n = next(iter(self.old))
        (self.runtime / n).write_bytes(self.candidate[n])
        with self.assertRaisesRegex(ValueError, 'unknown_or_mixed'):
            self.run_cutover()
        self.assertFalse(self.backup.exists())
        expected = dict(self.original, **{n:self.candidate[n]})
        self.assert_runtime(expected)

    def test_unrelated_runtime_drift_no_replacement(self):
        n = next(n for n in self.original if n not in self.old)
        (self.runtime / n).write_text('# drift')
        with self.assertRaisesRegex(ValueError, 'unrelated_runtime_drift'):
            self.run_cutover()
        self.assertFalse(self.backup.exists())

    def test_schedule_drift_after_preflight(self):
        def decide(*_):
            self.cron += '# changed elsewhere\n'
            return True
        with self.assertRaisesRegex(ValueError, 'state_schedule_or_runtime_changed'):
            self.run_cutover(decide)
        self.assert_runtime(self.original)

    def test_failure_after_replacement_rolls_back_even_failed_target(self):
        original_atomic = release.atomic_bytes
        def inject(target, data, mode):
            original_atomic(target, data, mode)
            if target.name == list(self.old)[-1] and data == self.candidate[target.name]:
                raise OSError('synthetic post-replace failure')
        with patch.object(release, 'atomic_bytes', side_effect=inject):
            with self.assertRaisesRegex(OSError, 'synthetic post-replace failure'):
                self.run_cutover()
        self.assert_runtime(self.original)

    def test_wrong_canonical_hash_no_replacement(self):
        n = next(iter(self.new))
        (self.source / n).write_text('# drift')
        with self.assertRaisesRegex(ValueError, 'canonical_candidate_mismatch'):
            self.run_cutover()
        self.assertFalse(self.backup.exists())
        self.assert_runtime(self.original)
