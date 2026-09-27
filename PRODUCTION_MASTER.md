# Production master - current enforced contract

This is the current schema-v3 production contract. Executable gates and live machine state take precedence over prose. The stage graph and evidence paths are in production/EXECUTION_MAP.json; policy values are in build/config/*.json. This file keeps cross-stage rules that those gates enforce and does not preserve historical pipeline instructions.

## Lifecycle and episode identity

- Normal episodes enter through the persistent channel supervisor: npm.cmd run autopilot -- --watch. It owns job intake, production mode, preflight, dispatch, bounded recovery, guarded assembly, result routing, QA, delivery, and non-destructive close.
- The channel job and production mode determine episode identity. Explicit episode arguments, plans, progress, and evidence must agree. The stage runner binds actions to the current stage, owner, and evidence; do not manually write cursor, journal, lease, preflight, selection, review, delivery, or completion state.
- The ten phases and thirty stages are defined only by production/EXECUTION_MAP.json. Read PRODUCTION_EXECUTION_BLUEPRINT.md for the human-readable stage matrix.

## 2026-07-16 UNIFIED MEDIA-FIRST CONTRACT

The heading retains the original contract adoption date because production/EXECUTION_MAP.json links to it. The rules below describe the current checked-out code and configuration.

- Plan primary visual coverage for the full narration before sourcing. The current media plan binds the episode, duration, allocation timing/type, narrative context, visual intent, must-show/must-avoid constraints, evidence intent where applicable, and the profile-selected search passes. S18 will not unlock storyboarding without current hash-bound, gap-free primary coverage.
- Provider preflight tests configured enabled routes. Candidate search follows build/config/provider_registry.json, build/config/provider_contracts.json, and the selected profile; query all enabled providers capable of the requested tier/type. A provider failure is diagnostic/deferred evidence, never a usable partial success.
- Review the actual media using current previews, strips, or waveforms. Metadata alone is not visual/audio review. Preserve item-specific rights and factual support. A source may support only the facts and use recorded by its evidence.
- Owned-library files require inventory and independent review. S15 review binds the current candidate/preview set, typed findings, rights, and assignment evidence. Candidate/content identity, review identity, and global assignment identity are separate.
- S16 applies only the current, final, globally valid attested assignment. Provisional selection is not final selection. S17 runs only for terminal-attested generation-eligible residuals; generated media cannot stand in for factual, named, rights-bearing, or action-required source evidence unless current policy expressly permits the treatment. Generated files require exact route provenance, registration, and independent review.

## Typed recovery and incremental reuse

- Keep semantic, resource/coverage, assignment, action-window, rights, transport/defer, and ledger/cache failures distinct. Read build/config/failure_policy.json and build/config/autonomous_recovery.json. A transient provider response is never converted into a semantic miss.
- Persist provider cooldown and exact eligibility, continue independent ready work, and resume only when current. Repeated identical failures without new evidence circuit or stop.
- S12 reuses byte-identical completed candidate work and valid resumable checkpoints; partial candidate checkpoints are not a complete current batch. S13 and S14 materialize only the current changed frontier. An engine update alone does not justify broad episode replay.
- S15 is a global bounded review/assignment boundary. Analyze assignment conflicts before buying more review. Review only the minimum exact materialized frontier. Open acquisition only for a proven current resource deficit and an explicit authorized frontier. Bounded lineage without a declared next frontier means reconcile or stop.

## Audio, storyboard, render, and delivery

- S19 and S20 consume validated episode plans, preserve exact provenance and timing, and permit policy-valid owned/silence/zero-generation paths. Event sounds must not imply an event absent from the beat-s narration or cited evidence.
- S21 converges through the configured bounded independent-review workflow and locks on a clean pass. S22 deterministically binds lock, compilation, geometry, render input, compatibility serialization, and verification. Never hand-edit build/data.mjs. S23 renders those resolved inputs; S24 checks structure, sequence, text, layout, content, and media.
- S25 assembly is guarded and supervisor-owned. S26 routes only the current hash-bound run result. S27 independently evaluates current rendered frames against bound storyboard intent and requires complete current coverage with no failing verdicts. Repairs return through the guarded path with valid unchanged work reused.
- S28 verifies the actual final MP4 and required current QA, audio, metadata, run, map, standards, thumbnail, and chapter identities. S29 finalizes from that verification. S30 preserves hash-bound JSON evidence and the delivered final video, purges episode media bytes, and never invokes a project reset.

## Portability and truthful completion

Channel, audience, language, niche, format, voice, and episode variation belong in approved channel/runtime inputs and registered adapters, especially build/config/domain_strategies.json. Unknown explicit strategies fail closed; ordinary channel variation is not a reason to edit universal gate code.

A green fixture, offline suite, capability label, filename, or old release does not prove a complete current-engine episode. build/audit/production_readiness_registry.json is the lifecycle authority. At this revision the registry records full S01-S30 production as NOT_YET_PROVEN. Report that boundary until its real-episode proof criteria are satisfied.
