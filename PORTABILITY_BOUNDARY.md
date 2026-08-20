# V1 Domain Portability Boundary

The S01-S30 engine is universal; channel/domain behavior is selected from `build/intelligence/channel_profile.json` through `build/config/domain_strategies.json`, `build/config/style_profile_registry.json`, and the versioned creative-policy registries consumed by S07.

## Runtime dimensions that must not fork the universal engine

A normal project change may vary all of the following as data rather than universal-source edits:

- episode/topic/subject;
- niche/domain strategy;
- channel and audience;
- language/locale;
- format/style profile or weighted hybrid profile;
- editorial/evidence burden;
- pacing, motion and typography grammar;
- transition families/ceilings;
- authored audio-event/foley density and ducking;
- hook/open-loop/payoff/chapter/sensitive-content narrative rules; and
- presenter mode.

S07 resolves those inputs into one hash-bound `build/creative_contract.json`. The contract carries the
active style-profile inputs plus content hashes/versions for transition, audio-event,
narrative-intelligence and presenter-mode policy. A changed policy therefore invalidates stale
creative assumptions through provenance rather than silently altering downstream behavior.

Presenter mode is deliberately orthogonal to style and domain. `faceless` is the active portable
default. `ai_avatar` and `hybrid_avatar` are registered but fail closed as `ADAPTER_REQUIRED` until a
real adapter and the required project-owned avatar/provider/voice identifiers exist. Starting a new
channel must never cause the engine to invent a host or silently substitute faceless/avatar behavior.

## Active-episode compatibility names

EP002 already has durable stage-journal, gate, retry, and evidence lineage that names these historical entrypoints/artifacts:

- `prepare_grocery_episode.mjs`
- `research_grocery_evidence.mjs`
- `author_grocery_media_plan.mjs`
- `research/<EP>/grocery_queries.json`
- `research/<EP>/grocery_evidence.json`
- `research/grocery_queries.example.json`
- `build/config/grocery_evidence_sources.json`

Renaming those identifiers during the active episode would create a false control-plane change and could authorize or force broad replay. Therefore V1 retains them as **compatibility aliases only**. They no longer own universal semantics:

- intake delegates to channel-neutral `prepare_episode.mjs`;
- evidence research dispatches by the resolved domain strategy;
- media-plan authoring dispatches by the resolved domain strategy;
- the current Grocery Verdict implementation is preserved behind `grocery-label-investigation` so EP002 output semantics do not change;
- an unregistered explicit strategy fails closed;
- a channel without a specialized strategy uses the channel-neutral generic research/media-plan path.

The S06 compatibility input `research/grocery_queries.example.json` now carries only a neutral `entity` / `subject` / `query` envelope. `build/config/grocery_evidence_sources.json` is likewise only a fail-closed strategy descriptor: it contains no provider endpoints or credentials and explicitly refuses generic use. The proven USDA/openFDA configuration lives behind that boundary in `build/config/grocery_evidence_sources_impl.json`, and only `research_grocery_evidence_impl.mjs` may follow the descriptor after independently resolving `grocery-label-investigation`. This keeps the active S06 lineage stable without teaching future domains grocery-specific research semantics.

The compatibility filenames may be renamed after the active episode is closed and its durable lineage is no longer an input to recovery. That rename is cosmetic and is not required for cross-project execution.

## Generic strategy contract

The generic strategy never fabricates evidence. Its research producer writes a structured query plan with `evidenceAuthority: none` and requires the live S06 research/authoring step to bind real sources before claims can enter the script package.

The generic media planner derives its allocations from the canonical per-episode beats, the transcript's real word timing, the provider registry, the channel profile, the resolved creative contract, and typed action requirements. It does not contain Grocery Verdict, bread, product-label, or food-safety vocabulary.

## Extension rules

A genuinely new domain only earns a specialized strategy when the generic path cannot express a
measured requirement safely or efficiently. A genuinely new creative format is normally data: add a
style-profile file and registry entry, then let the creative director resolve it. A new presenter
implementation requires an explicit adapter that feeds normal asset registration/provenance/review;
it does not get a parallel delivery path.

This is the portability invariant: **new project semantics extend registries/adapters at a defined
boundary; they do not scatter channel names, provider assumptions or style constants across S01-S30.**

## Adoption-gated capabilities

Hardware-dependent or duplicate architecture remains adoption-gated unless a real failing fixture or measured canary demonstrates a production deficiency. Examples include a local VLM/vector stack, CLAP/GPU media models, a second orchestration layer, a second database, and a second semantic-QA authority. They are not missing V1 installation work.
