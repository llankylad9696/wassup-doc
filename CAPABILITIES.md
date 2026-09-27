# Current capability boundary

This page summarizes implemented state. It does not grant production authorization or promote a capability to production-proven. The machine lifecycle record is build/audit/production_readiness_registry.json; the stage authority is production/EXECUTION_MAP.json.

## Implemented and tested

- A persistent supervisor and S01-S30 stage graph with job identity, leases, workflow checkpoints, typed failure handling, cursor projection, and bounded recovery.
- Hash-bound media planning, configured-provider search, owned-library review, independent candidate review, global assignment, conditional residual generation, and deterministic media census.
- Script/evidence package validation, configured creative/review routing, music/SFX planning, bounded storyboard review, deterministic render-input bridge, chapter render provenance, semantic/frame QA, and delivery verification/close.
- Registered domain strategies, style profiles, channel-owned configuration, and offline portability regressions.
- A deterministic retention:learn route reads a supplied analytics export, transcript, and storyboard and writes channel-local advisory profiles/proposals; it does not decide or apply channel policy (build/tools/retention_learn.mjs and build/config/retention_policy.json).

## Current boundary

The readiness registry records offline contracts as TESTED and a complete current-engine real S01-S30 episode as NOT_YET_PROVEN. Some individual S15 capabilities have production evidence; that does not promote the full pipeline. Do not report production-proven until the registry's complete-episode and cross-context criteria pass.

## Adoption gates

The registry marks alternate local VLM/vector/CLAP stacks and other duplicate authorities as adoption- or hardware-gated, and marks a second orchestrator/database and parallel semantic-QA authority as closed. Existing S27 semantic/frame QA is implemented; only alternate implementations are gated. Check the registry before describing any capability as active.

Provider names, model availability, rights rules, and image-generation routes come from build/config/provider_registry.json, build/config/llm_routing.json, build/config/generated_image_profile.json, and their runtime qualification evidence. A configured or catalog-listed model alone is not proof of a healthy, qualified, funded, or authorized route.
