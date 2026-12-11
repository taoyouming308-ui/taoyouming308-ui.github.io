"""Synthetic source/transport tests; never contact MGJ or touch production locks."""
import base64
from contextlib import contextmanager, nullcontext
from copy import deepcopy
from datetime import datetime, timezone
from decimal import Decimal
import fcntl
import json
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch

from scripts import mgj_inventory_source as source
from scripts import mgj_inventory_collect as collector

SCOPE = source.STORE_MAPPINGS['ziyou']
def product(i='1', quantity=Decimal('0'), **extra):
    return dict({'id': i, 'shopid': SCOPE['mgjShopId'], 'name': '合成商品', 'num': quantity, 'unit': '克', 'safenumber': Decimal('3'), 'inprice': 123, 'memberPriceCfg': 'private'}, **extra)

class SourceTests(unittest.TestCase):
    def fetcher(self, rows, mutate=None):
        calls=[]
        def fetch(kind, payload, scope, deadline):
            calls.append((kind,deepcopy(payload)))
            if kind=='metadata':
                return {'code':0,'content':{'shops':[{'id':scope['mgjShopId'],'osName':scope['name'],'parentId':scope['parentShopId']}]}}
            if kind=='list':
                result={'code':0,'content':deepcopy(rows)}
            else:
                offset=payload['pageNumber']*50
                result={'code':0,'count':len(rows),'content':deepcopy(rows[offset:offset+50])}
                self.assertEqual(payload['excludezero'],0);self.assertEqual(payload['depot']['type'],-1)
            return mutate(kind,payload,result,len(calls)) if mutate else result
        return fetch,calls
    def collect(self,rows,mutate=None):
        fetch,calls=self.fetcher(rows,mutate)
        return source.collect_inventory(fetch,SCOPE,now=lambda:datetime(2026,12,3,tzinfo=timezone.utc)),calls
    def test_observed_id_quantity_unknown_unit_and_cost_projection(self):
        result,calls=self.collect([product('1',None,unit=None),product('2',Decimal('-0.1000')),product('3',Decimal('0'))])
        self.assertEqual([r['quantity'] for r in result['rows']],[None,'-0.1000','0'])
        self.assertIsNone(result['rows'][0]['unit']);self.assertIsNone(result['sourceUpdatedAt']);self.assertFalse(result['atomicSnapshot'])
        self.assertNotIn('private',json.dumps(result));self.assertNotIn('inprice',json.dumps(result))
        self.assertEqual([c[0] for c in calls],['metadata','list','page','list'])
    def test_complete_1205_rows_and_observed_paging_filters(self):
        result,calls=self.collect([product(str(i+1)) for i in range(1205)])
        self.assertEqual(len(result['rows']),1205);self.assertEqual(len([x for x in calls if x[0]=='page']),25)
    def test_current_metadata_id_parent_and_alias_required(self):
        fetch,calls=self.fetcher([product()])
        for field,value in [('id','1752413'),('parentId','other'),('osName','wrong')]:
            def bad(kind,payload,scope,deadline):
                result=fetch(kind,payload,scope,deadline)
                if kind=='metadata':result['content']['shops'][0][field]=value
                return result
            with self.assertRaisesRegex(source.InventoryFailure,'mapping'):source.collect_inventory(bad,SCOPE)
    def test_duplicate_ids_cross_store_and_missing_identity_rejected(self):
        for rows in [[product(),product()],[product(shopid='1837032')],[product(id=None)],[product(id='by-name')]]:
            with self.assertRaises(source.InventoryFailure):self.collect(rows)
    def test_changed_quantity_unknown_to_zero_changed_unit_or_missing_id_rejected(self):
        for field,value in [('num',1),('num',None),('unit','瓶'),('name','other'),('id','2')]:
            def mutate(kind,payload,result,count):
                if kind=='list' and count>2:result['content'][0][field]=value
                return result
            with self.assertRaisesRegex(source.InventoryFailure,'changed'):self.collect([product()],mutate)
    def test_partial_page_changed_total_failed_source_and_late_deferral_discard_batch(self):
        rows=[product(str(i+1)) for i in range(51)]
        for mode in ['partial','count','failure','deferred']:
            def mutate(kind,payload,result,count):
                if kind=='page' and payload['pageNumber']==1:
                    if mode=='partial':result['content']=[]
                    elif mode=='count':result['count']=52
                    elif mode=='failure':result['code']=3
                    else:raise source.InventoryDeferred('source_busy')
                return result
            with self.assertRaises(source.InventoryFailure):self.collect(rows,mutate)
    def test_empty_complete_source(self):
        result,calls=self.collect([]);self.assertEqual(result['declaredTotal'],0);self.assertEqual(result['rows'],[])
    def test_exact_decimal_and_invalid_values(self):
        self.assertEqual(source.decimal_text(Decimal('9007199254740993.0001')),'9007199254740993.0001')
        for value in [True,0.1,'',float('nan'),Decimal('Infinity')]:
            with self.assertRaises(source.InventoryFailure):source.decimal_text(value)
        with self.assertRaises(source.InventoryFailure):source.decimal_text('-1',False)

class TransportTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name)
        self.session=self.root/'session.json';self.session.write_text(json.dumps({'server':collector.HOST,'shop_id':'1009951','cookies':'token=synthetic-only'}));self.session.chmod(0o600)
        self.locks=[str(self.root/('lock'+str(i))) for i in range(3)]
        for name in self.locks:Path(name).touch(mode=0o600)
        self.transport=collector.SourceTransport(self.root/'ledger.jsonl',priority=lambda:False,session_path=self.session,lock_paths=self.locks,turn_context=nullcontext)
        self.home=patch.object(collector,'HOME',self.root/'fake-home');self.home.start()
        self.clock=patch.object(collector.time,'time',return_value=1796250011.0);self.clock.start() # :11, away from booking boundary
        self.build=patch.object(collector.subprocess,'run');self.request=self.build.start()
        self.request.return_value.returncode=0;self.request.return_value.stdout=b'{"code":0,"content":[]}\n200'
    def tearDown(self):
        self.build.stop();self.clock.stop();self.home.stop();self.temp.cleanup()
    def call(self,kind='metadata'):
        return self.transport(kind,None,SCOPE,time.monotonic()+30)
    def test_verified_tls_redirect_rejection_and_fixed_read_endpoint(self):
        self.assertEqual(self.call()['code'],0)
        args=self.request.call_args.args[0];config=self.request.call_args.kwargs['input'].decode()
        self.assertNotIn('--insecure',args);self.assertNotIn('-k',args);self.assertNotIn('--location',args)
        self.assertIn('--max-time',args);self.assertIn('--max-redirs',args);self.assertIn('=https',args)
        self.assertNotIn('synthetic-only',' '.join(args));self.assertIn('synthetic-only',config)
        self.assertIn('https://vip12.meiguanjia.net/shair/metedata!reservationMetadata.action',config)
        self.assertLessEqual(self.request.call_args.kwargs['timeout'],8.5)
        self.assertEqual(self.transport.request_count,1)
    def test_non_read_operations_are_rejected_before_network(self):
        with self.assertRaises(source.InventoryFailure):self.call('saveOutDepot')
        self.request.assert_not_called()
    def test_priority_and_busy_shared_lock_yield_before_network(self):
        self.transport.priority=lambda:True
        with self.assertRaises(source.InventoryDeferred):self.call()
        self.transport.priority=lambda:False
        with open(self.locks[0],'a') as lock:
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            with self.assertRaises(source.InventoryDeferred):self.call()
        self.request.assert_not_called()
    def test_invalid_session_mode_host_and_mid_batch_session_change_fail_closed(self):
        self.session.chmod(0o644)
        with self.assertRaises(source.InventoryFailure):self.call()
        self.session.chmod(0o600);self.call()
        self.session.write_text(json.dumps({'server':collector.HOST,'shop_id':'1009951','cookies':'token=different-synthetic'}))
        self.transport.last_end=None
        with self.assertRaises(source.InventoryDeferred):self.call()
        self.assertEqual(self.request.call_count,1)
    def test_http_rate_limit_records_task_cooldown_without_global_writes_or_retry(self):
        self.request.return_value.returncode=0;self.request.return_value.stdout=b'{}\n429'
        with self.assertRaises(source.InventoryFailure):self.call()
        self.assertEqual(self.request.call_count,1)
        with self.assertRaises(source.InventoryDeferred):self.call()
        self.assertEqual(self.request.call_count,1)
        self.assertTrue(collector.read_ledger(self.transport.ledger)[0]['blocked'])
    def test_total_wall_timeout_redirect_and_control_character_are_not_retried(self):
        self.request.side_effect=collector.subprocess.TimeoutExpired(['curl'],8)
        with self.assertRaises(source.InventoryFailure):self.call()
        self.assertEqual(self.request.call_count,1)
        self.request.side_effect=None;self.request.return_value.stdout=b'{}\n302';self.transport.last_end=None
        with self.assertRaises(source.InventoryFailure):self.call()
        self.assertEqual(self.request.call_count,2)
        self.transport.last_end=None
        self.session.write_text(json.dumps({'server':collector.HOST,'shop_id':'1009951','cookies':'token=bad\\nheader'}))
        self.transport.session_identity=None
        # Literal config escaping remains data, never new options or process arguments.
        self.request.return_value.stdout=b'{"code":0}\n200'
        self.call();self.assertNotIn('token=bad',str(self.request.call_args.args))
        self.transport.last_end=None;self.transport.session_identity=None
        self.session.write_text(json.dumps({'server':collector.HOST,'shop_id':'1009951','cookies':'token=bad'+chr(10)+'header'}))
        calls=self.request.call_count
        with self.assertRaises(source.InventoryFailure):self.call()
        self.assertEqual(self.request.call_count,calls)
    def test_no_body_or_cookie_in_sanitized_receipt(self):
        self.call();text=self.transport.ledger.read_text();self.assertNotIn('synthetic-only',text);self.assertNotIn('content',text)
    def test_source_turn_deferral_releases_legacy_locks_without_network(self):
        @contextmanager
        def busy():
            raise source.InventoryDeferred('source_turn_busy')
            yield
        self.transport.turn_context=busy
        with self.assertRaises(source.InventoryDeferred):self.call()
        self.request.assert_not_called()
        for path in self.locks:
            with open(path,'a') as lock:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    def test_unverified_source_turn_never_creates_runtime_lock_files(self):
        before=list(self.root.rglob('*'))
        with self.assertRaises(source.InventoryDeferred):
            with collector.inventory_source_turn():pass
        self.assertEqual(before,list(self.root.rglob('*')))
    def test_gap_wait_occurs_outside_shared_source_locks(self):
        self.call()
        def check_sleep(seconds):
            for path in self.locks:
                with open(path,'a') as lock:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            self.assertLessEqual(seconds,2)
        with patch.object(collector.time,'sleep',side_effect=check_sleep):self.call()
        self.assertEqual(self.request.call_count,2)
    def test_verified_current_turn_protocol_yields_to_booking_and_active_request(self):
        from scripts import mgj_source_turns as turns
        home=collector.HOME;home.mkdir(mode=0o700)
        runtime=home/'scripts';runtime.mkdir(mode=0o700)
        (runtime/'mgj_source_turns.py').write_bytes(Path(turns.__file__).read_bytes())
        (runtime/'sync_mgj_bookings.py').write_bytes(Path(turns.BOOKING_PATH).read_bytes())
        locks=home/'mgj_source_turns';locks.mkdir(mode=0o700)
        for name in ['booking-intent.lock','request.lock']:(locks/name).touch(mode=0o600)
        before=set(home.rglob('*'))
        with collector.inventory_source_turn():pass
        for name in ['booking-intent.lock','request.lock']:
            with open(locks/name,'r+b') as held:
                fcntl.flock(held,fcntl.LOCK_EX|fcntl.LOCK_NB)
                with self.assertRaises(source.InventoryDeferred):
                    with collector.inventory_source_turn():pass
        self.assertEqual(before,set(home.rglob('*')))
        (runtime/'sync_mgj_bookings.py').write_text('unreviewed')
        with self.assertRaises(source.InventoryDeferred):
            with collector.inventory_source_turn():pass
    def test_reusing_runtime_business_key_is_blocked_before_read(self):
        with self.assertRaisesRegex(source.InventoryFailure,'reuse'):collector.sign_inventory_batch({},collector.HOME/'existing.pem','test')

if __name__=='__main__':unittest.main()
