# W684 implementation report

## Steps

1. **P04 seed demand — done.** Added `seedCandidatesPerSlot: 3` and W679 basis in `build/config/p04_demand.json`. P04 sets `need` to `slots * seedCandidatesPerSlot`; `met` now uses observed candidate count and keeps the footage-kind requirement. Accept-rate and expected-accept fields remain populated as diagnostics. Mix-driven stage ordering is unchanged. Updated the W617 registry statement and the affected P04 test assertions; added seed and reader regression coverage.
2. **Stage budgets — done.** P04 is 600,000 ms and P05 is 3,600,000 ms with the requested W679 bases.
3. **P05 frontier readers — done.** The named P06, P08, replacement, and P13 media-memory reads now use P05 for query-ledger, candidate-ledger, and candidates where applicable. P04 data-values and data-sources reads remain on P04. The NUL-containing P06 file was edited as latin1 bytes; a reconstruction from HEAD confirmed exactly the three intended replacements and preserved NUL bytes.
4. **Regression and registry — done.** Added `test_w684_seed_and_readers.mjs`, registered it in `GATE_FILES_AUTO`, and added the `p04-seed-p05-superset-readers` registry row.

## Acceptance

- `node --check` on every changed `.mjs` file — **PASS** (all eleven changed `.mjs` files).
- `node build/tools/test_w684_seed_and_readers.mjs` — **PASS** (2 tests).
- `node build/tools/test_p04_demand.mjs` — **PASS** (15 tests).
- `node build/tools/test_p04_budget_carry.mjs` — **FAIL**: its temporary P04 config at `build/tools/test_p04_budget_carry.mjs:25` omits the newly required `seedCandidatesPerSlot` and `seedBasis`, so the fail-closed config loader rejects it.
- `node build/tools/test_p03_p06_pipeline.mjs` — **FAIL**: P06 requests `P05/query-ledger`, but this checkout's P05 producer at `build/tools/p05_checks.mjs:119-131` does not emit `query-ledger` or `candidate-ledger` roles.
- `node build/tools/test_p06_production_recovery.mjs` — **PASS** (22 tests).
- `node build/tools/test_w511_media_memory.mjs` — **FAIL**: its P13 fixture at `build/tools/test_w511_media_memory.mjs:141` supplies `P04/query-ledger`, while this order switches the reader to `P05/query-ledger`; the test file is outside W684's allowed write set.
- `node build/tools/test_rule_registry.mjs` — **PASS** (314 rules).
- `node build/tools/test_architecture_regressions.mjs` — **PASS**.
- P06 Buffer/latin1 byte reconstruction — **PASS**; exactly three approved replacements, NUL preserved.
- `git diff --check` — **PASS**.

## Integration blocker

W684's declared W683 interface says P05 emits superset `query-ledger` and `candidate-ledger` artifacts. The current `build/tools/p05_checks.mjs:119-131` output list has neither role. The P06 pipeline and P13 memory acceptance tests consequently fail before exercising their intended checks. I left P05 and out-of-scope test files untouched. Integrate the W683 P05 artifact outputs and update the pre-existing test fixtures before rerunning the full acceptance set.

No commits, network requests, or changes outside the W684 worktree were made.
