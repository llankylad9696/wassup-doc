# W540 Ship adoption must rebind the run, not re-freeze it: scope P00's frozen identity to what each stage reads

Kind: complex

START FROM: current HEAD. HISTORY (read first, do not redo): W454B1 (merged 2026-10-09, design plan/orders/W270/SCHEMATICS/W454B.astra.md
rows 1, 2, 10 and section B1) built the engine REBIND: an adoption mid-episode keeps the runId and reopens only the first
affected stage (build/tools/lib/p_engine_rebind.mjs planPEngineRebind/applyPEngineRebind). W454B2 made upstream identity
content-based; W505 (0048562) added the stage short-circuit in build/tools/lib/p_stage_runtime.mjs tryReusePStageReceipt.
Those mechanisms are correct; do not replace them.

What actually happened on ship 97 (2026-10-13, director diagnosis): the rebind chose `refreeze`, so two new runs were created
(runs/run-v1-497a... at 12:05, run-v1-7d3e... at 12:06 in ../channels/titanic-works/build/runtime/pipeline/EP001, read only) and
P00-P03 all re-ran (short-circuit miss receipt-owner-changed, receipt miss identity-changed:configReadSet). Diffing the run
configs: c4e9 -> 497a changed only capabilitySnapshotHash + inputHashes["build/gate_manifest.json"]; 497a -> 7d3e changed
capabilitySnapshotHash, providerContractHashes.contracts, inputHashes build/config/provider_contracts.json,
build/config/provider_rate_limits.json, build/gate_manifest.json. planPEngineRebind refreezes when "current P00 freeze identity
differs from the frozen run" or "capability snapshot differs" (p_engine_rebind.mjs ~lines 265-272), and buildP00FreezeIdentity
(p_stage_runtime.mjs:54) hashes whole files: build/gate_manifest.json is rewritten by EVERY adoption (protected files re-pinned
with new attribution), and provider configs change with most provider work although P00-P03 never read them. Result: every
ship re-freezes the episode. The refreeze reason is also logged nowhere (had to be reconstructed by diffing run configs).
Row 10 of the W454B inventory (stage_retry_store computePStageInputIdentity hashing the whole gate_manifest/EXECUTION_MAP/all
configs) is the same defect class; check whether it was fixed.

User rule W538 (2026-10-13, DECISIONS): after a fix or engine change everything at the stages that passed is saved and
continued from; only stages whose own inputs changed re-run.

Do:
1. A difference in the frozen P00 identity is not a refreeze by itself: map each differing component to the first stage that
   consumes it (provider_contracts / provider_rate_limits / query profiles -> P04; capability snapshot entries -> the stage(s)
   that use those treatments; gate manifest -> per-stage gate entries) and REBIND with reopen-from that stage, updating the
   frozen identity in the rebind row. Refreeze only when a component P00 itself consumes changed (channel profile, job
   inputs, reservation, script/narration inputs, delivery profile, editorial routing policy) or the base is unverifiable.
2. gate_manifest.json: bind the gate entries' content hashes per stage (the stage's own gate files), never the manifest bytes
   or its attribution/timestamps. Same for stage_retry_store input identity if row 10 is still open.
3. Capability snapshot: compare per-treatment entries; changed entries reopen only the stages that use them.
4. Log every rebind/refreeze decision with its reason and the differing components (a REBIND_DECISION line in the supervisor
   log + the engine_rebinds.jsonl row), so the next diagnosis is a grep.
4b. HARDWIRED, NO SILENT ALTERNATE PATH (user 2026-10-13, DECISIONS row W541): the rebind/refreeze decision is a closed
   table in code: each frozen component -> {consumingStage, action}. Every outcome names the table row that produced it.
   A difference in a component that has no table row, or any catch/unverifiable branch, is a HARD failure
   (REBIND_UNDECLARED_COMPONENT / REBIND_UNVERIFIABLE with the component and reason) that stops the episode and queues a
   director work item. It never quietly falls back to a refreeze. The legitimate refreeze rows are explicit table entries.
   A test enumerates the frozen identity keys and fails if any key lacks a table row (so a new frozen input cannot ship
   without declaring who consumes it).
5. Soundness tests (fixtures): gate manifest re-pin with identical gate content -> rebind, nothing reopened; provider config
   change -> rebind, reopen from P04, P00-P03 reuse (short-circuit hit); channel profile change -> refreeze; script change ->
   refreeze; capability entry change for a P07 treatment -> reopen from P07.
Ownership: build/tools/lib/p_engine_rebind.mjs, buildP00FreezeIdentity in build/tools/lib/p_stage_runtime.mjs (only that function
and its identity comparison helpers), build/tools/lib/p00_context.mjs (assessP00Currency), build/tools/lib/stage_retry_store.mjs
(only if row 10 is open), new tests. Do NOT edit the P04 frontier/adapters, the test runner, or preship. No network. Do NOT run
a ship and do NOT write to the channel checkout.
Acceptance (run all, report each): node --check; new tests; the existing W454B1/W505 tests (find them: test_*rebind*,
test_w505_stage_short_circuit.mjs); test_reuse_identity.mjs; test_reuse_ledger.mjs; test_p_supervisor.mjs;
test_p_recovery_memo*.mjs; test_w358_p00_p03_real.mjs; test_rule_registry.mjs; test_architecture_regressions.mjs. Also run
planPEngineRebind read-only against a COPY of the channel's EP001 run state (copy run c4e9 + its receipts into a temp fixture)
with the 497a/7d3e config differences and report the decision. Report header lists exact files changed.
