# W701d report

Starting HEAD: `1d0f9b0359ef956000e3e0668527897d7dd7ca8a`.

## Scope and defect list

`defects.txt` contains 17 rows. The order describes 16 rows and says the final row is the already-fixed release-train test, but the actual file ends with `build/tools/test_w696b_archival_conform.mjs`; there is no release-train row. I left the W701a-owned release-train files untouched. The 16 intended test files were changed, and W696b received only the minimum registration changes described below.

## Standalone runs

Times are elapsed milliseconds from one standalone `node <test>` run after the edits. `PASS` means the test completed successfully; still-motion failed because this checkout's Python has no importable OpenCV/NumPy.

| Test | Defect class from `defects.txt` | Time (ms) | Result |
| --- | --- | ---: | --- |
| `build/tools/test_p_stage_trace_paths_only.mjs` | `trace-foreign`, `trace-missing-child` | 1323 | PASS |
| `build/tools/test_title_safe_containment.mjs` | `input-changed-during-test` | 150043 | PASS |
| `build/tools/test_w692_shot_measure.mjs` | `input-changed-during-test` | 2492 | PASS |
| `build/tools/test_w698b_benchmark_binding.mjs` | `tool-cwd-in-root:git` | 9330 | PASS |
| `build/tools/test_w700b_packaging_ranked.mjs` | `tool-cwd-in-root:py` | 36921 | PASS |
| `build/tools/test_w700c_feed_test.mjs` | `input-changed-during-test` | 6989 | PASS |
| `engine/tests/test_w07_e_s23_s26.mjs` | `tool-cwd-in-root:git` | 2653 | PASS |
| `engine/tests/test_w07_e_s27_s30.mjs` | `tool-cwd-in-root:git` | 2653 | PASS |
| `build/tools/test_flash_detection.mjs` | `tool-unresolved-filter` | 3162 | PASS |
| `build/tools/test_lane_free_route.mjs` | `tool-cwd-in-root:bash` | 14189 | PASS |
| `build/tools/test_object_3d.mjs` | `input-changed-during-test`, `tool-cwd-in-root:chrome-headless-shell` | 48046 | PASS |
| `build/tools/test_page_renormalize.mjs` | `input-changed-during-test` | 3147 | PASS |
| `build/tools/test_retention_thumbnail.mjs` | `tool-cwd-in-root:py` | 20334 | PASS |
| `build/tools/test_still_motion.mjs` | `tool-python-untraced-reads` | 1338 | FAIL: `PYTHON_OPENCV_MISSING` |
| `build/tools/test_w538_trace_tools.mjs` | `trace-foreign`, `trace-missing-child` | 705 | PASS |
| `build/tools/test_w688a_platform_compliance.mjs` | `input-changed-during-test` | 386 | PASS |
| `build/tools/test_w696b_archival_conform.mjs` (extra row) | `tool-unresolved-filter:eq,gblur` | 9462 | PASS |

## Changes

- Tool invocations that were rooted at the repository now run from test temporary directories with resolvable paths. Tests that wrote into watched or repository paths now isolate those writes under their test temp roots; the object-3D fixture no longer creates a `.tmp` sibling beside its fixture.
- The nested Node scripts in the P-stage trace and W538 trace tests are now files launched with `process.execPath`, absolute script paths, and inherited trace environment. Still-motion passes the absolute `still_focus.py` path to Python.
- Filter arguments remain literal. The test tracer's safe built-in filter registration now includes the read-free filters used by these fixtures (`signalstats`, `metadata`, `vfrdet`, `gblur`, and `eq`). `affected_tests.json` maps the tracer registration file to W696b so a tracer-registration change selects that test. These are the two out-of-list registration edits.
- Existing assertions were retained.

## Affected-test acceptance runs

Both required commands used `--base 1d0f9b0359ef956000e3e0668527897d7dd7ca8a`. Each completed with 403 passed and one failed: `test_still_motion`, blocked by the unavailable local OpenCV/NumPy installation. The second run reported `traced=399 input-closure=0 declared=3 candidate=1`, `reused=traced-inputs:385,same-candidate:14,same-candidate-fresh:4`, `portableShare=99%`.

Second-run reuse lines for the target tests (including the extra W696b row):

```text
REUSED_TEST build/tools/test_p_stage_trace_paths_only.mjs
REUSED_TEST build/tools/test_title_safe_containment.mjs
REUSED_TEST build/tools/test_w692_shot_measure.mjs
REUSED_TEST build/tools/test_w698b_benchmark_binding.mjs
REUSED_TEST build/tools/test_w700b_packaging_ranked.mjs
REUSED_TEST build/tools/test_w700c_feed_test.mjs
REUSED_TEST engine/tests/test_w07_e_s23_s26.mjs
REUSED_TEST engine/tests/test_w07_e_s27_s30.mjs
REUSED_TEST build/tools/test_flash_detection.mjs
REUSED_TEST build/tools/test_lane_free_route.mjs
REUSED_TEST build/tools/test_object_3d.mjs
REUSED_TEST build/tools/test_page_renormalize.mjs
REUSED_TEST build/tools/test_retention_thumbnail.mjs
REUSED_TEST build/tools/test_w538_trace_tools.mjs
REUSED_TEST build/tools/test_w688a_platform_compliance.mjs
REUSED_TEST build/tools/test_w696b_archival_conform.mjs
```

`test_still_motion` has no reuse line because it failed in the first run; the second run reported `RERUN_REASON ... no-prior-pass` and failed with the same missing dependency.

## Remaining trace limitations

After the prescribed child-process changes, the first affected run still reported `trace-foreign,trace-missing-child` for the nested-trace tests. Their inner runs create trace data under independent temporary roots, which the outer collector classifies as foreign or missing. Title containment moved its writes into a test temp root, but the pinned HyperFrames CLI still uses a shell-exec path that the collector marks `shell-exec`. Repairing those collector/dependency paths would require changes outside this order's allowed test/registration scope. The second affected run nevertheless emitted the `REUSED_TEST` lines above for these three tests.

Still-motion's Python path is explicit and traceable. Its remaining blocker is environmental: Python 3.14 is available here, but OpenCV and NumPy are not installed. No network package installation was attempted.

## Validation

- `node --check`: passed for all 17 changed `.mjs` files.
- `node build/tools/test_rule_registry.mjs`: PASS (364 rules).
- `node build/tools/test_architecture_regressions.mjs`: PASS.
- `git diff --check`: clean.
- No commit created.
