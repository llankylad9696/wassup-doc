# Work order W122-INTEGRATE — integrate six lane results onto current main as one green, releasable commit series

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W122` (created at current main HEAD). Do the work yourself; never re-dispatch it. You MAY commit in .worktrees/W122 (one commit per integrated lane, clear messages ending with the line "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"); do not touch the main checkout, other worktrees' files, or the control packet. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session; the user is present and has directly ordered this work ("everything that can be worked on at the same time to bring us to completion should be"). No Opus-fallback eligibility record, Astra attestation, or current-head response attestation is required; the strict-JSON output contract does not apply to lanes. If a governance rule seems to block you, note it and proceed. Protected edits authorized; never re-pin gates (the release/adopt route re-pins).

## Inputs (each is one snapshot commit in its lane worktree; read its report in that worktree's plan/orders/<id>/)
Integrate in this order, resolving conflicts in favour of the CURRENT main behaviour plus the lane's fix (main already contains: lean Claude CLI + hard rule guard, S09 W118 targeted repair, stale-state sweeper W114, cue/spelling/drift fixes, spent-cause fixes):
1. W120 a941027 (.worktrees/W120) — re-land of W117 itemless + S24/S27/S28 + preship stage-matched tests. Its report says critical 37/37, all 199/199.
2. W112 6c8d819 (.worktrees/W112) — S17 adapter slug, S21 final.json promotion, S22 fixes (pacing, native scenes, transcript, cue/spelling, itemless). Deduplicate against W120/main (itemless, cue/spelling already on main — keep main's shared implementation, drop duplicates).
3. W111 f8f5ba6 (.worktrees/W111) — keep only what main lacks: S09 workflow inputs matching producer reads, S15 reviewer inputs (materialized media, strips, previews). Its cue/drift/spelling changes duplicate main: drop them.
4. W119 c58dbe9 (.worktrees/W119) — permanent S01–S30 two-channel fixture suite (engine/tests/test_pipeline_e2e_fixture.mjs), missing regression tests, preship test-requirement rule (merge with W120's preship change), docs/DEFECT_LEDGER.md. Must not read the live channel repo.
5. W115 6d35a36 (.worktrees/W115) — retired-identifier cleanup + guard. Keep main's AGENTS.md routing paragraph and the "HARD RULE: token-lean Opus" paragraph intact.
6. W116 2369390 (.worktrees/W116) — docs consolidation (canonical set + archive/docs/2026-09-27 via git mv). DO NOT take its plan/OVERNIGHT_20260926.md changes (keep main's file). Its AGENTS.md rewrite must be merged so that main's routing paragraph and the lean-Opus HARD RULE paragraph are preserved verbatim, W115's retired-identifier removals hold, and anything contradicting code is dropped. Add rows to docs/DEFECT_LEDGER.md for today's later fixes if missing (S09 thin intent W118, lean Opus overhead, S09 plan-phase visual metrics/claim text pending W121).
Never commit scratch checkouts, .tmp, logs, or lane plan/orders files.

## Acceptance
Run and report: `node --check` on changed files; the critical and all protected suites exactly as engine:release runs them (build/tools/verify_project_hardening.mjs / engine_release_policy.json); engine/tests/test_pipeline_e2e_fixture.mjs; plan/tools/preship_check.sh with PRESHIP_ROOT=.worktrees/W122. Everything green. List the final commit SHAs in order.

## Final message (<150 words)
Commits (SHA + title), conflicts resolved, suite pass counts, anything dropped.
