# W647 implementation report

Implemented design steps 1–3 in the authorized files. `buildAssetUse` counts eligible, pairwise non-overlapping P05 moments for video candidates and reads the retention values once from the persisted adaptive contract. P07 passes that asset-use map into both storyboard-variety evaluation sites. Its deterministic JSON form binds moment counts into P07 checkpoint identities. Reuse violations honor the distinct-moment allowance, callback spacing, total-use cap, and alternative-candidate fixability. Existing `foldedRuleOutcomes` behavior remains intact.

## Acceptance

- `node build/tools/test_storyboard_variety.mjs` — PASS (10 tests).
- `node build/tools/test_p07_base_allocation.mjs` — PASS.
- `node build/tools/test_p07_p10_contract.mjs` — PASS (3 tests).
- `node build/tools/test_p07_p11_pipeline.mjs` — PASS.
- `node build/tools/test_w583_p07_p08_unit_errors.mjs` — PASS.
- `node build/tools/test_rule_registry.mjs` — PASS (298 rules). The first run caught a mismatched registry test symbol; corrected it and reran successfully.
- `node build/tools/test_architecture_regressions.mjs` — PASS.
- `npm.cmd run test:affected` — PASS (188 passed, 0 failed; exit 0). The trace verifier reported incomplete traces for three tests and reran them; all reruns passed.
- `git diff --check` — PASS.

## Diff stat

```text
 build/config/rule_registry.json         | 24 ++++++++++++++++++++
 build/tools/lib/storyboard_variety.mjs  | 41 +++++++++++++++++++++++++++++----
 build/tools/p07_allocate.mjs            | 10 ++++----
 build/tools/p07_base_allocation.mjs     |  2 +-
 build/tools/test_storyboard_variety.mjs | 29 ++++++++++++++++++++---
 5 files changed, 94 insertions(+), 12 deletions(-)
```
