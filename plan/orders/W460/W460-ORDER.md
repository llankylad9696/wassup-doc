# W460 operator UI — design spec (director, 2026-10-10; parallel to EP001, touches no P-stage code)

Kind: architecture

The engine has no operator UI. The user wants one built in parallel with EP001. The operator today reads state from files:
channels/<slug>/build/runtime/pipeline/<EP>/receipts/P*.json, runs/<run>/stages/<P>/attempts/*/(error_detail.json, result),
autopilot_watch.stdout.log, the supervisor lease, provider qualification records (build/qualification/), the reuse ledger
(build/tools/lib/reuse_ledger.mjs), and plan/HANDOFF_CODEX_20261004.md.

You are the architect (Astra). Deliver a DESIGN SPEC only, at plan/orders/W460/operator_ui.astra.md, implementable by Luna:
1. Scope v1: a local read-only dashboard per channel: P00-P13 stage timeline per episode (status, attempt, duration,
   reuse hit/miss, error_detail summary), provider/route health and quota, running jobs and lease, release/ship status,
   cost/spend. v2 (separately): safe actions (resume, retry stage, approve gate) through existing CLI entry points only.
2. Data contract: list each source file, its schema, and a single read-only aggregator module (new file under
   build/tools/lib/) that the UI consumes; no new state, no writes into pipeline/runtime paths.
3. Stack: smallest dependency footprint consistent with the repo (Node, no build step preferred); served on localhost.
4. Exact Files: list (new files only, disjoint from build/tools/lib/p_*.mjs and everything EP001 touches), Acceptance:
   lines (tests on fixtures copied from real receipt shapes), and the Luna implementation order split (<=3 orders).
Do not modify any existing file. No commits.
