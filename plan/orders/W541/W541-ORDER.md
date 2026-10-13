# W541 Reuse audit: every re-run must be explained by a declared input change, or it is a hard REUSE_REGRESSION

Kind: complex

START FROM: current HEAD. HISTORY (read, do not redo): W456 (DECISIONS row "Reuse enforced at every step") made a miss on an
UNCHANGED identity a REUSE_REGRESSION; reuse ledgers exist for P stages (build/tools/lib/p_stage_runtime.mjs
recordPStageReuseBoundary, ledger build/runtime/pipeline/<EP>/reuse_ledger.jsonl) and preship tests (affected_tests.mjs
reuseLedgerPath, PRESHIP_REUSE_SUMMARY). W528/W530 write stage and ship wall-clock reviews (build/tools/lib/ship_wallclock_review.mjs,
STAGE_WALLCLOCK_REVIEW). Gap shown by ship 97 (2026-10-13): misses whose identity DID change, but only because the identity
bound things the unit never uses (whole gate_manifest.json, every config file, trace-incomplete tests re-running every ship)
passed every check silently, and the director only found it when the user asked. User rule W541 (verbatim in DECISIONS):
the system must not be able to choose an alternate path; everything hardwired; the director must KNOW reuse is wired and
see the real cause of any miss without digging.

Do:
1. New build/tools/lib/reuse_audit.mjs: classify every miss/re-run into exactly one of a closed set:
   CHANGED_DECLARED_INPUT (a component the unit declares it consumes changed; name it), FAILED_PREVIOUSLY, NO_PRIOR_PASS,
   and defects: OVERBROAD_IDENTITY (the changed component is not in the unit's declared/traced read set),
   UNTRACEABLE (trace incomplete; name the reason), UNDECLARED_PATH (an outcome produced by a branch not in a declared
   decision table). Unknown = defect, never "ok".
2. P stages: call it from recordPStageReuseBoundary and the short-circuit; print `REUSE_AUDIT <stage> <class> <component>`;
   a defect class appends a work item (same queue the W528 review uses) and fails the stage's wall-clock review verdict
   (REUSE_DEFECT). For stages, the declared read set is the stage's recorded read set / code read set.
3. Ships: ship_wallclock_review.mjs reads the preship reuse ledger and RERUN_REASON lines, classifies every executed test the
   same way, prints `SHIP_REUSE_AUDIT executed=N explained=N defects=N` plus each defect, and sets verdict REUSE_DEFECT when
   defects > 0 (exit code of the ship unchanged; the review + work item are the signal; the director reads them every ship).
4. Rule registry: add row "reuse-audit-hard" (build/config/rule_registry.json) with its enforcing test, per the registry format.
5. Tests: fixtures for each class; a gate_manifest-only change on a stage that does not read it -> OVERBROAD_IDENTITY;
   a trace-incomplete test -> UNTRACEABLE; a declared input change -> CHANGED_DECLARED_INPUT (no work item).
Ownership: new build/tools/lib/reuse_audit.mjs; recordPStageReuseBoundary + tryReusePStageReceipt call sites ONLY in
build/tools/lib/p_stage_runtime.mjs (W540 edits buildP00FreezeIdentity in the same file; touch nothing else there);
build/tools/lib/ship_wallclock_review.mjs; build/schemas/ShipWallclockReviewV1.schema.json; build/config/rule_registry.json;
new tests. Do NOT edit affected_tests.mjs, test_input_trace.mjs, preship_check.sh, verify_project_hardening.mjs or
p_engine_rebind.mjs (W538/W539/W540 own them). No network. Do NOT run a ship.
Acceptance (run all, report each): node --check; new tests; test_ship_wallclock_review.mjs; test_reuse_ledger.mjs;
test_reuse_identity.mjs; test_rule_registry.mjs; test_w505_stage_short_circuit.mjs; test_architecture_regressions.mjs. Then run
the audit read-only over plan/orders/W538/ship97_preship.log and a COPY of ../channels/titanic-works/build/runtime/pipeline/EP001/reuse_ledger.jsonl
and report the class counts (expected: P00-P03 OVERBROAD_IDENTITY, ~68 tests UNTRACEABLE). Report header lists exact files changed.
