"""Offline receipt recovery tests with synthetic identifiers and mocked network I/O."""
import http.client
import json
from pathlib import Path
import unittest
from unittest import mock
import uuid

from scripts import sync_mgj_bookings as SYNC

SCRIPT_PATH = Path(SYNC.__file__)


class BookingTransportTests(unittest.TestCase):
    def test_three_signed_posts_keep_tls_and_the_same_bytes_through_a_proxy(self):
        # Intercept HTTP before a socket exists. Reapplying ProxyHandler to a
        # used Request can change its route and even the transport class.
        attempts = []
        def intercept(conn, method, target, body=None, headers=None, **kwargs):
            attempts.append((isinstance(conn, http.client.HTTPSConnection),
                             method, target, body, headers.get("X-Booking-Sync-Ts"),
                             headers.get("X-Booking-Sync-Signature")))
            raise http.client.IncompleteRead(b"")
        proxy = {"https": "http://proxy.invalid:8080", "http": "http://proxy.invalid:8080"}
        key = mock.Mock()
        key.sign.return_value = b"mock"
        payload = dict(protocol=2, operation="begin", request_id=str(uuid.UUID(int=1)),
                       shop_id="fixture", date="2026-12-27")
        with mock.patch.object(SYNC.urllib.request, "getproxies", return_value=proxy), \
             mock.patch.object(SYNC.urllib.request, "proxy_bypass", return_value=False), \
             mock.patch.object(SYNC, "SYNC_FUNCTION", "https://offline.invalid/booking"), \
             mock.patch.object(http.client.HTTPConnection, "request", new=intercept), \
             mock.patch.object(SYNC.time, "sleep"), \
             mock.patch.object(SYNC.socket, "create_connection", side_effect=AssertionError("network")):
            with self.assertRaises(http.client.IncompleteRead):
                SYNC.signed_protocol_request(payload, key)
        self.assertEqual(len(attempts), 3)
        self.assertEqual(attempts[0][:3], (True, "POST", "/booking"))
        self.assertEqual(json.loads(attempts[0][3]), payload)
        self.assertTrue(all(attempts[0][4:]))
        self.assertEqual(attempts, [attempts[0]] * 3)
        key.sign.assert_called_once()

    def test_no_redirect_of_signed_posts(self):
        with mock.patch.object(SYNC.urllib.request, "getproxies", return_value={}), \
             mock.patch.object(SYNC.urllib.request.HTTPSHandler, "https_open") as send, \
             mock.patch.object(SYNC.socket, "create_connection", side_effect=AssertionError("network")):
            response = mock.Mock(code=302, msg="redirect")
            response.info.return_value = {"location": "https://other.invalid/"}
            send.side_effect = [response, AssertionError("redirect followed")]
            key = mock.Mock()
            key.sign.return_value = b"mock"
            with self.assertRaisesRegex(ValueError, "redirect_rejected"):
                SYNC.signed_protocol_request(dict(protocol=2, operation="begin",
                    shop_id="fixture", date="2026-12-27", request_id=str(uuid.UUID(int=1))), key)
            send.assert_called_once()


class BookingResponseLossTests(unittest.TestCase):
    day = "2026-12-26"
    lease = str(uuid.UUID(int=1))

    def setUp(self):
        mocked = mock.patch.object(SYNC.urllib.request.OpenerDirector, "open")
        self.open = mocked.start()
        self.addCleanup(mocked.stop)
        sleep = mock.patch.object(SYNC.time, "sleep")
        self.sleep = sleep.start()
        self.addCleanup(sleep.stop)
        self.key = mock.Mock()
        self.key.sign.return_value = b"mock"
        self.payload = dict(protocol=2, operation="commit", shop_id="1009951", date=self.day,
                            bookings=[{}], lease_id=self.lease)
        self.receipt = dict(protocol=2, operation="commit", shop_id="1009951", date=self.day,
                            lease_id=self.lease, generation=9, upserted=1, deleted=0)

    def response(self, value=None):
        response = mock.MagicMock()
        response.__enter__.return_value = response
        if value is None:
            response.read.side_effect = http.client.IncompleteRead(b"partial", 40)
        else:
            response.read.return_value = json.dumps(value).encode()
        return response

    def test_lost_begin_and_commit_reply_use_identical_request(self):
        for op in ("begin", "commit"):
            with self.subTest(op=op):
                payload, receipt = self.payload, self.receipt
                if op == "begin":
                    payload = dict(protocol=2, operation=op, shop_id="1009951", date=self.day,
                                   request_id=self.lease)
                    receipt = dict(self.receipt, operation=op, expires_at="2099-01-01T00:00:00Z")
                self.open.reset_mock()
                self.key.reset_mock()
                self.open.side_effect = [self.response(), self.response(receipt)]
                self.assertEqual(SYNC.signed_protocol_request(payload, self.key), receipt)
                self.key.sign.assert_called_once()
                first, second = self.open.call_args_list
                self.assertIsNot(first.args[0], second.args[0])
                self.assertEqual(first.args[0].data, second.args[0].data)
                self.assertTrue(first.args[0].headers == second.args[0].headers)
                self.assertEqual(first.args[0].full_url, second.args[0].full_url)
                self.assertEqual(json.loads(first.args[0].data), payload)

    def test_lost_reply_is_bounded_and_never_becomes_success(self):
        self.open.side_effect = [self.response() for _ in range(3)]
        with self.assertRaises(http.client.IncompleteRead):
            SYNC.signed_protocol_request(self.payload, self.key)
        self.assertEqual(self.open.call_count, 3)
        self.assertEqual(self.sleep.call_args_list, [mock.call(1), mock.call(3)])

    def test_short_budget_and_invalid_receipt_are_not_replayed(self):
        with mock.patch.object(SYNC, "remaining_run_seconds", return_value=1.2):
            self.open.return_value = self.response()
            with self.assertRaises(http.client.IncompleteRead):
                SYNC.signed_protocol_request(self.payload, self.key)
            self.sleep.assert_not_called()
        self.open.side_effect = [self.response(), self.response(dict(self.receipt, date="wrong"))]
        with self.assertRaises(RuntimeError):
            SYNC.signed_protocol_request(self.payload, self.key)

    def test_no_new_retry_for_ordinary_source_request(self):
        operation = mock.Mock(side_effect=http.client.IncompleteRead(b""))
        with self.assertRaises(http.client.IncompleteRead):
            SYNC.with_network_retries(operation)
        operation.assert_called_once()

    def test_another_dates_success_does_not_hide_pending_recovery(self):
        state = {"dates": {"today": {"retry_after": 100}, "yesterday": {"retry_after": 200}}}
        with mock.patch.object(SYNC, "ensure_session", return_value=("host", "test")), \
             mock.patch.object(SYNC, "load_signing_key", return_value=self.key), \
             mock.patch.object(SYNC, "fetch_reservation_snapshot", return_value={"raw_rows": [], "bookings": []}), \
             mock.patch.object(SYNC, "signed_protocol_request", return_value={"upserted": 0, "deleted": 0, "lease_id":"test", "generation":1}), \
             mock.patch.object(SYNC, "atomic_write_json"), mock.patch.object(SYNC, "write_status") as report, \
             mock.patch.object(SYNC, "reservation_date_keys", return_value=["today", "future"]):
            self.assertEqual(SYNC.sync_bookings(["future"], state), 1)
            self.assertEqual(report.call_args.args[0], "partial")
            self.assertEqual(report.call_args.kwargs["pending_dates"], ["today"])
            self.assertEqual(SYNC.sync_bookings(["today"], state), 0)
            self.assertEqual(report.call_args.args[0], "healthy")
            self.assertEqual(report.call_args.kwargs["pending_dates"], [])

    def test_reuses_public_gateway_config_without_embedded_key(self):
        from scripts import mgj_private_customer
        self.assertNotIn("sb_" + "publishable_", SCRIPT_PATH.read_text())
        self.open.return_value = self.response(self.receipt)
        SYNC.signed_protocol_request(self.payload, self.key)
        request = self.open.call_args.args[0]
        self.assertTrue(request.get_header("Apikey") == mgj_private_customer.PUBLIC_API_KEY)
        self.assertTrue(request.has_header("X-booking-sync-signature"))

    def test_checked_in_booking_code_matches_coordinator(self):
        import hashlib
        self.assertEqual(hashlib.sha256(SCRIPT_PATH.read_bytes()).hexdigest(),
                         SYNC.source_turns.EXPECTED_BOOKING_SHA256)
