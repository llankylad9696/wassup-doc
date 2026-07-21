# CLAUDE: READ THIS - Grocery Verdict production capabilities

This is the authoritative capability map Claude reads before research, script writing, metadata, or storyboard work. It describes what is actually wired in this repo, not a generic documentary template — see `BRIEF.md` for the channel's editorial contract and `production/FORMAT_DNA.json` / `production/BRAND_SYSTEM.md` for the operating spec.

## Editorial ownership

Claude always owns the final script (against `SCRIPT_RESEARCH_CONTRACT.md`) and YouTube metadata. Codex and Claude share all other production duties through the same files and gates. Unsupported health, legal, regulatory, recall, lawsuit, testing, and ingredient claims cannot enter narration — see the evidence-research capability below before writing any such claim.

## Narration is user-supplied, not generated

Per `BRIEF.md`'s required input and `build/config/narration_profile.json` (`"source": "user-supplied MP3"`), the authoritative voice track for each episode is a final narration MP3 the user provides, paired with a final script in Markdown/plain text. There is no AI33/ElevenLabs narration-generation route for this channel. AI33 is used for **music, generated images, and SFX only** — never to synthesize the voice track. Do not propose or invoke a narration-generation stage.

## Fact-checking and evidence before narration

`build/tools/research_grocery_evidence.mjs` (config: `build/config/grocery_evidence_sources.json`) queries:

- **USDA FoodData Central** — exact branded-food identity, ingredient/nutrient context (not a safety verdict on its own).
- **openFDA Food Enforcement** — recall enforcement records; verify status/wording against the current FDA record before narration repeats it.
- **FSIS Recall API** — documented but disabled pending a live response fixture; do not treat it as available.

Any claim about a recall, ingredient hazard, or regulatory action must trace to one of these (or an equivalent primary source) before it can appear in narration, per the unsupported-claims rule in `BRIEF.md` and this project's `CLAUDE.md`.

## Media sourcing (schema-v3 media-first contract)

The system searches real media before generation, across every enabled provider in `build/config/provider_registry.json`, in the required order documented at the top of `PRODUCTION_MASTER.md` and enforced by `pipeline.contract.mjs`: `media:preflight` → `media:plan` → `media:library` (+ separate `media:library-review`) → provider candidates → previews/strips/waveforms → `history:review` → apply → `media:census` → ≥3 storyboard revisions with separate reviews → lock/compile/`gen`/`audit`. Never use a first result, skip an enabled capable provider, or descend a tier without a documented, attested miss.

Providers actually enabled for this channel's product/context sourcing:

- **Pexels, Pixabay, Unsplash** (stock-api tier) — contemporary grocery-aisle/context, manufacturing/agriculture footage. Generic filler is capped near 3% per the reference-video forensics contract; see the standing media-sourcing default in this project's `CLAUDE.md` (treated-still-first for b-roll gaps).
- **Logo.dev, Brandfetch** (logo-api tier) — exact-domain brand/logo assets for real product/grocery-chain branding.
- **Klipy** — GIF/sticker sourcing where editorially justified.
- **Openverse, NASA Images, Freesound** (open-media-api tier) — openly licensed stills/audio, ambience/foley/impacts with license records.
- **Wikimedia Commons, Library of Congress, Europeana, Smithsonian, NARA** (historical-api tier) — still configured/required in the shared provider registry but rarely relevant to a contemporary grocery-verdict beat; use only when a beat genuinely calls for a historical/document source, not by default.
- **DPLA, Trove, Internet Archive** — currently disabled (connectivity/outage or pending key); excluded from live audits, never recorded as a completed search.

Every candidate enters a common review sheet: a multidimensional scorecard, a substantive reason, comparative rejections, visible-content verification (open the real preview/strip/waveform, not metadata alone), source/license/attribution, and for video an observed action interval plus camera-motion status. The concrete cross-agent procedure is `STORYBOARD_WORKFLOW.md`.

## A short third-party demo/news clip (credited-excerpt lane)

Governed by `build/config/credited_excerpt_policy.json`: max 6s per clip, max 12s total per source per episode, max 2% of episode runtime, muted by default unless rights basis allows audio. Requires full provenance (`sourceUrl`, `sourceVideoId`, rights basis, rights evidence) and a permanent top-corner `Source: @Channel` credit for the entire excerpt. The pipeline does not download YouTube audiovisual content automatically — this lane is metadata-driven and registered through `media:excerpt-register` → `media:excerpt-verify`, never an ad hoc download.

## Generated media - last-resort or intentional designed media

Per `build/config/generated_image_profile.json`: GPT Image 2 at high quality, 16:9, 1920x1080 minimum (1600px minimum long edge). Two routes — `codex-in-house` (Codex only) and `ai33-api` (Claude or Codex, via the AI33 client, `/v1i/task/generate-image`). The agent owning storyboard/media fulfillment writes the prompt and records the route. This is the proven-last-rung fallback in the schema-v3 media-first contract — real sourcing rungs must be exhausted first (see this project's `CLAUDE.md` media-sourcing default).

Generated images are for **photoreal non-evidentiary grocery context or clearly designed explanatory illustration** — never a real brand package, nutrition label, ingredient panel, certification mark, recall notice, lawsuit document, or laboratory result. Prompts request candid documentary realism (plausible lens/exposure/depth of field, natural asymmetry, physically coherent hands/faces/objects, lived-in wear) and reject glossy concept art, plastic skin, perfect symmetry, garbled text, and anachronisms. Before generation, the prompt packet must record at least two real retrieval misses with evidence files (`media:generated-register` → separate `media:generated-review`, never self-approved by the generator).

Every generated reconstruction is marked `sourceType: ai-reconstruction`. HyperFrames adds a persistent, readable `Recreated with AI` label in the bottom-right safe area (18-24px at 1080p, contrast ≥4.5:1) for the entire beat; the model is never trusted to draw this text. Semantic-frame QA verifies the label before render completion.

Motion treatment for every sourced or generated still is locked via `build/config/image_treatment_policy.json` at storyboard lock — push, blur, parallax, document push, or a designed card — and cannot be silently substituted during generation. No still may remain completely static for more than 3 seconds (`documentary_profile.json`'s `shotRules.stillStaticMaxSec`).

## Music and sound

AI33 Suno is the first-class score route (`build/config/music_scoring_policy.json`: `sunoIsFallbackOnly: false`) — instrumental only, 2-4 generated candidates per cue, minimum review score 8, no automatic winner selection. Flow: `music` (candidates) → `music:validate` → `music:review` (independent) → `music:apply`; candidate, critic, and apply run IDs must all differ. Intentional silence is planned as a real cue, not an unexplained gap. The owned library remains available as an alternate cue mode alongside Suno.

Generated SFX is last-resort after owned/Freesound misses and requires `sfx:review` audition evidence before use. Sound design supports the story with restrained room tone, transitions, and tonal impacts — it does not blanket every cut with generic whooshes.

## Motion graphics and broadcast design

Grocery Verdict is not a b-roll slideshow. `build/config/documentary_profile.json` (id `grocery-verdict-consumer-expose` — filename is shared-schema, content is channel-specific) sets real per-5-minute floors/ceilings: ranked-item cards (1-4), label/evidence details (3-10), branded full-screen takeovers (1-3), comparison cards (1-4), motion-graphic explainers (0-3), pattern interrupts (3-8), collage builds (0-1). It also fixes cold-open/authority/first-item timing, re-hook fractions (0.4, 0.75), shot-hold ranges, and the fallback ladders for named-product, ingredient/process, recall/lawsuit, and safer-alternative claims.

`production/BRAND_SYSTEM.md`'s competitor-derived contract (from TwelveLabs Pegasus analysis of 5 reference channels) is a **ceiling, not a floor**: universal stroked captions, one item-takeover style (2-5s, fade or fade+zoom), exactly 4 transition-accent idioms fired at a fixed, capped frequency (never a default cut idiom), flat 2D motion graphics only, and a 1.8-4.2s median body cut length (cold opens down to 1.2s, static holds capped ~8.7s). `audit_layout.mjs` enforces the takeover duration floor/ceiling and a 192/108px safe-margin check against this contract.

HyperFrames `general-video`/`build/gen.mjs` owns the chapter-composition system (`buildChapter(ch)` per `build/data.mjs`'s `CHAPTERS` array). Scenes are deterministic and seek-safe (no `Math.random`/`Date.now`/`performance.now` in tweens, animatable-property allowlist, one paused `gsap.timeline()`). Visual pacing follows narration, argument, and evidence — not arbitrary timer-based effects.

## Storyboard loop

For every beat: choose the best visual function, search the relevant provider suite, audit candidates, reject unsuitable material, apply the best verified selection, and run sequence/coverage audits. If the first-choice media type fails after a real search, descend the declared fallback ladder (`documentary_profile.json`'s `fallbackLadders`) and repeat. The storyboard cannot lock while a required beat is empty, generic, unlicensed, unverifiable, duplicated, wrongly paced, or represented by metadata without a real asset.

The concrete cross-agent procedure is `STORYBOARD_WORKFLOW.md`. A hashed media census (`media:census`) is mandatory before the first draft. Lock requires three distinct scene-graph hashes and three exact-revision reviews; changing only prose or IDs is refused. `validate_storyboard.mjs` proves full-frame timeline coverage, usable source intervals, no loops, callback-only reuse, adaptive cut pacing, visual mix, structure, and the runtime-scaled designed-moment floors/ceilings above.

## Failure handling and cross-agent continuity

`media:preflight` proves configured providers are reachable before sourcing. Tools write machine-readable manifests and concise failure classifications. `PIPELINE_STATE.md`, `build/STAGE_STATUS.md`, review records, `LESSONS.md`/`SUITE_LESSONS.md`, and the final run summary are the complete Claude/Codex handoff — never rely on private chat context for a production decision. When a new failure occurs, diagnose the source artifact, implement the real fix, add a regression check, and record the lesson so the same class is caught before future renders.

## Final production chain

`build/gen.mjs` renders contiguous 1920x1080 HyperFrames chapter compositions from the locked scene graph in `build/data.mjs`. The user-owned `npm.cmd run run:episode -- EPxxx` command (`build/tools/run_episode.mjs`) performs structural audit (`npm run audit` → `audit_all.mjs`), strict HyperFrames checks, content-addressed chapter rendering (`npm run gen`), and one-frame-per-beat semantic extraction. Claude or Codex then views every frame in a separately identified `independent-semantic-critic` run and records `reviewerAgent`, `reviewerRunId`, exact frame hashes, a substantive observed-content note, and `aiDisclosureVisible: true` wherever required. Rerunning the command reuses only unchanged evidence, verifies all verdicts, and performs guarded stream-compatible concat. Every upstream edit invalidates dependent evidence automatically. Read `build/RUN_SUMMARY.md` at `SEMANTIC QA — REVIEW REQUIRED`; do not claim completion before the rerun verifies those verdicts and produces a fresh hash-bound final. Final acceptance is always two separate user messages — never infer or combine them.

## Mandatory skill invocation

The workflow does not rely on memory. `build/config/skill_routing.json` binds each production stage to installed skills: architecture → `premium-video-production`/`hyperframes`/`general-video`; research → `premium-video-production`/`hyperframes-creative`; script → `hyperframes-creative:story-spine`/`hyperframes-creative:narration`; media-plan → `media-use`/`general-video`; storyboard → `hyperframes-creative:house-style`/`video-composition`/`beat-direction`/`story-spine` + `media-use`; composition → `hyperframes-core`/`hyperframes-animation`/`hyperframes-keyframes`; motion-graphics → `motion-graphics`/`animate-text`/`hyperframes-animation`; render-review → `hyperframes-cli`/`premium-video-production`; generated-image → `media-use` (plus the conditional `imagegen` skill for the codex-in-house route); audio → `media-use`/`premium-video-production`. Every stage artifact records what was invoked, and missing evidence blocks validation.
