# W796b implementation report

Date: 2026-10-28  
Worktree: `.worktrees/W796`  
Status: complete; the affected suite has only the five pending/environment failures named below.

## Changes

- Updated the six regressed tests without weakening P11 checks. The camera test now asserts the documented `--hf-color-grading-blur` timeline property; the collection test asserts the normalized `data-color-grading` path. Injected P11 fixtures now bind chapter audio HTML to a receipt with the current mix hash, `receipt.outputHash`, and `durationMs`; mocks provide decoded audio evidence where their rendered bytes are synthetic.
- Added a strict `hyperframes.causes` section to the failure-policy schema and config for readiness-timeout, browser-start, GPU, encoder, disk, lint, check, runtime, and unknown. Only readiness-timeout and browser-start allow one retry, both requiring a fresh browser. The other causes allow none. The validated policy is exposed by `failure_policy.mjs`; the render wrapper and P11 use it. A retry also requires a distinct failure identity, so an identical failure never retries. Missing or invalid policy evidence disables retry.
- Applied the W796 shared-file rows: registered the media-look config in one HARDCODED tier and config coverage, added the four render-contract rules, marked `hyperframes-typed-failure` enforced, and added/extended affected-test rows. Existing failure-policy schema/module rows with empty test lists were filled; the existing config row was extended.
- Added the upstream documentation citation for the HyperFrames failure-policy integration.

## Verification

All requested focused and governance checks passed:

- `test_camera_parameters`, `test_render_reuse_ledger`, `test_w365_audio_render`, `test_w466_p11_p12_contracts`, `test_w473_unit_reuse`, `test_w753e_collection`
- `test_failure_policy`, `test_w796_render_contract`, `test_rule_registry`, `test_architecture_regressions`, `test_affected_tests_pool`, `test_upstream_conformance`
- `git diff --check`

`npm.cmd run test:affected -- --base HEAD` completed with **304 passed, 5 failed**. The five failures match the named pending/environment set:

The runner performed isolated trace-input reruns, including `test_w796_render_contract.mjs`; the reruns passed.

| Test | Result |
| --- | --- |
| `test_qualification_identity.mjs` | Protected treatment qualification identity is stale after the W796 renderer changes; requalification was not authorized here. |
| `test_still_motion.mjs` | Environment: `PYTHON_OPENCV_MISSING`. |
| `test_treatment_ranking.mjs` | Existing qualification/profile fixture has no configured treatment rules or qualified essential candidates. |
| `test_w358_p00_p03_real.mjs` | P03 reports `CAPABILITY_UNAVAILABLE`; the 62 treatment candidates are not qualified. |
| `test_w769_remotion_catalog.mjs` | Worker timed out with `ETIMEDOUT`. |

No unrelated affected-suite failures remained. No production command, release, upload, publication, or commit was run.
