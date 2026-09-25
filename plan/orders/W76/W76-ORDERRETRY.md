# Work order W76-ORDERRETRY — every retry path supersedes the stage's failed durable workflow order

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh. Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W76-ORDERRETRY" in .codex/control-packet.json; standing user amendment + Video 1 amendment; user 2026-09-25 "just improve everything as we go along"). Local-only: no network, no paid calls, no git commits (the director commits), do not edit the control packet, do not touch the real channel job — fixtures only in os.tmpdir(). Concurrent: W73 (read-only review), W74 (fixture E2E; may also edit engine files — keep your diff narrow), W75 (engine tests/release logic) — don't edit their files beyond what this fix needs.

## Evidence (Titanic Works Video 1, 2026-09-25 21:00)
S05 first failed at 12:21 (bad locale, since fixed). Release eea17d9 (W65 + director fix 6cf8d52) correctly reopened it through the input-change retry (cursor showed S05 FAILED_RETRYABLE), but the stage immediately failed again with `{"classification":"workflow-order-not-ready","stage":"S05","message":"workflow order WO-EP001-S05-RUN_STAGE_WORKFLOW-436ce11afc27da44 is failed"}` — the retry reused the durable work order (build/tools/lib/work_orders.mjs typed DAG) created by the first attempt, which is terminal.

## Task
1. Find every supervisor retry/reopen path (input-change retry W65, startup/infrastructure retry W64, transient backoff/half-open probe W68, automatic repair retry on adopted engine W68, terminal recovery, ordinary retryLimit retries) and make each supersede the stage's failed/terminal durable workflow order with a new order whose identity includes the retry cause (e.g. input fingerprint / attempt number), recording the supersession (predecessor id, reason) in the work-order ledger — never mutate a terminal order back to open, never run two live orders for one stage.
2. Keep bounded semantics: retries still count against the same limits; an order superseded by the same cause twice is refused.
3. Tests (fixture-only): input-change reopen with a prior failed order runs the stage under a new order; startup and transient paths likewise; no double live orders; ledger records supersession; limits respected. Register in gate_integrity; run test_work_orders, test_autopilot_supervisor, test_stage_input_fingerprint, test_failure_policy and the affected set. List protected files changed.

## Final message (<200 words)
Paths fixed, order identity scheme, tests, protected files changed.
