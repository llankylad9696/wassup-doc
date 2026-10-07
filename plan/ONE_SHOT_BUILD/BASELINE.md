# Baseline suite on integrated main (3d8b328), 2026-10-08 00:30

358 test files (build/tools/test_*.mjs, engine/tests non-legacy, plan/tools/test_*.mjs), 8 parallel.
Run with repo-contained TEMP: 5 failed. Rerun each with default TEMP: 4 still fail (real baseline failures):
- build/tools/test_w365_provider_requests.mjs — "one NASA search plus one exact item-manifest lookup".
- plan/tools/test_shadow_stage_run.mjs — synthetic S13 shadow stage run status failed.
- plan/tools/test_shadow_run.mjs — S18 domain_strategy cannot read build/config/domain_strategies.json (ENOENT).
- plan/tools/test_stale_state.mjs — "Missing expected exception: mutating sweeps refuse non-repository roots"
  (a deletion-safety guard; relevant to disk hygiene).
Environment-only (passes with default TEMP): engine/tests/publish_media_flow_gate.test.mjs.
Note: a repo-contained TEMP also breaks "outside the engine checkout" assertions; acceptance must use the
short TEMP only for nested-Git fixtures (W383 procedure), not globally.
