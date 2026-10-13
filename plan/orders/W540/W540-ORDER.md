# W540 P-stage reuse across runs and engine releases: unchanged stage inputs reuse the passed stage

Kind: complex

START FROM: current HEAD (ship 97 adopted 4e68e70). Read first: build/tools/lib/p_stage_runtime.mjs (tryReusePStageReceipt ~line
311, pReuseComponents ~line 262, recordPStageReuseBoundary), build/tools/lib/p_recovery_resolver.mjs (~line 307, the same
components), and the channel ledger ../channels/titanic-works/build/runtime/pipeline/EP001/reuse_ledger.jsonl (read only).

User rule W538 (2026-10-13, DECISIONS): every passed stage is kept; after a fix or engine change only the stages whose own
inputs changed re-run, "everything at the stages that passed should be saved and continued from". Today, after ship 97, P00-P03
all missed: p-stage-short-circuit miss "receipt-owner-changed" (receipt.runId differs from the new run; every engine release
or restart starts a new run) and p-stage-receipt miss "identity-changed:configReadSet" (configReadSet = every build/config/*
the stage's inputHashes recorded, so a provider_rate_limits.json / provider_query_profiles.json edit invalidates P00-P03
although they do not use those files). P00 re-ran 142 s; P01-P03 4-9 s each, and every downstream stage after P04 will hit
the same rule.

Do:
1. Owner check: a receipt from an earlier run of the SAME episode + job is reusable when its full input identity (stage code
   read set, the inputs it actually read, upstream content identity, route policy for the routes it used) is unchanged.
   runId is provenance, not identity. Keep every other refusal (artifact hash changed, retry-after-failure, missing).
   Record the reused receipt's original runId in the new run's ledger/receipt so lineage stays auditable.
2. configReadSet / currentInputContent: bind only files the stage actually read (its recorded read set), not every config
   in the tree; verify inputHashes is a true read set per stage (P00-P13) and say where it is recorded. If P00 genuinely
   hashes all configs into run-config, split it so a stage's identity depends on the run-config sections it consumes.
3. Downstream cascade: when P00 is reused with byte-identical outputs, P01+ upstream content identity is unchanged, so they
   reuse too (test it).
4. Soundness tests: change a file a stage reads -> that stage and its dependents re-run; change an unrelated config ->
   nothing re-runs; engine code change outside a stage's code read set -> that stage reuses; change inside -> it re-runs.
5. Keep P04/P13 non-reusable at stage level (P04 reuses inside via checkpointed pages; do not touch that).
Ownership: build/tools/lib/p_stage_runtime.mjs, build/tools/lib/p_recovery_resolver.mjs, stage read-set recording only where
step 2 requires, new tests. Do NOT edit the P04 frontier/adapters, the test runner, or preship. No network. Do NOT run a ship
and do NOT touch the channel checkout.
Acceptance (run all, report each): node --check; new tests; test_reuse_identity.mjs; test_reuse_ledger.mjs;
test_p_supervisor.mjs; test_p_recovery_memo*.mjs; test_w358_p00_p03_real.mjs; test_rule_registry.mjs;
test_architecture_regressions.mjs. Report header lists exact files changed and, per stage P00-P13, what its identity binds.
