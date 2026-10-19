# W668 implementation report

## Design steps

1. **Done.** Added `projectInventoryMix(summary, targets)` to project required base opportunity coverage into real and designed-only shares. `validateInventoryGate` accepts optional `mixTargets` and emits `P06_MIX_SHORTFALL` errors for target violations; without targets, existing behavior remains unchanged.
2. **Done.** P06 resolves channel targets from the current run lock, passes them to each inventory gate validation, and appends designed-only required opportunities after terminal gaps in summary order, de-duplicated by opportunity ID. The existing loop bounds and recovery call are unchanged.
3. **Done.** The P06 post gate resolves the same channel targets and applies them while independently recomputing the inventory gate.
4. **Done.** Added pure `test_p06_mix_gate.mjs` coverage for an eight-designed/two-real shortfall, no-lock behavior, and a seven-real/three-designed passing mix. Registered the test in the AUTO gate tier.
5. **Done.** Added `p06-projected-visual-mix-gate` directly after `visual-fill-priority-is-gated-at-census` in `rule_registry.json`.

## Acceptance

- `node --check build/tools/lib/inventory_summary.mjs` — **PASS**
- `node --check build/tools/p06_inventory_gate.mjs` — **PASS**
- `node --check build/tools/lib/p_stage_gates/P06.mjs` — **PASS**
- `node --check build/tools/test_p06_mix_gate.mjs` — **PASS**
- `node build/tools/test_p06_mix_gate.mjs` — **PASS** (`P06 projected visual mix PASS`)
- `node build/tools/test_inventory_summary.mjs` — **PASS**
- `node build/tools/test_p06_mix_gate.mjs` (existing/new `test_p06*.mjs` set) — **PASS**
- `node build/tools/test_p06_production_recovery.mjs` — **PASS** (22 tests, 0 failures)
- `node build/tools/test_rule_registry.mjs` — **PASS** (305 rules; all config files tiered)
- `node build/tools/test_architecture_regressions.mjs` — **PASS**
- `git diff --check` — **PASS** (clean)
- `git diff --stat` / `git status --short` — **PASS**; changes are confined to W668's named implementation, test, registry/tier, and report files.
