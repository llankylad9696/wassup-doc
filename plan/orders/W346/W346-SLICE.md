Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W326.astra.md

Title: W326 slice r2 - remove S01-S30 references from the listed files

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
and run node --check on every edited .mjs. Do not commit. End the report with `W346-READY-TO-SHIP: yes|no`.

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
build/config/storyboard_intelligence.json:46: /legacy_data_contract/i: "THE SLOT LIST IS DELIBERATELY NOT REPEATED HERE. build/config/legacy_data_contract.json is the",
build/config/storyboard_intelligence.json:53: /legacy_data_contract/i: "contractFile": "build/config/legacy_data_contract.json",
build/gen.mjs:1676: deleted name TOOLING_DECISIONS.md: (treatment === "map-route" ? `\n  NOTE: map-route belongs to the Remotion map lane (see TOOLING_DECISIONS.md); it is not a still treatment.` : ""));
build/tools/briefing.mjs:173: deleted name LESSONS.md: for (const [file, label] of [["SUITE_LESSONS.md", "suite-wide"], ["LESSONS.md", "channel-local"]]) {
build/tools/briefing.mjs:173: deleted name SUITE_LESSONS.md: for (const [file, label] of [["SUITE_LESSONS.md", "suite-wide"], ["LESSONS.md", "channel-local"]]) {
build/tools/ec2_render.mjs:6: deleted name LESSONS.md: // not tunable (see SUITE_LESSONS.md). An EC2 instance has no such ceiling.
build/tools/ec2_render.mjs:6: deleted name SUITE_LESSONS.md: // not tunable (see SUITE_LESSONS.md). An EC2 instance has no such ceiling.
build/tools/ec2_render.mjs:218: deleted name LESSONS.md: // TRANSIENT-QUOTA RETRY (2026-07-13, SUITE_LESSONS.md 2026-07-11): back-to-back sequential
build/tools/ec2_render.mjs:218: deleted name SUITE_LESSONS.md: // TRANSIENT-QUOTA RETRY (2026-07-13, SUITE_LESSONS.md 2026-07-11): back-to-back sequential
build/tools/lib/data_serializer.mjs:11: /legacy_data_contract/i: if (row.renderRequired) throw new LegacyDataSerializerError(`${label}.${key} is missing — ${row.category} is required by legacy_data_contract.json; seria
build/tools/lib/image_treatment.mjs:163: /S15_S30/i: const noNetwork = path.join(base, "build", "tools", "lib", "s15_s30_no_network_guard.cjs");
build/tools/lib/image_treatment.mjs:163: /s15_/i: const noNetwork = path.join(base, "build", "tools", "lib", "s15_s30_no_network_guard.cjs");
build/tools/lib/image_treatment.mjs:163: /s30_/i: const noNetwork = path.join(base, "build", "tools", "lib", "s15_s30_no_network_guard.cjs");
build/tools/lib/llm_client.mjs:1477: /s15_/i: const summaryPath = String(resolvedRoute.dispatchSeal.dispatchSummaryPath || "build/runtime/maintenance/s15_exact_dispatch_summary.json").trim();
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
build/tools/lib/p_no_network_guard.cjs:10: /S15_S30/i: const error = new Error(`S15_S30_NETWORK_FORBIDDEN: ${operation}`);
build/tools/lib/p_no_network_guard.cjs:10: /s15_/i: const error = new Error(`S15_S30_NETWORK_FORBIDDEN: ${operation}`);
build/tools/lib/p_no_network_guard.cjs:10: /s30_/i: const error = new Error(`S15_S30_NETWORK_FORBIDDEN: ${operation}`);
build/tools/lib/p_no_network_guard.cjs:11: /S15_S30/i: error.code = "S15_S30_NETWORK_FORBIDDEN";
build/tools/lib/p_no_network_guard.cjs:11: /s15_/i: error.code = "S15_S30_NETWORK_FORBIDDEN";
build/tools/lib/p_no_network_guard.cjs:11: /s30_/i: error.code = "S15_S30_NETWORK_FORBIDDEN";
build/tools/lib/structure_envelope.mjs:1: deleted name STRUCTURE_INTELLIGENCE.md: // STRUCTURE ENVELOPE (2026-08-06). The reconciliation core described in STRUCTURE_INTELLIGENCE.md.
build/tools/test_channel_neutral_engine_invariants.mjs:10: /s15_/i: ["test_s15_evidence_repair.mjs", "selected-winner repair must preserve rights, provenance, temporal evidence, and bounded scope"],
build/tools/test_p_pipeline_migration.mjs:13: /\bS(?:0[1-9]|[12]\d|30)\b/: function fixture(){const root=makeTestTempDir("p-migration-fixture-"),jobId="fixture-job-migration",jobDir=path.join(root,"production","jobs",job
build/tools/test_p_pipeline_migration.mjs:26: /\bS(?:0[1-9]|[12]\d|30)\b/: assert.equal(fs.readFileSync(path.join(base.jobDir,"legacy",plan.sourceStateHash.slice(7),"job","legacy-state.json")).compare(original),0,"archiv
build/tools/test_render_bridge.mjs:6: /legacy_data_serializer/i: import { projectLegacyData, serializeDataModule } from "./lib/legacy_data_serializer.mjs";
build/tools/youtube_meta.mjs:88: deleted name LESSONS.md: // ACTUAL-USAGE FILTER (2026-07-12 fix, LESSONS.md Ep012 bug): manifests are cumulative
