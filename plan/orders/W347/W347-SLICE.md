Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W326.astra.md

Title: W326 slice r3 - remove S01-S30 references from the listed files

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
and run node --check on every edited .mjs. Do not commit. End the report with `W347-READY-TO-SHIP: yes|no`.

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
build/tools/audit_css_risk.mjs:3: deleted name LESSONS.md: // for this pattern" instructions (SUITE_LESSONS.md 2026-07-10/11) into a real, automated,
build/tools/audit_css_risk.mjs:3: deleted name SUITE_LESSONS.md: // for this pattern" instructions (SUITE_LESSONS.md 2026-07-10/11) into a real, automated,
build/tools/author_storyboard_draft.mjs:558: /legacy_data_contract/i: // shapes, what may not be authored), derived wholly from legacy_data_contract.json. That file is
build/tools/lib/gemini_live_client.mjs:257: /s15_/i: const summaryPath = String(routeProvenance.dispatchSeal.dispatchSummaryPath || "build/runtime/maintenance/s15_exact_dispatch_summary.json").trim();
build/tools/lib/review_provider_pool.mjs:555: /s15_/i: ? {type: "json_schema", json_schema: {name: "s15_media_review", strict: true, schema: responseJsonSchema}}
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
build/tools/test_hardening_harness.mjs:94: deleted name TOOLING_DECISIONS.md: const tooling = fs.readFileSync(path.join(root, "archive", "docs", "2026-09-27", "TOOLING_DECISIONS.md"), "utf8");
build/tools/test_render_input.mjs:17: /legacy_data_contract/i: // build/config/legacy_data_contract.json for the reason test_editorial_scenes.mjs states: a
build/tools/test_render_input.mjs:32: /legacy_data_serializer/i: import { projectLegacyData, serializeDataModule } from "./lib/legacy_data_serializer.mjs";
build/tools/validate_architecture.mjs:18: deleted name CREDENTIALS.md: ".env.example", ".gitignore", "AGENTS.md", "CLAUDE.md", "PRODUCTION_MASTER.md", "CREDENTIALS.md", "API_PROVIDER_CONTRACTS.md", "STORYBOARD_WORKFLOW.m
build/tools/validate_architecture.mjs:18: deleted name LESSONS.md: ".env.example", ".gitignore", "AGENTS.md", "CLAUDE.md", "PRODUCTION_MASTER.md", "CREDENTIALS.md", "API_PROVIDER_CONTRACTS.md", "STORYBOARD_WORKFLOW.md", 
build/tools/validate_architecture.mjs:18: deleted name RUN_FAILURE_PLAYBOOK.md: ".env.example", ".gitignore", "AGENTS.md", "CLAUDE.md", "PRODUCTION_MASTER.md", "CREDENTIALS.md", "API_PROVIDER_CONTRACTS.md", "STORYBOARD_W
build/tools/validate_architecture.mjs:18: deleted name STORYBOARD_WORKFLOW.md: ".env.example", ".gitignore", "AGENTS.md", "CLAUDE.md", "PRODUCTION_MASTER.md", "CREDENTIALS.md", "API_PROVIDER_CONTRACTS.md", "STORYBOARD_WO
build/tools/validate_architecture.mjs:69: deleted name BRIEF.md: const scanFiles = required.filter(file => /\.(md|json)$/i.test(file)).concat(["package.json", "CONTINUE_HERE.md", "BRIEF.md"]);
build/tools/verify_media_review.mjs:191: deleted name LESSONS.md: // EARLIER batch was therefore invisible here, and LESSONS.md:23's "diff the picks before finalizing"
scripts/EP001/narration.txt:1: tracked file missing: 
scripts/EP001/sources.json:1: tracked file missing: 
