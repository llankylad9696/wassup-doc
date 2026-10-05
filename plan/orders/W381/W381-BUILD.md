Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W381.astra.md

Implement order W381 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W381.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W381/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W381-READY-TO-SHIP: yes|no`.
Repo governance (failed W305/W285 before): every NEW build/config/*.json and every new test named by a package
script must be registered in exactly one tier in build/tools/lib/gate_integrity.mjs, and every new config file needs
a configCoverage entry plus a config-governance-<name> rule in build/config/rule_registry.json (copy the shape of
config-governance-supervisor-side-lane; its validator enforcement must point at the module that reads the file).
NEW tests you write use the fixture-episode helpers (build/tools/lib/fixture_episode.mjs), never a literal EP### id;
never rewrite identities in existing tests.
STRICT SCOPE: change ONLY the files listed on the schematic Files: lines; any other changed file fails verification.
Do not change test expectations, fixtures, pinned hashes, assertions, package scripts, routes or docs unless the
schematic names that exact change. Do not tidy or "improve" anything else. Follow the instructions literally.

## Original order (context)
# W381 atomic P12 observer migration
max_output_tokens: 6500
final_response_reserve_tokens: 2275

Files:
build/config/llm_routing.json
build/tools/lib/p_pipeline_policy.mjs
build/tools/lib/p_actual_media_review.mjs
build/tools/lib/p_delivery_adapters.mjs
build/tools/lib/p_stage_runtime.mjs
build/tools/lib/p_stage_gates.mjs
build/tools/lib/p_readiness.mjs
build/schemas/PipelinePolicyV1.schema.json
build/schemas/PIndependentReviewV1.schema.json
build/schemas/PIndependentReviewSetV1.schema.json
build/schemas/PipelineArtifactSetV1.schema.json
build/schemas/PipelineStageReceiptV1.schema.json
build/tools/test_p12_gemini_integration.mjs

Acceptance:
node --test build/tools/test_p12_gemini_integration.mjs
node --test build/tools/test_p_media_observation_packets.mjs build/tools/test_gemini_actual_media_observer.mjs build/tools/test_gemini_actual_media_qualification.mjs
node --test build/tools/test_p_readiness.mjs build/tools/test_p_supervisor.mjs build/tools/test_p_stage_runtime.mjs build/tools/test_p_luna_routes.mjs
node --test build/tools/test_p12_p13_pipeline.mjs build/tools/test_w365_delivery_runtime.mjs build/tools/test_final_delivery_verification.mjs build/tools/test_delivery_integrity_audio_qa.mjs build/tools/test_schema_check.mjs

Implement directly, never redispatch. Exact source of decisions: plan/orders/W270/SCHEMATICS/W381.astra.md. W378/W379/W380 must be integrated first. Frozen route, all schema copies, factory, producer, modelCalls and final gate change atomically. Preserve legacy native history, existing S services/approvals, actual media coverage, distinct reviewer identities, Opus acceptance, watch-through and delivery gates. No model fallback/provider removal, fake sessions, echoed-hash-only proof or broad schema relaxation.

No code outside Files, new approval, .env edits, protected repins, live providers or qualification manufacture. TEMP/TMP/TMPDIR repo-contained .tmp/test-runtime; run named offline tests and applicable engine guards. Genuine current qualification is runtime admission, not a prerequisite for offline implementation. W382 separately owns optional P05 wiring. Return compact JSON paths/tests/hashes/blockers/actual telemetry or unavailable; director owns integration and live production.
