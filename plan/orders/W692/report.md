# W692 report

Base HEAD: `28ebecd85d523d300914a67d81bcb52e25b8e622`

## Steps

1. **FAIL / blocked at integration:** Added the `benchmark-shot-classify` Gemini route and its `authoringReviewCalls.maxCallsPerEpisode` ceiling of two hundred. The configured-route regression requires an additional consumer entry in `build/tools/lib/p_route_identity.mjs:7`; that file is outside the W692 allowlist. The order says to stop at this boundary, so the route-consumer table was not changed.
2. **PASS:** Added cut detection, section and whole-video shot statistics, midpoint frame sampling, twelve-image classification batches, label normalization, and section/overall shot-type shares in `build/tools/lib/shot_measure.mjs`.
3. **PASS:** Added `--cuts` permission refusal, transient 360p video-only reference handling, cache reuse, measured bands, printed tables, provenance, and `finally` cleanup in `build/tools/competitor_benchmark.mjs`.
4. **PASS:** Added optional permission, shot-length, and shot-type-mix schema fields and the `W692-measured` cadence source.
5. **PASS:** Added the W692 offline test, its rule-registry row, and its files to `GATE_FILES_AUTO`.

## Acceptance

- **PASS** — `node --check` on every changed `.mjs` file.
- **PASS** — `node build/tools/test_w692_shot_measure.mjs`.
- **PASS** — `node build/tools/test_w690g_benchmark.mjs`.
- **PASS** — `node build/tools/test_supervisor_policy_real_config.mjs`.
- **PASS** — `node build/tools/test_rule_registry.mjs` (`343` rules passed).
- **PASS** — `node build/tools/test_architecture_regressions.mjs`.
- **FAIL** — `npm.cmd run test:affected -- --base 28ebecd85d523d300914a67d81bcb52e25b8e622`; `AFFECTED_TESTS_SUMMARY passed=13 failed=1`. `build/tools/test_p_engine_rebind.mjs:122` reports `unmapped route benchmark-shot-classify`. Its consumer table is `build/tools/lib/p_route_identity.mjs:7`, outside the allowed files. The W692 test passed in this run.
- **PASS** — `git diff --check`.
- **PASS** — `git diff --stat` contains only listed W692 files; the two newly added `.mjs` files and this report are untracked and therefore do not appear in that stat. `git status --short` contains only the listed W692 files.

No commit was made. No reference video or sampled frame remained after the success and classifier-error tests.

## Director amendment (2026-10-20, Opus)
Step 1's stop was correct: the order omitted the P_ROUTE_TASK_STAGES entry. The director added "benchmark-shot-classify":"P00" in
build/tools/lib/p_route_identity.mjs (same convention as the other authoring routes); test_p_engine_rebind now passes.
