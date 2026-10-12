# W530B Ship wall clock: adopt step and the slowest release tests (user HARD RULE 2026-10-12)

Kind: complex

START FROM: current HEAD (includes 832a227). DECISIONS.md row "Ship wall-clock review after every ship (W530)" (user verbatim).
Evidence (channel ../channels/titanic-works build/runtime/stage_timing/EP001.jsonl, event "release-step"):
- adopt (`PRODUCTION_AGENT=agent npm run mode -- --adopt-release --episode EPxxx` in the channel) took 9.9, 10.8, 20.0 and 10.2 min
  on the last four successful ships, while sync took 0.6-1.1 min. Adoption is documented to reuse release suites without rerunning
  them (build/tools/CLAUDE.md "Engine releases and channel adoption"), so 10-20 min is unexplained.
- Slowest tests in ship 78 preship (seconds, pool concurrency 8): test_engine_release_train.mjs 520 (the critical path),
  test_provider_qualification_genesis.mjs 273, test_p_recovery_memo.mjs 246, test_affected_tests_pool.mjs 219,
  test_engine_release_train_units.mjs 200, test_provider_qualification_release.mjs 114.

Do (report "Where the time goes" with numbers first, then implement):
1. Adopt: find what --adopt-release does for 10-20 min (read build/tools/production_mode.mjs adopt path and everything it calls;
   measure on a scratch copy only: copy needed fixtures into a temp dir under .tmp, never the live channel, never the live
   build/ state). Remove recomputation of anything the release evidence already proves (gate hashing of unchanged files,
   suite reruns, full-tree walks, repeated git calls); reuse by identity (engine tree hash + protected-file hashes), fail closed.
   Target: under 2 min. Keep every security property of adoption (delegation, tag, hash checks).
2. Slow tests: profile each listed test (node --cpu-prof) and cut its wall clock without removing coverage: shared fixtures built
   once per file, no repeated npm/git work that can be done once, split a long file into independent files that the parallel pool
   can run side by side (register new test files wherever tests are listed). Target: no single test over 120 s.
3. Tests for each change; report before/after seconds for every listed test and for adopt on the scratch copy.
Ownership: build/tools/production_mode.mjs adopt path and the modules only it uses for adoption, the six listed test files
(and new split files), their fixtures, lib/gate_integrity.mjs, build/config/affected_tests.json (registration only).
Do NOT run a ship, engine:release, channel_sync or adopt on the live channel. Do NOT touch affected_tests.mjs,
verify_project_hardening.mjs or plan/tools/ship_release.sh (W530A owns them).
Acceptance (run all, report each): node --check on changed files; your tests; every listed test file (and split files);
test_pending_adoption.mjs; test_channel_projects.mjs; test_architecture_regressions.mjs. Report header lists exact files
changed. Commit naming W530B (if the sandbox blocks git, leave the diff).
