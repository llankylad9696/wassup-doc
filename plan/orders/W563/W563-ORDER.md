# W563 Lock speed like correctness: deterministic work-counter invariants that fail a release when work regresses

Kind: complex

START FROM: current HEAD (ee03778 or later).
HISTORY: (read, do not redo) DECISIONS W563 (user verbatim 2026-10-14), W541 hard rules live in code (rule_registry.json rows
name their enforcing test; test_rule_registry.mjs), W528 stage wall-clock budgets (STAGE_WALLCLOCK_REVIEW prints OVER_TARGET
only), W530 ship wall clock, W538 reuse, W456 reuse audit. Today's slow paths, each now fixed or in flight: page identity bound
to the normalizer (W561), P04 budget per attempt + no mid-batch stop (W560), P04 edge collapse (W559), P05 raw transport
error failing the stage (ee03778), preship reuse defects (W562 - concurrent lane: do NOT edit affected_tests.mjs,
verify_project_hardening.mjs or the preship pool/trace libs).

Do:
1. build/config/perf_invariants.json (registered HARDCODED in gate_integrity.mjs + config coverage + governance row in
   rule_registry.json like treatment_categories.json): named invariants with locked ceilings, each a deterministic counter
   on a frozen fixture replay (never wall time). Initial set:
   - p04-rerun-same-run: replaying a completed P04 run (same identity, budget spent) issues 0 provider requests.
   - p04-normalizer-change: a candidate_normalizer change issues 0 provider requests (expected FAIL until W561 lands:
     mark it `pendingOrder:"W561"` - reported, not yet gating; any other pending marker is forbidden).
   - p04-handoff-edges: persisted distinct candidates per requirement == demand count.
   - p05-rerun: rerunning P05 on unchanged inputs re-checks 0 pairs (all checks_cache hits) and makes 0 model calls.
   - p05-demand-stop: a met requirement dispatches 0 further pairs.
   - p05-transport: a raw network error defers 1 pair and the stage completes.
   - stage-reuse: P00-P03 rerun on unchanged inputs re-produce 0 artifacts.
   Use small committed fixtures + fake providers/judges that count calls.
2. build/tools/test_perf_invariants.mjs runs them all and fails on any counter above its ceiling; each invariant has a
   rule_registry row naming this test (so the "all" preship suite and test_rule_registry enforce it on every release, every
   channel).
3. Wall clock: where STAGE_WALLCLOCK_REVIEW reports OVER_TARGET in production, record a typed repair item (reuse the existing
   repair/auto-order mechanism under plan/orders/auto/ if present; find it) instead of only printing. Report what you used.
Ownership: new build/config/perf_invariants.json, new build/tools/test_perf_invariants.mjs + fixtures under
build/tools/fixtures/perf/, build/config/rule_registry.json (rows), build/tools/lib/gate_integrity.mjs (registration), the
STAGE_WALLCLOCK_REVIEW emitter only for item 3. Do NOT edit P-stage producers, provider_frontier.mjs, ship_release.sh, or the
W562-owned files. No network. Do NOT run a ship. Do NOT write to the live channel.
Acceptance (run all, report each): node --check changed files; test_perf_invariants.mjs (all pass except the one W561-pending
invariant reported as pending); prove each invariant catches a regression by temporarily breaking it locally (describe how,
then revert); test_rule_registry.mjs; test_architecture_regressions.mjs; `npm run test:affected -- --base HEAD` summary.
