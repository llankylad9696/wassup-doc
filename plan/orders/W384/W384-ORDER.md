# W384 — finalize the W383 implementation boundary
Kind: architecture
Worker: gpt-6-astra
max_output_tokens: 2600
final_response_reserve_tokens: 900

Decision refinement only. Do not edit engine files, run tests/providers, inspect raw qualification receipts, or change gates/releases. Use only W383's decision and the bounded Luna facts below; do not traverse large files.

## Decision required

Return a complete, exact Luna implementation schematic for the approved W383 provider-qualification boundary. W383's six proposed files do not include all current owners of release evidence, adoption, engine artifact allowlisting, and config governance. Decide the smallest complete file list and exact changes so the projection is release-bound and adopted atomically, while preserving all W287 validation and S08 live-preflight behavior. Include a strict Files block, exact change per file, and a named Acceptance block containing runnable node commands. Identify any stop condition if an unverified interface blocks implementation.

## W383 decision to preserve

The full existing W287 qualification validator remains the sole authority. An engine-side exporter validates original director-side receipts and evidence, then emits only a minimal projection into the explicit channel release. The projection is separately bound by canonical release evidence and the canonical adoption record. It contains no receipt bodies, evidence paths, credentials, or media. Channels verify the adopted projection, hashes, generation, revocation and original evidence age. Its maximum age is fourteen thousand four hundred seconds from original qualification observation; export or synchronization cannot renew it. P qualification and S08 channel-local live availability/coverage remain independent prerequisites. Missing, stale, mismatched, revoked, fixture-only, rollback, or unverified evidence remains fail-closed. No raw receipts enter the channel.

Authoritative full decision: plan/orders/W383/W383.astra-report.md.

## Bounded Luna fact packet

- build/tools/engine_release.mjs: createProtectedValidationEvidence assembly around lines 489–500; validates and writes canonical release record around 513–519. It must bind the qualification projection digest/policy/generation if W383 is implemented.
- build/tools/protected_validation_evidence.mjs: createProtectedValidationEvidence around 122–151; validateProtectedValidationEvidence starts around 153; verifyAnnotatedReleaseEvidence around 286–306. This is the canonical verifier used by channel_sync.mjs around 88–90 and production_mode.mjs around 62–66.
- build/tools/production_mode.mjs: --adopt-release flow around 53–88; verifies tagged evidence around 61–66 and records adoption through recordAdoption around line 70. This atomic adoption record is the publication commit point.
- build/config/engine_tree_policy.json: releaseArtifactPaths around 137–139 currently permits build/releases/**; channel_sync.mjs gathers those artifacts around 39–59, includes them in the overlay around 43–48, and commits/verifies the engine tree around 158–172. A projection at build/audit/provider_qualification_release.json needs an explicit policy allowance.
- plan/tools/ship_release.sh: release creation around 65–140, channel sync around 151–158, adoption via npm run mode -- --adopt-release around 167–180. It owns exporter invocation and packaging order.
- A new static build/config/provider_qualification_policy.json must be listed in build/tools/lib/gate_integrity.mjs's exactly-one tier list (GATE_FILES_HARDCODED begins around line 47) and build/config/rule_registry.json's configCoverage (rows around 29–310), plus a matching policy rule in rules (around 311 onward). Gate-listed policy belongs in HARDCODED. The registry is data-driven; no test_rule_registry.mjs edit is needed if entries are complete.
- build/tools/lib/provider_qualification_evidence.mjs, build/tools/provider_probe.mjs, build/tools/preflight_media_sources.mjs, and build/tools/lib/media_preflight_freshness.mjs own existing qualification/preflight behavior and must remain intact except where W383 explicitly needs a call site.
- Existing channel_sync.mjs provenance path binds the annotated release, tagged evidence bytes, source commit, and engine-tree identity; Luna reports no direct edit is compelled if canonical evidence and allowlist are correctly updated.
- Existing regression tests: build/tools/legacy/test_engine_release_train.mjs integrates the release, evidence verifier, channel sync and adoption fixture; build/tools/test_channel_projects.mjs checks channel overlay; build/tools/test_rule_registry.mjs checks all config files have exactly one gate tier and a registry rule; build/tools/test_architecture_regressions.mjs checks gate inventories and channel filtering.
- No current test binds a qualification projection digest/policy/generation into tagged release evidence, checks it through channel overlay, rejects absent/mismatched binding at production_mode, and records adopted binding. A new dedicated build/tools/test_provider_qualification_release.mjs is required; its assertions must also prove the projection path is admitted by releaseArtifactPaths and arrives in overlay.

## Named acceptance commands

Acceptance:
node --test build/tools/test_provider_qualification_release.mjs
node --test build/tools/legacy/test_engine_release_train.mjs
node --test build/tools/test_channel_projects.mjs
node --test build/tools/test_rule_registry.mjs
node --test build/tools/test_architecture_regressions.mjs

## Constraints

- Preserve every W287 schema, provider/contract, transaction-hash, declared-evidence-path, rights/technical-proof, timestamp, qualified-zero-cost, current docs/query-source-hash, and non-fixture live-PASS check.
- Do not make S08 availability evidence substitute for W287 qualification. Preserve S08 probe/cooldown/defer behavior and never remove providers.
- No .env edits, secrets, provider/API calls, inference spend, media transmission, episode-state mutation, release adoption, or gate re-pin.
- Use an exact file allowlist and named tests. Do not infer or add files beyond the complete verified ownership boundary. If release adoption cannot bind and verify the projection through these owners, stop and name the missing owner files.

## Required response

Return compact JSON with: complete Files block (one path per line), exact change for every path, runnable Acceptance node commands, design invariants, and stop condition. No implementation.

