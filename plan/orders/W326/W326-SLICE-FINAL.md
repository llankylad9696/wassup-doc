Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W326.astra.md

Title: W326 slice final - remove S01-S30 references from the listed files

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
and run node --check on every edited .mjs. Do not commit. End the report with `W326-READY-TO-SHIP: yes|no`.

## Remaining occurrences (file:line: matched text) - fix every one
build/config/skill_routing.json:85: deleted name BRIEF.md: "BRIEF.md"
build/config/skill_routing.json:128: deleted name RUN_FAILURE_PLAYBOOK.md: "RUN_FAILURE_PLAYBOOK.md"
build/config/skill_routing.json:191: deleted name BRIEF.md: "_reason": "Each of these owns a DELIVERABLE and would run its own intent interview, BRIEF.md and workflow, bypassing this project's stage graph, gate integrity
build/config/storyboard_intelligence.json:46: /legacy_data_contract/i: "THE SLOT LIST IS DELIBERATELY NOT REPEATED HERE. build/config/legacy_data_contract.json is the",
build/config/storyboard_intelligence.json:53: /legacy_data_contract/i: "contractFile": "build/config/legacy_data_contract.json",
build/gen.mjs:1676: deleted name TOOLING_DECISIONS.md: (treatment === "map-route" ? `\n  NOTE: map-route belongs to the Remotion map lane (see TOOLING_DECISIONS.md); it is not a still treatment.` : ""));
build/pipeline.contract.mjs:78: deleted name LESSONS.md: // was proven insufficient by the EP021 stale-render incident (SUITE_LESSONS.md 2026-07-13).
build/pipeline.contract.mjs:78: deleted name SUITE_LESSONS.md: // was proven insufficient by the EP021 stale-render incident (SUITE_LESSONS.md 2026-07-13).
build/style_profiles/documentary.json:132: deleted name STRUCTURE_INTELLIGENCE.md: "_why": "The authored range is an editorial judgement; the measurement is n=1 and counts a broader event than a cut. Both could be right.
build/style_profiles/documentary.json:199: deleted name STRUCTURE_INTELLIGENCE.md: "_why": "Below the N=8 independent-source floor STRUCTURE_INTELLIGENCE.md requires. These are directional observations from 1-2 outlier s
build/style_profiles/explainer.json:164: deleted name STRUCTURE_INTELLIGENCE.md: "_why": "Below the N=8 independent-source floor STRUCTURE_INTELLIGENCE.md requires. These are directional observations from 1-2 outlier spe
build/style_profiles/true_crime.json:182: deleted name STRUCTURE_INTELLIGENCE.md: "_why": "Below the N=8 independent-source floor STRUCTURE_INTELLIGENCE.md requires. These are directional observations from 1-2 outlier sp
build/tools/audit_all.mjs:11: deleted name LESSONS.md: //   unconditional in code, not flag-gated. See LESSONS.md / SUITE_LESSONS.md.)
build/tools/audit_all.mjs:11: deleted name SUITE_LESSONS.md: //   unconditional in code, not flag-gated. See LESSONS.md / SUITE_LESSONS.md.)
build/tools/audit_all.mjs:377: deleted name LESSONS.md: // SLICE-BEFORE-AUDIT (2026-07-12, EP020 post-mortem, LESSONS.md): rendering before
build/tools/audit_all.mjs:707: deleted name LESSONS.md: // TQP/Herzchild" in SUITE_LESSONS.md and never done. Both catch defects rect-based collision
build/tools/audit_all.mjs:707: deleted name SUITE_LESSONS.md: // TQP/Herzchild" in SUITE_LESSONS.md and never done. Both catch defects rect-based collision
build/tools/audit_css_risk.mjs:3: deleted name LESSONS.md: // for this pattern" instructions (SUITE_LESSONS.md 2026-07-10/11) into a real, automated,
build/tools/audit_css_risk.mjs:3: deleted name SUITE_LESSONS.md: // for this pattern" instructions (SUITE_LESSONS.md 2026-07-10/11) into a real, automated,
build/tools/audit_layout.mjs:783: deleted name LESSONS.md: // 2026-07-13 fix (Webber Ep007 post-mortem, SUITE_LESSONS.md 2026-07-10): CASES[].portrait
build/tools/audit_layout.mjs:783: deleted name SUITE_LESSONS.md: // 2026-07-13 fix (Webber Ep007 post-mortem, SUITE_LESSONS.md 2026-07-10): CASES[].portrait
build/tools/audit_layout.mjs:797: deleted name LESSONS.md: // tested against an empty library (SUITE_LESSONS.md 2026-07-10: "Confirmed zero logos
build/tools/audit_layout.mjs:797: deleted name SUITE_LESSONS.md: // tested against an empty library (SUITE_LESSONS.md 2026-07-10: "Confirmed zero logos
build/tools/audit_layout.mjs:833: deleted name LESSONS.md: // Same "orphaned" pattern for fetched logos (SUITE_LESSONS.md 2026-07-10 Webber Ep007
build/tools/audit_layout.mjs:833: deleted name SUITE_LESSONS.md: // Same "orphaned" pattern for fetched logos (SUITE_LESSONS.md 2026-07-10 Webber Ep007
build/tools/author_storyboard_draft.mjs:558: /legacy_data_contract/i: // shapes, what may not be authored), derived wholly from legacy_data_contract.json. That file is
build/tools/briefing.mjs:173: deleted name LESSONS.md: for (const [file, label] of [["SUITE_LESSONS.md", "suite-wide"], ["LESSONS.md", "channel-local"]]) {
build/tools/briefing.mjs:173: deleted name SUITE_LESSONS.md: for (const [file, label] of [["SUITE_LESSONS.md", "suite-wide"], ["LESSONS.md", "channel-local"]]) {
build/tools/ec2_render.mjs:6: deleted name LESSONS.md: // not tunable (see SUITE_LESSONS.md). An EC2 instance has no such ceiling.
build/tools/ec2_render.mjs:6: deleted name SUITE_LESSONS.md: // not tunable (see SUITE_LESSONS.md). An EC2 instance has no such ceiling.
build/tools/ec2_render.mjs:218: deleted name LESSONS.md: // TRANSIENT-QUOTA RETRY (2026-07-13, SUITE_LESSONS.md 2026-07-11): back-to-back sequential
build/tools/ec2_render.mjs:218: deleted name SUITE_LESSONS.md: // TRANSIENT-QUOTA RETRY (2026-07-13, SUITE_LESSONS.md 2026-07-11): back-to-back sequential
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
build/tools/lib/data_serializer.mjs:11: /legacy_data_contract/i: if (row.renderRequired) throw new LegacyDataSerializerError(`${label}.${key} is missing — ${row.category} is required by legacy_data_contract.json; seria
build/tools/lib/editorial_scenes.mjs:19: /legacy_data_contract/i: // copy key, placement key and item-field shape is READ from build/config/legacy_data_contract.json.
build/tools/lib/episode_mode.mjs:3: deleted name BRIEF.md: // This channel is documented faceless/VO-only (BRIEF.md, PRODUCTION_MASTER.md SS1): there is no
build/tools/lib/gemini_live_client.mjs:257: /s15_/i: const summaryPath = String(routeProvenance.dispatchSeal.dispatchSummaryPath || "build/runtime/maintenance/s15_exact_dispatch_summary.json").trim();
build/tools/lib/image_treatment.mjs:163: /S15_S30/i: const noNetwork = path.join(base, "build", "tools", "lib", "s15_s30_no_network_guard.cjs");
build/tools/lib/image_treatment.mjs:163: /s15_/i: const noNetwork = path.join(base, "build", "tools", "lib", "s15_s30_no_network_guard.cjs");
build/tools/lib/image_treatment.mjs:163: /s30_/i: const noNetwork = path.join(base, "build", "tools", "lib", "s15_s30_no_network_guard.cjs");
build/tools/lib/llm_client.mjs:1477: /s15_/i: const summaryPath = String(resolvedRoute.dispatchSeal.dispatchSummaryPath || "build/runtime/maintenance/s15_exact_dispatch_summary.json").trim();
build/tools/lib/p_assignment_snapshot.mjs:5: /s15_/i: import {mergeS15ParentSnapshotDelta, s15ExactCanonicalSha256} from "./s15_exact_assignment_merge.mjs";
build/tools/lib/p_assignment_snapshot.mjs:11: /s15_/i: export const S15_PARENT_ASSIGNMENT_SNAPSHOT_SCHEMA_VERSION = 1;
build/tools/lib/p_assignment_snapshot.mjs:12: /s15_/i: export const S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND = "s15-parent-assignment-snapshot-v1";
build/tools/lib/p_assignment_snapshot.mjs:260: /s15_/i: schemaVersion: S15_PARENT_ASSIGNMENT_SNAPSHOT_SCHEMA_VERSION,
build/tools/lib/p_assignment_snapshot.mjs:261: /s15_/i: kind: S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND,
build/tools/lib/p_assignment_snapshot.mjs:340: /s15_/i: if (!snapshot || snapshot.kind !== S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND || (currentSelections?.episode && snapshot.episode !== currentSelections.episode))
build/tools/lib/p_assignment_snapshot.mjs:394: /s15_/i: const graph = semanticPassGraph(verdictRows, universe, {verifierExclusions: currentSelections.verifierExclusions, defaultReviewContract: S15_PARENT_ASSIGNMENT_SNAPS
build/tools/lib/p_assignment_snapshot.mjs:441: /s15_/i: parentAssignmentSnapshot: {kind: S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND, parentAssignmentSha256: snapshot.parentAssignmentSha256, finalAuthority: false},
build/tools/lib/p_assignment_snapshot.mjs:450: /s15_/i: if (!snapshot || snapshot.kind !== S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND || Number(snapshot.schemaVersion) !== S15_PARENT_ASSIGNMENT_SNAPSHOT_SCHEMA_VERSION)
build/tools/lib/p_current_batch_continuation.mjs:6: /s15_/i: import {s15ExactCanonicalSha256, s15ExactParentAssignmentSha256} from "./s15_exact_assignment_merge.mjs";
build/tools/lib/p_current_batch_continuation.mjs:18: /s15_/i: export const S15_CURRENT_BATCH_CONTINUATION_SCHEMA_VERSION = 1;
build/tools/lib/p_current_batch_continuation.mjs:19: /s15_/i: export const S15_CURRENT_BATCH_CONTINUATION_KIND = "s15-current-batch-restored-residual-continuation-v1";
build/tools/lib/p_current_batch_continuation.mjs:20: /s15_/i: export const S15_CURRENT_BATCH_CONTINUATION_PURPOSE = "restored-residual";
build/tools/lib/p_current_batch_continuation.mjs:98: /s15_/i: .filter(name => /^s15_parent_assignment_snapshot\.v\d+\.json$/i.test(name))
build/tools/lib/p_current_batch_continuation.mjs:186: /s15_/i: if (value?.kind !== S15_CURRENT_BATCH_CONTINUATION_KIND || value?.schemaVersion !== S15_CURRENT_BATCH_CONTINUATION_SCHEMA_VERSION ||
build/tools/lib/p_current_batch_continuation.mjs:227: /s15_/i: kind: S15_CURRENT_BATCH_CONTINUATION_KIND,
build/tools/lib/p_current_batch_continuation.mjs:234: /s15_/i: const frontierDigest = digest({kind: S15_CURRENT_BATCH_CONTINUATION_KIND, identityDigest, recoveryId, recoveryToken: token});
build/tools/lib/p_current_batch_continuation.mjs:235: /s15_/i: const targetPath = outputPath || `assets/history/_review/s15_current_batch_continuation.${recoveryId}.json`;
build/tools/lib/p_current_batch_continuation.mjs:243: /s15_/i: type: "RECONCILE_S15_CURRENT_BATCH_CONTINUATION",
build/tools/lib/p_current_batch_continuation.mjs:248: /s15_/i: purpose: S15_CURRENT_BATCH_CONTINUATION_PURPOSE,
build/tools/lib/p_current_batch_continuation.mjs:292: /s15_/i: schemaVersion: S15_CURRENT_BATCH_CONTINUATION_SCHEMA_VERSION,
build/tools/lib/p_current_batch_continuation.mjs:293: /s15_/i: kind: S15_CURRENT_BATCH_CONTINUATION_KIND,
build/tools/lib/p_current_batch_continuation.mjs:297: /s15_/i: purpose: S15_CURRENT_BATCH_CONTINUATION_PURPOSE,
build/tools/lib/p_evidence_repair.mjs:11: /s15_/i: export const S15_EVIDENCE_FAILURE_TAXONOMY = Object.freeze([
build/tools/lib/p_no_network_guard.cjs:10: /S15_S30/i: const error = new Error(`S15_S30_NETWORK_FORBIDDEN: ${operation}`);
build/tools/lib/p_no_network_guard.cjs:10: /s15_/i: const error = new Error(`S15_S30_NETWORK_FORBIDDEN: ${operation}`);
build/tools/lib/p_no_network_guard.cjs:10: /s30_/i: const error = new Error(`S15_S30_NETWORK_FORBIDDEN: ${operation}`);
build/tools/lib/p_no_network_guard.cjs:11: /S15_S30/i: error.code = "S15_S30_NETWORK_FORBIDDEN";
build/tools/lib/p_no_network_guard.cjs:11: /s15_/i: error.code = "S15_S30_NETWORK_FORBIDDEN";
build/tools/lib/p_no_network_guard.cjs:11: /s30_/i: error.code = "S15_S30_NETWORK_FORBIDDEN";
build/tools/lib/provider_clients.mjs:445: deleted name LESSONS.md: // resolved to a .pdf that the renderer then tried to draw as a photo. (LESSONS.md attributes this
build/tools/lib/render_input.mjs:12: deleted name AFTER_AUTONOMY_V1.md: // Phase 3.0 (AFTER_AUTONOMY_V1.md's deferred-scope gate). This artifact is deliberately narrow: it
build/tools/lib/render_input.mjs:17: /legacy_data_contract/i: // split is READ from build/config/legacy_data_contract.json. Nothing legacy is enumerated here, for
build/tools/lib/render_input.mjs:65: /legacy_data_contract/i: * WHICH artifacts must be pinned, while legacy_data_contract.json still owns which field comes from
build/tools/lib/review_provider_pool.mjs:555: /s15_/i: ? {type: "json_schema", json_schema: {name: "s15_media_review", strict: true, schema: responseJsonSchema}}
build/tools/lib/script_shape.mjs:1: deleted name STRUCTURE_INTELLIGENCE.md: // SCRIPT SHAPE (2026-08-06). Step 2 of STRUCTURE_INTELLIGENCE.md: measure where THIS story
build/tools/lib/script_shape.mjs:259: deleted name STRUCTURE_INTELLIGENCE.md: // The density figure STRUCTURE_INTELLIGENCE.md asks for: dense sections need slower cuts and
build/tools/lib/structure_envelope.mjs:1: deleted name STRUCTURE_INTELLIGENCE.md: // STRUCTURE ENVELOPE (2026-08-06). The reconciliation core described in STRUCTURE_INTELLIGENCE.md.
build/tools/lib/work_orders.mjs:278: /s15_/i: if (order?.stage === "P05" && order?.type === "REVIEW_S15_DEFICIENCY_NEW_ONLY" && order?.inputs?.newOnly === true) return 2;
build/tools/lib/work_orders.mjs:524: /s15_/i: if (order?.stage !== "P05" || order?.type !== "SOLVE_S15_DEFICIENCY_NEW_ONLY" || order?.inputs?.newOnly !== true || order?.completionContract?.reviewedEdgesOnly !== true) ret
build/tools/lib/work_orders.mjs:527: /s15_/i: return failed.every(parent => parent?.stage === "P05" && parent?.type === "REVIEW_S15_DEFICIENCY_NEW_ONLY" && parent?.inputs?.newOnly === true && parent?.inputs?.batchHash ==
build/tools/lib/work_orders.mjs:623: /s15_/i: // continuation DAG uses typed RECONCILE_S15_RECOVERY orders and remains eligible below.
build/tools/lib/work_orders.mjs:1070: /s15_/i: const materializationOrder = order.stage === "P05" && order.type === "MATERIALIZE_S15_DEFICIENCY_CANDIDATE";
build/tools/lib/work_orders.mjs:1133: /s15_/i: if (order.stage !== "P05" || order.type !== "MATERIALIZE_S15_DEFICIENCY_CANDIDATE" || order.inputs?.newOnly !== true)
build/tools/lib/work_orders.mjs:1278: /s15_/i: kind: "RECONCILE_S15_RECOVERY",
build/tools/lib/work_orders.mjs:1294: /s15_/i: kind: "VERIFY_S15_ARTIFACTS",
build/tools/lib/work_orders.mjs:1342: /s15_/i: kind: "SOLVE_S15_ASSIGNMENT",
build/tools/lib/work_orders.mjs:1353: /s15_/i: kind: "ATTEST_S15_REVIEW",
build/tools/lib/work_orders.mjs:1364: /s15_/i: kind: "VERIFY_S15_FINAL",
build/tools/measure_script_shape.mjs:2: deleted name STRUCTURE_INTELLIGENCE.md: // MEASURE SCRIPT SHAPE (2026-08-06). Step 2 of STRUCTURE_INTELLIGENCE.md.
build/tools/plan_structure.mjs:2: deleted name STRUCTURE_INTELLIGENCE.md: // PLAN STRUCTURE (2026-08-06). Step 1 of STRUCTURE_INTELLIGENCE.md: replace the fixed structural
build/tools/preflight.mjs:239: deleted name LESSONS.md: "build/tools/transcribe_aai.mjs", "build/tools/transcribe_fast.py", "SUITE_LESSONS.md"])
build/tools/preflight.mjs:239: deleted name SUITE_LESSONS.md: "build/tools/transcribe_aai.mjs", "build/tools/transcribe_fast.py", "SUITE_LESSONS.md"])
build/tools/preflight.mjs:330: deleted name AWS_GUIDE.md: : "i  lambda: not configured (optional — local render remains first choice; see AWS_GUIDE.md)");
build/tools/serialize_data_module.mjs:2: /legacy_data_serializer/i: // Thin gated writer. Semantic projection lives in lib/legacy_data_serializer.mjs for model-free tests.
build/tools/serialize_data_module.mjs:8: /legacy_data_serializer/i: import { serializeDataModule } from "./lib/legacy_data_serializer.mjs";
build/tools/slice_episode.mjs:120: deleted name LESSONS.md: // the exact class of step LESSONS.md's EP020 post-mortem found silently skipped mid-resume.
build/tools/state.mjs:14: deleted name LESSONS.md: // into LESSONS.md so future runs never re-hit a solved problem.
build/tools/state.mjs:29: deleted name LESSONS.md: const LESSONS = path.join(ROOT, "LESSONS.md");
build/tools/state.mjs:162: deleted name LESSONS.md: // suite-relevant lesson → this repo's own SUITE_LESSONS.md; `npm run sync` distributes it to
build/tools/state.mjs:162: deleted name SUITE_LESSONS.md: // suite-relevant lesson → this repo's own SUITE_LESSONS.md; `npm run sync` distributes it to
build/tools/state.mjs:168: deleted name LESSONS.md: const target = path.join(ROOT, "SUITE_LESSONS.md");
build/tools/state.mjs:168: deleted name SUITE_LESSONS.md: const target = path.join(ROOT, "SUITE_LESSONS.md");
build/tools/sync_suite.mjs:56: deleted name RUN_FAILURE_PLAYBOOK.md: "build/tools/test_architecture_regressions.mjs", "RUN_FAILURE_PLAYBOOK.md",
build/tools/sync_suite.mjs:74: deleted name LESSONS.md: // SYSTEM_ARCHITECTURE.md, CROSS_PROJECT_UPDATE_HANDOFF.md and SUITE_LESSONS.md were deleted
build/tools/sync_suite.mjs:74: deleted name SUITE_LESSONS.md: // SYSTEM_ARCHITECTURE.md, CROSS_PROJECT_UPDATE_HANDOFF.md and SUITE_LESSONS.md were deleted
build/tools/sync_suite.mjs:77: deleted name MIGRATION_ROADMAP.md: "MIGRATION_ROADMAP.md", "AGENTS.md",
build/tools/sync_suite.mjs:80: deleted name CAPABILITIES.md: "RESOURCES.md", "CAPABILITIES.md", "PRODUCTION_MASTER.md",
build/tools/sync_suite.mjs:80: deleted name RESOURCES.md: "RESOURCES.md", "CAPABILITIES.md", "PRODUCTION_MASTER.md",
build/tools/sync_suite.mjs:81: deleted name AWS_GUIDE.md: "hyperframes.json", "AWS_GUIDE.md", "SESSION_START_PROMPT.md",
build/tools/sync_suite.mjs:81: deleted name SESSION_START_PROMPT.md: "hyperframes.json", "AWS_GUIDE.md", "SESSION_START_PROMPT.md",
build/tools/test_channel_init_portability.mjs:38: /legacy_data_contract/i: "build/config/legacy_data_contract.json",
build/tools/test_channel_init_portability.mjs:69: /legacy_data_contract/i: const editorial = loadEditorialContract(tempRoot, "build/config/legacy_data_contract.json");
build/tools/test_channel_init_portability.mjs:71: /legacy_data_contract/i: assert.ok(loadRenderContract(tempRoot, "build/config/legacy_data_contract.json").groups.items.hold);
build/tools/test_channel_neutral_engine_invariants.mjs:10: /s15_/i: ["test_s15_evidence_repair.mjs", "selected-winner repair must preserve rights, provenance, temporal evidence, and bounded scope"],
build/tools/test_editorial_scenes.mjs:16: /legacy_data_contract/i: // build/config/legacy_data_contract.json the first time a slot changes -- and a test that asserts a
build/tools/test_gemini_flash_temporal.mjs:69: /s15_/i: dispatchSeal: {dispatchSummaryPath: "build/runtime/maintenance/s15_exact_dispatch_summary.json"},
build/tools/test_hardening_harness.mjs:94: deleted name TOOLING_DECISIONS.md: const tooling = fs.readFileSync(path.join(root, "archive", "docs", "2026-09-27", "TOOLING_DECISIONS.md"), "utf8");
build/tools/test_p_pipeline_migration.mjs:13: /\bS(?:0[1-9]|[12]\d|30)\b/: function fixture(){const root=makeTestTempDir("p-migration-fixture-"),jobId="fixture-job-migration",jobDir=path.join(root,"production","jobs",job
build/tools/test_p_pipeline_migration.mjs:26: /\bS(?:0[1-9]|[12]\d|30)\b/: assert.equal(fs.readFileSync(path.join(base.jobDir,"legacy",plan.sourceStateHash.slice(7),"job","legacy-state.json")).compare(original),0,"archiv
build/tools/test_production_routing.mjs:89: /\bs-stage\b/i: assert.doesNotMatch(executorSource,/runRecoveryController\(/,"autopilot cannot dispatch S-stage recovery");
build/tools/test_production_routing.mjs:144: /\bs-stage\b/i: assert.equal(legacyCalls.length,0,"no S-stage command was dispatched");assert.equal(stageCalls.every(row=>/^P(?:0[0-9]|1[0-3])$/.test(row.stage)),true,"only P 
build/tools/test_render_bridge.mjs:6: /legacy_data_serializer/i: import { projectLegacyData, serializeDataModule } from "./lib/legacy_data_serializer.mjs";
build/tools/test_render_input.mjs:17: /legacy_data_contract/i: // build/config/legacy_data_contract.json for the reason test_editorial_scenes.mjs states: a
build/tools/test_render_input.mjs:32: /legacy_data_serializer/i: import { projectLegacyData, serializeDataModule } from "./lib/legacy_data_serializer.mjs";
build/tools/test_review_provider_pool.mjs:153: /s15_/i: assert.deepEqual(successResponseFormat, {type: "json_schema", json_schema: {name: "s15_media_review", strict: true, schema: {type: "object", required: ["verdict"], 
build/tools/test_source_query_contract.mjs:109: /s15_/i: assert.doesNotMatch(fetchSource, /s15-deficiency|S15_EXACT_SOURCE|deficiencyManifest|scopedAcquisition/);
build/tools/validate_architecture.mjs:18: deleted name CREDENTIALS.md: ".env.example", ".gitignore", "AGENTS.md", "CLAUDE.md", "PRODUCTION_MASTER.md", "CREDENTIALS.md", "API_PROVIDER_CONTRACTS.md", "STORYBOARD_WORKFLOW.m
build/tools/validate_architecture.mjs:18: deleted name LESSONS.md: ".env.example", ".gitignore", "AGENTS.md", "CLAUDE.md", "PRODUCTION_MASTER.md", "CREDENTIALS.md", "API_PROVIDER_CONTRACTS.md", "STORYBOARD_WORKFLOW.md", 
build/tools/validate_architecture.mjs:18: deleted name RUN_FAILURE_PLAYBOOK.md: ".env.example", ".gitignore", "AGENTS.md", "CLAUDE.md", "PRODUCTION_MASTER.md", "CREDENTIALS.md", "API_PROVIDER_CONTRACTS.md", "STORYBOARD_W
build/tools/validate_architecture.mjs:18: deleted name STORYBOARD_WORKFLOW.md: ".env.example", ".gitignore", "AGENTS.md", "CLAUDE.md", "PRODUCTION_MASTER.md", "CREDENTIALS.md", "API_PROVIDER_CONTRACTS.md", "STORYBOARD_WO
build/tools/validate_architecture.mjs:69: deleted name BRIEF.md: const scanFiles = required.filter(file => /\.(md|json)$/i.test(file)).concat(["package.json", "CONTINUE_HERE.md", "BRIEF.md"]);
build/tools/verify_media_review.mjs:191: deleted name LESSONS.md: // EARLIER batch was therefore invisible here, and LESSONS.md:23's "diff the picks before finalizing"
build/tools/youtube_meta.mjs:88: deleted name LESSONS.md: // ACTUAL-USAGE FILTER (2026-07-12 fix, LESSONS.md Ep012 bug): manifests are cumulative
scripts/EP001/beats.json:121: /s15_/i: "sourceIds": ["s15_silverhills_biochecked", "s10_iarc_glyphosate_qa"]
scripts/EP001/sources.json:88: /s15_/i: "id": "s15_silverhills_biochecked",

## Director decisions for this pass
* scripts/EP001/ in the engine checkout is a retired Grocery Verdict episode (episodes live in channel projects):
  delete the whole directory and any reference to it. Keep scripts/EPISODE_TEMPLATE (rewritten P-only) and scripts/CLAUDE.md.
* Prefer deletion over edits: if a listed module/tool exists only for the retired engine, delete the file (and its
  package script / gate tier / rule_registry / affected_tests entries) rather than editing it.
* Do not touch build/gate_manifest.json or plan/orders/** (director regenerates/deletes them).
