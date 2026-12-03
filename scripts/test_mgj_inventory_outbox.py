"""Synthetic, private local files only. No source calls, real locks or cloud."""
import base64
from copy import deepcopy
from datetime import datetime, timezone, timedelta
import fcntl
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from scripts import mgj_inventory_outbox as box
from scripts.mgj_inventory_collect import sign_inventory_batch
from scripts.mgj_inventory_source import STORE_MAPPINGS, unavailable_batch

SCOPE = STORE_MAPPINGS['ziyou']
START = datetime(2026, 12, 3, 0, 0, tzinfo=timezone.utc)

def batch(offset=0, state='success', scope=SCOPE):
    start = START + timedelta(seconds=offset)
    common = unavailable_batch(scope, 'deferred' if state=='success' else state,
        'source_busy', start.isoformat(), (start+timedelta(seconds=10)).isoformat())
    if state != 'success':
        return common
    common.pop('reason')
    common.update(status='success', consistency='before_after_match', consistencyFields=['id', 'name', 'num', 'unit'],
        declaredTotal=2, beforeCount=2, afterCount=2, rows=[
            dict(storeId=scope['storeId'],mgjShopId=scope['mgjShopId'],mgjProductId='1',name='合成商品',unit=None,quantity=None,safetyStock='0'),
            dict(storeId=scope['storeId'],mgjShopId=scope['mgjShopId'],mgjProductId='2',name='合成商品2',unit='克',quantity='-0.001000',safetyStock='3')])
    return common

class OutboxTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.key = Ed25519PrivateKey.generate()
        self.key_path = self.root/'synthetic-key.pem'
        self.key_path.write_bytes(self.key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
        self.key_path.chmod(0o600)
        public = self.key.public_key().public_bytes(serialization.Encoding.Raw,serialization.PublicFormat.Raw)
        self.trust = {'keyId':'synthetic-outbox','publicKey':base64.urlsafe_b64encode(public).rstrip(b'=').decode()}
        self.outbox = self.root/'outbox'
        self.current = self.outbox/SCOPE['companyId']/SCOPE['storeId']/'inventory-read-v2/current.json'
        self.now = (START+timedelta(seconds=200)).timestamp()
    def tearDown(self):
        self.temp.cleanup()
    def signed(self, data=None):
        return json.dumps(sign_inventory_batch(data or batch(),self.key_path,self.trust['keyId'])).encode()
    def stage(self, data=None, **kwargs):
        return box.stage_inventory(self.signed(data),self.trust,'ziyou',self.outbox,now=kwargs.pop('now',self.now),**kwargs)
    def test_valid_signature_exact_decimals_unknowns_and_private_atomic_readback(self):
        with patch('socket.socket',side_effect=AssertionError('network forbidden')):
            receipt = self.stage()
        data,_ = box.verify_state(self.current.read_bytes(),self.trust,SCOPE,self.now)
        self.assertEqual([r['quantity'] for r in data['rows']],[None,'-0.001000'])
        self.assertTrue(receipt['localOnly']);self.assertFalse(receipt['cloudDelivered'])
        self.assertEqual(receipt['result'],'staged')
        self.assertEqual(self.current.stat().st_mode & 0o777,0o600)
        for directory in [self.outbox,self.current.parent,self.current.parent.parent]:
            self.assertEqual(directory.stat().st_mode & 0o777,0o700)
        self.assertNotIn('quantity',json.dumps(receipt))
    def test_same_signed_bytes_idempotent_but_never_extend_expiry(self):
        data=batch();self.stage(data)
        before=self.current.stat().st_mtime_ns
        self.assertEqual(self.stage(data)['result'],'unchanged')
        self.assertEqual(self.current.stat().st_mtime_ns,before)
        with self.assertRaisesRegex(ValueError,'expired'):self.stage(data,now=START.timestamp()+300)
        self.assertEqual(self.current.stat().st_mtime_ns,before)
    def test_new_failure_and_deferral_replace_success_with_empty_rows(self):
        self.stage()
        for offset,state in [(30,'deferred'),(60,'failed'),(90,'success')]:
            self.stage(batch(offset,state))
            data,_=box.verify_state(self.current.read_bytes(),self.trust,SCOPE,self.now)
            self.assertEqual(data['status'],state)
            self.assertEqual(len(data['rows']),2 if state=='success' else 0)
    def test_old_overlapping_and_reused_batch_id_do_not_replace_newer_state(self):
        newer=batch(60,'failed');self.stage(newer);original=self.current.read_bytes()
        reused=batch(100);reused['readBatchId']=newer['readBatchId']
        for old in [batch(),batch(65),reused]:
            with self.assertRaisesRegex(ValueError,'older_or_overlapping'):self.stage(old)
            self.assertEqual(self.current.read_bytes(),original)
    def test_incomplete_duplicate_ids_costs_credentials_and_unknown_fields_rejected(self):
        for mutate in [lambda b:b.update(declaredTotal=3),lambda b:b['rows'].append(b['rows'][0]),
                       lambda b:b['rows'][0].update(inprice='123'),lambda b:b.update(cookies='secret'),
                       lambda b:b['rows'][0].update(quantity=0),lambda b:b['rows'][0].update(safetyStock='-1'),
                       lambda b:b['rows'][0].update(quantity='٠'),lambda b:b['rows'][0].update(safetyStock='-0')]:
            data=batch();mutate(data)
            with self.assertRaises(ValueError):self.stage(data)
        self.assertFalse(self.outbox.exists())
    def test_cross_store_company_product_and_untrusted_signature_rejected(self):
        for data in [batch(scope=STORE_MAPPINGS['xiangli']),dict(batch(),companyId='other')]:
            with self.assertRaises(ValueError):self.stage(data)
        data=batch();data['rows'][0]['mgjShopId']='1837032'
        with self.assertRaises(ValueError):self.stage(data)
        raw=json.loads(self.signed());raw['signature']=base64.urlsafe_b64encode(b'0'*64).rstrip(b'=').decode()
        with self.assertRaises(Exception):box.stage_inventory(json.dumps(raw).encode(),self.trust,'ziyou',self.outbox,self.now)
        self.assertFalse(self.outbox.exists())
    def test_old_future_invalid_long_interval_and_failure_rows_rejected(self):
        data=batch();data['readStartedAt']='2026-02-30T00:00:00Z'
        bad_failure=batch(0,'failed');bad_failure['rows']=batch()['rows']
        long=batch();long['observedAt']=(START+timedelta(seconds=121)).isoformat()
        for value in [batch(-300),batch(300),data,long,bad_failure]:
            with self.assertRaises(ValueError):self.stage(value)
        self.assertFalse(self.outbox.exists())
    def test_current_corruption_or_trust_rotation_requires_explicit_recovery(self):
        self.stage();self.current.write_bytes(b'broken')
        with self.assertRaises(ValueError):self.stage(batch(30))
        self.assertEqual(self.current.read_bytes(),b'broken')
    def test_failed_atomic_replacement_preserves_old_bytes_and_removes_only_own_temp(self):
        self.stage();original=self.current.read_bytes()
        with patch.object(box.os,'replace',side_effect=OSError('synthetic disk failure')):
            with self.assertRaises(OSError):self.stage(batch(30))
        self.assertEqual(self.current.read_bytes(),original)
        self.assertEqual(list(self.current.parent.glob('.inventory-*.tmp')),[])
    def test_writer_lock_busy_fails_without_replacing_or_deleting_lock(self):
        self.stage();original=self.current.read_bytes();lock=self.outbox/'.writer.lock'
        identity=lock.stat().st_ino
        with lock.open('r+b') as stream:
            fcntl.flock(stream,fcntl.LOCK_EX|fcntl.LOCK_NB)
            with self.assertRaisesRegex(ValueError,'writer_busy'):self.stage(batch(30))
        self.assertEqual(lock.stat().st_ino,identity);self.assertEqual(self.current.read_bytes(),original)
    def test_separate_cli_process_cannot_overtake_active_local_writer(self):
        # Actual process boundary, actual current clock, entirely synthetic data.
        current=datetime.now(timezone.utc)
        data=batch();data['readStartedAt']=(current-timedelta(seconds=5)).isoformat();data['observedAt']=(current-timedelta(seconds=2)).isoformat()
        self.stage(data,now=current.timestamp())
        newer=batch();newer['readStartedAt']=(current-timedelta(seconds=1)).isoformat();newer['observedAt']=current.isoformat()
        envelope=self.root/'envelope.json';envelope.write_bytes(self.signed(newer));envelope.chmod(0o600)
        trust=self.root/'trust.json';trust.write_text(json.dumps(self.trust));trust.chmod(0o600)
        original=self.current.read_bytes()
        with (self.outbox/'.writer.lock').open('r+b') as lock:
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            result=subprocess.run([sys.executable,'-B','scripts/mgj_inventory_outbox.py','--store','ziyou','--envelope',str(envelope),'--trust-config',str(trust),'--outbox',str(self.outbox)],capture_output=True,text=True,timeout=5)
            self.assertEqual(result.returncode,1);self.assertEqual(json.loads(result.stdout)['reason'],'outbox_writer_busy')
        self.assertEqual(self.current.read_bytes(),original)
        result=subprocess.run([sys.executable,'-B','scripts/mgj_inventory_outbox.py','--store','ziyou','--envelope',str(envelope),'--trust-config',str(trust),'--outbox',str(self.outbox)],capture_output=True,text=True,timeout=5)
        self.assertEqual(result.returncode,0);self.assertEqual(json.loads(result.stdout)['result'],'staged');self.assertFalse(json.loads(result.stdout)['cloudDelivered'])
    def test_symlink_directory_current_or_lock_rejected_without_touching_target(self):
        self.outbox.symlink_to(self.root,target_is_directory=True)
        with self.assertRaises(ValueError):self.stage()
        self.outbox.unlink();self.stage();original=self.current.read_bytes()
        target=self.root/'target.json';target.write_bytes(original);target.chmod(0o600)
        self.current.unlink();self.current.symlink_to(target)
        with self.assertRaises(OSError):self.stage(batch(30))
        self.assertEqual(target.read_bytes(),original)
        self.current.unlink();self.current.write_bytes(original);self.current.chmod(0o600)
        lock=self.outbox/'.writer.lock';lock.unlink();lock.symlink_to(target)
        with self.assertRaises(OSError):self.stage(batch(30))
        self.assertEqual(target.read_bytes(),original)
    def test_permissive_modes_existing_business_runtime_and_repo_roots_rejected(self):
        self.outbox.mkdir(mode=0o755)
        self.outbox.chmod(0o755)  # Exercise an unsafe input even under a restrictive umask.
        with self.assertRaisesRegex(ValueError,'directory_unverified'):self.stage()
        for root in [Path.home()/'.hermes/inventory-test',Path(box.__file__).parent.parent/'inventory-test']:
            with self.assertRaisesRegex(ValueError,'runtime_path'):box.stage_inventory(self.signed(),self.trust,'ziyou',root,self.now)
    def test_size_limits_duplicate_json_and_unsafe_private_input_rejected(self):
        with self.assertRaisesRegex(ValueError,'too_large'):box.stage_inventory(b' '* (box.MAX_ENVELOPE+1),self.trust,'ziyou',self.outbox,self.now)
        with self.assertRaisesRegex(ValueError,'duplicate_json'):box.parse_json(b'{"version":2,"version":2}')
        p=self.root/'input.json';p.write_bytes(b'{}');p.chmod(0o644)
        with self.assertRaisesRegex(ValueError,'private_file'):box.private_read(p)
        p.chmod(0o600);os.link(p,self.root/'hardlink')
        with self.assertRaisesRegex(ValueError,'private_file'):box.private_read(p)
    def test_cli_sanitized_error_and_no_cloud_credentials_required(self):
        raw=self.root/'bad.json';raw.write_text('secret=synthetic-private-content');raw.chmod(0o600)
        trust=self.root/'trust.json';trust.write_text(json.dumps(self.trust));trust.chmod(0o600)
        result=subprocess.run([sys.executable,'-B','scripts/mgj_inventory_outbox.py','--store','ziyou','--envelope',str(raw),'--trust-config',str(trust),'--outbox',str(self.outbox)],capture_output=True,text=True)
        self.assertEqual(result.returncode,1);self.assertEqual(result.stderr,'')
        self.assertNotIn(str(self.root),result.stdout);self.assertNotIn('secret',result.stdout)
        receipt=json.loads(result.stdout);self.assertEqual(receipt['reason'],'outbox_stage_failed');self.assertFalse(receipt['cloudDelivered'])

if __name__=='__main__':
    unittest.main()
