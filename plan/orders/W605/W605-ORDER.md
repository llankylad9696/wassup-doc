# W605 Stage identity binds only the routes a stage consumes (a new P05 route must not refreeze P00)

Kind: complex

START FROM: current HEAD after ship 135 (W602 judge fix, W591, W601, P05 transfer-abort fix). Read UPDATE 334/335 first.
HISTORY: (read, do not redo) Ship 133 (W602) added one task row `p05-gemini-judge` to build/config/llm_routing.json. On restart the
engine rebind REFROZE P00 (`frozen inputHashes.build/config/llm_routing.json changed: P00 consumes it`), and P00-P04 all re-ran
(REUSE_AUDIT P00..P03 OVERBROAD_IDENTITY configReadSet; P00 568 s). Decisions rows "Reuse everywhere" (W454/W456) and
"Reuse identity" (W195/W197): stale = wrong identity; every reuse path binds exactly what it consumes.
Where the over-broad binding lives (verify, do not trust):
- build/tools/lib/p_stage_runtime.mjs (~line 84): P00 run config reads the whole llm_routing.json; policy = buildPipelinePolicy
  ({routing,...}) -> policyHash (refreeze row).
- build/tools/lib/p_engine_rebind.mjs INPUT_ROWS: "build/config/llm_routing.json": componentRow("P00","refreeze").
- build/tools/lib/p_stage_runtime.mjs pReuseComponents: configReadSet = every build/config/* input hash for every stage.

Do:
1. Replace the whole-file llm_routing.json binding with per-task route projections. Each routing task row is consumed by a
   declared stage (derive task -> stage from the existing route/stage registry or EXECUTION_MAP; if no declaration exists, add
   one table in lib/ with a guard test that every task in llm_routing.json is mapped; an unmapped task fails closed as P00
   refreeze, never silently ignored). A changed or added task row rebinds/reopens only its consuming stage (and downstream per
   existing rebind rules); top-level routing fields keep the P00 refreeze.
2. policyHash: split so a route-only change for stage N does not change the P00 policy identity (or prove policy excludes
   per-task routes and document it).
3. configReadSet in pReuseComponents: per stage, only the config inputs (or route projections) that stage reads.
4. Prove it with a fixture: adding a new task row consumed by P05 reopens P05 only (P00-P04 reuse); changing a P00-consumed
   top-level field still refreezes P00. Existing rebind tests stay green.
Ownership: build/tools/lib/p_engine_rebind.mjs (rows/projection only), build/tools/lib/p_stage_runtime.mjs (run-config input
hashing + pReuseComponents only), one new lib table if needed, their tests, lib/gate_file_tiers.mjs + build/config/affected_tests.json
for new files (keep existing line endings), build/config/rule_registry.json (one row: "stage-identity-binds-consumed-routes").
Do NOT touch p05_*, llm_client.mjs, provider code. No live channel, no ship.
Acceptance (run all, report PASS/FAIL each): node --check every changed file; every changed test alone; test_p_engine_rebind;
test_p_stage_reuse_ledger; test_rule_registry; test_architecture_regressions; `npm run test:affected -- --base HEAD` summary.
Report: the task -> stage table, before/after rebind decision for the fixture, and any task left mapped to P00 with reason.
