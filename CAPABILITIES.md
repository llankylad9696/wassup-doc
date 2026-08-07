# SUITE CAPABILITIES — what this video production suite can do (for niche selection)

Purpose: hand this to an LLM (or read it yourself) when deciding which niche/channel to take
over next. Everything below is implemented, gate-enforced, and running on a consumer laptop
(split-GPU: NVIDIA MX570A rasterizes, Intel Quick Sync encodes) with free APIs only.

## Output
- Long-form YouTube video (tested up to 30 min), 1920×1080 @ 25/30fps, MP4.
- HTML/CSS/GSAP-rendered motion graphics via HyperFrames — anything a browser can draw, the
  suite can render deterministically: cards, charts, count-ups, maps, kinetic type, Ken Burns,
  chroma-keyed cutouts, animated logos, burned-in captions.
- Cloud (AWS Lambda / EC2 Spot) or local GPU rendering; chapter-parallel.
- Multi-language: EN + DE shipping today (spellcheck dictionaries per channel); any Latin-script
  language is config, not code.

## Timing engine (word-accurate, enforcement-hardened)
- AssemblyAI word-level transcription → every visual event is CUE-SNAPPED to the exact
  millisecond the host speaks its trigger phrase ("Item number 11" appears ON those words).
- Chapter boundaries, B-roll windows, SFX, and captions all derive from the same transcript;
  a piecewise time-warp corrects any non-cued draft timestamps.
- Structurally impossible to ship estimated timings: gen auto-snaps, hard-aborts on unverified
  values, and the audit re-proves every timestamp is a transcript word start (±0.05s).

## Visual grammar (per style profile)
- Full-frame branded takeovers (product image + logo + stat/store + source citation) with a
  capped hold, releasing to clean overlay-free B-roll, then talking-head — three-phase pattern.
- Card catalog per channel brand (title, hook-stat, promises, source-citation, stat count-up,
  patient-story, disclaimer, recap wall, CTA…), progress rail, corner chips, lower-thirds.
- Burned-in readable captions (clause-boundary chunked, 55+ readable).
- Style profiles encode pacing/retention/SFX/typography per format: `listicle_senior`,
  `documentary`, `true_crime`, `explainer` (extendable JSON) — auto-detected from the script.
- Competitor EDIT_DNA: give a competitor URL → yt-dlp + scene-detection measure their real cut
  cadence, hooks, structure → storyboard inherits the numbers and improves on them.
- Multi-interval source reuse: one long-form source (e.g. a 30-min archival video) can supply
  footage to multiple beats at different, non-overlapping intervals (`media.clipIn`/`clipOut`/
  `reuseRationale`, sliced+verified via `slice_source.mjs`) — opportunistic full-utilization of
  a rich source, gated against accidental duplicate-interval reuse.

## Asset engine (all free, all license-gated, all attributed)
- Stock: Pexels + Pixabay with over-fetch + AGENT-VISION relevance scoring (no keyword-blind picks).
- Archival: Internet Archive (newsreels/gov film/broadcasts), Library of Congress → history &
  true-crime ready TODAY.
- Science/nature: NASA library (keyless PD); Smithsonian/GBIF/NOAA documented for activation.
- Open media: Openverse + Wikimedia Commons; brand logos via Logo.dev/Brandfetch.
- SFX: persistent per-channel library + Freesound (CC0/CC-BY, license-gated).
- BGM: generated ambient library, sidechain-ducked under VO at final mix.
- AI images (NanoBanana Pro): branded product cutouts + illustrative plates, chroma-keyed,
  alpha-verified — gap-fill tier only.
- Research: Wikimedia Enterprise structured article data; Nexlev/vidIQ analytics MCPs.

## Quality system (no-skip architecture)
- Pipeline contract: every step (transcribe→snap→stock→gen→slice→audit→render) has a
  machine-verified postcondition; the next tool refuses to start if one fails. No bypass flags.
- No silent fallbacks: a failing tool writes BLOCKED.md and pauses for user approval.
- Staged storyboarding: draft → written critic review (rejections mandatory) → locked final
  (hash-verified at gen) — the first idea never ships unexamined.
- 20+ automated gates: pixel collisions, contrast, face-zone, coverage floors, SFX spacing +
  stinger keep-outs, takeover hold caps, placeholder leaks, spellcheck (per-language), asset
  utilization, provenance/attribution, post-render visual sampling.

## Interaction contract
- Four intentional human stops per episode: mode declaration, AI-image prompt handoff, gate
  reapproval when a HARDCODED gate file changes, and final acceptance (two separate messages).
  Classification with code citations: `build/audit/DOCTRINE_CONFLICTS.md` §B. (Corrected
  2026-08-07 — this line said two.)
- Everything else autonomous: state engine (PIPELINE_STATE.md) survives session death;
  LESSONS.md doctrine means no solved problem recurs.

## Niches viable today
Senior health/finance/prepper listicles (shipping), product/brand listicles, documentary,
true crime, history, science/nature explainers, pop-science countdowns. Meme/reaction formats
possible via Klipy once a channel needs it. Main constraint: host VO + TH footage supplied per
episode (or fully faceless via B-roll+cards only, which the engine already supports).

## 2026-07-13 additions
- **Dual-agent production**: episodes can be run by Claude Code, OpenAI Codex CLI, or both
  (mode declared per episode via `npm run mode`; cross-agent mid-episode resume through
  PIPELINE_STATE.md). In codex modes, GPT Image 2.0 generates the AI images directly (incl.
  alpha-transparent cutout-ready output and filler b-roll stills/diagrams) — same verification
  gates as every other image.
- **Semantic media direction**: structured semantic beats + query families, 20-50 candidate
  over-fetch, contact-strip action verification, multidimensional relevance scorecard (weighted
  total ≥75/100 and semantic ≥8/10, with a recorded tolerant tier at 55/5 when a beat's whole
  pool misses the strict bar), deterministic sequence auditing, motion grammar per style profile,
  weighted channel/audience profiles, EDIT_DNA v2 multi-video competitor analysis (ToS-safe:
  metadata+transcript by default).
