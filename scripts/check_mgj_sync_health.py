#!/usr/bin/env python3
"""Read-only health audit for Meiguanjia sync and care outbound safety."""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import ssl
import subprocess
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any


SUPABASE_URL = "https://pdssrmpeiuwvxzsgschm.supabase.co"
SUPABASE_KEY = "sb_publishable_MDx4d2QzQpTojF8yLRHIqw_uKQW7A7t"
DEFAULT_REPO_ROOT = Path("/Users/a1/Documents/Codex/2026-06-20/perm-pages")
DEFAULT_HERMES_HOME = Path.home() / ".hermes"
RETRY_QUEUE_FILENAME = "mgj_sync_retry.json"

STATUS_RULES = (
    ("booking_sync", "sync_bookings_status.json", 20),
    ("daily_consumption_sync", "mgj_daily_consumption_status.json", 20),
    ("customer_sync", "sync_status.json", 45),
    ("main_keepalive", "mgj_keepalive_status.json", 95),
    ("history_keepalive", "mgj_care_keepalive_status.json", 65),
)

RUNTIME_PAIRS = (
    ("customer_sync", "sync_mgj_customer_profiles.py", "sync_mgj_all.py"),
    ("booking_sync", "sync_mgj_bookings.py", "sync_mgj_bookings.py"),
    ("customer_private_client", "mgj_private_customer.py", "mgj_private_customer.py"),
    ("daily_consumption_sync", "sync_mgj_daily_consumption.py", "sync_mgj_daily_consumption.py"),
    ("keepalive", "mgj_keepalive.py", "mgj_keepalive.py"),
    ("care_worker", "care_outbound_worker.py", "care_outbound_worker.py"),
    (
        "care_store_config",
        "care_outbound_store_config.json",
        "care_outbound_store_config.json",
    ),
)


def now_local() -> dt.datetime:
    return dt.datetime.now().astimezone()


def parse_datetime(value: Any) -> dt.datetime | None:
    if not value:
        return None
    text = str(value).strip().replace("Z", "+00:00")
    try:
        parsed = dt.datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=dt.timezone.utc)
    return parsed


def age_minutes(value: Any, now: dt.datetime) -> float | None:
    parsed = parse_datetime(value)
    if parsed is None:
        return None
    return max(0.0, (now - parsed.astimezone(now.tzinfo)).total_seconds() / 60)


def load_json(path: Path) -> dict[str, Any]:
    with path.open(encoding="utf-8") as source:
        value = json.load(source)
    if not isinstance(value, dict):
        raise ValueError("expected JSON object")
    return value


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def published_sync_hash(repo_root: Path, source_name: str) -> str:
    """Use published sync code, not a developer's unrelated dirty worktree."""
    result = subprocess.run(
        ["git", "-C", str(repo_root), "show", f"github/main:scripts/{source_name}"],
        capture_output=True, timeout=5, check=False,
        env={key: value for key, value in os.environ.items() if not key.startswith("GIT_")},
    )
    if result.returncode == 0:
        return hashlib.sha256(result.stdout).hexdigest()
    if (repo_root / ".git").exists():
        raise ValueError("published source unavailable")
    return sha256(repo_root / "scripts" / source_name)


def atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(prefix=".mgj-health-", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as target:
            json.dump(payload, target, ensure_ascii=False, indent=2)
            target.write("\n")
            target.flush()
            os.fsync(target.fileno())
        os.chmod(temp_name, 0o600)
        os.replace(temp_name, path)
    finally:
        if os.path.exists(temp_name):
            os.unlink(temp_name)


def supabase_get(path: str, timeout: int = 15) -> list[dict[str, Any]]:
    request = urllib.request.Request(
        f"{SUPABASE_URL}/rest/v1/{path}",
        headers={
            "apikey": SUPABASE_KEY,
            "Authorization": f"Bearer {SUPABASE_KEY}",
            "Accept": "application/json",
        },
    )
    context = ssl.create_default_context()
    with urllib.request.urlopen(request, timeout=timeout, context=context) as response:
        value = json.loads(response.read().decode("utf-8"))
    if not isinstance(value, list):
        raise RuntimeError("Supabase health query did not return a list")
    return value


BOOKING_ZONE = dt.timezone(dt.timedelta(hours=8))
BOOKING_STORES = 2  # The two stores in sync_mgj_bookings.SHOPS, no credentials or writer import.
BOOKING_NOTICES = {
    "unavailable": "未取得完整同步状态，请检查运行环境",
    "stale": "同步状态过期或时间异常，请检查运行环境",
    "incomplete": "同步回执计数不完整，请核查本轮结果",
    "source_network": "来源网络异常，等待原同步任务重试",
    "repeated": "连续两轮或以上未完成，请人工检查",
    "source_read": "来源读取失败，请核查来源响应及会话",
    "source_invalid": "来源校验未通过，请人工复核完整性",
    "begin_unknown": "租约申请结果未确认，请人工核对，禁止重放",
    "commit_unknown": "提交结果未确认，请人工核对回执，禁止重放",
    "permission": "权限异常，请人工核查运行身份及密钥权限",
    "budget": "本轮运行预算耗尽，等待原任务调度",
    "sync_failed": "本轮未完成，请检查同步状态及会话验证结果",
    "cooldown": "全局冷却中，等待原任务调度",
    "date_retry": "仍有日期未完成同步，请检查重试状态",
    "cadence": "未取得有效的同步时间记录",
    "today": "北京时间当天的两店成功记录缺失或过期",
    "deletion": "本轮有删除回执，请人工核对变更记录",
}


def booking_failure(status: dict[str, Any]) -> str:
    # The runner only retains exception classes. Never echo arbitrary messages
    # or infer an HTTP status code, expired login or a successful commit.
    errors = status.get("errors")
    codes = [code for code in errors if isinstance(code, str)] if isinstance(errors, list) else []
    for stage in ("commit", "begin"):
        if any(code.startswith(stage + "_") for code in codes):
            return stage + "_unknown"
    if status.get("error") == "PermissionError":
        return "permission"
    if "source_ValueError" in codes or "source_JSONDecodeError" in codes:
        return "source_invalid"
    if status.get("error") in ("TimeoutError", "ConnectionResetError", "URLError"):
        return "source_network"
    if any(code in ("source_TimeoutError", "source_ConnectionResetError",
                    "source_ConnectionAbortedError", "source_URLError") for code in codes):
        return "source_network"
    if any(code.startswith("source_") for code in codes):
        return "source_read"
    return "budget" if "run_budget_exhausted" in codes else "sync_failed"


def booking_watch(status: dict[str, Any], cadence: dict[str, Any], now: dt.datetime,
                  max_age: int) -> dict[str, Any]:
    """Inspect the existing runner's local reports only. No locks, queries or recovery."""
    today = now.astimezone(BOOKING_ZONE).date()
    days = [(today + dt.timedelta(days=n)).isoformat() for n in range(8)]
    reasons = []
    try:
        checked = dt.datetime.fromisoformat(str(status.get("updated_at")).replace("Z", "+00:00"))
    except ValueError:
        checked = None
    state = status.get("status")
    failures = status.get("consecutive_failures")
    counts = ("pairs_expected", "pairs_ok", "pairs_written", "pairs_failed", "write_errors",
              "fetched", "upserted", "deleted", "consecutive_failures")
    counts_valid = all(type(status.get(k)) is int and status[k] >= 0 for k in counts)
    dates = status.get("dates")
    if not status or state not in ("healthy", "partial", "degraded"):
        reasons.append("unavailable")
    if checked is None or checked.tzinfo is None or not 0 <= (now - checked).total_seconds() <= max_age * 60:
        reasons.append("stale")
    if state in ("partial", "degraded"):
        reasons.append(booking_failure(status))
        if type(failures) is int and failures >= 2:
            reasons.append("repeated")
    elif state == "healthy":
        if (not counts_valid or not isinstance(dates, list) or not dates
                or not all(isinstance(day, str) and day in days for day in dates)
                or len(set(dates)) != len(dates)
                or not (status["pairs_ok"] == status["pairs_written"] == status["pairs_expected"]
                        == BOOKING_STORES * len(dates))
                or status["pairs_failed"] or status["write_errors"] or failures
                or status["fetched"] != status["upserted"] or status.get("errors") != [] or status.get("error")):
            reasons.append("incomplete")
    if type(status.get("deleted")) is int and status["deleted"] > 0:
        reasons.append("deletion")

    def valid_time(value: Any) -> bool:
        return type(value) in (int, float) and 0 <= value < 253402300800

    epoch = now.timestamp()
    history = cadence.get("dates")
    until = cadence.get("cooldown_until", 0)
    retry_days = []
    if not isinstance(history, dict) or not valid_time(until):
        reasons.append("cadence")
    else:
        if epoch < until:
            reasons.append("cooldown")
        for day in days:
            item = history.get(day, {})
            if not isinstance(item, dict) or not valid_time(item.get("retry_after", 0)):
                reasons.append("cadence")
                break
            # retry_after remains set until both stores succeed, even when the
            # cooldown has expired and today is the only date in the last run.
            if item.get("retry_after"):
                retry_days.append(day)
            if day == days[0] or (state == "healthy" and isinstance(dates, list) and day in dates):
                success = item.get("success_at")
                if not valid_time(success) or not 0 <= epoch - success <= max_age * 60:
                    reasons.append("today" if day == days[0] else "cadence")
        if retry_days:
            reasons.append("date_retry")

    return {
        "mode": "read_only",
        "auto_recovery": False,
        "four_way": "unverified",
        "sync_check": "attention" if reasons else "completed",
        "reasons": list(dict.fromkeys(reasons)),
        "retry_dates": retry_days,
        "pairs_expected": status["pairs_expected"] if counts_valid else None,
        "pairs_written": status["pairs_written"] if counts_valid else None,
    }


def audit_booking(hermes_home: Path, status: dict[str, Any], now: dt.datetime, max_age: int,
                  issues: list[str], details: dict[str, Any]) -> None:
    try:
        cadence = load_json(hermes_home / "mgj_booking_cadence.json")
    except (OSError, ValueError):
        cadence = {}
    review = booking_watch(status, cadence, now, max_age)
    details["booking_review"] = review
    state = status.get("status")
    failures = status.get("consecutive_failures")
    age = age_minutes(status.get("updated_at"), now)
    details["booking_sync"] = {
        "status": state if state in ("healthy", "partial", "degraded") else "unknown",
        "age_minutes": round(age, 1) if age is not None else None,
        "consecutive_failures": failures if type(failures) is int and failures >= 0 else None,
    }
    for reason in review["reasons"]:
        issues.append("booking_watch: " + BOOKING_NOTICES[reason])


def audit_status_files(
    hermes_home: Path,
    now: dt.datetime,
    issues: list[str],
    details: dict[str, Any],
) -> None:
    for label, filename, max_age in STATUS_RULES:
        path = hermes_home / filename
        try:
            status = load_json(path)
        except (OSError, ValueError, json.JSONDecodeError) as exc:
            if label != "booking_sync":
                issues.append(f"{label}: 状态文件不可用({type(exc).__name__})")
                continue
            status = {}
        if label == "booking_sync":
            audit_booking(hermes_home, status, now, max_age, issues, details)
            continue
        age = age_minutes(status.get("updated_at"), now)
        details[label] = {
            "status": status.get("status"),
            "age_minutes": round(age, 1) if age is not None else None,
            "consecutive_failures": int(status.get("consecutive_failures") or 0),
        }
        state = status.get("status")
        if state == "running":
            if age is None or age > 10:
                issues.append(f"{label}: running超过10分钟，疑似卡住")
        elif state == "partial":
            if int(status.get("consecutive_failures") or 0) >= 2:
                issues.append(f"{label}: 已连续部分失败{status.get('consecutive_failures')}次")
        elif state not in ("healthy", "skipped_busy"):
            issues.append(f"{label}: 状态为{state or 'unknown'}")
        if age is None or age > max_age:
            issues.append(f"{label}: 超过{max_age}分钟未更新")


def audit_retry_queue(
    hermes_home: Path,
    now: dt.datetime,
    issues: list[str],
    details: dict[str, Any],
) -> None:
    path = hermes_home / RETRY_QUEUE_FILENAME
    if not path.exists():
        details["customer_retry_queue"] = {"pending": 0, "needs_review": 0}
        return
    try:
        queue = load_json(path)
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        issues.append(f"customer_retry_queue: 文件不可用({type(exc).__name__})")
        return
    items = queue.get("items") if isinstance(queue.get("items"), list) else []
    pending = [item for item in items if item.get("status") == "pending"]
    needs_review = [item for item in items if item.get("status") == "needs_review"]
    oldest_age = None
    for item in pending:
        age = age_minutes(item.get("first_failed_at"), now)
        if age is not None:
            oldest_age = age if oldest_age is None else max(oldest_age, age)
    details["customer_retry_queue"] = {
        "pending": len(pending),
        "needs_review": len(needs_review),
        "oldest_pending_minutes": round(oldest_age, 1) if oldest_age is not None else None,
    }
    if needs_review:
        issues.append(f"customer_retry_queue: {len(needs_review)}个客户需人工检查")
    if oldest_age is not None and oldest_age > 60:
        issues.append(f"customer_retry_queue: 最早待补偿任务已等待{oldest_age:.0f}分钟")


def audit_schedulers(
    hermes_home: Path,
    issues: list[str],
    details: dict[str, Any],
    crontab_text: str | None = None,
) -> None:
    jobs_path = hermes_home / "cron" / "jobs.json"
    if not jobs_path.exists():
        details["customer_sync_schedulers"] = {"checked": False}
        return
    try:
        payload = load_json(jobs_path)
        jobs = payload.get("jobs") if isinstance(payload.get("jobs"), list) else []
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        issues.append(f"customer_sync_schedulers: Hermes配置不可用({type(exc).__name__})")
        return
    hermes_jobs = [
        job for job in jobs
        if job.get("enabled") is True and job.get("script") == "sync_mgj_all.py"
    ]
    if crontab_text is None:
        try:
            result = subprocess.run(
                ["crontab", "-l"], capture_output=True, text=True, timeout=5, check=False
            )
        except (OSError, subprocess.SubprocessError) as exc:
            issues.append(f"customer_sync_schedulers: crontab不可读({type(exc).__name__})")
            return
        crontab_text = result.stdout if result.returncode == 0 else ""
    cron_lines = [
        line.strip() for line in crontab_text.splitlines()
        if line.strip() and not line.lstrip().startswith("#") and "sync_mgj_all.py" in line
    ]
    active_count = len(hermes_jobs) + len(cron_lines)
    details["customer_sync_schedulers"] = {
        "checked": True,
        "active_count": active_count,
        "hermes_jobs": len(hermes_jobs),
        "os_crontab_entries": len(cron_lines),
    }
    if active_count != 1:
        issues.append(f"customer_sync_schedulers: 应为1个，当前{active_count}个")


def xiangli_disabled(config: dict[str, Any]) -> bool:
    shop = (config.get("shops") or {}).get("向里造型")
    return (
        isinstance(shop, dict)
        and shop.get("enabled") is False
        and not (shop.get("products") or {})
    )


def audit_runtime(
    repo_root: Path,
    hermes_home: Path,
    issues: list[str],
    details: dict[str, Any],
) -> None:
    runtime_dir = hermes_home / "scripts"
    hashes: dict[str, Any] = {}
    xiangli_states: dict[str, bool] = {}
    for label, source_name, runtime_name in RUNTIME_PAIRS:
        source = repo_root / "scripts" / source_name
        runtime = runtime_dir / runtime_name
        if not runtime.is_file():
            issues.append(f"{label}: 源文件或运行副本缺失")
            continue
        try:
            source_hash = published_sync_hash(repo_root, source_name) if label in ("customer_sync", "booking_sync", "customer_private_client", "daily_consumption_sync") else sha256(source)
        except (OSError, ValueError, subprocess.SubprocessError):
            issues.append(f"{label}: 已发布源文件不可用")
            continue
        runtime_hash = sha256(runtime)
        hashes[label] = {
            "matched": source_hash == runtime_hash,
            "source_sha256": source_hash,
            "runtime_sha256": runtime_hash,
        }
        if source_hash != runtime_hash:
            issues.append(f"{label}: 仓库与运行副本不一致")
    details["runtime_hashes"] = hashes

    for label, path in (
        ("tracked", repo_root / "scripts" / "care_outbound_store_config.json"),
        ("runtime", runtime_dir / "care_outbound_store_config.json"),
    ):
        try:
            config = load_json(path)
        except (OSError, ValueError, json.JSONDecodeError):
            issues.append(f"xiangli_outbound_{label}: 配置不可读")
            xiangli_states[label] = False
            continue
        disabled = xiangli_disabled(config)
        xiangli_states[label] = disabled
        if not disabled:
            issues.append(f"xiangli_outbound_{label}: 向里自动出库未保持关闭")
    details["xiangli_outbound"] = {
        "enabled": not all(xiangli_states.values()),
        "disabled_checks": xiangli_states,
    }


def audit_live_data(
    now: dt.datetime,
    issues: list[str],
    details: dict[str, Any],
) -> None:
    queue_path = (
        "care_outbound_queue?"
        "select=id,status,created_at,processed_at"
        "&status=in.(pending,processing)&order=created_at.asc&limit=100"
    )
    active = supabase_get(queue_path)
    stale_active = 0
    for row in active:
        timestamp = row.get("processed_at") or row.get("created_at")
        age = age_minutes(timestamp, now)
        if age is None or age > 10:
            stale_active += 1
    details["care_queue"] = {
        "active": len(active),
        "stale_over_10m": stale_active,
    }
    if stale_active:
        issues.append(f"care_queue: {stale_active}条任务超过10分钟未完成")

    service_rows = supabase_get(
        "mgj_service_records?"
        "select=service_date,synced_at&order=service_date.desc&limit=1"
    )
    if not service_rows:
        issues.append("service_records: 没有可用对账记录")
        return
    latest = service_rows[0]
    latest_date = str(latest.get("service_date") or "")
    details["service_records"] = {
        "latest_service_date": latest_date,
        "latest_synced_at": latest.get("synced_at"),
    }
    try:
        lag_days = (now.date() - dt.date.fromisoformat(latest_date)).days
    except ValueError:
        lag_days = 9999
    if lag_days > 14:
        issues.append(f"service_records: 最新服务日期已滞后{lag_days}天")


def run_audit(
    repo_root: Path,
    hermes_home: Path,
    now: dt.datetime | None = None,
    network: bool = True,
) -> dict[str, Any]:
    now = now or now_local()
    issues: list[str] = []
    details: dict[str, Any] = {}
    audit_status_files(hermes_home, now, issues, details)
    audit_retry_queue(hermes_home, now, issues, details)
    audit_schedulers(hermes_home, issues, details)
    audit_runtime(repo_root, hermes_home, issues, details)
    if network:
        try:
            audit_live_data(now, issues, details)
        except Exception as exc:
            issues.append(f"live_audit: 只读检查失败({type(exc).__name__})")
    return {
        "status": "healthy" if not issues else "degraded",
        "checked_at": now.isoformat(timespec="seconds"),
        "issues": issues,
        "details": details,
    }


def booking_transition(current: dict[str, Any], previous: dict[str, Any]) -> str | None:
    """Compare polls, ignoring changing counts and ages. Never suppress other jobs."""
    prior = previous.get("details")
    old = prior.get("booking_review") if isinstance(prior, dict) else None
    if not isinstance(old, dict) or old.get("mode") != "read_only":
        return "initial"
    keys = ("sync_check", "four_way", "auto_recovery", "reasons", "retry_dates")
    if all(old.get(k) == current.get(k) for k in keys):
        return None
    return "changed" if current["reasons"] else "sync_resumed"


def render_report(report: dict[str, Any], quiet: bool = False) -> str:
    watch = report["details"]["booking_review"]
    show = not quiet or watch.get("event") is not None
    lines = ["- " + issue for issue in report["issues"] if show or not issue.startswith("booking_watch:")]
    if show:
        if watch["sync_check"] == "completed":
            label = "同步已恢复" if watch.get("event") == "sync_resumed" else "本轮同步已完成"
            lines.append(f"- 预约{label}，写入回执覆盖 {watch['pairs_written']}/{watch['pairs_expected']} 个门店日期组合")
        if watch["retry_dates"]:
            lines.append("- 预约待重试日期 " + "、".join(watch["retry_dates"]))
        lines.append("- 预约四端一致性未核实，巡检只读，自动恢复已关闭")
    if not lines:
        return ""
    if report["issues"] and report["details"].get("xiangli_outbound", {}).get("enabled") is False:
        lines.append("- 向里造型自动出库仍按配置保持关闭")
    title = "🔔 美管加同步巡检告警" if report["issues"] else "美管加同步巡检"
    return "\n".join([title, *lines])


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo-root", type=Path, default=DEFAULT_REPO_ROOT)
    parser.add_argument("--hermes-home", type=Path, default=DEFAULT_HERMES_HOME)
    parser.add_argument("--status-path", type=Path)
    parser.add_argument("--no-network", action="store_true")
    parser.add_argument("--quiet-healthy", action="store_true")
    args = parser.parse_args()
    status_path = args.status_path or args.hermes_home / "mgj_sync_health_status.json"
    report = run_audit(
        args.repo_root,
        args.hermes_home,
        network=not args.no_network,
    )
    try:
        previous = load_json(status_path)
    except (OSError, ValueError):
        previous = {}
    watch = report["details"]["booking_review"]
    watch["event"] = booking_transition(watch, previous)
    atomic_write_json(status_path, report)
    message = render_report(report, quiet=args.quiet_healthy)
    if message:
        print(message)
    return 0 if report["status"] == "healthy" else 1


if __name__ == "__main__":
    raise SystemExit(main())
