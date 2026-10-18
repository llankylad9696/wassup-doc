# W638P2 report

Status: implementation stopped at the required scope boundary.

## Acceptance

- `node build/tools/test_p03_requirements.mjs` — PASS
- `node build/tools/test_p07_base_allocation.mjs` — PASS
- `node build/tools/test_p07_p10_contract.mjs` — BLOCKED; not run after finding the out-of-scope integration dependency below.
- `node build/tools/test_p07_p11_pipeline.mjs` — BLOCKED; not run after finding the out-of-scope integration dependency below.
- `node build/tools/test_rule_registry.mjs` — BLOCKED; not run after finding the out-of-scope integration dependency below.
- `node build/tools/test_architecture_regressions.mjs` — BLOCKED; not run after finding the out-of-scope integration dependency below.
- `node build/tools/test_qualification_identity.mjs` — BLOCKED; not run after finding the out-of-scope integration dependency below.
- `npm run test:affected` — BLOCKED; not run after finding the out-of-scope integration dependency below.

## Blocker

Recording `foldedRuleOutcomes` on allocations adds an optional top-level field as required by design step 3. The downstream exact-key guard in `build/tools/p07_overlay_resolution.mjs:112` rejects that field (`baseAllocation does not match StoryboardAllocationV1`). This file is outside the authorized write list. Per the work order, no change was made there and execution stopped.

## Checks

- `git diff --check` — PASS
- JSON parse of `rule_registry.json`, `VisualRequirementV1.schema.json`, and `StoryboardAllocationV1.schema.json` — PASS

## `git diff --stat`

```text
 build/config/rule_registry.json                  | 11 +++++++
 build/schemas/StoryboardAllocationV1.schema.json | 17 +++++++++-
 build/schemas/VisualRequirementV1.schema.json    | 14 +++++++++
 build/tools/p03_requirements.mjs                 |  9 +++++-
 build/tools/p07_base_allocation.mjs              | 40 +++++++++++++++++++++---
 build/tools/test_p03_requirements.mjs            |  8 +++++
 build/tools/test_p07_base_allocation.mjs         | 13 +++++++-
 7 files changed, 104 insertions(+), 8 deletions(-)
```

Changed files are limited to the seven design files. No commit was made.
