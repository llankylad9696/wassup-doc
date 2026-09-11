# SUITE CAPABILITIES — current production capability surface

Purpose: describe what the Wassup Doc video-production engine can truthfully do today, without
confusing an implemented contract, an offline regression, a live provider route, and a fully
production-proven S01-S30 episode. The machine-readable lifecycle inventory is
`build/audit/production_readiness_registry.json`; `production/EXECUTION_MAP.json` remains the
stage/route authority.

## Readiness vocabulary

- **IMPLEMENTED**: code/config exists.
- **WIRED**: a production route consumes it.
- **TESTED**: deterministic/offline regression evidence exists.
- **PRODUCTION_PROVEN**: real production evidence has exercised the capability successfully.
- **MEASURED**: production telemetry exists and is sufficient to compare cost/speed/reliability.
- **ADOPTION_GATED**: deliberately not activated until a failing fixture, hardware requirement, or
  measured canary justifies it.

The S01-S30 execution contract is implemented and regression-tested. A complete current-engine
S01-S30 real episode is **not yet production-proven**: EP002 is presently at the S15 terminal
quality/resourcing boundary. Do not promote downstream regression coverage into a claim that EP002
has already exercised S16-S30 in production.

## Output and assembly

- Long-form YouTube MP4, 1920×1080 at the configured frame rate.
- HTML/CSS/GSAP/HyperFrames composition for cards, charts, kinetic type, maps, captions, cutouts,
  motion graphics, and still treatments.
- Local and configured cloud rendering paths, with guarded outer-supervisor ownership.
- Chapter render identity has one canonical contract:
  `videos/<EP>/chapters/<chapterId>/render.mp4` plus sibling `render_provenance.json`; concat refuses
  legacy/unplanned flat render outputs.
- S22-S30 package routes exist and are covered by offline/structural regressions. They remain subject
  to the real current episode proving them end to end.

## Timing and audio

- AssemblyAI word-level transcription is the canonical ASR route for normal production.
- Chapter boundaries, visual cues, SFX, captions, and render timing bind to the same transcript and
  validated timing authority.
- Music/SFX/narration plans and review chains are independently validated where applicable.
- No timing estimate is accepted merely because it is syntactically valid; deterministic validators
  re-check the bound transcript/timeline evidence.

## Visual and editorial grammar

- Channel/style profiles carry audience, pacing, typography, framing, motion, and editorial choices
  outside universal engine code so a new channel/project should not require editing a gate.
- Staged storyboard workflow: deterministic scaffold/editorial authoring → independent review →
  bounded revision → lock/compile.
- Media census, selected-window handling, source reuse/spacing, action intent, still treatment, and
  render-input identity are explicit contracts rather than implicit renderer guesses.
- S27 semantic/frame QA is already implemented; only a future *local/GPU replacement* for that
  reviewer remains adoption-gated.

## Sourcing and media review

- Owned/shared reviewed library, stock, archival/open-media, documentary evidence sources, credited
  excerpts, logos, and residual generation are ordered and license/provenance gated.
- Candidate acquisition supports exact-item reuse and a non-usable partial checkpoint so a hard
  provider failure does not force already-completed byte-identical search work to be repeated.
- S15 uses typed semantic/resource/assignment/action/transport gaps, bounded review frontiers,
  content-hash identity, exact review-ledger reuse, global assignment, and sparse recovery.
- Provisional selection, final selection, and terminal unresolved state are distinct. S16 cannot
  apply provisional media merely to move the cursor.
- Generated residuals are last-resort and eligibility-gated; evidence-bearing, named factual,
  archival, and required-action gaps are not silently converted into illustrative generation.

## Model/provider execution

- Deterministic/local project code runs before model work where possible.
- For the active Build-1 build, Agent.Space Astra (`gpt-6-astra`) is the sole architecture and
  important-decision authority under the user's durable takeover delegation. The configured route
  is `https://api.agent.space/v1` with the server-side `AGENT_SPACE_API_KEY`; `/v1/models`
  discovery and response/request telemetry are retained for every route decision.
- Luna/Luna-xhigh workers execute bounded state-bound Astra work orders. Claude Opus/Sonnet,
  DeepSeek/GLM, Terra, or another discovered model may provide secondary advice only for a purpose
  Astra explicitly names; they cannot replace Astra, authorize a worker, or override a gate.
- Existing deterministic and qualified provider routes (including Gemini/Gemma multimodal review,
  Alibaba Qwen where explicitly eligible, and other configured text/media providers) remain usable
  only under their live capability and contract stamps. The historical OpenCode/Ox worker route is
  not Build-1 architecture authority.
- Provider quota/cooldown state is shared, reservations are bounded, transport failures are kept
  separate from semantic misses, and an unavailable provider must not globally idle unrelated ready
  work.
- Additional OpenAI-compatible gateways (BluesMinds, AgentRouter, OrcaRouter) have discovery and
  qualification harnesses but are **not Build-1 architecture authority**. Their live key-bound
  catalog, schema/vision behavior, pricing/balance, and adjudicated benchmark evidence must qualify
  an explicit model before any S15/S27 wiring is activated. Credential presence or account credit is
  never qualification or funding proof.
- Cost accounting distinguishes known free, known priced, and unknown/unpriced work; unknown is not
  reported as $0.

## Quality/control plane

- Persistent supervisor, stage journal, leases, canonical resume/cursor resolution, evidence hashes,
  protected gate baselines, delegated build authority, provider preflight, structural/render QA,
  delivery verification, and non-destructive S30 close are implemented.
- The hardening CI is read-only, runs committed source, dynamically discovers offline tests, has
  finite child timeouts, verifies post-test source cleanliness, and exercises Windows Node 22,
  Windows Node 24, plus repeated concurrency/recovery stress.
- Arbitrary process-wide sleep/delay is not orchestration. Provider-specific protocol backoff may
  wait that provider; independent ready work must continue.
- Build-1 work is work-conserving: independent qualification, episode, UI and preparation lanes may
  run in isolated worktrees at the same time. Integration, protected validation/re-pin and release
  acceptance retain one canonical writer so parallel work cannot corrupt shared state.
- No fake completion: a stage cannot become done merely because an agent says it is done.

## Portability

The intended universal boundary is: episode/topic/niche/channel/language/format/media variation is
runtime/profile/context data, not a reason to edit universal pipeline code. Portability regressions
cover non-EP002 fixtures and context separation, but the release is not labeled fully
`PRODUCTION_PROVEN` until the acceptance sequence in the readiness registry is completed across
multiple real episodes/contexts.

## Deliberately adoption-gated — not missing V1 work

The following are not to be installed merely because they appeared in a roadmap: local
FAISS/vector residency, local VLM/reranking, CLAP, GPU face-zone/depth stacks, a second database,
a second orchestration framework, a parallel semantic-QA authority, or other large post-V1
architecture. `AFTER_AUTONOMY_V1.md` requires a failing fixture or measured real canary before a new
architectural phase. Installing redundant infrastructure without that evidence would violate the
engine's own optimization rule rather than "finish" it.

Likewise, staged/experimental libraries are not production capability until consumed and tested.
`TOOLING_DECISIONS.md` records those decisions; the readiness registry prevents them from being
mistaken for proven runtime functionality.

## Current definition of done

The engine may be called fully production-proven only after the current protected release is
integrated on the real workstation, workstation-only architecture/preflight checks pass, live
provider qualifications required by the current episode are resolved, EP002 completes truthfully
through S30, and the configured repeatability target is subsequently demonstrated without manual
state edits, normal source edits, unbounded retries, broad unjustified replay, or false completion.
