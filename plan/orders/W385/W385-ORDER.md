# W385 — close the qualification generation and revocation authority gap
Kind: architecture
Worker: gpt-6-astra
max_output_tokens: 2200
final_response_reserve_tokens: 800

Decision only. Do not edit code, inspect receipt contents, run tests/providers, or change gates/releases. Use only the prior W383/W384 decisions and the bounded Luna facts below.

## Decision required

Decide whether the W383/W384 release-bound qualification projection can be made sound without an existing independent qualification-generation/revocation source. If yes, specify the smallest exact implementation amendment that preserves original-evidence freshness, stale fail-closed behavior, all W287 checks, and S08 independence. If not, stop and name the exact authority/interface the director must supply before implementation. Do not invent an external/operator authority, accept unsigned state, or weaken W287.

Reconcile W383's proposed explicit revocation/generation fields with the facts below. Decide the authoritative source and mutation point for generation, what revokes a provider/contract, how omitted/unqualified/invalid W287 receipts affect a new full projection and the current adopted projection, and how disconnected channels are bounded. If any files or tests change beyond W384's list, name each exact owner path and change.

## Bounded Luna facts

- The only current qualification input is W287 per-provider live receipt files plus current provider contracts/registry and docs/query-source hashes. The unchanged validator in build/tools/lib/provider_qualification_evidence.mjs validates schema, verdict, provider/contract binding, transaction hashes, declared evidence paths, rights/technical evidence, and timestamp not in the future. It has no expiry, revocation list, generation, or valid-until interface.
- No generation/revocation authority source exists in provider_qualification_evidence.mjs, qualifyProviderRoutes, provider_probe.mjs, or the existing W287 receipt contract.
- The adoption record is constructed inline in build/tools/production_mode.mjs at the --adopt-release flow (around lines 53–88) and written atomically via imported writeJson to build/runtime/engine_release_adoption.json. Current fields are schemaVersion, engineTreeHash, sourceCommit, episode, adoptedAt. No formal API/schema accepts qualification binding or generation today.
- Canonical release evidence construction in build/tools/engine_release.mjs (around lines 488–514) and validation in build/tools/protected_validation_evidence.mjs do not yet accept qualification binding.
- build/tools/lib/engine_tree.mjs hashes only engine-owned entries and excludes paths matched by build/config/engine_tree_policy.json releaseArtifactPaths. build/tools/channel_sync.mjs separately overlays those explicit release artifacts into the channel. The current artifact pattern is build/releases/**; adding the exact projection path can keep it outside recursive tree identity while shipping it.
- W384 Astra report specifies the thirteen-file candidate scope and acceptance commands. W384 explicitly stops if authority inputs or recordAdoption extension are not established.

## Invariants

- Do not treat a missing/invalid receipt as a valid qualification or silently reuse an old exported PASS.
- Do not remove provider contracts/registry entries. Provider route ineligibility is allowed only as a fail-closed qualification outcome and must retain typed reasons.
- Export/sync/adoption must not renew original observation time. Projection maximum age remains fourteen thousand four hundred seconds.
- A new accepted release cannot roll back a previously accepted qualification identity. Equal generation with different projection bytes is invalid if a numeric generation remains part of the chosen model.
- No raw receipts/evidence paths enter a channel. No .env edits, provider/API calls, media transfer, or paid inference.

## Required response

Return compact JSON with decision, generation authority, revocation/replacement semantics, treatment of missing/invalid/omitted provider evidence, stale/offline bound, whether W384's file list is sufficient, and exact amendments to the Luna schematic with named acceptance tests. If sound behavior requires a director-owned authority not present in the facts, stop and state that requirement. No implementation.

