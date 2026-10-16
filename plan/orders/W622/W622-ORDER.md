# W622 Ship wall clock: narrow test closures, warm cache before the ship, enforced budgets

Kind: complex

START FROM: HEAD after the W618 batch ship (2026-10-16) and W604 (parked commit 52421e5 on .worktrees/W604; W604 lands first).
HISTORY: (read, do not redo) User 2026-10-16 (verbatim): "why are pre relesase tests back to taking so long they are supposed to be fast
and saved only testing what is new and then shipping what is new the rest always from cache or save that is the setup i asked for isn't
it? What would a top professional in this field do to ensure that this remains as fast as possible and has the lowest possible wall
clock time across all steps".
Measured, W618 batch ship preship (from 12:09, .git/canonical_test_results.json + .git/canonical_test_traces, script .tmp/rerun_cause.cjs):
- 0 tests re-ran with an unchanged identity or input closure: the cache itself is sound.
- 74 runs were cacheScope "candidate" (untraceable, re-run every ship) = 41.8 test-min. W604 owns this.
- 287 traced runs re-ran because a file in their closure changed = 49.1 test-min. build/tools/lib/providers/archival_sources.mjs
  (1,410 lines, one provider family's adapters) is in all 287 closures and is the ONLY changed file for 114 of them. Core libs pull it in
  for tiny helpers: candidate_eligibility.mjs (normalizeArchivalCandidate), provider_clients.mjs (normalizeArchivalRights + the adapter set
  at top level), sourcing_query_planner.mjs (IA_ALLOWED_RIGHTS_QUERY). Same pattern for stage_retry_store, gemini_media_escalation,
  p03_visual_plan, p_stage_runtime, p_pre_run_result, inventory_summary, p05_claude_judge (each in ~26-30 test-min of closures).
- Critical path: test_engine_release_train 658 s.
Do:
1. Closure hygiene (the class, not the instance): move pure shared helpers/constants out of provider adapters and stage libs into small
   leaf modules; provider_clients loads adapter families lazily (dynamic import at call time) so a test's traced closure holds only the
   adapters it calls. Same treatment for the seven libs above where a hub imports them for one symbol. No behaviour change.
2. Fan-out budget test: for every non-hub source file, the share of traced test closures containing it must stay under a declared
   budget (start 15%); hubs are an explicit, short allowlist in lib/hardening_test_catalog.mjs with a reason. Fails CI when a new
   import widens a closure past budget. Ship wall-clock review (W530) prints the top 10 fan-out files and their re-run test-minutes.
3. Warm cache before the ship: after every director/lane commit, a background `test:affected` on that HEAD records results under the
   same identity the ship preship uses, so the ship's preship only runs what changed after the last warm run. Prove: warm run, then
   preship on the same HEAD reuses 100% (report ran/reused + wall clock).
4. Per-test wall budget: any test over 120 s alone is reported in the ship review with its seconds and must be split or slimmed
   (same assertions). Start with test_engine_release_train (658 s).
Ownership: the import edges listed (helper extraction + lazy load only), new leaf modules, affected_tests.mjs (warm run hook / reporting
only), ship wall-clock review reporting, hardening_test_catalog.mjs, the new fan-out test, test_engine_release_train and fixtures,
gate_file_tiers.mjs + affected_tests.json for new files (keep line endings), rule_registry (rows ship-test-closure-fanout-budget,
ship-warm-cache). No production stage behaviour change, no live channel, no ship.
Acceptance: node --check; changed tests alone; test_rule_registry; test_architecture_regressions; the new fan-out test; item 1 proof:
editing a comment in archival_sources.mjs re-runs only the archival/provider tests (report the count, target <= 15); item 3 proof.
Full affected set runs in the next batched-ship preship (do not run it in the lane).
