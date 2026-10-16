# W615 A held P-stage failure is released when the adopted engine tree changes

Kind: complex

START FROM: HEAD after ship 141. Read handoff UPDATE 343.
HISTORY: (read, do not redo) 2026-10-16 EP001: P00 failed nonretryable (RunConfigV1 schema, then P00 readiness CONFIG_INPUT_CHANGED)
because of engine defects. Each fix was released and adopted (ships 140, 141), but P00 stayed parked: readiness eligibility.retry
(lib/p_readiness.mjs) holds RETRY_CLASSIFICATION_HELD and the supervisor's parkUnchanged (lib/stage_retry_store.mjs, called in
lib/autopilot_supervisor.mjs ~7662) releases only on input identity, route health hash or nextEligibleAt - never on a new adopted
engine tree. The director released it by re-recording the rows eligible through recordStageClassification (classification
transient-engine-repaired). The supervisor already tracks adopted-engine resets (noProgressEngineTreeReset / adoptedRepairRetry).
Do: 1. Record the adopted engine tree hash on every stage classification row. 2. readiness eligibility.retry and parkUnchanged treat
a different current adopted engine tree as a changed identity (release the hold once per adopted release; a failure that recurs on
the new engine is held again). 3. Fixture test: hold -> adopt a new release -> P00 retries once; same failure on the new engine -> held.
Ownership: lib/stage_retry_store.mjs, lib/p_readiness.mjs (eligibility.retry only), lib/autopilot_supervisor.mjs (parkUnchanged
call only), lib/p_stage_runtime.mjs + lib/p_pre_run_result.mjs (pass the adopted tree hash only), their tests, rule_registry
(one row: held-failure-releases-on-adopted-engine). No live channel, no ship.
Acceptance: node --check; changed tests alone; test_stage_retry_store; test_p_readiness*; test_autopilot_supervisor*;
test_rule_registry; test_architecture_regressions; `npm run test:affected -- --base HEAD` summary.
