import importlib.util
import base64
import io
import json
import pathlib
import tempfile
import unittest
import urllib.error
from unittest import mock

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey


SCRIPT_PATH = pathlib.Path(__file__).with_name("sync_mgj_bookings.py")
SPEC = importlib.util.spec_from_file_location("sync_mgj_bookings", SCRIPT_PATH)
SYNC = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SYNC)


def setUpModule():
    global TURN_DIRECTORY, TURN_PATCH
    TURN_DIRECTORY = tempfile.TemporaryDirectory()
    TURN_PATCH = mock.patch.object(SYNC.source_turns, 'ROOT', pathlib.Path(TURN_DIRECTORY.name) / 'turns')
    TURN_PATCH.start()


def tearDownModule():
    TURN_PATCH.stop()
    TURN_DIRECTORY.cleanup()


class BookingNormalizationTests(unittest.TestCase):
    def test_normalization_keeps_fields_needed_by_app(self):
        shop = {"shopId": "100", "name": "测试店"}
        raw = {
            "id": "88",
            "status": 3,
            "custName": "fixture_customer",
            "memmobile": "  fixture_contact  ",
            "barberName": "fixture_barber",
            "barberId": 99,
            "categoryName": "烫发",
            "comment": "备注",
            "reservationTime": SYNC.reservation_timestamp("2026-06-29"),
        }
        result = SYNC.normalize_reservation(
            raw,
            shop,
            "2026-06-29",
            "2026-06-29",
        )
        self.assertEqual(result["id"], 88)
        self.assertEqual(result["customer_name"], "fixture_customer")
        self.assertEqual(result["customer_phone"], "fixture_contact")
        self.assertEqual(result["barber_name"], "fixture_barber")
        self.assertEqual(result["barber_id"], "99")
        self.assertEqual(result["service_name"], "烫发")
        self.assertEqual(result["status"], 3)


class SignedRequestTests(unittest.TestCase):
    @mock.patch.object(SYNC.urllib.request.OpenerDirector, "open")
    def test_request_is_signed_and_reports_pair_result(self, urlopen):
        signing_key = Ed25519PrivateKey.generate()
        result = {"shop_id": "1009951", "date": "2026-09-25", "upserted": 1, "deleted": 2, "protocol": 2, "operation": "commit", "lease_id": "test"}
        urlopen.return_value.__enter__.return_value.read.return_value = json.dumps(result).encode()
        bookings = [{"id": 7, "shop_id": "1009951", "date": "2026-09-25"}]
        self.assertEqual(SYNC.signed_protocol_request({"protocol": 2, "operation": "commit", "shop_id": "1009951", "date": "2026-09-25", "lease_id": "test", "bookings": bookings}, signing_key), result)
        request = urlopen.call_args.args[0]
        timestamp = request.get_header("X-booking-sync-ts")
        signature = request.get_header("X-booking-sync-signature")
        signing_key.public_key().verify(
            base64.urlsafe_b64decode(signature + "=="),
            timestamp.encode() + b"." + request.data,
        )
        self.assertEqual(json.loads(request.data)["bookings"], bookings)

    @mock.patch.object(SYNC.urllib.request.OpenerDirector, "open")
    def test_http_error_is_not_reported_as_success(self, urlopen):
        error = urllib.error.HTTPError(SYNC.SYNC_FUNCTION, 401, "Unauthorized", {}, io.BytesIO())
        urlopen.side_effect = error
        with self.assertRaises(urllib.error.HTTPError):
            SYNC.signed_protocol_request({"protocol": 2, "operation": "commit", "shop_id": "1009951", "date": "2026-09-25", "lease_id": "test", "bookings": []}, Ed25519PrivateKey.generate())
        self.assertEqual(urlopen.call_count, 1)
        error.close()

    @mock.patch.object(SYNC.urllib.request.OpenerDirector, "open")
    def test_mismatched_response_is_rejected(self, urlopen):
        result = {"shop_id": "1837032", "date": "2026-09-25", "upserted": 0, "deleted": 0}
        urlopen.return_value.__enter__.return_value.read.return_value = json.dumps(result).encode()
        with self.assertRaisesRegex(RuntimeError, "返回异常"):
            SYNC.signed_protocol_request({"protocol": 2, "operation": "commit", "shop_id": "1009951", "date": "2026-09-25", "lease_id": "test", "bookings": []}, Ed25519PrivateKey.generate())


class NetworkRetryTests(unittest.TestCase):
    def test_signed_transport_uses_one_local_fallback_after_lost_reply(self):
        import http.client
        calls = []
        def simulate(connection, method, target, body, headers, **kwargs):
            calls.append((connection.host, connection._tunnel_host, method, target,
                          body, headers["X-Booking-Sync-Ts"], headers["X-Booking-Sync-Signature"],
                          connection._context.verify_mode, connection._context.check_hostname))
        proxy = {"https": "http://127.0.0.1:7897"}
        key = mock.Mock()
        key.sign.return_value = b"fixture"
        host = SYNC.urllib.parse.urlsplit(SYNC.SYNC_FUNCTION).hostname
        for operation in ("begin", "commit"):
            calls.clear()
            data = dict(protocol=2, shop_id="fixture", date="2026-12-27", operation=operation)
            with self.subTest(operation=operation), \
                 mock.patch.object(SYNC.urllib.request, "getproxies", return_value=proxy), \
                 mock.patch.object(SYNC.urllib.request, "proxy_bypass", return_value=False), \
                 mock.patch.object(http.client.HTTPConnection, "request", new=simulate), \
                 mock.patch.object(http.client.HTTPConnection, "getresponse",
                                   side_effect=http.client.RemoteDisconnected("offline")), \
                 mock.patch.object(SYNC.socket, "create_connection", side_effect=AssertionError("network")), \
                 mock.patch.object(SYNC.time, "sleep") as sleep:
                with self.assertRaises(http.client.RemoteDisconnected):
                    SYNC.signed_protocol_request(data, key)
                self.assertEqual([row[:2] for row in calls], [(host, None), ("127.0.0.1", host), (host, None)])
                self.assertEqual(calls[0][2:4], ("POST", "/functions/v1/mgj-booking-sync"))
                self.assertEqual(calls[0][-2:], (SYNC.ssl.CERT_REQUIRED, True))
                self.assertEqual([row[2:] for row in calls], [calls[0][2:]] * 3)
                self.assertEqual(sleep.call_args_list, [mock.call(1), mock.call(3)])

    def test_lost_reply_can_finish_on_proxy_without_a_second_signature(self):
        import http.client
        payload = dict(protocol=2, operation="commit", shop_id="fixture", date="day",
                       lease_id="original", bookings=[])
        key = mock.Mock()
        key.sign.return_value = b"fixture"
        response = mock.MagicMock()
        response.__enter__.return_value.read.return_value = json.dumps(
            dict(payload, generation=1, upserted=0, deleted=0)).encode()
        proxy = {"https": "http://127.0.0.1:7897"}
        with mock.patch.object(SYNC.urllib.request, "getproxies", return_value=proxy), \
             mock.patch.object(SYNC.urllib.request, "build_opener") as build, mock.patch.object(SYNC.time, "sleep"):
            opener = build.return_value
            opener.open.side_effect = [http.client.IncompleteRead(b"partial"), response]
            self.assertEqual(SYNC.signed_protocol_request(payload, key)["lease_id"], "original")
            self.assertEqual([c.args[0].proxies for c in build.call_args_list], [{}, proxy])
            first, second = [c.args[0] for c in opener.open.call_args_list]
            self.assertIsNot(first, second)
            self.assertEqual(first.data, second.data)
            self.assertEqual(first.headers, second.headers)
            key.sign.assert_called_once()

    def test_tls_verification_failure_stops_without_fallback(self):
        error = urllib.error.URLError(SYNC.ssl.SSLCertVerificationError("fixture"))
        with mock.patch.object(SYNC.urllib.request.OpenerDirector, "open", side_effect=error) as send, \
             mock.patch.object(SYNC.time, "sleep") as sleep:
            with self.assertRaises(SYNC.ssl.SSLCertVerificationError):
                SYNC.signed_protocol_request(dict(shop_id="fixture", date="today", operation="begin"),
                                             Ed25519PrivateKey.generate())
            send.assert_called_once()
            sleep.assert_not_called()

    def test_unknown_proxy_or_http_error_never_switches_route(self):
        for proxy, error in [("http://unrelated.invalid:3128", TimeoutError()),
                             ("http://127.0.0.1:7897", urllib.error.HTTPError(
                                 SYNC.SYNC_FUNCTION, 502, "busy", {}, io.BytesIO()))]:
            with self.subTest(proxy=proxy), mock.patch.object(SYNC.urllib.request, "getproxies", return_value={"https":proxy}), \
                 mock.patch.object(SYNC.urllib.request, "build_opener") as build, mock.patch.object(SYNC.time, "sleep"):
                build.return_value.open.side_effect = error
                with self.assertRaises(type(error)):
                    SYNC.signed_protocol_request(dict(shop_id="fixture", date="today", operation="begin"),
                                                 Ed25519PrivateKey.generate())
                self.assertEqual(len(build.call_args_list), 3)
                self.assertTrue(all(isinstance(c.args[0], SYNC.urllib.request.ProxyHandler)
                                    and c.args[0].proxies == {} for c in build.call_args_list))

    @mock.patch.object(SYNC.time, "sleep")
    def test_transient_error_retries_then_succeeds(self, sleep):
        operation = mock.Mock(side_effect=[TimeoutError("slow"), {"code": 0}])
        self.assertEqual(SYNC.with_network_retries(operation), {"code": 0})
        self.assertEqual(operation.call_count, 2)
        sleep.assert_called_once_with(1)

    @mock.patch.object(SYNC.time, "sleep")
    def test_http_401_is_not_retried(self, sleep):
        error = urllib.error.HTTPError("https://example.invalid", 401, "bad", {}, io.BytesIO())
        operation = mock.Mock(side_effect=error)
        try:
            with self.assertRaises(urllib.error.HTTPError):
                SYNC.with_network_retries(operation)
            self.assertEqual(operation.call_count, 1)
            sleep.assert_not_called()
        finally:
            error.close()


class CadenceTests(unittest.TestCase):
    def test_confirmed_abort_releases_other_days_and_preserves_source_throttle(self):
        for error, expected in [(TimeoutError(), 0),
                                (urllib.error.HTTPError("https://example.invalid",429,"busy",{},None), 1300)]:
            state = {"dates": {}}
            with self.subTest(error=error), mock.patch.object(SYNC.time, "time", return_value=1000), \
                 mock.patch.object(SYNC, "ensure_session", return_value=("server", "cookie")), \
                 mock.patch.object(SYNC, "load_signing_key", return_value=None), \
                 mock.patch.object(SYNC, "fetch_reservation_snapshot", side_effect=error), \
                 mock.patch.object(SYNC, "signed_protocol_request",
                                   side_effect=[{"lease_id":"fixture"}, {"aborted":True}]), \
                 mock.patch.object(SYNC, "write_status"), mock.patch.object(SYNC, "atomic_write_json"), \
                 mock.patch.object(SYNC, "reservation_date_keys", return_value=["today", "tomorrow"]):
                self.assertEqual(SYNC.sync_bookings(["today"], state), 1)
                self.assertEqual(state.get("cooldown_until", 0), expected)
                self.assertEqual(state["dates"]["today"]["retry_after"], 1120)

    def test_unconfirmed_global_lease_blocks_other_dates_until_expiry(self):
        for failure in ("begin", "commit", "abort"):
            cadence = {"dates": {}}
            def send(payload, key):
                if payload["operation"] == failure:
                    raise TimeoutError()
                return {"generation": 1, "lease_id": "fixture"}
            with self.subTest(failure=failure), mock.patch.object(SYNC.time, "time", return_value=1000), \
                 mock.patch.object(SYNC, "ensure_session", return_value=("server", "cookie")), \
                 mock.patch.object(SYNC, "load_signing_key", return_value=None), \
                 mock.patch.object(SYNC, "fetch_reservation_snapshot", return_value={"raw_rows":[],"bookings":[]},
                                   side_effect=TimeoutError() if failure=="abort" else None), \
                 mock.patch.object(SYNC, "signed_protocol_request", side_effect=send), \
                 mock.patch.object(SYNC, "write_status"), mock.patch.object(SYNC, "atomic_write_json") as save, \
                 mock.patch.object(SYNC, "reservation_date_keys", return_value=["today", "tomorrow"]):
                self.assertEqual(SYNC.sync_bookings(["today"], cadence), 1)
                self.assertEqual(save.call_args.args[1].get("cooldown_until"), 1120)
                self.assertEqual(cadence["dates"]["today"]["retry_after"], 1120)
                with mock.patch.object(SYNC, "acquire_lock", return_value=object()), \
                     mock.patch.object(SYNC, "release_lock"), mock.patch.object(SYNC, "load_json", return_value=cadence), \
                     mock.patch.object(SYNC, "sync_bookings", return_value=0) as run, \
                     mock.patch.object(SYNC, "RUN_DEADLINE"), mock.patch.object(SYNC.os,"getuid",return_value=501), \
                     mock.patch.object(SYNC.os,"geteuid",return_value=501):
                    SYNC.time.time.return_value = 1061
                    self.assertEqual(SYNC.main(), 0)
                    run.assert_not_called()
                    SYNC.time.time.return_value = 1121
                    self.assertEqual(SYNC.main(), 0)
                    self.assertEqual(run.call_args.args[0], ["today", "tomorrow"])

    @mock.patch.object(SYNC, "reservation_date_keys", return_value=["d0", "d1", "d2", "d3", "d4", "d5"])
    def test_today_all_due_near_days_and_one_due_far_day(self, dates):
        self.assertEqual(SYNC.scheduled_dates({}, 2000), ["d0", "d1", "d2", "d3", "d4"])
        state = {"dates": {"d1": {"success_at": 1999}, "d2": {"retry_after": 2001},
                           "d4": {"retry_after": 2001}}}
        self.assertEqual(SYNC.scheduled_dates(state, 2000), ["d0", "d3", "d5"])
        state = {"dates": {d: {"success_at": 1999} for d in ["d1", "d2", "d3", "d4", "d5"]}}
        self.assertEqual(SYNC.scheduled_dates(state, 2000), ["d0"])
        self.assertEqual(SYNC.scheduled_dates(state, 2900), ["d0", "d1", "d2", "d3", "d4"])

    @mock.patch.object(SYNC, "request_json", side_effect=TimeoutError("offline"))
    def test_session_network_failure_does_not_trigger_login(self, request):
        with mock.patch.object(SYNC, "load_json", return_value={"cookies": "session"}), mock.patch.object(SYNC, "login") as login:
            with self.assertRaises(TimeoutError):
                SYNC.ensure_session()
            login.assert_not_called()

    def test_scheduled_failure_only_advances_successful_date(self):
        shops = SYNC.SHOPS
        state = {"dates": {}}
        with mock.patch.object(SYNC, "ensure_session", return_value=("host", "cookie")), \
             mock.patch.object(SYNC, "load_signing_key", return_value=object()), \
             mock.patch.object(SYNC, "fetch_reservation_snapshot", side_effect=[{"raw_rows":[],"bookings":[]}, {"raw_rows":[],"bookings":[]}, TimeoutError("offline")]), \
             mock.patch.object(SYNC, "signed_protocol_request", return_value={"upserted": 0, "deleted": 0, "lease_id":"test", "generation":1}) as write, \
             mock.patch.object(SYNC, "atomic_write_json"), mock.patch.object(SYNC, "write_status"), \
             mock.patch.object(SYNC, "reservation_date_keys", return_value=["today", "future"]):
            self.assertEqual(SYNC.sync_bookings(["today", "future"], state), 1)
            self.assertIn("success_at", state["dates"]["today"])
            self.assertNotIn("success_at", state["dates"]["future"])
            self.assertNotIn((shops[0]["shopId"], "future"), [(c.args[0]["shop_id"], c.args[0]["date"]) for c in write.call_args_list if c.args[0]["operation"] == "commit"])


if __name__ == "__main__":
    unittest.main()


class BookingSourceTransportTests(unittest.TestCase):
    def test_exact_read_source_uses_direct_verified_tls_and_no_redirects(self):
        for path in ("/shair/metedata!reservationMetadata.action", "/shair/reservation!list.action"):
            req = SYNC.urllib.request.Request("https://vip12.meiguanjia.net" + path)
            with mock.patch.object(SYNC.urllib.request, "build_opener") as build:
                SYNC.source_urlopen(req, 9)
                handlers = build.call_args.args
                self.assertEqual(handlers[0].proxies, {})
                self.assertIsInstance(handlers[1], SYNC.NoSourceRedirect)
                self.assertTrue(handlers[2]._context.check_hostname)
                self.assertEqual(handlers[2]._context.verify_mode, SYNC.ssl.CERT_REQUIRED)
                build.return_value.open.assert_called_once_with(req, timeout=9)

    def test_rejects_non_source_and_write_destinations_before_network(self):
        urls = ["http://vip12.meiguanjia.net/shair/reservation!list.action",
                "https://evil.invalid/shair/reservation!list.action",
                "https://vip12.meiguanjia.net/shair/reservation!save.action",
                "https://vip12.meiguanjia.net:444/shair/reservation!list.action",
                "https://user@vip12.meiguanjia.net/shair/reservation!list.action",
                "https://vip12.meiguanjia.net/shair/reservation!list.action?redirect=1",
                SYNC.SYNC_FUNCTION]
        with mock.patch.object(SYNC.urllib.request, "build_opener") as build:
            for url in urls:
                with self.assertRaisesRegex(ValueError, "invalid_booking_source_destination"):
                    SYNC.source_urlopen(SYNC.urllib.request.Request(url), 9)
            build.assert_not_called()

    def test_rejects_redirect(self):
        with self.assertRaisesRegex(ValueError, "source_redirect_rejected"):
            SYNC.NoSourceRedirect().redirect_request(None, None, 302, "moved", {}, "https://evil.invalid")

    def test_json_read_uses_source_route(self):
        with mock.patch.object(SYNC, "source_urlopen") as open_source:
            open_source.return_value.__enter__.return_value.read.return_value = b'{"code":0}'
            self.assertEqual(SYNC.request_json("https://vip12.meiguanjia.net/shair/metedata!reservationMetadata.action"), {"code":0})
            self.assertEqual(open_source.call_count, 1)


def load_tests(loader, tests, pattern):
    for name in ("scripts.test_mgj_booking_source", "scripts.test_mgj_booking_protocol", "scripts.test_mgj_booking_receipts", "scripts.test_install_mgj_booking_sync"):
        tests.addTests(loader.loadTestsFromName(name))
    return tests
