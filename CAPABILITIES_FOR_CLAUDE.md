# Grocery Verdict capability delta for Claude/Codex

This file is a channel/editorial delta, not the universal capability registry. Read `CAPABILITIES.md` and `build/audit/production_readiness_registry.json` first for what the engine can truthfully do and at what lifecycle state. `production/EXECUTION_MAP.json` remains the stage/route authority.

## Channel input and editorial ownership

Grocery Verdict uses a final user-supplied narration MP3 plus a final placeholder-free script. The current channel narration profile does not make generated narration part of normal production.

Claude's permanent editorial ownership remains:

1. final script/evidence wording against `SCRIPT_RESEARCH_CONTRACT.md`;
2. YouTube metadata when that artifact is required.

Codex and Claude otherwise operate the same engine, state, gates, manifests and review contracts.

## Build-1 authority and delegated execution

For the active Build-1 completion build, Agent.Space Astra (`gpt-6-astra`) is the sole architecture
and important-decision authority under the user's durable takeover delegation. Its route is
`https://api.agent.space/v1` with the server-side `AGENT_SPACE_API_KEY`; model discovery at
`/v1/models` and current response/request telemetry are required for route decisions. Each
non-deterministic Astra order binds its exact repository/input hashes, delegation ID, and expiry.

Claude Opus/Sonnet and other discovered models can provide secondary advice only for a bounded
purpose named by Astra. Luna/Luna-xhigh remain execution-only and may act only on a current
state-bound Astra work order. Native/local Sol, legacy Sol orders, and unqualified gateway output
cannot authorize a repair, provider fallback, or gate change. Safe independent preparation may run
in isolated worktrees; the persistent supervisor remains the single canonical writer for integration,
protected validation and release.

Unsupported health, legal, regulatory, recall, lawsuit, testing, ingredient, package, or product claims may not enter narration merely because a model finds them plausible.

## S06 evidence strategy

The universal engine resolves domain behavior through `build/config/domain_strategies.json`.

For this channel the active compatibility strategy is `grocery-label-investigation`:

- the historical package/file names containing `grocery` are compatibility identifiers retained for current EP002 lineage;
- `build/config/grocery_evidence_sources.json` is only the fail-closed strategy descriptor;
- the specialized USDA/openFDA implementation configuration is isolated behind `build/config/grocery_evidence_sources_impl.json` and may be consumed only after the Grocery strategy is explicitly resolved;
- USDA FoodData Central can support exact branded-food identity/ingredient/nutrient context but is not a safety verdict on its own;
- openFDA Food Enforcement can support current recall/enforcement records, with wording/status verified before narration;
- disabled/unqualified sources are not counted as completed evidence.

A different channel/domain must use its own registered strategy or the channel-neutral generic route. Do not copy Grocery-specific evidence semantics into universal code.

## Media doctrine for Grocery Verdict

This channel is evidence-led, not generic-b-roll-led.

- Exact product/package/label/regulatory claims require truthful supporting media/evidence.
- Generic food/grocery footage may provide context but cannot prove a product-specific claim.
- Real media and the reviewed shared library precede residual generation.
- Actual media must be inspected through current previews/strips/waveforms; metadata similarity is not visual evidence.
- Product/action/rights/semantic failures stay explicitly typed through S15 recovery.
- A provisional S15 pick is never applicable as final.
- Generated media is residual-only after explicit terminal eligibility and the S17 generation -> registration -> independent-review chain.
- Current automatic S17 generated-still routing follows the execution map/package configuration (currently the Pollinations residual route); AI33 or a connected image tool is not an implicit alternate fallback.
- Generated media may illustrate non-evidentiary context or an explicitly allowed reconstruction. It must not counterfeit a real package, label, recall notice, certification, lawsuit document, laboratory result, or other factual source artifact.
- Required AI reconstruction disclosure remains enforced where the current policy requires it.

Credited third-party excerpts, when used, remain governed by `build/config/credited_excerpt_policy.json`; they require source/rights evidence and the registered excerpt lane. The engine does not turn arbitrary YouTube downloads into evidence.

## Still treatment and visual grammar

Every sourced/generated still receives a locked treatment under the active image-treatment/style profile. The renderer may execute that treatment but may not substitute a different creative strategy because one is easier to render.

For Grocery Verdict, exact product/package/evidence details, aisle/context media, source documents, restrained diagrams, comparison/rank cards, receipts and short branded takeovers are valid visual functions when they truthfully match the beat. The channel-specific `BRIEF.md`, `frame.md`, `production/FORMAT_DNA.json`, brand/style profiles and current validated storyboard intelligence own the exact creative envelope.

Do not turn channel measurements or competitor observations into universal engine constants. The post-V1 adaptive creative-director work remains measurement-gated in `AFTER_AUTONOMY_V1.md`.

## Music and SFX

S19/S20 are owned by the current execution map:

- music uses a validated episode plan, candidate generation/materialization only when the plan requires it, independent review, and apply;
- owned/silence-only plans must not open paid generation merely because a provider exists;
- SFX stays sparse and intentional; generated cues are last-resort/plan-driven and independently reviewed;
- zero generated cues is a valid normal path.

Do not hardcode a provider as mandatory if the current plan and provider policy select a cheaper owned/silence route.

## Storyboard and composition

The current sequence is S18 census -> S19 music -> S20 SFX -> S21 storyboard convergence -> S22 deterministic bridge -> S23 composition -> S24 structural audit.

S21 does **not** require three revisions for their own sake. The current machine contract is:

- one authored revision and independent review minimum;
- lock after the first clean independent review;
- if a review fails, make a finding-resolving changed revision and re-review;
- maximum three reviewed revisions.

S22 deterministically owns storyboard lock/compile/media geometry/render input/compatibility `build/data.mjs` serialization/verification. Missing creative decisions fail closed upstream; the bridge must not invent them and agents must not hand-edit `build/data.mjs`.

S23/renderer code executes the resolved creative contract. It is a bug for the renderer to invent media choice, evidence meaning, editorial copy, scene strategy, or treatment rules that belong upstream.

## Semantic QA, assembly and delivery

Normal guarded assembly is supervisor-owned at S25; it is not a routine user handoff.

S26 deterministically routes the current run summary. S27 independently reviews current rendered frames against the bound storyboard intent, then verifies complete current coverage. Failures are fixed at the actual producer/source and return through guarded assembly with valid unchanged work reused.

S28-S30 verify the real current final MP4 and QA/metadata/run identities, finalize delivery, and close the project non-destructively.

Optional destructive final-acceptance/reset maintenance remains user-only and separate from normal S28-S30 completion. Do not tell the user that two destructive-reset messages are required before a normal delivery can be considered complete.

## Failure handling and continuity

Use `CONTINUE_HERE.md` and `PRODUCTION_EXECUTION_BLUEPRINT.md` for the current startup/recovery contract.

- durable files, hashes, journal/cursor/checkpoints are cross-agent memory;
- never infer stage completion from chat;
- do not duplicate a fresh owner;
- restart from the smallest current matching checkpoint;
- provider cooldown blocks only dependent work;
- consumed bounded S15 recovery may not fall through to ordinary widening;
- never hand-edit runtime evidence or weaken gates to manufacture progress.

## Provider/model truthfulness

Use `CAPABILITIES.md`, the provider registries/policies, and live qualification state rather than old provider prose in this file.

BluesMinds, AgentRouter and OrcaRouter have qualification infrastructure but are not Build-1
architecture authority. They remain unqualified for authoritative production review until an
explicit model passes the live declared benchmark with provider/model/project-key telemetry and
schema/vision evidence. Credential presence, catalog presence or account credit is not reviewer
authority. A provider cooldown defers only its dependent work; independent deterministic and
already-authorized Luna work continues.

Likewise, a staged/installed package is not a production capability until it is wired, tested and—where claimed—production-proven.

## Readiness boundary

A green fixture or CI suite does not prove a full real episode. The complete engine may be called production-proven only when `build/audit/production_readiness_registry.json`'s real-episode/repeatability criteria have been satisfied.
