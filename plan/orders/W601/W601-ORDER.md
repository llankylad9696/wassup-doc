# W601 Work-unit retry store: O(1) per update, flat cost as history grows (stage_retries.json is rewritten whole on every unit)

Kind: complex

START FROM: current HEAD (5472138 or later; W592 moved pair production into lib/p05_pair.mjs, W602 may land the P05 judge change - read p05_checks.mjs and lib/p05_pair.mjs as they are).
HISTORY: (read, do not redo) Measured 2026-10-15 on the live channel: build/runtime/pipeline/stage_retries.json is 5.5 MB / 76k
lines; build/tools/lib/stage_retry_store.mjs `update` (line ~19) does read(file) -> JSON.parse -> mutate -> write(file) with
JSON.stringify(value,null,2) + fsync + rename for EVERY work-unit update, so a stage with thousands of units (P04 863, P05 ~2000)
pays O(units x file size) and every episode makes it slower (P04 replay profile: stat/rename/fsync/open/schema ~30% self time).
Decisions row "Engine must not slow down with history (W593/W594)" applies. Other growth seen (report, do not fix here):
build/runtime/checkpoints 152k files 1.5 GB, build/runtime/pipeline 100k files 2.1 GB, stale_state/sweep.jsonl 596k lines.

Do:
1. Re-implement the store so one unit update costs O(1) in the number of stored units: e.g. one small file per work unit (sharded
   directory keyed by a hash of workUnitId) or an append-only journal + periodic compaction; atomic writes, crash-safe, same
   concurrency guarantees as today (multiple processes may update; check how the current code serializes and keep that). Keep the
   public API of stage_retry_store.mjs unchanged, and add one read API for callers that need all units of an episode/stage
   (e.g. listWorkUnits({episode, stageId, prefix})) so nobody parses the store file directly.
2. One-time migration: on first open, split the existing stage_retries.json into the new layout (keep the old file renamed as
   .migrated-<ts> for one release; never delete outside the repo/channel; links never followed). Idempotent.
3. Switch the direct readers you own to the new read API: lib/p_engine_rebind.mjs, lib/operator_ui_snapshot.mjs and the tests
   (test_p05_pair_checkpoint.mjs, test_p08_gap_resolution.mjs, test_p_engine_rebind.mjs, test_w515_coverage_reopen.mjs).
   build/tools/p05_checks.mjs ALSO reads the file directly ("priorUnits" from stage_retries.json) but is owned by lane W592: do NOT
   edit it; instead keep a temporary compatibility read path or document the exact one-line change the director applies at
   integration (report it).
4. Measure: update cost at 1k / 10k / 50k stored units, before vs after (after must be flat); and a P04-shaped replay (863 units)
   before/after.
5. Report (no fixes): what else under build/runtime grows per run/ship without bound, with growth rate and owner, ranked by cost.
Ownership: build/tools/lib/stage_retry_store.mjs, build/tools/lib/p_engine_rebind.mjs (reader switch only), build/tools/lib/
operator_ui_snapshot.mjs (reader switch only), the four tests above + the stage_retry_store tests, gate_file_tiers.mjs /
affected_tests.json for any new file (CRLF). Do NOT touch p05_checks.mjs, lib/p05_pair.mjs, stale_state.mjs, test_input_trace.mjs,
affected_tests.mjs, provider_qualification_release.mjs (other lanes). No ship; do not touch the live channel except READ-ONLY
measurement copies.
Acceptance (run all, report each with PASS/FAIL): node --check every changed file; the stage_retry_store tests; the four tests above;
test_perf_invariants.mjs; test_rule_registry.mjs; test_architecture_regressions.mjs; `npm run test:affected -- --base HEAD`
(summary line). Paste the 1k/10k/50k timings and the migration of a copy of the live 5.5 MB file (time + unit count preserved).
