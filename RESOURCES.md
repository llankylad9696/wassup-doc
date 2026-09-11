# RESOURCES — every API / source available to the suite (synced across all projects)

All keys live in the root `.env` (synced by `npm run sync`). Every source is FREE.
Sourcing hierarchy: PRODUCTION_MASTER §7. Every fetched asset gets a manifest + attribution
record; nothing without provenance reaches a composition (audit-enforced).

## Media sources

| Source | Tool | Auth | Serves | Niches |
|---|---|---|---|---|
| Own libraries (`assets/*`) | reuse first | — | video/img/sfx/bgm/cutouts | all (Tier 1) |
| Pexels | `npm run stock` (`--candidates`/`--apply-selections`) | `PEXELS_API_KEY` | stock video+photo | all (Tier 2) |
| Pixabay | same (co-primary, scored together) | `PIXABAY_API_KEY` | stock video+photo | all (Tier 2) |
| Logo.dev / Brandfetch | `npm run logos` | `LOGODEV_*`, `BRANDFETCH_API_KEY` | brand marks | all (Tier 3) |
| Openverse + Wikimedia Commons | `npm run openmedia` | keyless | PD/CC images+video | all (Tier 4b) |
| **Internet Archive** | `npm run archive -- "q" [--collection prelinger]` | `IA_ACCESS_KEY`/`IA_SECRET_KEY` (S3-style; reads work keyless, keys buy rate headroom) | PD newsreels, broadcasts, gov film, old radio | history, true-crime, documentary (Tier 4c) |
| **Library of Congress** | `npm run archive -- "q" --loc` | keyless | primary-source photos/film/docs | history, true-crime |
| **NASA Image & Video Library** | `npm run nasa -- "q"` | keyless | PD space/earth/weather/launches | science, nature, explainer |
| **Freesound** | `npm run history:candidates` when the current media plan routes an SFX beat to Freesound (no standalone `sfx` command) | `FREESOUND_API_KEY` (token auth) | CC0/CC-BY SFX, foley, ambience | all — grows `assets/sfx` per channel SFX character |
| Unsplash | (pending — wire into stock) | `UNSPLASH_ACCESS_KEY=PENDING` | photos | all |
| NanoBanana Pro | prompt .md flow (master §7 Tier 5) | user-generated | AI cutouts/plates | gap-fill only, after stock |
| **Klipy** | direct REST (no tool yet) | `KLIPY_API_KEY` in URL path: `api.klipy.com/api/v1/<KEY>/gifs/search?q=` | GIFs/stickers/memes/10s clips | NOT for senior channels; future meme/reaction/commentary channels. Free tier ~100 req/hr. Verified working 2026-07-12. Docs: docs.klipy.com |

### Nature/science reserve (documented, wire on demand — all free)
- **Smithsonian Open Access** — api.si.edu, needs free api.data.gov key (USER: grab one when a nature/history channel launches). 4.5M CC0 images.
- **GBIF / iNaturalist** — keyless APIs, CC-licensed species photos (nature documentaries).
- **NOAA / USGS** — PD weather, ocean, geology imagery (keyless portals).
- **Met Museum / Rijksmuseum** — keyless / free-key art APIs (art history niches).
- **TMDb** — free key, film posters/stills metadata (pop-culture niches; fair-use care needed).

## Research / intelligence sources (never for footage reuse)

| Source | Tool | Auth | Use |
|---|---|---|---|
| **yt-dlp** | `npm run study -- <url> [--video]` | keyless | Competitor study → EDIT_DNA (metadata, subs, 360p reference, measured cut cadence). Also downloads explicitly CC/PD-marked media. **YouTube content is NOT licensed for reuse in monetized videos** — research only unless CC-BY marked (then attribute). |
| **Wikimedia Enterprise** | `npm run wikidata -- "Article"` | `WIKIMEDIA_ACCESS_TOKEN` — **USER generates via `node build/tools/wm_login.mjs`** (agent never handles the password) | Structured article/fact lookups for research beats. Free tier 5,000 on-demand req/mo. Media still comes from Commons via openmedia. |
| Nexlev / vidIQ MCPs | Claude MCP tools | connected | niche research, video stats, transcripts, `watch_youtube_video_and_ask` |
| AssemblyAI | `npm run transcribe` | `ASSEMBLYAI_API_KEY` | word-level transcript (timing ground truth) |

### Considered, not wired (2026-07-13 doc sweep of "YouTube Media Automation APIs.md")
Reviewed against current channel niches (senior health/finance listicles, documentary, true
crime, German cardiovascular health) — none of these fit any active channel today, so they are
NOT wired in, only logged here as a documented deferred option:
- **FRED / Alpha Vantage / Alpaca / ROIC.AI** — market/financial data APIs; would only matter for
  a dedicated stock-market/investing-analysis channel (not the current finance-listicle format,
  which doesn't need live market data).
- **CourtListener / FBI Vault / UFOCR** — legal-docs / declassified-record APIs; could help a
  future true-crime or history channel needing primary-source court filings, but no active
  channel currently needs case-document lookups (Internet Archive + LoC already cover archival
  footage/imagery needs).
- **Voyage AI embeddings / Together AI FLUX.2 / Kling AI (AIML API)** — alternate embedding/
  image/video-gen models; NanoBanana Pro + the existing stock/archive/openmedia stack already
  covers this suite's asset needs, no unmet gap to justify adding another generative provider.

## Per-beat source routing (the storyboard MUST pick per beat, with rationale)
1. Real/branded object on screen → own cutouts → logos APIs → NanoBanana prompt.
2. Contemporary lifestyle/generic footage → Pexels+Pixabay via `--candidates` (agent-vision scored).
3. Historical/archival/period → Internet Archive → LoC → Wikimedia Commons.
4. Space/earth/weather/science → NASA → Pexels.
5. Facts/claims → Wikimedia Enterprise / research MCPs → cited on-screen.
6. SFX beat → own `assets/sfx` → Freesound (license-gated).
7. Anything unresolvable → §7c ladder with BLOCKED.md pause — never a silent substitution.

## Rejected for hardware (2026-07-13 architecture review — see MIGRATION_ROADMAP.md)
The 2026-07 architecture review (Architecture upgrade.md) proposed a local-model semantic
retrieval stack. REJECTED for this machine (MX570A, 2GB VRAM; Iris Xe iGPU) — each item is
specified as a future upgrade in **MIGRATION_ROADMAP.md** with exact integration points:
- **Qwen3-VL-Embedding-2B + Reranker-2B** — multimodal shot retrieval/reranking (needs ≥8GB VRAM class GPU)
- **FAISS + SQLite shot catalog** — dense-vector shot index (useless without the embedder)
- **PySceneDetect shot segmentation** — shot-level retrieval units (feeds the catalog)
- **SmolVLM2-2.2B** — video/shot descriptions (model card: 5.2GB GPU RAM)
- **LAION CLAP** — semantic audio search over BGM/SFX libraries
- **MediaPipe face zones** — time-indexed protected_zones.json (replaces static TH rectangle)
- **WhisperX local ASR** — word-level local transcription (AssemblyAI stays first choice)
- **9-subagent roster + MCP plugin packaging** — deferred; current director/critic split (storyboard.mjs
  lock critic block) captures the highest-value separation without the orchestration overhead.
Adopted instead (cheap variants, all live): structured semantic beats + query families,
20-50 candidate over-fetch, ffmpeg contact-strip verification, multidimensional scorecard,
compile_storyboard verifier, audit_sequence, motion grammar, render_plan gate, weighted
channel profile, critic separation, EDIT_DNA v2, yt-dlp ToS fix.
