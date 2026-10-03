Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W326.astra.md

Title: W326 slice r1 - remove S01-S30 references from the listed files

This worktree is the W326 draft (P00-P13-only cleanup; files already renamed/deleted). Read
plan/orders/W270/SCHEMATICS/W326.astra.md including the director amendments and decisions at the end.
For EVERY file listed below, remove every retired S01-S30 stage reference matched by the regex \bS(?:0[1-9]|[12]\d|30)\b :
* dead code paths, branches, tables or config rows that exist only for S-stages: delete them;
* comments, docs, messages, test names: rewrite to the P00-P13 equivalent (production/EXECUTION_MAP.json and
  PRODUCTION_EXECUTION_BLUEPRINT.md give the mapping) or delete when they only narrate history;
* tests that only test S-stage behaviour: delete those test cases (and the file if nothing P-stage remains), and remove
  its package.json script and gate_integrity tier entry if the file is deleted;
* persisted old-state values read by migrate_p_pipeline.mjs stay ONLY in that file and its test.
P00-P13 behaviour must not change. Do not edit files outside this list except package.json, build/config/rule_registry.json,
build/config/affected_tests.json and build/tools/lib/gate_integrity.mjs entries for files you delete. Never touch
build/gate_manifest.json (the director regenerates it). Check each file with:
  grep -nE "\bS(0[1-9]|[12][0-9]|30)\b" <file>
and run node --check on every edited .mjs. Do not commit. End the report with `W345-READY-TO-SHIP: yes|no`.

## Director decisions
* PREFER DELETION (user 2026-10-03: "replace with what is needed and delete what is old and redundant instead of
  editing"). If a listed file is a tool/module that only served the retired engine or is not reachable from P00-P13
  production, package scripts used by P00-P13, the release/ship/channel-sync tooling, gates, treatment registry/
  qualification, or Gemini/Opus/Luna routing: DELETE it (plus its package script, gate_integrity tier,
  rule_registry/affected_tests entries and any import of it). Trace imports with grep before deciding.
* References to deleted docs (BRIEF.md, RUN_FAILURE_PLAYBOOK.md, TOOLING_DECISIONS.md, LESSONS.md, ...) and to
  legacy_data_contract: remove the reference, or point to the retained doc (AGENTS.md / PRODUCTION_EXECUTION_BLUEPRINT.md).
* S12 fixtures inside build/tools/test_p_pipeline_migration.mjs and migrate_p_pipeline.mjs stay (migration input).

## Remaining occurrences in your files (file:line: rule: text) - resolve every one
build/config/skill_routing.json:85: deleted name BRIEF.md: "BRIEF.md"
build/config/skill_routing.json:128: deleted name RUN_FAILURE_PLAYBOOK.md: "RUN_FAILURE_PLAYBOOK.md"
build/config/skill_routing.json:191: deleted name BRIEF.md: "_reason": "Each of these owns a DELIVERABLE and would run its own intent interview, BRIEF.md and workflow, bypassing this project's stage graph, gate integrity
build/pipeline.contract.mjs:78: deleted name LESSONS.md: // was proven insufficient by the EP021 stale-render incident (SUITE_LESSONS.md 2026-07-13).
build/pipeline.contract.mjs:78: deleted name SUITE_LESSONS.md: // was proven insufficient by the EP021 stale-render incident (SUITE_LESSONS.md 2026-07-13).
build/style_profiles/explainer.json:164: deleted name STRUCTURE_INTELLIGENCE.md: "_why": "Below the N=8 independent-source floor STRUCTURE_INTELLIGENCE.md requires. These are directional observations from 1-2 outlier spe
build/tools/audit_layout.mjs:783: deleted name LESSONS.md: // 2026-07-13 fix (Webber Ep007 post-mortem, SUITE_LESSONS.md 2026-07-10): CASES[].portrait
build/tools/audit_layout.mjs:783: deleted name SUITE_LESSONS.md: // 2026-07-13 fix (Webber Ep007 post-mortem, SUITE_LESSONS.md 2026-07-10): CASES[].portrait
build/tools/audit_layout.mjs:797: deleted name LESSONS.md: // tested against an empty library (SUITE_LESSONS.md 2026-07-10: "Confirmed zero logos
build/tools/audit_layout.mjs:797: deleted name SUITE_LESSONS.md: // tested against an empty library (SUITE_LESSONS.md 2026-07-10: "Confirmed zero logos
build/tools/audit_layout.mjs:833: deleted name LESSONS.md: // Same "orphaned" pattern for fetched logos (SUITE_LESSONS.md 2026-07-10 Webber Ep007
build/tools/audit_layout.mjs:833: deleted name SUITE_LESSONS.md: // Same "orphaned" pattern for fetched logos (SUITE_LESSONS.md 2026-07-10 Webber Ep007
build/tools/guard_snap.mjs:95: deleted name LESSONS.md: // already root-caused and closed everywhere else in this pipeline (SUITE_LESSONS.md 2026-07-13).
build/tools/guard_snap.mjs:95: deleted name SUITE_LESSONS.md: // already root-caused and closed everywhere else in this pipeline (SUITE_LESSONS.md 2026-07-13).
build/tools/lib/autopilot_supervisor.mjs:102: /s15_/i: export const S15_PROVIDER_FRONTIER_CONTINUATION_CONTRACT = "s15-qualified-provider-frontier-v1";
build/tools/lib/autopilot_supervisor.mjs:103: /s15_/i: export const S15_TARGETED_SOURCE_REPLENISHMENT_CONTRACT = "s15-targeted-source-replenishment-v1";
build/tools/lib/autopilot_supervisor.mjs:104: /s15_/i: export const S15_TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_CONTRACT = "s15-targeted-source-replenishment-continuation-v1";
build/tools/lib/autopilot_supervisor.mjs:105: /s15_/i: export const S15_TYPED_FRONTIER_FAILURE_MESSAGE = "typed review-gap frontier exhausted; generic retired_stage replay and terminal conversion withheld";
build/tools/lib/autopilot_supervisor.mjs:2816: /s15_/i: recoveryContract: S15_PROVIDER_FRONTIER_CONTINUATION_CONTRACT,
build/tools/lib/autopilot_supervisor.mjs:3157: /s15_/i: [S15_TARGETED_SOURCE_REPLENISHMENT_CONTRACT, S15_TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_CONTRACT].includes(state.terminalRecovery?.recoveryContract) &&
build/tools/lib/autopilot_supervisor.mjs:3198: /s15_/i: ![S15_TARGETED_SOURCE_REPLENISHMENT_CONTRACT, S15_TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_CONTRACT].includes(state.terminalRecovery?.recoveryContract)) return nu
build/tools/lib/autopilot_supervisor.mjs:3359: /s15_/i: durableRecovery.authorityCommit && durableRecovery.recoveryContract === S15_TARGETED_SOURCE_REPLENISHMENT_CONTRACT) return scope;
build/tools/lib/autopilot_supervisor.mjs:3429: /s15_/i: recoveryContract: S15_TARGETED_SOURCE_REPLENISHMENT_CONTRACT,
build/tools/lib/autopilot_supervisor.mjs:3456: /s15_/i: recovery.recoveryContract === S15_TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_CONTRACT) return scope;
build/tools/lib/autopilot_supervisor.mjs:3497: /s15_/i: attempt: 1, maxAttempts: 1, fingerprint, recoveryContract: S15_TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_CONTRACT, requiresTransmissionAuthorization: false};
build/tools/lib/autopilot_supervisor.mjs:4043: /s15_/i: ? S15_TARGETED_SOURCE_REPLENISHMENT_CONTINUATION_CONTRACT
build/tools/lib/autopilot_supervisor.mjs:4044: /s15_/i: : (targetedSourceReviewContinuation.recoveryContract || S15_TARGETED_SOURCE_REPLENISHMENT_CONTRACT),
build/tools/lib/autopilot_supervisor.mjs:4055: /s15_/i: recoveryContract: S15_TARGETED_SOURCE_REPLENISHMENT_CONTRACT,
build/tools/lib/autopilot_supervisor.mjs:4067: /s15_/i: return {eligible: true, reason: "bounded retired_stage targeted source replenishment continuation", failureFingerprint, targetedSourceReplenishmentContinuation, rec
build/tools/lib/autopilot_supervisor.mjs:6346: /s15_/i: primary.message === S15_TYPED_FRONTIER_FAILURE_MESSAGE &&
build/tools/lib/editorial_scenes.mjs:19: /legacy_data_contract/i: // copy key, placement key and item-field shape is READ from build/config/legacy_data_contract.json.
build/tools/lib/p_evidence_repair.mjs:11: /s15_/i: export const S15_EVIDENCE_FAILURE_TAXONOMY = Object.freeze([
build/tools/measure_script_shape.mjs:2: deleted name STRUCTURE_INTELLIGENCE.md: // MEASURE SCRIPT SHAPE (2026-08-06). Step 2 of STRUCTURE_INTELLIGENCE.md.
build/tools/test_channel_init_portability.mjs:38: /legacy_data_contract/i: "build/config/legacy_data_contract.json",
build/tools/test_channel_init_portability.mjs:69: /legacy_data_contract/i: const editorial = loadEditorialContract(tempRoot, "build/config/legacy_data_contract.json");
build/tools/test_channel_init_portability.mjs:71: /legacy_data_contract/i: assert.ok(loadRenderContract(tempRoot, "build/config/legacy_data_contract.json").groups.items.hold);
build/tools/test_editorial_scenes.mjs:16: /legacy_data_contract/i: // build/config/legacy_data_contract.json the first time a slot changes -- and a test that asserts a
build/tools/test_review_provider_pool.mjs:153: /s15_/i: assert.deepEqual(successResponseFormat, {type: "json_schema", json_schema: {name: "s15_media_review", strict: true, schema: {type: "object", required: ["verdict"], 
scripts/EP001/beats.json:1: tracked file missing: 
scripts/EP001/pronunciations.json:1: tracked file missing: 
