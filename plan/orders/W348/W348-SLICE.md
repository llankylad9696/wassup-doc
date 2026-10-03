Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W326.astra.md

Title: W326 slice r4 - remove S01-S30 references from the listed files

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
and run node --check on every edited .mjs. Do not commit. End the report with `W348-READY-TO-SHIP: yes|no`.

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
build/style_profiles/documentary.json:132: deleted name STRUCTURE_INTELLIGENCE.md: "_why": "The authored range is an editorial judgement; the measurement is n=1 and counts a broader event than a cut. Both could be right.
build/style_profiles/documentary.json:199: deleted name STRUCTURE_INTELLIGENCE.md: "_why": "Below the N=8 independent-source floor STRUCTURE_INTELLIGENCE.md requires. These are directional observations from 1-2 outlier s
build/style_profiles/true_crime.json:182: deleted name STRUCTURE_INTELLIGENCE.md: "_why": "Below the N=8 independent-source floor STRUCTURE_INTELLIGENCE.md requires. These are directional observations from 1-2 outlier sp
build/tools/audit_all.mjs:11: deleted name LESSONS.md: //   unconditional in code, not flag-gated. See LESSONS.md / SUITE_LESSONS.md.)
build/tools/audit_all.mjs:11: deleted name SUITE_LESSONS.md: //   unconditional in code, not flag-gated. See LESSONS.md / SUITE_LESSONS.md.)
build/tools/audit_all.mjs:377: deleted name LESSONS.md: // SLICE-BEFORE-AUDIT (2026-07-12, EP020 post-mortem, LESSONS.md): rendering before
build/tools/audit_all.mjs:707: deleted name LESSONS.md: // TQP/Herzchild" in SUITE_LESSONS.md and never done. Both catch defects rect-based collision
build/tools/audit_all.mjs:707: deleted name SUITE_LESSONS.md: // TQP/Herzchild" in SUITE_LESSONS.md and never done. Both catch defects rect-based collision
build/tools/lib/episode_mode.mjs:3: deleted name BRIEF.md: // This channel is documented faceless/VO-only (BRIEF.md, PRODUCTION_MASTER.md SS1): there is no
build/tools/lib/p_assignment_snapshot.mjs:5: /s15_/i: import {mergeS15ParentSnapshotDelta, s15ExactCanonicalSha256} from "./s15_exact_assignment_merge.mjs";
build/tools/lib/p_assignment_snapshot.mjs:11: /s15_/i: export const S15_PARENT_ASSIGNMENT_SNAPSHOT_SCHEMA_VERSION = 1;
build/tools/lib/p_assignment_snapshot.mjs:12: /s15_/i: export const S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND = "s15-parent-assignment-snapshot-v1";
build/tools/lib/p_assignment_snapshot.mjs:260: /s15_/i: schemaVersion: S15_PARENT_ASSIGNMENT_SNAPSHOT_SCHEMA_VERSION,
build/tools/lib/p_assignment_snapshot.mjs:261: /s15_/i: kind: S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND,
build/tools/lib/p_assignment_snapshot.mjs:340: /s15_/i: if (!snapshot || snapshot.kind !== S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND || (currentSelections?.episode && snapshot.episode !== currentSelections.episode))
build/tools/lib/p_assignment_snapshot.mjs:394: /s15_/i: const graph = semanticPassGraph(verdictRows, universe, {verifierExclusions: currentSelections.verifierExclusions, defaultReviewContract: S15_PARENT_ASSIGNMENT_SNAPS
build/tools/lib/p_assignment_snapshot.mjs:441: /s15_/i: parentAssignmentSnapshot: {kind: S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND, parentAssignmentSha256: snapshot.parentAssignmentSha256, finalAuthority: false},
build/tools/lib/p_assignment_snapshot.mjs:450: /s15_/i: if (!snapshot || snapshot.kind !== S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND || Number(snapshot.schemaVersion) !== S15_PARENT_ASSIGNMENT_SNAPSHOT_SCHEMA_VERSION)
build/tools/lib/provider_clients.mjs:445: deleted name LESSONS.md: // resolved to a .pdf that the renderer then tried to draw as a photo. (LESSONS.md attributes this
build/tools/lib/render_input.mjs:12: deleted name AFTER_AUTONOMY_V1.md: // Phase 3.0 (AFTER_AUTONOMY_V1.md's deferred-scope gate). This artifact is deliberately narrow: it
build/tools/lib/render_input.mjs:17: /legacy_data_contract/i: // split is READ from build/config/legacy_data_contract.json. Nothing legacy is enumerated here, for
build/tools/lib/render_input.mjs:65: /legacy_data_contract/i: * WHICH artifacts must be pinned, while legacy_data_contract.json still owns which field comes from
build/tools/lib/script_shape.mjs:1: deleted name STRUCTURE_INTELLIGENCE.md: // SCRIPT SHAPE (2026-08-06). Step 2 of STRUCTURE_INTELLIGENCE.md: measure where THIS story
build/tools/lib/script_shape.mjs:259: deleted name STRUCTURE_INTELLIGENCE.md: // The density figure STRUCTURE_INTELLIGENCE.md asks for: dense sections need slower cuts and
build/tools/plan_structure.mjs:2: deleted name STRUCTURE_INTELLIGENCE.md: // PLAN STRUCTURE (2026-08-06). Step 1 of STRUCTURE_INTELLIGENCE.md: replace the fixed structural
build/tools/sync_suite.mjs:56: deleted name RUN_FAILURE_PLAYBOOK.md: "build/tools/test_architecture_regressions.mjs", "RUN_FAILURE_PLAYBOOK.md",
build/tools/sync_suite.mjs:74: deleted name LESSONS.md: // SYSTEM_ARCHITECTURE.md, CROSS_PROJECT_UPDATE_HANDOFF.md and SUITE_LESSONS.md were deleted
build/tools/sync_suite.mjs:74: deleted name SUITE_LESSONS.md: // SYSTEM_ARCHITECTURE.md, CROSS_PROJECT_UPDATE_HANDOFF.md and SUITE_LESSONS.md were deleted
build/tools/sync_suite.mjs:77: deleted name MIGRATION_ROADMAP.md: "MIGRATION_ROADMAP.md", "AGENTS.md",
build/tools/sync_suite.mjs:80: deleted name CAPABILITIES.md: "RESOURCES.md", "CAPABILITIES.md", "PRODUCTION_MASTER.md",
build/tools/sync_suite.mjs:80: deleted name RESOURCES.md: "RESOURCES.md", "CAPABILITIES.md", "PRODUCTION_MASTER.md",
build/tools/sync_suite.mjs:81: deleted name AWS_GUIDE.md: "hyperframes.json", "AWS_GUIDE.md", "SESSION_START_PROMPT.md",
build/tools/sync_suite.mjs:81: deleted name SESSION_START_PROMPT.md: "hyperframes.json", "AWS_GUIDE.md", "SESSION_START_PROMPT.md",
build/tools/test_gemini_flash_temporal.mjs:69: /s15_/i: dispatchSeal: {dispatchSummaryPath: "build/runtime/maintenance/s15_exact_dispatch_summary.json"},
build/tools/test_production_routing.mjs:89: /\bs-stage\b/i: assert.doesNotMatch(executorSource,/runRecoveryController\(/,"autopilot cannot dispatch S-stage recovery");
build/tools/test_production_routing.mjs:144: /\bs-stage\b/i: assert.equal(legacyCalls.length,0,"no S-stage command was dispatched");assert.equal(stageCalls.every(row=>/^P(?:0[0-9]|1[0-3])$/.test(row.stage)),true,"only P 
build/tools/test_source_query_contract.mjs:109: /s15_/i: assert.doesNotMatch(fetchSource, /s15-deficiency|S15_EXACT_SOURCE|deficiencyManifest|scopedAcquisition/);
scripts/EP001/entities.json:1: tracked file missing: 
scripts/EP001/script.md:1: tracked file missing: 
