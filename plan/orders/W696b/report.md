# W696b archival video conform report

Start commit: `99cf73646b0a6a54ec76b95166dd8006f795ef81`
Status: implementation and requested verification complete.

## Steps

1. **PASS** — Added only the `archivalConform` policy key with the ordered values.
2. **PASS** — Probe records now store `frameRate` from the video stream's `fps` or `tbr` token, including `null` when neither is present; bumped `PROBE_VERSION` to remeasure cached inputs.
3. **PASS** — Added optional `deliveryProfile`, passed P10's frozen profile, and implemented archival duplicate/drop cadence, narrow-frame blur fill, and `-an` audio stripping. Recipe steps and policy identity bind reuse. Evidentiary sources receive conform and fit without restoration filters.
4. **REMOVED BY ORDER AMENDMENT** — Credit-predicate and uncredited-excerpt audit work was removed from this dispatch and was not implemented.
5. **PASS** — Added the injected-runner archival conform test and one `archival-video-conform` registry rule directly after `archive-pull-deep-field-scoped`.

## Acceptance

- **PASS** — `node --check` on every changed `.mjs` file.
- **PASS** — `node build/tools/test_w696b_archival_conform.mjs` (one test passed).
- **PASS** — `node build/tools/test_w513_media_enhance.mjs` (17 tests passed).
- **PASS** — `node build/tools/test_p11_render_route.mjs`.
- **PASS** — `node build/tools/test_rule_registry.mjs` (347 rules).
- **PASS** — `node build/tools/test_architecture_regressions.mjs`.
- **PASS** — `npm.cmd run test:affected -- --base 99cf73646b0a6a54ec76b95166dd8006f795ef81`; `AFFECTED_TESTS_SUMMARY passed=209 failed=0`. The W696b test passed; its trace is marked incomplete for the dynamically supplied FFmpeg `eq` and `gblur` filters, so that result is not reusable from the trace cache.
- **PASS** — `git diff --check` is clean. Tracked `git diff --stat` lists only ordered implementation/config files; the new test and this report are untracked until committed.

## Changed paths

- `build/config/media_enhance_policy.json`
- `build/config/rule_registry.json`
- `build/tools/lib/gate_file_tiers.mjs`
- `build/tools/lib/p_media_enhance.mjs`
- `build/tools/p10_lock_compile.mjs`
- `build/tools/test_w696b_archival_conform.mjs`
- `plan/orders/W696b/report.md`
