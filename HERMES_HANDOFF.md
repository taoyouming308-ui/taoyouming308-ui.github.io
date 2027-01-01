## 2027-01-01 · Finance v709 year-boundary companion (local candidate, NOT a release)

The Dec 28 procedure below is necessary but not sufficient: the deployed finance read paths and both signed source writers also reject dates after 2026. Verify protected main and source preimages (operations-api, mgj-business-detail-sync, mgj-daily-report-sync), preserve signing/session checks and JWT mode. With explicit approval only, take private source and database backups, coordinate the Edge changes at the closed-store boundary before the two-lock installer/DB phase. Never deploy the 2027 workers ahead of their writer and database gates. No changes to frontdesk-api are included.

Do not assume installer success verifies the first live day. Check natural same-store/day receipts and separate unposted drafts, including a missing-day review, with no manual posting, replay or duplicate schedules. On failure hold further rollout, retain data, follow the narrower Dec 28 rollback rules; if 2027 records exist, repair forward only. For UI rollback restore reviewed logic at a higher version.

## 2026-12-31 · Signed existing-profile reconciliation

Use only the scoped additive mgj_reconcile_profile_history migration, then the unchanged-auth mgj-customer-sync deployment after exact-head CI and normal merge. No Hermes file, timer, budget, accounting or appointment changes. The signed current-day receipt starts a separate bounded same-store check (seven days, at most fifty existing profiles); the next successful receipt retries deferred work. Count-only RPC; payment and project totals must agree, no writes to the two inputs. Gaps, identity conflicts, missing profiles and older exceptions require separate review, not unrestricted backfill. Verify the existing detail reader's date scope separately across year boundaries.

Verify invoker/ACL, deployed source and subsequent natural receipts. On failure restore the previous signed Edge source with identical JWT mode as a new deployment; leave the dormant function and all user records intact. Do not replay historical writes, clear queues, or deploy the unrelated date extension as part of this change.

## 2026-12-28 · 2027 business-detail date boundary (review candidate; not deployed)

Canonical source only: exact two scripts `run_mgj_business_detail_2026.py` and `audit_mgj_daily_report_source.py`, migration `20261228021148_mgj_business_cross_year_2027.sql` (seven function upper bounds and two existing CHECK upper bounds). Preserve 2026 start, filenames, per-store/date identity, old state, permissions, cron and all other files. This scoped cutover supersedes the broad six-file installer solely for this date extension, not for any other installation.

Prerequisites: exact current protected main after normal reviewed merge; actual closed-store, no active competing deployment, verified old/new SHA256 and DB permission/definition preimages; private recoverable backups. Execute the scoped `scripts/install_mgj_business_cross_year_2027.py --prepare --backup <fresh private ~/.hermes child> --timeout 300` only at that boundary. It holds the existing detail + consumption locks (same order as the bounded diagnostics installer), verifies the exact four unaffected dependencies and original cron, writes private verified backups and `ready.json`, and waits. No marker or timeout means no file installation. Independently verify the same reviewed database migration under the held locks, then give the exact ready token in the private `database-verified` marker before the remaining deadline is 20 seconds; otherwise abort. No automated SQL call or additional writer. The two files are replaced and read back while both locks remain held. Do not invoke the old six-file or transport installers, and do not copy files from an unmerged branch.

On failure, inspect actual DB and script definitions, not just process exit. The installer restores changed script bytes if replacement fails. The separately reviewed rollback fixture is only valid when no 2027 snapshots or drafts exist and exact new definitions match; never delete 2027 records to make rollback pass. If any 2027 exists, stop and repair forward under explicit authorization. Recheck natural scheduled receipts, exact hashes, unchanged permissions and unchanged cron. Online 2027 readback and actual source -> cloud -> App drafts for both shops on Jan 1 are separate from synthetic tests. Do not manually trigger a new synchronization or report the release complete from CI alone.

## 2026-12-27 · Booking transport and lease recovery

The signed booking URL, TLS verification and redirect refusal are unchanged. Try direct HTTPS first. Only after a transport failure can the next attempt use the existing local HTTPS proxy, if configured. A further transport failure returns to direct. Never switch routes to evade an HTTP rejection or certificate error. Keep one request identity, the two-retry limit and the existing scheduled budget.

The server protects both shops with one 120-second lease. After an unconfirmed begin, commit or abort, honor the shared cooldown before starting another date. Preserve any longer source cooldown and the pending dates. Verify automatic recovery using the scheduled worker and aggregate receipts. Keep the previous pair for rollback under the same locks as deployment. No change to the scheduler, system proxy, customer worker or cloud schema.

## 2026-12-27 · Signed transport follow-up

Retry the identical signed bytes in a fresh Request. urllib can mutate proxy and tunnel state on the previous object. Never follow an HTTP redirect with a signed request. Keep the existing proxy configuration. The same coordinated two-file cutover and rollback procedure applies. Check the full scheduled sweep.

## 2026-12-26 · Booking V2 receipt recovery

Deploy the reviewed `scripts/sync_mgj_bookings.py` and `scripts/mgj_source_turns.py` together after merge. At an idle boundary hold the existing customer, session, booking and daily-consumption locks. Verify the installed mgj_private_customer.py matches the tracked dependency. Check both previous hashes, back up both files privately and verify the new pair. Never use an older customer-only installer for this cutover. Restore both originals under the same locks if verification fails. Do not change runtime data or run a manual sync.
Run the isolated recovery suite with `python3 -m unittest scripts.test_mgj_booking_recovery`. Only the same signed request may be retried on a short begin/commit reply. Keep the 90s scheduled budget, two retry limit and complete-source requirement. A nonempty `pending_dates` means a prior store/day is still awaiting receipts. A successful rotation for a different date is insufficient.

## 2026-12-10 · Verified walk-in identity release procedure

User authorized release of the new-customer filing repair. Deploy the additive walk-in RPC migration, then the signed customer Edge before the customer runtime. App version stays v693; no browser shell changes. The worker enables one bounded, same-store, exact-phone plus exact-name lookup before potentially long history work when at least 20 seconds remain; appointment source-turn priority is unchanged. No new schedule or frequency; preserve the current :03/:33 customer cron and disabled Hermes duplicate.

Use `install_mgj_source_turn_repin.py` with its frozen tuple only after exact-head CI and normal merge. Expected preimage: customer 368dffa7 / helper 7caac89a / booking 826ec45d; target customer e1e1d6d2, helper and booking unchanged. The installer makes a private backup, holds existing coordination locks and refuses busy or unknown generations. No broad core deployer. A receipt is not a business acceptance result.

Rollback: at the same quiescent coordinated boundary restore the exact backed-up customer code (never booking, queues or business rows). Leave additive inactive RPCs installed; keep Edge backward-compatible. An environment override `MGJ_VERIFIED_WALKIN_SYNC=0` disables the identity lane for a process. Read back signed candidate/receipt, RPC permissions, cloud profile identity and subsequent scheduled status; never mark photos imported from profile existence.

## 2026-11-22 · Customer missing-values correction (local review candidate)

The deployed 02:08 booking source already differs in due-date selection only, and the old pinned digest correctly defers customer acquisition. Keep that booking file byte-for-byte in the runtime. Review the exact customer field-authority fix, the matching guard pin, and the narrow known-preimage installer together. Restore neither by changing the pin alone nor by disabling the guard. Synthetic tests, protected CI, coordinated cutover, and later natural readbacks are separate milestones. See the first section of `docs/operations/mgj-source-turns.md`. No scheduler, appointment data, daily finance sync, or outbound changes are authorized here.

## 2026-11-20 approved request-scoped source coordination candidate

PR163 is normally merged as `0aa2d212`. Its customer main SHA `7abffe237c5e8dc4b54109ed05af913c65fa8f9f96abc8a967474219f7a8169f` and resume module SHA `04c5c88d01d7d4e4ae583992343ae05d28c26001120e8a27dacb274f2e6228b7` were installed at14:29; later bounded and natural customer attempts still deferred behind the whole booking batch. Those live checks supersede the earlier preparation snapshots below, but are not evidence of complete backlog recovery.

User now approved queue optimization. Candidate changes only booking actual source HTTP exchanges, customer readiness, and the new private common module. Booking RUN_LOCK remains the whole-batch duplicate guard; customers no longer interpret Supabase begin/commit waiting as source activity. Actual book/customer source reads are mutually exclusive; booking intent prevents the next customer read from overtaking it. An already-started customer read remains bounded by10s. Schedules,90s booking/105s customer budgets, original data,110 existing manual-review entries, source safety, resume cache and disabled automatic outbound must remain intact.

Deploy only after protected final-head checks and normal merge, using `scripts/install_mgj_source_turns.py` with all three frozen hashes. The source module binds the exact approved booking SHA; deploying a different booking script later requires reviewed coordinated compatibility, otherwise customer reads fail closed. Do not run the broad core deployer, pause/alter schedulers, reset queues or replace the resume module. See `docs/operations/mgj-source-turns.md` for lock order, cutover and real acceptance. This is a candidate preparation record; verify private installation receipt and live cloud readback before describing it as deployed or recovered.

## 2026-11-20 verified customer runtime and approved backlog repair

Concurrent protected main `4fa790a6`/v670 was incorporated after the initial v669 gate; customer runtime targets keep the reviewed hashes. Repeat the final-head gate. This task does not deploy the unrelated finance migration or Edge function.

The runtime `~/.hermes/scripts/sync_mgj_all.py` matches tracked candidate `d6fe05fb`, SHA256 `89a51806212cf335f1ba2c38c3dbe0880cf77996cda72a8c350bf6627da6a338`; this live byte check supersedes the old NOT DEPLOYED labels below. Customer cadence is currently minute03/33 and recent-services minute14. Preserve exact installed schedules, credentials, deferred/retry queues and disabled inventory output. Booking runtime is the separately verified protocol2 recovery, not the older main script: do not use the six-file core deployer for this repair.

User approved customer backlog recovery. Work is isolated on `fix/customer-sync-backlog-20261120`, based on `dd5c8bae`/v669, with daily backup and starting gates passed. Private `mgj_customer_history_resume.py` now preserves validated windows under scope/CAS/72h bounds, adds cross-day tails and a fresh recent source read, retains frozen detail selection and only acks after archive+projection success. Existing locks, source checks, priority, budget, cadence, old data and manual-review state are retained.57 new and112 existing tests pass; independent reviews and complete shared gate (finance165/165) pass. Read-only customer-only installer preflight passes. This is the November20 preparation snapshot, not a current deployment assertion: recheck the protected head, runtime hashes, private installer receipt and cloud readback before stating live status.

Only canonical customer main plus this module may be installed using `scripts/install_mgj_customer_backlog.py` with both frozen SHA256 arguments. Same-protocol replacement requires coordinator/legacy/booking/daily locks, no active customer process, known preimage, private backup and recoverable module-first atomic replacement. Do not use a broad deployer or delete queues/cache on failure. See `docs/operations/customer-history-resume.md`; a successful install alone does not prove backlog recovery.

## 2026-11-17 fairness candidate: historical NOT DEPLOYED note

Do not hot-swap the coordinator change based on free legacy lock alone. All old customer modes/launchers must be quiescent; booking session renewal and keepalive retain legacy lock semantics. Follow docs/operations/customer-fairness-cutover.md for selective temporary pause, four nonblocking locks, hash-backed atomic install, exact trigger restoration and equally quiescent rollback. No added frequency or source probe. Runtime currently remains the previous coordination version; this candidate has not been production-accepted.

## 2026-11-17 customer coordination candidate: NOT DEPLOYED

Only the canonical customer script is a future deployment target; do not install without completed gates and deployment instruction. Preserve appointment and daily-consumption scripts, locks, cron and source credentials. Shared customer lock also protects booking session renewal. Candidate source lock is nonblocking per request with max10s subprocess timeout; late higher-priority arrivals can wait for that request, so no zero-impact or absolute fairness claim. Deferred file is private0600 and separate from original retry queue. Accept only complete source/cache readbacks; observe natural batches, do not probe repeatedly. Roll back only runtime bytes under the existing customer lock to verified backup a6c58df344693083c89ec7dc94bb7dcdb49d73a1d671c973e9b6c7228b0b9f99; do not delete or restore old cache/queue data. Full formal gate and independent diff review passed locally; publication authorization and deployment decision remain pending.

## 2026-11-17 customer recovery candidate

Canonical customer source now uses exact read-only source endpoints and verified TLS. History is retrieved in bounded <=365-day windows because the source rejects multi-year requests. Keep the existing 8-profile, 105-second budget and shared lock. Do not reset old needs-review queue. Partial history/packages and failed service projection must remain incomplete/retry, not healthy. Deployment is only the canonical customer script to `sync_mgj_all.py`; preserve the separate appointment repair and all shared helpers. Runtime and final release status must be verified from receipts before claiming recovery.

# Hermes Handoff

## 2026-11-19 · Appointment sync recovery (App version: v669 unchanged)

- Owner: Codex, isolated fix/booking-sync-recovery-20261119 based on main 8c1d38cc and integrated with main dd5c8bae. Daily source backup created before edits; unrelated worktrees and v669 shell fixes preserved.
- The scheduled booking-only budget is 90s (supersedes 55s); the two-phase protocol includes lease acquisition before each source read. macOS Python 3.9 parses PostgreSQL fractional timestamp precision explicitly.
- Canonical v2 client requires an explicit complete source list, safe IDs/status/date/store, obtains a server lease before source read, and commits exact store/day atomically. Signed endpoint rejects legacy v1; service-role direct booking writes revoked while SELECT remains. RPC concurrency fences and idempotent receipts prevent stale replay; private trigger preserves changed/deleted old rows with reasons. Protocol receipts retain only hashes and expire after one day; business audit rows are retained.
- Targeted installer preflights known runtime hashes and duplicate schedulers, backs up four booking-only files, converts legacy entrypoint to same guarded runner, and installs com.hermes.booking-sync every 60s under gui/501. Existing independent daily-consumption launchd, credentials, cadence, customer jobs and business originals remain untouched. No full core installer run.
- Candidate checks: 61 Python sync/installer/keepalive/customer tests, 20 mocked signature/edge assertions, 34 isolated PG16 protocol/permissions/atomic-rollback assertions, actual edge-runtime offline compilation, booking UI and employee data-scope tests. Production migration, signed Edge function and canonical runtime were deployed and read back. Complete source-to-mirror field digests matched, and natural scheduled runs continued healthy on the following day. Final protected merge remains pending; real device UI acceptance was not observed.


## 2026-10-08 daily text save readback (App version: v608)

- Current owner: Codex. Last synchronized base checked: github/main ee6d57a (v607), isolated clean fix/daily-text-save-readback; original parallel checkout untouched. Backup created before edits.
- Verify signature, note and unclosed_order using manual_text; numeric cells retain corrected_numeric verification. Confirmed save revisions are adopted without weakening real conflicts or scope/permission guards. No financial values, API/backend, permissions or sync changes.
- 11 synthetic text/numeric/mixed/blank/lost-reply/conflict/repeat/reentry cases and existing 48 row-label assertions pass; no live posting. User-approved publication; cache v608, no forced refresh.

## 2026-09-30 daily amount display v596

- Daily report paper cells and calendar show truncated whole yuan; focused editing, save payloads and finance calculations retain exact cents. Technician counts are unchanged. No cloud schema, API, Meiguanjia sync, or production ledger mutation.
- If adjusting this UI later, preserve the distinction between `dailyAmountDisplay` and `dailyInputValue`; integer display must never become a saved amount.

## 2026-09-30 daily totals v8

- User clarified: daily actual/grand/payment totals include earned stylist card performance, NOT raw cardfee. Cash flow remains external operating receipts; monthly hair income continues confirmed cash_flow only. Card-sale new cash remains separate from actual performance.
- New marker cash-plus-earned-card-v1 preserves old confirmed-policy behavior. Preserve manual edits and before/after audit, no automatic posting. Free exact item513 歌薇酸护880 maps to treatment.
- Today's earlier three manual repairs remain protected; differences from new source are review conflicts, never silently overwritten. No scheduler or MGJ write changes.


## 2026-09-30 daytime historical catch-up (latest approved schedule)

- Preserve both live cron lines. Add one global historical line `12,27,42,57 9-21`; retain `*/5 0-8,22-23`. Daytime history interval900s, night300s; alternate shops, no parallel source workers. Explicit history now works in daytime; auto remains today-first.
- Every failed historical detail/partial budget gets additive per-date `detail_retry_after` (6h); other dates proceed. Never reset the state. Completed details are reused for cash-only catch-up. Cash summaries remain a paired group, not mismatched partial timestamps.
- `--status` is read-only, reports per-store complete-source and remaining past days, never calls these posted/verified reports. Source request budget90s, shared locks, daily priority and global cooldown remain unchanged. Installer accepts only exact known legacy/previous blocks and backs up cron/runtime before replacement.

## 2026-09-30 detail/cash recovery (same installed slots)

- The six-file business-detail installer has deployed the canonical float-residue fix and combined detail/cash runner. Recoverable backup: `~/.hermes/mgj-business-backup-6chx20rb`; all six SHA-256 checks pass, cron unchanged. Never restore a pre-fix private copy over the tracked parser.
- Each existing live/history slot now appends the three signed operating/card-sales/all-business cash summaries after accepted detail, within a single 90-second source budget. Shared source lock, auth/rate cooldown and normal consumption priority remain mandatory. Finalized historical detail is not re-fetched just to add cash evidence; cash failures retry after 6 hours while other days advance. Checkpoint has additive cash status only; never erase it. Source blank totals/channels remain unknown, not zero.
- Free 9/29 detail and both 9/29 cash sources recovered. New slot naturally accepted Xiangli 9/30 detail+cash. This is not completion of 2026 history or finance approval. Live period remains per-store 15 minutes; overnight history stays one alternating global 5-minute job.

## 2026-09-28 business-detail runtime (supersedes its initial hourly slots)

- Canonical files: `scripts/run_mgj_business_detail_2026.py`, `scripts/sync_mgj_business_details.py`; install exclusively with `scripts/install_mgj_business_detail_2026.py --install`. Six isolated runtime files are copied/hash-verified in `~/.hermes/scripts`, without changing normal booking/customer/consumption files, credentials or their tasks. Installer only upgrades the exact known business-detail cron block and preserves a recoverable original.
- User-approved live slots: 09–21 hours, 自由手艺人 :02/:17/:32/:47, 向里造型 :07/:22/:37/:52. Night history: a single `*/5 0-8,22-23` OS cron, `--mode history`, alternates stores globally; never add two separate 5-minute store jobs or parallel detail workers. Lock plus persisted cadence reject overlapping/early manual attempts; success progress is resumable in `~/.hermes/mgj_business_detail_2026_state.json` (0600, aggregate only), never erase to force a full reload.
- Only observed list/detail read APIs, one full store/day per task, 90-second source budget and at most 90-second wait for normal consumption freshness. Existing 401/403/429 cooldown is global for business details; no fast retry, no automatic relogin, no MGJ/ledger writes. The source endpoint only appends signed private business snapshots. Hard scope is 2026; completed history is not repeatedly queried at the faster cadence.
- Installation backups: `~/.hermes/mgj-business-backup-a749oqdv` (cron upgrade), `~/.hermes/mgj-business-backup-t0tbzx_2` (2026 scope protection). First accelerated run at 08:26: 自由手艺人 2026-01-01, 16 bills accepted and cloud readback matched. This is not a claim that full-year details/reports are complete. Mac must be awake for OS cron; source limits/due-priority can skip a slot.

## 2026-09-27 current sync runtime (supersedes older scheduling notes)

- v579/v580 两店 2026-01-01 至 09-27 的历史消费补齐已完成（23:52:09，退出 0）。一次性有限脚本 `scripts/backfill_mgj_daily_consumption_2026.py` 的 1/1–9/25 共 536/536 店日逐日单数/金额分/ID 摘要与云端一致；9/26–27 沿用正常调度，共 540 店日、缺失 0、跨日重复单据 0。不加入 cron。状态文件 `~/.hermes/mgj_daily_consumption_backfill_2026.json` 是权限 0600 的汇总级完成检查点，严禁删除以重跑全量。共用消费源锁，日常同步到期先让路，有界等待 180 秒。新签名操作 `daily_consumption_backfill_2026` 仅放开明确历史范围；不要把旧预约、回访表混成营业消费统计。

- v578 增加 `scripts/sync_mgj_daily_consumption.py`：预约任务结束后调用，复用既有一分钟任务而非新增调度。独立锁、45 秒预算、店日成功间隔 5 分钟；昨日每天补读一次。完整项目消费列表 → 私有 `mgj_daily_consumption`，金额为美管加入账；不是原 `mgj_service_records` 核对投影。状态 `~/.hermes/mgj_daily_consumption_status.json` 纳入健康检查；详情见 `docs/frontdesk-daily-consumption.md`。

- Booking job `9ef3f10b20d9`: `* * * * *`, no-agent, existing `sync_bookings_wrapper.sh` invokes canonical `sync_mgj_bookings.py --scheduled`. Today is fetched first; one overdue future day at most per tick, each future date renewed after 15 minutes. No duplicate scheduler. Cadence state: `~/.hermes/mgj_booking_cadence.json`; never discard it to force repeated full-week pulls. Default manual mode retains full 8-day behavior.
- Customer cron currently remains OS `*/30` (minute 00/30), 8 rotating profiles, 105-second budget; Hermes normal-customer duplicate stays disabled. Services task remains hourly :15. The old 02/32 description below is historical, not current installed state.
- Customer canonical `scripts/sync_mgj_customer_profiles.py` now requires sibling `scripts/mgj_private_customer.py`, deployed together as `sync_mgj_all.py` / `mgj_private_customer.py`. Private bookings/customer operations use `mgj-customer-sync` with domain-separated Ed25519 signatures. Function must retain `verify_jwt=false` and internal signature authentication. No public ACL repair and no service-role key on the Mac.
- Deploy only core sync with `scripts/deploy_mgj_sync_runtime.sh --core-only`: creates a recoverable backup, then byte-verifies and atomically replaces the six core files in dependency order (private client, daily consumption, customer, booking, wrapper, health). Installed v579 from 969f9f3; backup `~/.hermes/mgj-core-backup.araOX6`; the six core files remain byte-identical to v580 (8014ce4). Existing scheduler completed the first automatic daily-consumption cycle at 2026-09-27 22:32 (today and yesterday, both shops), with cloud readback verified; daily consumption and bookings remained healthy after the history job finished at 23:52. Do not alter credentials, customer retry queues or unrelated workers when deploying.
- Frontdesk dashboard polls own cloud every 30 seconds only while visible on Today, with pending-request guard. This does not poll Meiguanjia per client.
- Watchdog compares core sync hashes against the local `github/main` Git object rather than a dirty developer checkout. Ensure `git fetch github main` has completed after release. Historical `needs_review` customers with source-not-found errors are not automatically reset by the auth repair.

## v505 护理改为员工手动出库（2026-09-19）

- 用户明确要求关闭自由手艺人 App 向美管加自动出库。App 总开关关闭，`scripts/care_outbound_store_config.json` 的 `runtime_enabled=false`，两个门店均 `enabled=false`。
- 本机 `com.freecraftsman.care-outbound` 已 disable 并 bootout，实际配置已同步且哈希一致。禁止按下方 v344 历史实验说明重新启用；重新启用必须有用户新的明确授权。
- 护理明细继续保存用于统计；历史出库批次、待处理元数据与已审核记录均保留供人工核对，不自动补发。
- 后台月报使用 `admin-care-monthly.js`，按品牌独立汇总与分页读取；护理统计不等于美管加已审核出库量。

## v344 护理自动出库实验

- 仅自由手艺人启用协议配置；向里造型护理数据继续保存，但 App 不生成出库任务。
- 执行器唯一源文件：`scripts/care_outbound_worker.py`。
- 门店与产品映射唯一源文件：`scripts/care_outbound_store_config.json`。
- 部署脚本：`scripts/deploy_care_outbound_worker.sh`；部署目标位于 `~/.hermes/scripts/`，必须保持 SHA-256 一致，禁止只改 Hermes 副本。
- 新版 App 使用协议 v2 和确定性负数队列 ID；执行器只读取 `id < 0`，旧版正数队列永远不会被自动重放。
- 美管加出库必须使用原始克数和 `outwaretype=8`，并按 `saveOutDepot → auditOutDepot → getOutDepotList` 完成创建、审核和明细回查。
- 出库员工对应发质分析表的发型师，必须写入 `outdepot.employeeid`；`operatid/operatName` 只表示当前登录操作人，禁止用它替代员工字段。
- 人员 ID 在门店配置的 `employees` 中显式维护；未填写、未映射或回查员工不一致时禁止继续出库。
- 只有美管加单据 `status=1` 且 employeeId、depotId、克数全部一致时，队列才能标记 `completed`。网络结果不明确一律进入 `needs_review`。
- `scripts/care_outbound_store_config.json` 当前 `runtime_enabled=true`，但仅自由手艺人 `enabled=true`；向里造型仍保持关闭。
- LaunchAgent 唯一源文件：`scripts/com.freecraftsman.care-outbound.plist`；使用 `scripts/install_care_outbound_launchd.sh` 安装，任务 `com.freecraftsman.care-outbound` 每60秒运行一次。
- 护理出库使用独立分店会话 `~/.hermes/meiguanjia-care-config.json` 与权限 600 的 `~/.hermes/meiguanjia-care-auth.json`；不得复用总部客户同步会话。
- 独立保活任务 `com.freecraftsman.care-outbound-keepalive` 每30分钟验证分店会话，仅失效时重登，不改写总部 `meiguanjia-config.json`。
- 2026-07-01 受控真实测试：自由手艺人 `歌薇酸性护理6A` 出库1克，美管加单号 `CPKY20260701001`、状态已审核，库存由756克变为755克。
- 美管加当前保存载荷使用顶层 `shopId` 和 `outdepot.details`；旧 `stockOutDepotDetailDtoList` 会生成无明细空壳单，禁止恢复。首次测试产生的未审核空壳单 `73539954` 已删除且未改变库存。
- 2026-07-01 已将旧版正数 pending 行 `7-17` 条件更新为 `legacy_review`；这些记录可能已人工出库，只能核对，不能自动重试。
- 2026-07-03 用户选择隔离员工字段修复前的3个协议v2批次；14条旧队列已标记 `needs_review` 且未自动出库。修复版部署后 active pending/processing 为0，后续只处理新建测试单。

## v332 Meiguanjia synchronization

- Canonical source: `scripts/sync_mgj_customer_profiles.py`.
- Deployed cron target: `/Users/a1/.hermes/scripts/sync_mgj_all.py`.
- Never edit only the deployed target. Change the canonical source, run `python3 -m unittest scripts/test_sync_mgj_customer_profiles.py -v`, then deploy the exact file.
- A failed package or bill request must never replace `card_packages` or `service_history` with an empty array.
- Cron modes: the only normal customer sync is OS crontab at `02/32`; Hermes job `666b27f9796b` must remain disabled. The single Hermes missing-field backfill runs at `05/20/35`; keepalive runs at `50`. Do not remove the shared `/tmp/sync_mgj_all.lock`.
- Backfill checkpoint: `/Users/a1/.hermes/mgj_customer_backfill.json`. Backfill advances by profile `id` and never resets automatically after reaching the end.
- Keepalive canonical source: `scripts/mgj_keepalive.py`; deployed copies under `~/.hermes/scripts/` and the Meiguanjia skill must have the same hash.
- Hermes keepalive job `25e56b7f1ac0` runs at `50 * * * *`, not on the hour. It shares the customer sync lock and must never unconditionally relogin.
- Credentials are local-only in `~/.hermes/meiguanjia-auth.json` with mode 600. Never commit or print them.
- Booking canonical source: `scripts/sync_mgj_bookings.py`; deployed target: `/Users/a1/.hermes/scripts/sync_mgj_bookings.py`.
- Since the 2026-09-24 private booking ACL, bookings must be written only through the signed `supabase/functions/mgj-booking-sync/index.ts` Edge Function. The Ed25519 private key is local-only at `~/.hermes/mgj-booking-sync-ed25519.pem` (mode 0600); never print, commit, copy into the App, or replace this path with a public/service-role key. Runtime Python requires `cryptography==48.0.0`.
- Booking wrapper canonical source: `scripts/sync_mgj_bookings.sh`. It must use `exec` and propagate failures; never suppress stderr or force `exit 0`.
- A booking may be deleted only when that exact store/date API call succeeded, the matching signed pair upsert succeeded, and the stable appointment id is absent; the Edge Function must filter each delete by exact store and date.
- Customer backfill canonical wrapper: `scripts/backfill_mgj_customer_profiles.sh`. Run one scheduled backfill source only; unmanaged endless loops are forbidden.
- Hermes no-agent scripts have a 120-second execution limit. Keep customer backfill at 15 profiles per run so the 2-second API pacing can finish before timeout.
- Keep the normal customer sync at 8 rotating profiles per run; a 20-profile run exceeded the Hermes 120-second hard limit on 2026-07-30.
- Customer and booking syncs stop after a 105-second run budget and retry only transient timeout/disconnect/408/425/429/5xx failures at 1s and 3s. Deterministic 4xx errors are not retried.
- Normal customer sync reserves at most 2 of its existing 8 slots for due failures from `~/.hermes/mgj_sync_retry.json` (atomic mode 600). A fifth failed customer attempt becomes `needs_review`; successful compensation removes the queue item.
- Customer totals/search continue using `~/.hermes/meiguanjia-config.json`. Bill list/detail reads use `MEIGUANJIA_HISTORY_CONFIG_PATH`, defaulting to the isolated `~/.hermes/meiguanjia-care-config.json`; the customer sync may only read this file and must never renew, overwrite, or use it for inventory writes.
- Recent bill details rotate only within the latest 45 days. `scripts/refresh_mgj_service_records.sh` runs `services 3` at minute `15` each hour and shares `/tmp/sync_mgj_all.lock`.
- Health audit canonical source: `scripts/check_mgj_sync_health.py`; wrapper: `scripts/mgj_sync_health_watch.sh`. The no-agent watchdog runs every 15 minutes, stays silent while healthy, and reports drift/staleness, duplicate/missing normal customer schedulers, repeated partial failures, retry backlog and `needs_review` items while verifying that 向里造型 automatic outbound remains disabled. Its canonical checkout defaults to `/Users/a1/Documents/Codex/2026-06-20/perm-pages` and can be changed explicitly with `MGJ_REPO_ROOT`; do not point it at a stale release worktree.
- Canonical runtime deployer: `scripts/deploy_mgj_sync_runtime.sh`. It deploys customer, booking, backfill, recent-service and health scripts to `~/.hermes/scripts/` and verifies SHA-256.

This file is the working context Hermes should read before editing the app.

## App Shape

- The main app is a static HTML app: `perm-app.html`.
- The live site is GitHub Pages: `https://taoyouming308-ui.github.io/perm-app.html`.
- The current live app version is controlled by three files:
  - `perm-app.html` `data-version`
  - `version.txt`
  - `version.json`
- `admin.html` is the backend/admin page.
- `admin-panel.html` is legacy-only and redirects to `admin.html`; do not add features to the legacy file.
- Backend configuration modules for `hair_types`, `perm_styles`, and `perm_data` were intentionally removed from `admin.html` in v335. Their tables/data were not deleted, and the App must keep its existing `perm_data` runtime query.
- Inactive `staff` rows are registration applications in the current schema. Do not add a staff-disable action until a separate approval/disabled state exists, or pending applications and disabled employees will be conflated.
- Backend operation logs are current-device localStorage only. Do not describe them as database-level audit logs.
- Supabase is the app data backend. Do not rename table fields casually because the frontend reads many fields directly from `record_data`.

## Publication Source

- `github` -> `git@github.com:taoyouming308-ui/taoyouming308-ui.github.io.git`
- GitHub branch is `main`.
- GitHub `main` is the only publication source.
- Gitee is retired; Hermes and Codex must not fetch or push it.

## Current Publish Guard

The repo now has:

- `scripts/check-version-sync.js`
- `scripts/check-release-integrity.js`
- `scripts/test-hair-task-state.js`
- `scripts/test-admin-workflow.js`
- `scripts/test-booking-ui.js`
- `.githooks/pre-push`
- `PUBLISH_RULES.md`
- `AI_COLLABORATION_RULES.md`
- `NO_DOWNTIME_UPDATE_RULES.md`
- `MEIGUANJIA_SYNC_REVIEW.md`
- `AGENT_SYNC_STATUS.md`

Run:

```sh
git config core.hooksPath .githooks
node scripts/check-version-sync.js
node scripts/check-release-integrity.js
node scripts/test-hair-task-state.js
node scripts/test-admin-workflow.js
node scripts/test-booking-ui.js
node scripts/check-agent-sync-status.js
```

The hook fetches GitHub and rejects pushes if local `HEAD` does not include `github/main`.

Updates must not interrupt active salon work. The app should prompt for refresh instead of forcing a refresh. If a release is bad, use `scripts/rollback-forward.js` to publish stable code as a higher version.

## Hair Analysis Workflow

The hair analysis records live in Supabase `hair_records`.

Important columns and JSON fields:

- row `id`
- row `customer_name`
- row `customer_phone`
- row `barber`
- row `technician`
- row `status`
- row `record_data`
- `record_data.seq`
- `record_data.status`
- `record_data.formFields`
- `record_data.rodDetails`
- `record_data.careUsage`
- `record_data.feedbackRating`
- `record_data.followDate`
- `record_data.followMsg`

Status meanings:

- `待技师填写`: the stylist assigned an assistant and the assistant has not returned the record.
- `待回访`: no assistant is pending; the stylist still needs to complete the follow-up.
- `技师已完成`: assistant has filled and returned it to stylist.
- `待回访完成`: legacy equivalent of assistant returned; treat like `技师已完成`.
- `已完成` / `已保存`: legacy saved states; they are not proof of follow-up.
- `回访完成`: only complete when `record_data.feedbackRating` or this record's `record_data.followUpScreenshot` is present.

Task-list display rules:

- Stylist sees `待助理填写` only when there is an assistant and status has not returned.
- Stylist sees `待保存档案` when status is `技师已完成` or `待回访完成`.
- Stylist sees red `未评定未回访` only after the task is ready for stylist follow-up.
- The red task button is `填写回访`, not `回访完成`. `回访完成` is a result, not an action.
- Assistant sees `待填写` before saving and `已回传发型师` after saving.

Save behavior:

- Assistant save must patch the same cloud row and set status to `技师已完成`.
- An assistant/technician who creates a new record and selects another stylist is recorded as the technician; meaningful content is returned directly with status `技师已完成`.
- Stylist archive save without a rating or this record's screenshot must not become `回访完成`.
- Stylist save from either the archive-edit entry or the dedicated follow-up entry sets status to `回访完成` when a rating or this record's screenshot is present.
- A record still waiting for its assigned assistant must not become `回访完成`, even if follow-up evidence was entered early.
- Uploaded/customer-archive hair records must not be deleted from task list.
- Record numbering must remain stable across app versions.
- Incomplete tasks remain visible regardless of age; only genuinely completed follow-up records are hidden after 30 days.
- Follow-up screenshots belong to the current `hair_records.record_data`; never restore a global screenshot from localStorage.

## Customer Archive Sync

Customer archive should show the same hair analysis data as frontend records:

- customer info
- hair diagnosis
- rod plan, including `头顶区`, `枕骨区`, `两侧区`, `刘海区`, `后颈区`
- perm parameters
- dye parameters
- care usage records
- follow-up/evaluation when completed

When adding fields, prefer adding them to `record_data.formFields` and preserving old keys during PATCH.

## Meiguanjia Sync Notes

The goal is stable synchronization with Meiguanjia customer data:

- customer profile
- package/cards balance
- remaining package items
- consumption history
- booking/customer matching

Do not guess API endpoints. Use the logged-in Meiguanjia page and DevTools Network to observe real requests, parameters, response fields, and auth behavior. Then map those fields into this app.

For any sync issue, collect a concrete example first:

- customer name
- phone suffix/full phone
- what Meiguanjia shows
- what this app shows
- endpoint/table involved

Then fix mapping or refresh logic.

For sync optimization details and the read-only audit script, read `MEIGUANJIA_SYNC_REVIEW.md` and run:

```sh
node scripts/audit-meiguanjia-sync.js
```

## Codex/Hermes Handoff Baton

Before editing, read `AGENT_SYNC_STATUS.md`. Before committing or publishing any meaningful change, update it with the new version, what changed, what remains open, inspected examples, and checks run. Do not rely on chat history alone for handoff.

## Safe Editing Checklist

Before editing:

```sh
git fetch github main
git status --short --branch
node scripts/check-version-sync.js
node scripts/check-release-integrity.js
node scripts/smoke-test-app.js
node scripts/test-care-outbound.js
node scripts/test-hair-task-state.js
node scripts/test-customer-archive-rendering.js
node scripts/test-admin-workflow.js
node scripts/test-booking-ui.js
python3 -m unittest scripts/test_sync_mgj_bookings.py scripts/test_mgj_keepalive.py scripts/test_sync_mgj_customer_profiles.py
node scripts/check-agent-sync-status.js
```

Before publishing:

```sh
node scripts/check-version-sync.js
node scripts/check-agent-sync-status.js
git push github main
```

After publishing:

```sh
curl -fsSL 'https://taoyouming308-ui.github.io/version.txt?_v=NEW_VERSION&t='$(date +%s)
curl -fsSL 'https://taoyouming308-ui.github.io/perm-app.html?_v=NEW_VERSION&t='$(date +%s) | sed -n '2p'
```

## 2026-11-16 source-only transport repair

Use `scripts/install_mgj_business_detail_2026.py --install --source-transport-only` for the owner-approved exact MGJ HTTPS direct route. It locks the existing source lock, requires the known unchanged preimages or exact desired hashes, backs up and installs only consumption/audit transport files. It does not replace the independent runner, change cron, proxy settings, credentials, Supabase routing or financial records. Source branch: fix/mgj-source-transport-20261116.

Merge preparation: transport and isolated installer regressions now run in both pre-push and Validate shared app. Installer fixtures use temporary source/runtime/lock paths and synthetic bytes only; checks cover backup hashes, file modes, independent runner/cron preservation, unknown preimages, busy locks, safe repeats and dry-run. Deployment and prior-day source/detail readback completed on 2026-11-16; this does not certify cash receipts or post drafts.

The repair remains on its isolated branch, not main. A later full runtime deployment from older main can undo it; verify source/runtime hashes before any deployment and preserve independent runner changes. Do not merge or create a public PR without owner authorization. Main merge may trigger the existing Pages pipeline even though no App assets/version change.

## 2026-11-17 · Bounded business-detail diagnostics (App version: v666 unchanged)

- Current owner: Codex. Last synchronized base checked: github/main bd5cb9d9; starting gates and daily backup passed. Owner authorized publication of program/tests/docs only and deployment; no private source payload or customer records are committed.
- Preserve the installed runner's existing history-kind fairness, June priority, safe-code handling and cash-empty backoff exactly. This reconciles runtime drift into canonical source; it does not introduce those scheduling changes.
- On existing failed batches report fixed phase and numeric HTTP status only. On cloud HTTP 400, optional fixed contract hints inspect the already-read in-memory payload without saving values, extra requests, retries or weakened validation. Unknown remains unknown; this is diagnostic, not proof of repaired sync.
- Install only the three tracked detail files with scripts/install_mgj_business_diagnostics.py --install. It requires exact known preimages or already-installed hashes, obtains both existing locks, retains a private recovery copy, and verifies hashes. No full six-file reinstall, scheduler, credentials, source records or formal-ledger change.
- Focused synthetic diagnostics/installer tests pass. Existing runtime scheduling tests are reconciled with separate preservation coverage. Full publication gates and natural-batch readback remain required before completion.

- Included proven gap-code correction: absent optional employee/config lists retain explicit missing evidence under `emp_list_missing` / `pay_configs_missing`, satisfying the unchanged lower-case server schema. No business amounts, source records or ledger semantics change. This reproducible defect is not yet established as the only live cause.
