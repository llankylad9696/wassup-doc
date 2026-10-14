# W562 Ship wall clock: reuse every unchanged test and profile+cut sync/adopt (47 min ship -> <15 min when little changed)

Kind: complex

START FROM: current HEAD (ee03778 or later).
HISTORY: (read, do not redo) W530 ship wall-clock rule (every ship fastest possible; reuse passed parts, re-run only
new/changed/failed), W538, W450 validate once, the preship reuse audit (SHIP_REUSE_AUDIT / SHIP_REUSE_DEFECT lines, the
traced test-input identity used by the preship pool), handoff follow-up "preship-suite reuse hitRate 0", plan/tools/ship_release.sh
(director tool: you may read it; DO NOT edit it - propose edits in the report), build/tools/affected_tests.mjs,
verify_project_hardening.mjs --preship-pool, channel_sync + `npm run mode -- --adopt-release`.

Evidence (plan/orders/W449/ship119_runner.out, 2026-10-14): preflight 10:23:02 -> preship 10:24:22 -> preship done 10:47:42
(23 min) -> engine:release 10:47:59-10:53:31 (5.5 min) -> stop autopilot -> sync 10:54:40 -> adopted 11:10:08 (15.5 min).
SHIP_REUSE_AUDIT executed=279 explained=150 defects=129: 63 UNDECLARED_PATH unchanged-identity-cache-miss, 14 UNTRACEABLE
tool-cwd-in-root:git, 12 trace-foreign, 10 tool-unrecognized-option:ffmpeg, 7 input-changed-during-test, 4 trace-missing-test-process,
4 trace-missing-child, 2 outside-read, 2 OVERBROAD_IDENTITY candidateEngineTree, 1 worker-thread. Ship 118/121 show the same.

Do:
1. Root-cause and fix each defect class so an unchanged-input test is reused (never weaken correctness: a test whose real
   inputs changed must rerun; unknown inputs must rerun - but make the tracer KNOW them: git invocations, ffmpeg options,
   child/worker processes, files read outside root that are fixed system tools). Start with the 63 unchanged-identity misses.
2. Profile engine:release (5.5 min) and sync+adopt (15.5 min) with real timestamps per sub-step (read-only replay or
   instrumentation); fix what is in build/tools (channel_sync, adopt-release, gate repin, release evidence) so unchanged
   work is reused; list proposed ship_release.sh edits in the report for the director.
3. Report projected ship time for (a) a one-file P-stage fix, (b) a docs/plan-only change.
Ownership: build/tools/affected_tests.mjs, build/tools/verify_project_hardening.mjs and the preship pool/trace libs it uses,
build/tools/lib/channel_sync*.mjs / channel_runtime_state.mjs / adoption code under build/tools(/lib) only where profiled slow,
build/config/affected_tests.json, tests for these. NOT plan/tools/ship_release.sh, NOT P-stage producers. No network. Do NOT
run a ship. Do NOT write to the live channel.
Acceptance (run all, report each): node --check changed files; new/updated tests for each fixed defect class; a local
dry run of the preship pool twice on an unchanged tree showing the second run's reuse (report executed/reused counts and
seconds for both); test_architecture_regressions.mjs; test_rule_registry.mjs; `npm run test:affected -- --base HEAD`
summary (if git cannot spawn in your sandbox, say so).
