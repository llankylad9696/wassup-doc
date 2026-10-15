# W596 Stale-state sweep cost must not grow with runtime history (autopilot restart 6.7 min, channel_sync sweep 160 s)

Kind: complex

START FROM: current HEAD (2b974af or later).
HISTORY: (read, do not redo) Measured 2026-10-15 (plan/WALLCLOCK_LEDGER.md): autopilot restart after ship 130 started 12:18:20 and
the watcher-start DEEP stale-state sweep (build/tools/autopilot.mjs ~433 runStaleStateSweep({deep:true,phase:"autopilot-watcher-start"}))
finished 12:25:00 - the entire restart gap; the rebind decision followed 10 s later. channel_sync's sweep step took 160 s. The
channel holds ~287k JSON files (ship preflight) and counting build/runtime files took >5 min. build/tools/lib/stale_state.mjs
candidateFiles() (~190-226) walks build/runtime, build/analytics and production/jobs file by file in deep mode, then classifies
every file against REGISTRY, although only ~407 rows are actionable; the bulk are store-owned files (checkpoints, provider_pages,
pipeline runs/checks units, checks_cache, claude_bridge, stage_profiles) that the sweep never deletes per file. Decisions row
"Engine must not slow down with history (W593/W594)" in plan/ONE_SHOT_BUILD/DECISIONS.md applies: per-run cost must be independent
of accumulated history. Safety rules stay: never follow links, never delete outside the repo/channel, fail closed.

Do:
1. Prune the deep walk at registered store-owned directories: a REGISTRY entry can declare a directory subtree as owned by its
   store (retained as a unit); the walk records the subtree once (path + entry count from one readdir, no recursion) instead of
   enumerating every file. Only subtrees whose owner already manages their lifecycle qualify; list each one with its owner in the
   registry and the report. Anything not declared is still walked file by file (unknown files must still be found).
2. Watcher start and channel_sync: run the quick sweep plus the pruned deep sweep; keep a full unpruned deep sweep available as a
   scheduled maintenance pass (daily maintenance already exists: maybeRunDailyMaintenance) so nothing is lost.
3. Measure on a fixture shaped like the live channel (e.g. 50k files under checkpoints/provider_pages + 400 actionable rows):
   before/after wall clock of runStaleStateSweep deep at watcher start; after must be roughly flat as the store-owned file count
   grows (show 10k vs 50k vs 100k).
4. Record the sweep duration as a startup phase row in the existing stage_timing journal shape if W594 has not already (coordinate:
   do not edit autopilot.mjs beyond the sweep call options).
Ownership: build/tools/lib/stale_state.mjs, build/tools/autopilot.mjs (sweep call options only), build/tools/channel_sync.mjs (sweep
call only), their existing tests (extend test_stale_state*.mjs / the channel_sync test; no new test file unless unavoidable - then
register it in lib/gate_file_tiers.mjs and build/config/affected_tests.json, keep CRLF). No network, no ship, no live channel.
Acceptance (run all, report each with its PASS/FAIL line): node --check every changed file; the stale-state tests; the channel_sync
test; test_w545_cleanup.mjs; test_no_local_media_retention.mjs; test_rule_registry.mjs; test_architecture_regressions.mjs;
`npm run test:affected -- --base HEAD` (paste the summary line). Report: the pruned subtrees and owners, the 10k/50k/100k timings.
