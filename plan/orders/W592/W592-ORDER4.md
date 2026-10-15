# W592 part 4: P05 pairs survive engine releases, and a Haiku-judged P05 can commit

Kind: complex

START FROM: the existing .worktrees/W592 worktree state after W592-ORDER3 (pause + lib/p05_pair.mjs split, uncommitted).
HISTORY: (read, do not redo) EP001 P05 run 2026-10-15 12:48-13:25 (ship 130 engine):
1. `P05_DEMAND ... checked=229 reused=0` although 1222 P05 pair units were checkpointed. Cause (director, measured): the pair
   identity includes the whole capabilitySnapshot (CapabilitySnapshotV1 = {schemaVersion, registryHash, engineCommit, profileId,
   treatments[62]}); engineCommit changes on every engine commit/ship, so the capability dependency digest changed 7 times in 30 h
   (549a68b4 f06bcd1e 657ffb42 1c4a7294 7c9f2b1f 50f7bc61 aac38c5d) and every rebind re-materialized every pair (download + ffmpeg
   judge sheet; P05 used 95 CPU-minutes in 36 min). Decisions rows "Reuse everywhere" (W454/W456) and "Engine must not slow down
   with history (W593/W594)" apply: a passed unit with unchanged real inputs must be reused.
2. P05 then FAILED at commit (nonretryable): "artifact luna-call-receipts failed PLunaReceiptSetV1 validation: /calls/0/envelope:
   missing required property schemaVersion, taskName, stageId, runId, policyHash, logicalUnitId, executionHash ...". P05 has never
   committed on the Haiku route (W567): p05_checks pushes reviewed.relevanceReceipt (Haiku judge envelope {provider:
   "claude-desktop", selectedModel, requestId, judgementKey}, candidateHash without the sha256: prefix) into the Luna receipt set.

Do:
1. Pair identity (lib/p05_pair.mjs): replace the raw capabilitySnapshot with a capability projection containing only what changes
   a pair's outcome (registryHash, profileId, treatments, and anything else you can show the pair production reads), never
   engineCommit or other release identity. Code identity stays covered by implementationHash. Prove with a test: two snapshots
   differing only in engineCommit give the same pairIdentity; a treatments change gives a different one. Also apply the same rule
   to the P05 checkpointPair reuseOrCreateWorkUnit dependencyIdentities.capability digest.
2. Receipts: P05 writes a judge receipt set that matches what P05 actually used. Add schema PJudgeReceiptSetV1 (calls[]:
   candidateHash/requirementHash "sha256:"-prefixed, envelope = the Haiku judge route evidence: provider, selectedModel, requestId,
   judgementKey, transport if present), keep the artifact role name "luna-call-receipts" only if renaming would break
   p_gap_recovery.mjs / p_inventory_recovery.mjs / P06 gate - otherwise add role "judge-call-receipts" and update every reader
   (p_stage_gates/P05.mjs, P06.mjs, p_gap_recovery.mjs, p_inventory_recovery.mjs, their tests). A set may mix Luna receipts (old
   fair-use paths, if any) and judge receipts only through an explicit oneOf; no silent pass-through.
3. Fixture test: a P05 stage commit with Haiku-judged pairs validates end to end through the P05 gate and P06's read of P05.
Ownership: lib/p05_pair.mjs, build/tools/p05_checks.mjs, build/schemas/ (new PJudgeReceiptSetV1.schema.json + registration
wherever schemas are listed), lib/p_stage_gates/P05.mjs, lib/p_stage_gates/P06.mjs, lib/p_gap_recovery.mjs,
lib/p_inventory_recovery.mjs, their tests (test_p03_p06_pipeline.mjs, test_p06_production_recovery.mjs, the P05 tests),
gate_file_tiers.mjs/affected_tests.json for any new file (CRLF). Do NOT touch lib/p05_claude_judge.mjs, lib/p05_demand.mjs,
lib/claude_local_client.mjs (lane W600). No ship, no live channel.
Acceptance (run all, report each with PASS/FAIL): node --check every changed file; the new identity test; P05/P06 gate tests;
test_p03_p06_pipeline.mjs; test_p06_production_recovery.mjs; test_p05_demand.mjs; test_p05_claude_judge.mjs; test_perf_invariants.mjs;
test_rule_registry.mjs; test_architecture_regressions.mjs; `npm run test:affected -- --base HEAD` (summary line). Also run the
identity projection read-only against the live EP001 snapshots (channel run dir capability_snapshot.json + rebind_archive copies)
and report how many of the 1222 checkpointed pairs would now be reused.
