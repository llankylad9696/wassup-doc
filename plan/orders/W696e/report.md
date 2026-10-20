# W696e report

Status: **PASS**

Starting commit: `46e7475a1e2307054a86d72f92b96c65f6edb9fc`

## Steps

1. **PASS.** Added the four default section bands, benchmark-derived clamped bands, and `sectionOf` using the existing `SHOT_SECTIONS` boundaries.
2. **PASS.** `baseAllocationUnits` now splits overlong units at aligned word boundaries into near-equal sub-units with `#1`-based unit keys, preserving beat, opportunities, and options. Short units remain unchanged; omitting pacing returns the existing structure. The timing validator accepts repeated-opportunity split rows only when their aligned word ranges cover the original span without gaps or overlap.
3. **PASS.** P07 uses a hash-verified `BenchmarkV1` when its frozen inputs include a channel benchmark path, otherwise it uses defaults. Duration comes from the aligned word end. Pacing details are logged to stderr as `P07 pacing bands: <source> <json>`; `StoryboardAllocationV1` output fields are unchanged.
4. **PASS.** Added V11 `VARIETY_SHOT_TOO_LONG` when bands are supplied. Existing V1 and V10 continue to evaluate every split row.
5. **PASS.** Added `test_w696e_shot_pacing.mjs`, its AUTO gate registration, and one `p07-shot-pacing-bands` registry row.

## Acceptance

- `node --check` on every changed `.mjs` file: **PASS** (`p07_base_allocation.mjs`, `storyboard_variety.mjs`, `p07_allocate.mjs`, `test_w696e_shot_pacing.mjs`).
- `node build/tools/test_w696e_shot_pacing.mjs`: **PASS** (6 tests).
- `node build/tools/test_p07_base_allocation.mjs`: **PASS**.
- `node build/tools/test_storyboard_variety.mjs`: **PASS** (10 tests).
- `node build/tools/test_rule_registry.mjs`: **PASS** (347 rules; 15 AGENTS hard rules).
- `node build/tools/test_architecture_regressions.mjs`: **PASS**.
- `npm.cmd run test:affected -- --base 46e7475a1e2307054a86d72f92b96c65f6edb9fc`: **PASS** — `AFFECTED_TESTS_SUMMARY passed=208 failed=0`; cache scopes: traced 204, declared 2, candidate 2, input-closure 0, portable share 98%.
- `git diff --stat` lists only authorized tracked files: **PASS**. The new test and this report are the only additional untracked authorized paths.
- `git diff --check`: **PASS**.

No commit was created.
