# Wassup Doc cross-agent handoff

## Current status

Project setup, audit, and debug hardening is complete in the working tree. No documentary episode,
production mode, narration voice, script, storyboard, render, or final is claimed. Production is
paused until the user begins the first documentary episode.

## Verified architecture

- Schema-v3 context-first media planning and census across owned media and every relevant active
  provider, with immutable candidate batches, separate independent review, transactional apply,
  provenance/rights records, and generated media only after a documented terminal miss.
- 19 provider contracts and 17 executable adapters. Wikimedia, Library of Congress, Europeana,
  Smithsonian, Internet Archive, DPLA, Openverse, NASA, Pexels, Pixabay, Unsplash, Freesound,
  Logo.dev, Brandfetch, Klipy, and AI33 routes are installed as applicable.
- NARA and Trove contracts, clients, credentials fields, query routing, response validation, and
  live probes are already installed. They remain explicitly disabled/pending until their issued
  keys arrive, so they neither fail today's active-provider audit nor masquerade as completed searches.
- Fixed-channel AI33 ElevenLabs v3 narration, independently reviewed adaptive Suno score and SFX,
  and GPT Image 2 high-quality 4K reconstructions through Codex in-house or AI33 routes.
- Persistent composition-rendered `Recreated with AI` disclosure plus independent generated-media
  review, historical plausibility checks, and still-treatment policy.
- Three materially distinct storyboard revisions with exact-revision independent critic reviews,
  continuous scene coverage, no looping, callback-limited reuse, adaptive pacing, visual mix,
  documentary structure, hero moments, and designed-scene floors/ceilings.
- Contiguous 3840x2160 HyperFrames chapter manifest, hash-bound audit, strict chapter checks,
  content-addressed rendering, one real rendered frame per scene, separately identified
  `independent-semantic-critic` verdicts, and guarded stream-compatible concat.
- Rendering and final assembly are available only through `npm run run:episode -- DOCxxx`; the
  render and concat producers require a live parent stage whose command is `run_documentary.mjs`.
- Two-phase final acceptance and token-bound no-archive reset preserve only the accepted final MP4.
- Capability-bound atomic stage journal and shared `PIPELINE_STATE.md` make Claude/Codex handoffs exact.

## Verification evidence

- `npm run test:providers` — PASS: 19 contracts, 17 executable adapters.
- `npm run lint:architecture` — PASS: 54 required artifacts, 11 routed skills, 2 GPT Image 2 routes.
- `npm run test:architecture` — PASS including immutable evidence, storyboard lock, no-loop,
  chapter continuity, render fingerprint invalidation, and live orchestrator handoff failures.

## First-episode boundary

1. User selects and locks the permanent channel narration voice.
2. User declares the first `DOCxxx` mode; gate files are pinned at that point.
3. Run full live preflight, then Claude creates the sourced script package and metadata.
4. Either Claude or Codex continues from the exact staged media/storyboard contracts.
5. After chapter authoring, the user runs `npm run run:episode -- DOCxxx`; follow
   `build/RUN_SUMMARY.md` through the semantic-review pause and fresh final.

Do not request NARA or Trove again until the user says an issued key has arrived. Never paste or
echo credential values into docs, logs, manifests, prompts, or chat.
