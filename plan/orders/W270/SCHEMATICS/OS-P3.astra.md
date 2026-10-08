# OS-P3 — discovery, checked pairs and inventory recovery
max_output_tokens: 12000; reserve at least 4200 for the final plain-Markdown lane report (the dispatch header controls report format).

Files:
build/tools/p04_discovery.mjs
build/tools/p05_checks.mjs
build/tools/p06_inventory_gate.mjs
build/tools/lib/p_media_adapters.mjs
build/tools/lib/p_production_media_services.mjs
build/tools/lib/p_inventory_recovery.mjs
build/tools/lib/p_candidate_evidence.mjs
build/tools/lib/inventory_summary.mjs
build/tools/lib/media_probe.mjs
build/tools/lib/provider_clients.mjs
build/schemas/POverlayOptionSetV1.schema.json
build/tools/test_p03_p06_pipeline.mjs
build/tools/test_p06_production_recovery.mjs
build/tools/test_p04_p06_contract.mjs
build/tools/test_w365_provider_requests.mjs

Objective: genuine qualified search → complete checked-pair evidence → bounded inventory and overlay set.
Forbidden: P1 gates/runtime; P4 editorial; provider qualification/route policy, protected pins, channel roots and paid calls.
Preserve: P04 PipelineArtifactSetV1 query/candidate/motion ledgers, DataSourceLedgerV1, OwnedInventoryV1, ProviderPreflightV1; P05 candidate/check/review receipts; P06 InventorySummaryV1/CoverageMatrixV1/InventoryGateV1/PRecoveryLedgerV1. S12-S18 fan-out, occurrence, checkpoint and terminal-residual lessons.
Exact behavior: P04 uses resolvePProviderRequest for exact non-secret native options, checks adopted qualification and frozen route before dispatch, passes credentials only transiently, retains every variant/occurrence edge, bounded deadlines and typed provider errors. P05 calls materializePProviderTransfer through createProductionMediaServices; checks actual bytes and probe technical minimum, using sourceContentSha256 for bytes and pairViewSha256 for requirement-specific review. Persist one scored/measured observation and distinct reviewer receipt for every attempted pair, keyed by requirementId/candidateId/sourceContentSha256/pairViewSha256. Local rights/technical rejection stays local; transport failure defers. Unknown geometry cannot PASS.
P06 recovery maps gapId to result, retains ordered IDs, emits ledger-shaped options, checks every recovered row against same rubric/rights and candidate hashes, then recomputes coverage. Export buildPOverlayOptionSet({motionOptionLedgers,dataSourceLedger,checks,materializations,requirements}) from p06_inventory_gate.mjs. Its schema has schemaVersion=POverlayOptionSetV1, episodeId,runId, items[] with optionId,requirementId,kind,sourceRef,sourceContentSha256,pairViewSha256,rightsRef,materializationRef,checkRef; no null source for data overlay. Source and option IDs unique. P07 reads this role.
P05 and P06 Luna relevance calls supply responseJsonSchema with additionalProperties:false, required expected pair IDs, bounded arrays/strings and full coverage; validate each returned ID against the request before any checked pair is accepted. A schema-less bounded-response route blocks before inference.
Tests: "P04 exact native request preserves fan-out and transient credentials"; "P05 transfer and independent pair hashes"; "candidate-local failure does not erase other pairs"; "P06 two reordered gaps return ID-keyed results"; "P06 one-round recovery produces valid checked option"; "P06 overlay set includes data and motion source lineage"; "unknown technical geometry blocks". Resolve the baseline NASA assertion by preserving one deduplicated search plus one exact item-manifest lookup and two occurrence edges; fix provider_clients.mjs or the fixture only according to the actual request trace, with a regression for the missing behavior. Never relax the assertion to accept skipped lookup.
Stop on unqualified provider, missing rights, unlisted provider change, or need for external evidence. Never set provider PASS from fixture.
Acceptance:
node --test build/tools/test_p03_p06_pipeline.mjs
node --test build/tools/test_p06_production_recovery.mjs
node --test build/tools/test_p04_p06_contract.mjs
node --test build/tools/test_w365_provider_requests.mjs
