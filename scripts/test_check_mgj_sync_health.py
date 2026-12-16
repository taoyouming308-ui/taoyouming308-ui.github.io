import datetime as dt
import importlib.util
import json
import pathlib
import tempfile
import unittest
from unittest import mock
import hashlib


SCRIPT_PATH = pathlib.Path(__file__).with_name("check_mgj_sync_health.py")
WATCH_PATH = pathlib.Path(__file__).with_name("mgj_sync_health_watch.sh")
SPEC = importlib.util.spec_from_file_location("check_mgj_sync_health", SCRIPT_PATH)
HEALTH = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(HEALTH)


class HealthAuditTests(unittest.TestCase):
    def test_published_source_ignores_development_worktree(self):
        with mock.patch.dict(HEALTH.os.environ, {"GIT_DIR": "/wrong/repo"}), mock.patch.object(HEALTH.subprocess, "run", return_value=mock.Mock(returncode=0, stdout=b"published")) as run:
            self.assertEqual(HEALTH.published_sync_hash(pathlib.Path('/unused'), 'sync_mgj_bookings.py'), hashlib.sha256(b"published").hexdigest())
            self.assertNotIn("GIT_DIR", run.call_args.kwargs["env"])

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = pathlib.Path(self.temp.name)
        self.repo = root / "repo"
        self.hermes = root / "hermes"
        (self.repo / "scripts").mkdir(parents=True)
        (self.hermes / "scripts").mkdir(parents=True)
        self.now = dt.datetime(2026, 7, 30, 22, 30, tzinfo=dt.timezone(dt.timedelta(hours=8)))

        for _, source_name, runtime_name in HEALTH.RUNTIME_PAIRS:
            content = f"{source_name}\n"
            (self.repo / "scripts" / source_name).write_text(content, encoding="utf-8")
            (self.hermes / "scripts" / runtime_name).write_text(content, encoding="utf-8")

        config = {
            "runtime_enabled": True,
            "shops": {
                "自由手艺人": {"enabled": True},
                "向里造型": {"enabled": False, "products": {}},
            },
        }
        text = json.dumps(config, ensure_ascii=False)
        (self.repo / "scripts" / "care_outbound_store_config.json").write_text(text, encoding="utf-8")
        (self.hermes / "scripts" / "care_outbound_store_config.json").write_text(text, encoding="utf-8")

        for _, filename, _ in HEALTH.STATUS_RULES:
            (self.hermes / filename).write_text(
                json.dumps({
                    "status": "healthy",
                    "updated_at": (self.now - dt.timedelta(minutes=5)).isoformat(),
                }),
                encoding="utf-8",
            )

        self.day = self.now.date().isoformat()
        self.status = dict(status="healthy", updated_at=self.now.isoformat(), consecutive_failures=0,
                           dates=[self.day], errors=[], pairs_expected=2, pairs_ok=2, pairs_written=2,
                           pairs_failed=0, fetched=0, upserted=0, deleted=0, write_errors=0)
        self.cadence = {"dates": {self.day: {"success_at": self.now.timestamp(), "retry_after": 0}}}
        (self.hermes / "sync_bookings_status.json").write_text(json.dumps(self.status))
        (self.hermes / "mgj_booking_cadence.json").write_text(json.dumps(self.cadence))

    def tearDown(self):
        self.temp.cleanup()

    def test_healthy_local_runtime_passes(self):
        report = HEALTH.run_audit(
            self.repo,
            self.hermes,
            now=self.now,
            network=False,
        )
        self.assertEqual(report["status"], "healthy")
        self.assertEqual(report["issues"], [])

    def test_booking_read_only_success_is_not_four_way_verification(self):
        with mock.patch.object(HEALTH, "supabase_get", side_effect=AssertionError("offline")), \
             mock.patch.object(HEALTH, "atomic_write_json", side_effect=AssertionError("no writer")):
            report = HEALTH.run_audit(self.repo, self.hermes, now=self.now, network=False)
        watch = report["details"]["booking_review"]
        self.assertEqual(watch["mode"], "read_only")
        self.assertIs(watch["auto_recovery"], False)
        self.assertEqual(watch["four_way"], "unverified")
        self.assertEqual(watch["sync_check"], "completed")
        self.assertIn("四端一致性未核实", HEALTH.render_report(report))
        self.assertIn("2/2", HEALTH.render_report(report))

    def test_booking_invalid_receipt_counts_never_pass(self):
        for changes in ({"pairs_expected": 0}, {"pairs_expected": 1, "pairs_ok": 1, "pairs_written": 1},
                        {"pairs_written": 1}, {"pairs_failed": 1}, {"write_errors": 1},
                        {"consecutive_failures": "unknown"}, {"deleted": True}, {"upserted": 1},
                        {"dates": ["wrong-day"]}, {"dates": [self.day, self.day]}, {"errors": ["unknown"]}):
            watch = HEALTH.booking_watch(dict(self.status, **changes), self.cadence, self.now, 20)
            self.assertIn("incomplete", watch["reasons"])
        watch = HEALTH.booking_watch(dict(self.status, deleted=1), self.cadence, self.now, 20)
        self.assertIn("deletion", watch["reasons"])

    def test_booking_failures_redacted_and_distinct(self):
        for error, code in (("commit_TimeoutError", "commit_unknown"), ("begin_HTTPError", "begin_unknown"),
                            ("source_ValueError", "source_invalid"), ("source_HTTPError", "source_read"),
                            ("source_TimeoutError", "source_network"), ("run_budget_exhausted", "budget"),
                            ("arbitrary-private-text", "sync_failed")):
            s = dict(self.status, status="partial", consecutive_failures=2, errors=[error])
            watch = HEALTH.booking_watch(s, self.cadence, self.now, 20)
            self.assertIn(code, watch["reasons"])
            self.assertIn("repeated", watch["reasons"])
            self.assertNotIn(error, json.dumps(watch))
        s = dict(status="degraded", error="PermissionError", updated_at=self.now.isoformat())
        self.assertIn("permission", HEALTH.booking_watch(s, self.cadence, self.now, 20)["reasons"])

    def test_booking_cooldowns_and_future_retry(self):
        epoch = self.now.timestamp()
        tomorrow = (self.now.date() + dt.timedelta(days=1)).isoformat()
        history = dict(self.cadence["dates"])
        history[tomorrow] = {"retry_after": epoch - 1}
        watch = HEALTH.booking_watch(self.status, {"dates": history, "cooldown_until": epoch+15}, self.now, 20)
        self.assertEqual(watch["retry_dates"], [tomorrow])
        self.assertEqual(watch["reasons"], ["cooldown", "date_retry"])
        for cadence in ({}, {"dates": []}, {"dates": {self.day: {"success_at": epoch - 1201}}},
                        {"dates": {self.day: {"success_at": epoch+1}}}, {"dates": {self.day: None}}):
            self.assertEqual(HEALTH.booking_watch(self.status, cadence, self.now, 20)["sync_check"], "attention")

    def test_booking_missing_stale_and_future_data(self):
        for offset in (-1201, 60):
            s = dict(self.status, updated_at=(self.now+dt.timedelta(seconds=offset)).isoformat())
            self.assertIn("stale", HEALTH.booking_watch(s, self.cadence, self.now, 20)["reasons"])
        path = self.hermes / "sync_bookings_status.json"
        path.write_text("invalid-json")
        report = HEALTH.run_audit(self.repo, self.hermes, now=self.now, network=False)
        self.assertEqual(report["status"], "degraded")
        self.assertIsNone(report["details"]["booking_review"]["pairs_written"])

    def test_booking_cli_only_writes_health_report_and_deduplicates(self):
        import io
        from contextlib import redirect_stdout
        args = ["health", "--no-network", "--repo-root", str(self.repo),
                "--hermes-home", str(self.hermes), "--quiet-healthy"]
        def poll(expected):
            stream = io.StringIO()
            with mock.patch("sys.argv", args), mock.patch.object(HEALTH, "now_local", return_value=self.now), \
                 mock.patch.object(HEALTH, "supabase_get", side_effect=AssertionError("offline")), \
                 redirect_stdout(stream):
                self.assertEqual(HEALTH.main(), expected)
            return stream.getvalue()
        status = self.hermes / "sync_bookings_status.json"
        cadence = self.hermes / "mgj_booking_cadence.json"
        before = (status.read_bytes(), cadence.read_bytes())
        self.assertIn("四端一致性未核实", poll(0))
        self.assertEqual(poll(0), "")
        self.assertEqual(before, (status.read_bytes(), cadence.read_bytes()))
        status.write_text(json.dumps(dict(self.status, status="partial", errors=["commit_TimeoutError"])))
        self.assertIn("提交结果未确认", poll(1))
        self.assertEqual(poll(1), "")
        runtime = self.hermes / "scripts/sync_mgj_bookings.py"
        original = runtime.read_bytes()
        runtime.write_text("drift")
        self.assertIn("运行副本不一致", poll(1))
        runtime.write_bytes(original)
        status.write_bytes(before[0])
        self.assertIn("同步已恢复", poll(0))
        self.assertEqual(poll(0), "")
        self.assertEqual((self.hermes/"mgj_sync_health_status.json").stat().st_mode & 0o777, 0o600)

    def test_watchdog_defaults_to_current_canonical_checkout(self):
        text = WATCH_PATH.read_text(encoding="utf-8")
        self.assertIn("/Users/a1/Documents/Codex/2026-06-20/perm-pages", text)
        self.assertNotIn("2026-07-29/new-chat/meiguanjia-sync-fix", text)

    def test_fresh_running_is_healthy_but_stuck_running_is_reported(self):
        path = self.hermes / "sync_status.json"
        path.write_text(
            json.dumps({
                "status": "running",
                "updated_at": (self.now - dt.timedelta(minutes=5)).isoformat(),
            }),
            encoding="utf-8",
        )
        fresh = HEALTH.run_audit(
            self.repo,
            self.hermes,
            now=self.now,
            network=False,
        )
        self.assertEqual(fresh["status"], "healthy")

        path.write_text(
            json.dumps({
                "status": "running",
                "updated_at": (self.now - dt.timedelta(minutes=11)).isoformat(),
            }),
            encoding="utf-8",
        )
        stuck = HEALTH.run_audit(
            self.repo,
            self.hermes,
            now=self.now,
            network=False,
        )
        self.assertEqual(stuck["status"], "degraded")
        self.assertTrue(any("running超过10分钟" in issue for issue in stuck["issues"]))

    def test_xiangli_enablement_is_critical(self):
        path = self.hermes / "scripts" / "care_outbound_store_config.json"
        config = json.loads(path.read_text(encoding="utf-8"))
        config["shops"]["向里造型"]["enabled"] = True
        path.write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")
        report = HEALTH.run_audit(
            self.repo,
            self.hermes,
            now=self.now,
            network=False,
        )
        self.assertEqual(report["status"], "degraded")
        self.assertTrue(any("向里自动出库未保持关闭" in issue for issue in report["issues"]))

    def test_runtime_drift_and_stale_status_are_reported(self):
        (self.hermes / "scripts" / "sync_mgj_all.py").write_text("drift\n", encoding="utf-8")
        (self.hermes / "sync_status.json").write_text(
            json.dumps({
                "status": "healthy",
                "updated_at": (self.now - dt.timedelta(hours=2)).isoformat(),
            }),
            encoding="utf-8",
        )
        report = HEALTH.run_audit(
            self.repo,
            self.hermes,
            now=self.now,
            network=False,
        )
        self.assertEqual(report["status"], "degraded")
        self.assertTrue(any("运行副本不一致" in issue for issue in report["issues"]))
        self.assertTrue(any("超过45分钟未更新" in issue for issue in report["issues"]))

    def test_single_partial_failure_is_tolerated_but_repeated_partial_is_reported(self):
        path = self.hermes / "sync_status.json"
        path.write_text(
            json.dumps({
                "status": "partial",
                "consecutive_failures": 1,
                "updated_at": (self.now - dt.timedelta(minutes=5)).isoformat(),
            }),
            encoding="utf-8",
        )
        first = HEALTH.run_audit(self.repo, self.hermes, now=self.now, network=False)
        self.assertEqual(first["status"], "healthy")

        status = json.loads(path.read_text(encoding="utf-8"))
        status["consecutive_failures"] = 2
        path.write_text(json.dumps(status), encoding="utf-8")
        repeated = HEALTH.run_audit(self.repo, self.hermes, now=self.now, network=False)
        self.assertEqual(repeated["status"], "degraded")
        self.assertTrue(any("连续部分失败2次" in issue for issue in repeated["issues"]))

    def test_retry_queue_old_backlog_and_manual_review_are_reported(self):
        (self.hermes / "mgj_sync_retry.json").write_text(
            json.dumps({
                "items": [
                    {
                        "phone": "masked-1",
                        "status": "pending",
                        "first_failed_at": (self.now - dt.timedelta(minutes=61)).isoformat(),
                    },
                    {"phone": "masked-2", "status": "needs_review"},
                ],
            }),
            encoding="utf-8",
        )
        report = HEALTH.run_audit(self.repo, self.hermes, now=self.now, network=False)
        self.assertEqual(report["status"], "degraded")
        self.assertTrue(any("需人工检查" in issue for issue in report["issues"]))
        self.assertTrue(any("等待61分钟" in issue for issue in report["issues"]))

    def test_duplicate_customer_schedulers_are_reported(self):
        (self.hermes / "cron").mkdir()
        (self.hermes / "cron" / "jobs.json").write_text(
            json.dumps({
                "jobs": [{
                    "id": "duplicate",
                    "enabled": True,
                    "script": "sync_mgj_all.py",
                }],
            }),
            encoding="utf-8",
        )
        issues = []
        details = {}
        HEALTH.audit_schedulers(
            self.hermes,
            issues,
            details,
            crontab_text="*/30 * * * * python3 sync_mgj_all.py\n",
        )
        self.assertEqual(details["customer_sync_schedulers"]["active_count"], 2)
        self.assertTrue(any("当前2个" in issue for issue in issues))


if __name__ == "__main__":
    unittest.main()
