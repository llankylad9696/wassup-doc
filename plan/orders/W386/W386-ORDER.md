# W386 — finalize W287 snapshot authority and replacement semantics
Kind: architecture
Worker: gpt-6-astra
max_output_tokens: 2400
final_response_reserve_tokens: 850

Decision refinement only. Do not edit code, inspect raw receipt contents, run tests/providers, or change gates/releases. Use only the bounded facts and the user's recorded authority choice.

## Director authority choice

Exact approval quote (2026-10-05): "W287 snapshot; 4-hour offline bound (Recommended)"

The user accepted the offered source and bound: the complete director-owned W287 receipts/contracts/registry/docs snapshot is authoritative; each adopted release replaces the previously adopted qualification snapshot; missing or invalid provider routes stay ineligible; a disconnected channel must fail closed after four hours from the original observation. Do not ask for a different source or add an external service.

## Decision required

Resolve W385's stop using that authorized source. Specify the smallest exact implementation amendment to W383/W384 that creates a monotonic, anti-rollback generation at the trusted release/adoption boundary and makes every accepted snapshot a full replacement. The source authority is the user-designated director-owned W287 snapshot; annotated release evidence authenticates the exact projection bytes, while canonical adoption is the mutation point. No independent revocation service, signing key, or source of generation is authorized or required unless the supplied facts prove this cannot be sound.

Define:
- how the candidate generation is derived and checked against the current adoption record, including stale parallel releases, replay, rollback and equal-generation/different-digest cases;
- how the full provider/contract inventory accounts for qualified, absent, invalid, stale and unqualified W287 evidence without removing providers or retaining an older PASS;
- how a new adopted full snapshot immediately replaces route qualification in connected channels and how disconnected channels are bounded by the user's four-hour limit;
- exact field ownership across export, protected release evidence, atomic adoption, and the channel reader;
- whether W384's thirteen files are sufficient or exact added files/tests are necessary.

If this cannot be soundly derived from the user-authorized source and existing canonical release/adoption owners, stop and state the precise remaining impossibility; do not invent another authority.

## Bounded facts to preserve

- The full W287 validator and evidence contract remain unchanged. They check schema, verdict, provider/contract binding, transaction hashes, declared evidence paths, rights/technical evidence, timestamp not in the future, qualified zero-cost contract, and current docs/query-source hashes. They expose no generation or revocation interface.
- The current source of qualification is the complete director-side W287 per-provider live receipt set plus current registry, contracts and docs/query-source hashes. Raw receipts/evidence stay outside adopted channels.
- build/tools/production_mode.mjs constructs build/runtime/engine_release_adoption.json inline and writes atomically; current record fields are schemaVersion, engineTreeHash, sourceCommit, episode, adoptedAt. It has no qualification fields yet.
- build/tools/engine_release.mjs constructs protected evidence; build/tools/protected_validation_evidence.mjs validates tagged release evidence. Their existing signatures have no qualification-binding fields.
- build/tools/lib/engine_tree.mjs excludes releaseArtifactPaths from recursive engine identity; build/tools/channel_sync.mjs separately overlays files explicitly allowed by build/config/engine_tree_policy.json.
- W384's complete file/change list and five acceptance commands are in plan/orders/W384/W384.astra-report.md. Its twelve implementation owners plus release fixture owner are the only known files; expand only when an exact owner is proven necessary.

## Invariants

- User-approved offline bound is exactly four hours from original W287 observation. Export, sync and adoption never renew it.
- No invalid/missing/omitted receipt can retain or renew a previously adopted PASS. Every accepted snapshot is complete and replaces the previous snapshot.
- No raw receipt bodies, evidence paths, credentials or media enter the projection/channel.
- P qualification remains independent from S08 availability/coverage; all existing providers/contracts remain present; qualification failures stay typed and fail closed.
- No .env edits, provider/API calls, inference spend, media transfer, gate changes or release adoption.

## Required response

Return compact JSON with decision and exact revised implementation schematic: one Files block, exact changes for every file, named runnable Acceptance commands, generation source/mutation rules, full-replacement/revocation semantics, and any stop condition. No implementation.

