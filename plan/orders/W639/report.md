# W639 report

Implemented the frozen W639 design in the listed engine files. P10 now derives hash-bound still cutout/depth layers, grounds named still targets, applies the episode caps, rebinds treatment parameters after geometric media enhancement, and validates the derivation role at the P10 gate. P07/P08 treatment availability now follows local derivation and grounding readiness.

## Acceptance

- `node build/tools/test_p_still_derivations.mjs` — **PASS**
- `node build/tools/test_p10_param_binders.mjs` — **PASS**
- `node build/tools/test_p07_base_allocation.mjs` — **PASS**
- `node build/tools/test_p08_gap_resolution.mjs` — **PASS**
- `node build/tools/test_render_graph_compile.mjs` — **PASS**
- `node build/tools/test_p07_p10_contract.mjs` — **PASS** (3 tests)
- `node build/tools/test_p07_p11_pipeline.mjs` — **PASS**
- `node build/tools/test_w513_media_enhance.mjs` — **PASS** (17 tests)
- `node build/tools/test_w583_p10_p13_unit_errors.mjs` — **PASS** (5 tests)
- `node build/tools/test_rule_registry.mjs` — **PASS** (290 rules)
- `node build/tools/test_architecture_regressions.mjs` — **PASS**
- `npm run test:affected` — **FAIL**. The affected-test runner reported: `test:affected: affected test mutated repository state: build/tools/test_p_recovery_memo.mjs`. That path has no persistent diff in `git status`; it is outside the W639 write list and was left untouched.
- `git diff --check` — **PASS**

## `git diff --stat`

```text
 build/config/rule_registry.json        | 21 ++++++++++++
 build/tools/lib/gate_file_tiers.mjs    |  4 +++
 build/tools/lib/p10_param_binders.mjs  | 59 +++++++++++++++++++++++++++++++---
 build/tools/lib/p_stage_gates/P10.mjs  | 23 +++++++++++++
 build/tools/p07_base_allocation.mjs    |  5 +--
 build/tools/p08_gap_resolution.mjs     |  3 +-
 build/tools/p10_lock_compile.mjs       | 46 ++++++++++++++++++++++----
 build/tools/test_p10_param_binders.mjs | 19 +++++++++--
 8 files changed, 164 insertions(+), 16 deletions(-)
```

The diff stat omits the three new, untracked W639 deliverable files and one generated test artifact: `build/tools/lib/p_still_derivations.mjs`, `build/schemas/StillDerivationSetV1.schema.json`, `build/tools/test_p_still_derivations.mjs`, and the test-created `build/tools/.depthtest.png`. Cleanup of the generated PNG was attempted, but the managed command policy rejected the delete operation. No commit was made.

