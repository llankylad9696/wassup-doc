# W671 report

## Execution

- Order: W671, implementation steps one through seven only.
- Worktree: .worktrees/W671; starting HEAD: b5ad59dd4c26f46fb82109a46a4425072fd4e06c.
- Requested model: gpt-6-luna; returned model: gpt-6-luna; effort: unavailable; protocol: lane dispatch through plan/tools/lane.sh; authority mode: Opus director order.
- Network: none. No commit, production run, provider call, publish, or push.
- Changed paths are restricted to the W671 file list and this report.

## Design steps

1. **P05 Gemini-to-Haiku ladder only — DONE.** Removed the Opus adjudication call/service/task/route identity; unresolved P05 relevance now raises a typed ladder-unresolved transport defer and retains the adjudication: null result shape. Updated route tests and candidate-check reason text. Search found no test pinning the old reason texts. Remaining p05-adjudicate / p05Adjudicate strings are absence assertions in build/tools/test_gemini_routing.mjs:44, build/tools/test_production_model_routes.mjs:14, and build/tools/test_p05_ladder_retry.mjs:9-10; no production reader remains.
2. **Bounded deferred-pair retry — DONE.** P05 requeues eligible transport deferrals at most twice, honors notBefore, sleeps through the injectable p05Sleep service while within budget, and reports transportRequeued and transportDeferred.
3. **Deferral diagnostics — DONE.** Cause evidence includes host, HTTP status, and retry-after milliseconds while preserving code and eligibility time.
4. **Wikimedia pacing — DONE.** Added upload.wikimedia.org: 2 to P05 download host concurrency.
5. **NARA file semantics — DONE.** Active searchNara now emits previewUrl: null and preserves the file URL as downloadUrl.
6. **Regression coverage and registration — DONE.** Added test_p05_ladder_retry.mjs, registered it in the AUTO gate tier, affected-test map, and rule registry. It covers route removal, retry eligibility, cause detail, proxy classification, NARA preview semantics, and DPLA pending-source exclusion.
7. **DPLA eligibility — DONE.** Pending full-resolution records remain in diagnostics and are skipped before candidate creation.

## Acceptance results

- PASS — node --check on every changed .mjs file: build/tools/lib/candidate_checks.mjs, build/tools/lib/gate_file_tiers.mjs, build/tools/lib/p05_demand.mjs, build/tools/lib/p05_pair.mjs, build/tools/lib/p_media_adapters.mjs, build/tools/lib/p_production_media_services.mjs, build/tools/lib/p_route_clients.mjs, build/tools/lib/p_route_identity.mjs, build/tools/lib/providers/archival_sources.mjs, build/tools/p05_checks.mjs, build/tools/test_gemini_routing.mjs, build/tools/test_production_model_routes.mjs, build/tools/test_p05_ladder_retry.mjs.
- PASS — node build/tools/test_p05_ladder_retry.mjs.
- PASS — node build/tools/test_gemini_routing.mjs.
- PASS — node build/tools/test_production_model_routes.mjs.
- PASS — node build/tools/test_p05_claude_judge.mjs.
- PASS — node build/tools/test_w365_candidate_evidence.mjs.
- PASS — node build/tools/test_p03_p06_pipeline.mjs.
- PASS — node build/tools/test_rule_registry.mjs.
- PASS — node build/tools/test_architecture_regressions.mjs.
- PASS — every build/tools/test_p05_*.mjs: test_p05_batch_relevance.mjs, test_p05_budget_carry.mjs, test_p05_claude_judge.mjs, test_p05_demand.mjs, test_p05_ladder_retry.mjs, test_p05_pair_checkpoint.mjs.
- PASS — all changed JSON configs parse.
- PASS — git diff --check clean.
- PASS — diff contains only W671-listed paths plus plan/orders/W671/report.md.

## Evidence

- Runtime packet exact head matched the starting worktree HEAD.
- SHA256 for the changed source/config/test bundle, excluding this report: c118d19569a360c975438354dc944e90aa119926cc50e691f47f747643dea9f1.
- Blockers: none. Next permitted action: director integration/review of this W671 worktree.
