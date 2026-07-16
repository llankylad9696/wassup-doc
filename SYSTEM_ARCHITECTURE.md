# SYSTEM ARCHITECTURE — HyperFrames YouTube Production Suite

## Current media-resolution invariant (2026-07-16)

Every sourced allocation resolves through the unskipped hierarchy: owned library, historical
APIs, open-media APIs, stock APIs, then generated-last. Each API rung executes three ordered,
machine-validated passes across every enabled capable provider: literal subject, visible action,
and truthful contextual substitute. Each pass has at least two concrete queries; placeholder
families and generic item IDs are refused. A miss cannot unlock the next rung unless the complete
provider/pass matrix succeeded and an independent review attests that no relevant literal,
action, or contextual substitute remains.

Documentary projects select `documentary-evidence-first`. Their plans add named-entity,
date/era, location, primary-source-artifact, and archival-audiovisual passes and bind every beat
to an exact fact and story function. Archival/government/library/museum providers are reviewed
before open media and stock. Every accepted evidence asset retains title, creator, date, record
URL, rights proof, and the fact it supports; stock may connect scenes but cannot masquerade as
primary evidence. AI reconstruction is last and visibly disclosed.

Codex-connected image generation uses the user's integrated Codex/GPT access and does not require
a separate OpenAI API key. Claude's generated-image route is AI33 only; direct/bare OpenAI API
generation is refused. Native 4K is optional. Generated stills must meet the 1600x900 landscape
or 900x1600 portrait visibility floor and independently pass clear-subject, artifact-free,
text-readable, and 1080p-usability checks before census.

Cross-agent continuity is machine-maintained: every wrapped production stage records actor,
command, START, 15-second heartbeat, PASS/FAIL/INTERRUPTED, evidence hashes, and exact next action
in `build/stage_journal.json` and `build/STAGE_STATUS.md`. Claude and Codex read those immediately
after `PIPELINE_STATE.md` and resume the same idempotent stage without duplicating a fresh run.

This document is a from-scratch replication spec for the autonomous video-production pipeline
running in this project (canonical: **TQP hyper — The Quiet Pantry**) and its two synced sibling
channels (**Webber hyper**, **Herzchild hyper**). It captures the system exactly as it stands
today (2026-07-13). Read it start to finish before touching any code; it is written so that
someone with no prior context, plus their own free-tier API keys, could rebuild the entire
pipeline — every tool, every gate, every schema, every doctrine — from this file alone.

No secret values are included anywhere in this document — only the names of environment
variables and what each is for.

> CURRENT ARCHITECTURE OVERRIDE (2026-07-16): the authoritative executable sourcing and
> storyboarding architecture is the `2026-07-16 UNIFIED MEDIA-FIRST CONTRACT` at the top of
> `PRODUCTION_MASTER.md`. Older diagrams/tables below that name separate stock/openmedia/archive
> downloaders, Pexels/Pixabay without Unsplash, pending Unsplash, or first-result/fallback
> behavior are retained only as migration history and are not valid production instructions.
> All production routes now converge on `fetch_history_media.mjs`, schema-v3
> `build/media_plan.json`, independent machine-stage review attestations, schema-v3 media census,
> three distinct storyboard revision/review cycles, ordered `LOCKED_MEDIA_PATHS`, and a no-loop
> render contract. Provider capabilities and required credentials are single-sourced from
> `build/config/provider_registry.json` and `build/config/provider_contracts.json`; documentation
> never overrides those executable files.

---

## Table of contents

1. Overview
2. Prerequisites / environment setup
3. Directory / project structure
4. The full pipeline, step by step
5. The staged storyboard system in full detail
6. The asset-sourcing ladder
7. The audit/gate system in full
8. The enforcement doctrines
9. Multi-project sync architecture
10. Rendering & delivery
11. Style profiles & niche adaptation
12. Known environment quirks
13. Appendix: full npm script reference

---

## 1. Overview

This suite is a **deterministic, code-enforced, autonomous YouTube video-production pipeline**.
Given a script and a talking-head (TH) recording, it produces a finished, chapter-based MP4 —
storyboarded, asset-sourced, captioned, audited, rendered, mixed, and packaged for YouTube —
with exactly two points where it stops to ask a human for anything.

**What it produces (this project):** English-language pantry/food-storage/preparedness listicle
videos for "The Quiet Pantry," audience 50+, faceless (no on-camera host persona named on
screen — voice-over driven). The sibling projects run the *same* architecture with different
skins: **Webber hyper** and **Herzchild hyper** (German-language cardiovascular-health channel
with an on-screen persona, "Dr. Reinhardt"). The architecture itself is **channel-agnostic** —
niche, palette, typography, host framing, and disclaimer requirements are all channel deltas
layered on top of one shared engine.

**Core technology: HyperFrames.** HyperFrames is an npm-installed CLI/toolkit
(`hyperframes`, pinned in `package.json`) that renders arbitrary HTML+CSS+GSAP compositions to
MP4/PNG-sequence deterministically via a headless-Chrome-driven, **seek-based, paused-timeline**
render model — every frame is produced by seeking a single paused GSAP timeline to an exact
time and screenshotting, not by playing media in real time. This is what makes the whole system
reproducible: the same composition seeked to the same timestamp always produces the same frame.
A **composition** is a single `index.html` file (plus its own `assets/`, `fonts/`, `vendor/`
folders, usually junctioned/symlinked from the project root) that HyperFrames can render,
snapshot, lint, or preview.

**Architecture pattern used here: chapter-embedded video.** Instead of one giant composition for
a 20–30 minute episode, the TH recording is sliced into several 90–200s chapters; each chapter is
its **own standalone HyperFrames composition** that embeds that chapter's video+audio slice PLUS
all its overlay cards, b-roll, and SFX as native framework-timed elements. Chapters render
independently (parallelizable, resumable) and are concatenated with `ffmpeg -f concat -c copy` at
the end. This sidesteps an entire class of alpha-channel/webm bugs and lets a killed render
resume at exactly the next unfinished chapter.

**Philosophy — read this before writing any tool:**
- **Deterministic over generative.** Timing comes from cue-matching against a real
  word-level transcript, never estimation. Layout is absolute-pixel CSS, never a layout engine
  guessing. There is no ML/vision-embedding dependency anywhere in the core pipeline (asset
  *relevance scoring* uses the agent's own vision — i.e., Claude reading a thumbnail — not a
  trained embedding model; theme detection for b-roll fallback uses a small hand-built keyword
  lexicon, not an ML classifier). This is a deliberate, repeated design choice.
- **Simple over clever.** Every gate is a plain Node script reading files with regex/JSON parsing
  and shelling out to `ffmpeg`/`ffprobe`. No database, no queue, no build system beyond `npm`.
- **Local-first.** Everything runs on a single Windows laptop with a consumer GPU. Cloud
  rendering (AWS EC2 Spot) is an *optional* acceleration path, not a requirement.
- **Warning-to-hard-gate, presence-is-not-correctness, no-silent-fallback, defense-in-depth.**
  These four doctrines (§8) are why the gate list below is so long and so specific — nearly every
  gate exists because a *real* defect shipped once, was root-caused, and got a permanent,
  code-enforced check added so it structurally cannot happen again. Section 5 and 7 tie every
  major gate back to the real production bug that caused it.
- **Two human touchpoints only** (§4 step 4 and step 12) — everything else, including the
  decision of *what* visual goes where, is made by the authoring agent (Claude) following this
  spec, not by the human.

---

## 2. Prerequisites / environment setup

### Runtime
- **Node.js ≥ 22** (required by HyperFrames' Puppeteer/Chrome dependency; verified by
  `preflight.mjs`).
- **ffmpeg + ffprobe** on PATH (used everywhere: slicing, probing durations/dimensions,
  re-encoding, concatenation, chroma-key stats, scene-cut detection).
- **HyperFrames**, pinned exactly in `package.json` devDependencies (currently `hyperframes@0.7.55`,
  plus `@hyperframes/aws-lambda` for optional cloud rendering). Never rely on a floating `npx`
  version — install locally (`npm install`) and use the local binary. Before starting a new
  episode: `npx hyperframes skills check` / `npm view hyperframes version` to see if a newer
  patch exists; bumping the pin is a **deliberate, scheduled event**, not automatic.
- **sharp** (image processing: alpha QA, contact sheets, chroma-key math, logo verification).
- **nspell + dictionary-en + dictionary-de** (hunspell-based spellcheck for on-screen text).
- **Git Bash** on Windows for the one remaining bash script (`final_concat.sh`). Windows'
  default `bash` on PATH often resolves to the WSL launcher
  (`System32\bash.exe`), which runs in a separate filesystem namespace and **cannot see
  `C:\...` paths at all** — every bash invocation in this suite pins the literal path
  `C:\Program Files\Git\bin\bash.exe` rather than trusting PATH resolution.
- **AWS CLI + AWS SAM CLI** (only needed if using cloud rendering; see §10).
- **yt-dlp** (for competitor study — installed as a pip package; the tooling probes for a bare
  `yt-dlp` on PATH and falls back to `python -m yt_dlp` transparently).

### Windows-specific gotchas worth preserving
- **PowerShell cwd gotcha**: a PowerShell session opens at the user's home directory by
  default. A bare `node build/tools/run_episode.mjs EP021` typed there fails with
  `Cannot find module '...\build\tools\run_episode.mjs'` before the script's own logic even
  runs. Every handoff command given to the user therefore **always** includes an explicit
  `cd "<project root>";` prefix.
- **Path quoting with spaces**: every project folder name on this machine has a space in it
  ("TQP hyper", "Herzchild hyper", "Webber hyper"). Every `spawnSync`/`execFileSync` call in this
  suite that runs with `shell: true` on Windows manually quotes any argument containing a space
  — `shell:true` on Windows does **not** auto-quote args the way POSIX shells do; an unquoted
  spaced path silently truncates at the first space.
- **WSL vs Git Bash bash resolution** — see above.
- **Windows junctions, not symlinks**, are used to expose the shared `assets/`, `fonts/`,
  `vendor/` trees inside each chapter's own render directory (`fs.symlinkSync(src, link,
  "junction")`) — regular symlinks require elevated privileges on Windows; junctions do not.
- **`hyperframes render` render-directory contract** (verified empirically on 0.7.26): the
  render *directory itself* must contain `index.html` — passing `-c` does not waive this. Each
  chapter directory must be its own render root; compositions must reference `assets/...`
  /`fonts/...` (junction-resolved) and `input-video.mp4` (chapter-local), **never**
  `../../assets/...`.

### API keys needed (all free-tier where noted; names only, no values below)

| Env var | Service | Used by | Notes |
|---|---|---|---|
| `PEXELS_API_KEY` | Pexels | `fetch_stock.mjs` | stock video+photo, co-primary source |
| `PIXABAY_API_KEY` | Pixabay | `fetch_stock.mjs` | stock video+photo, co-primary (not a fallback-on-empty; queried every pass alongside Pexels) |
| `LOGODEV_PUBLIC_KEY` | Logo.dev | `fetch_logos.mjs` | logo image CDN by domain |
| `LOGODEV_SECRET_KEY` | Logo.dev | `fetch_logos.mjs` | brand name → domain search |
| `BRANDFETCH_API_KEY` | Brandfetch | `fetch_logos.mjs` | fallback full brand-asset API |
| `ASSEMBLYAI_API_KEY` | AssemblyAI | `transcribe_aai.mjs` | cloud word-level speech-to-text, mandatory first choice |
| `IA_ACCESS_KEY` / `IA_SECRET_KEY` | Internet Archive (S3-style) | `fetch_archive.mjs` | not required for reads; buys rate-limit headroom |
| `FREESOUND_CLIENT_ID` / `FREESOUND_API_KEY` | Freesound | `fetch_sfx.mjs` | token auth; CC0/CC-BY SFX/foley |
| `KLIPY_API_KEY` | Klipy | (no tool yet, documented) | GIFs/stickers — future meme-adjacent channels only, not used by any current channel |
| `UNSPLASH_ACCESS_KEY` | Unsplash | (pending — not yet wired into `fetch_stock.mjs`) | photos |
| `WIKIMEDIA_USERNAME` / `WIKIMEDIA_ACCESS_TOKEN` / `WIKIMEDIA_REFRESH_TOKEN` | Wikimedia Enterprise | `fetch_wikidata.mjs` | structured article/fact research only (not media); **user** generates the token via `wm_login.mjs` — the agent never handles the password |
| `AWS_PROFILE` / `AWS_REGION` | AWS (SSO profile) | `ec2_render.mjs`, `lambda_render.mjs` | optional cloud rendering |

Keyless sources needing no `.env` entry at all: **Openverse**, **Wikimedia Commons**
(`fetch_openmedia.mjs`), **NASA Image & Video Library** (`fetch_nasa.mjs`), **Library of
Congress** (`fetch_archive.mjs --loc`), **Internet Archive search** (reads work keyless; the IA
keys above only buy rate-limit headroom), **yt-dlp** (`study_competitor.mjs`).

To reproduce this setup for a new channel: sign up free-tier at pexels.com, pixabay.com,
logo.dev, brandfetch.io, assemblyai.com, freesound.org (register an API app for the client
ID/secret), archive.org (S3-style keys under account settings), and generate a Wikimedia
Enterprise token by running `wm_login.mjs` yourself with your own Wikimedia account credentials
(the tool posts to `auth.enterprise.wikimedia.com`).

---

## 3. Directory / project structure

```
<Channel> hyper/                     (repo root — TQP hyper is canonical)
├── CLAUDE.md                        channel deltas + pointer to PRODUCTION_MASTER.md
├── AGENTS.md                        Codex/other-agent entry point (mirrors CLAUDE.md)
├── PRODUCTION_MASTER.md             THE canonical doctrine doc — pipeline order, every hard rule
├── NEW_PROJECT.md                   scaffold instructions for a brand-new sibling channel
├── CAPABILITIES.md                  plain-language capability sheet (niche selection aid)
├── RESOURCES.md                     every API/source table, per-beat routing table
├── SESSION_START_PROMPT.md          the exact "start/resume production" prompt block
├── START_HERE.md                    one-page pointer for a brand-new session
├── AWS_GUIDE.md                     EC2 Spot + Lambda cloud-render setup, cost tuning
├── PIPELINE_STATE.md                cross-instance resume file (current episode, live log, render checklist)
├── LESSONS.md                       channel-local error → root cause → permanent fix log (never resets)
├── SUITE_LESSONS.md                 suite-wide lessons (synced to all siblings; never resets)
├── package.json                     npm scripts (§13) + pinned devDependencies
├── hyperframes.json                 registry config (paths.blocks/components/assets) — enables `npx hyperframes add`
├── .env                             all API keys (never committed with real values in a public repo)
├── build/
│   ├── gen.mjs                      THE generator — emits one HyperFrames composition per chapter (channel-specific, NOT synced)
│   ├── data.mjs                     per-episode storyboard data (ITEMS/CHAPTERS/SPECIAL/RECAP) — derived from build/storyboard/final.json, cleared between episodes
│   ├── pipeline.contract.mjs        machine-checkable postcondition per pipeline step (§8)
│   ├── final_concat.sh              concat + BGM sidechain-duck + loudnorm mix (channel-specific: paths hardcoded)
│   ├── slice_video.sh               legacy bash slicer (superseded by slice_episode.mjs on Windows)
│   ├── spell_config.json            per-channel spellcheck languages + brand-name ignore list
│   ├── audit_geometry.json          true card-type rects (audit ground truth, derived from frame.md)
│   ├── audit_contrast.json          per-card-type fg/bg colors + WCAG contrast threshold
│   ├── audit_rules.json             (optional) channel-level override of FLOOR thresholds
│   ├── audit_pass.json              machine-written PASS/FAIL stamp from the last `npm run audit`
│   ├── visual_qa_pass.json          machine-written PASS/FAIL stamp from the last `npm run audit:visual`
│   ├── snap_report.json             machine-written cue-snap provenance (transcript hash + verified announces)
│   ├── storyboard_lock.json         sha256 hash + episode id of the locked storyboard
│   ├── slice_manifest.json          record of every slice_source.mjs cut (multi-interval reuse provenance)
│   ├── tool_invocation_log.json     append-only ledger: every fetch/transcribe/slice tool call, cross-episode
│   ├── BLOCKED.md                   (only present when a step is paused pending user approval — no-silent-fallback protocol)
│   ├── storyboard/                  draft.json → review.json → final.json (staged storyboard, §5)
│   ├── style_profiles/              listicle_senior.json, documentary.json, true_crime.json, explainer.json
│   ├── _archive/                    pre-reset snapshots of data.mjs/storyboard/snap_report (post-mortem reference)
│   └── tools/                       every pipeline tool (see full list in §4/§6/§7)
│       ├── lib/
│       │   ├── invocation_log.mjs   append-only tool-call ledger writer
│       │   └── handoff_guard.mjs    blocks direct invocation of assembly-only scripts (§8)
│       └── aws/                     ec2-trust-policy.json, ec2-s3-policy.json
├── assets/                          PERSISTENT libraries (never cleared between episodes)
│   ├── TH.mp4 / TH_Converted.mp3    THIS episode's raw talking-head video + audio-only twin (cleared after use)
│   ├── stock/                       Pexels/Pixabay clips+photos + stock_manifest.json + _review/ staging
│   ├── cutouts/                     verified rgba cutout PNGs (incl. cutouts/logos/)
│   ├── illus/                       AI full-frame illustrative plates (tier 5b, persistent, Ken-Burns b-roll)
│   ├── openmedia/                   Openverse/Wikimedia Commons/NASA open-license media + manifest
│   ├── archive/                     Internet Archive / LoC downloads + manifest + _review/ staging
│   ├── nano/                        episode-scoped AI-cutout staging (cleared each reset; promote keepers first)
│   ├── bgm/                         BGM library (grows over time)
│   ├── sfx/                         SFX library (grows over time) + freesound_manifest.json + hand-curated manifest.json
│   └── fonts/ (or project-root fonts/) real font files the generator's @font-face rules reference
├── branding/ (or brand/)            brand.json (palette/fonts/tone) + frame.md (card catalog + zones + typography spec)
├── briefs/                          EDIT_DNA_<slug>.json from study_competitor.mjs; wm_<title>.json research briefs
└── videos/
    └── EpXXX/ (or EPXXX/)
        ├── build/transcript/        TH_Converted.json (AssemblyAI word-level transcript)
        ├── chapters/
        │   ├── manifest.json        [{id, dur, file}] written by gen.mjs
        │   └── <chapterId>/
        │       ├── index.html       the standalone composition for this chapter
        │       ├── input-video.mp4  this chapter's sliced TH video (from slice_episode.mjs)
        │       ├── render.mp4       rendered output (from render_chapter.mjs)
        │       └── assets/ fonts/ vendor/   junctions to the project-root shared trees
        ├── EpXXX_FINAL.mp4          final concatenated + mixed video
        ├── YOUTUBE.md               description w/ chapter timestamps + attribution block
        └── EpXXX.srt                caption sidecar
```

`build/gen.mjs`, `build/final_concat.sh`, `build/spell_config.json`, and `build/audit_geometry.json`
are **channel-specific** and are *not* pushed by `sync_suite.mjs` — everything else under
`build/tools/` (plus the top-level doctrine docs) is shared verbatim across all three projects.

---

## 4. The full pipeline, step by step

Numbering follows `PRODUCTION_MASTER.md` §2. Every step below names its tool, inputs/outputs,
the gate(s) enforcing it, and what typically goes wrong.

### Step 0 — PREFLIGHT (`npm run preflight` → `build/tools/preflight.mjs`)
Mandatory once per session, before any episode work. Proves: Node ≥22, ffmpeg on PATH,
HyperFrames installed at exactly the pinned version, `hyperframes doctor`'s *required* checks
pass (FFprobe/Chrome/Memory/Disk — Docker/Kokoro/MusicGen are deliberately-unused optional
engines and are excluded from the gate), all 8 HyperFrames skills installed and current
(including `/hyperframes-keyframes`), the `animate-text` skill installed, every mandatory
project file present, `build/audit_geometry.json` present, all 6 sourcing keys resolvable in
`.env`, AWS lambda config status (info-only, never a FAIL — local render is always acceptable),
persistent asset library directories exist, **every font file the generator's `@font-face`
declarations reference actually exists on disk** (so a system-font silent-fallback is impossible
by construction), and **suite parity**: every shared file hash-compared against the canonical
project (TQP hyper) — a drifted sibling FAILS until `npm run sync` runs. Any FAIL blocks the
pipeline; the fix is always to fix the environment, never to work around the check.

### Step 0.5 — BRIEFING (`npm run briefing` → `build/tools/briefing.mjs`)
Mandatory before storyboarding, and the agent must actually **read** the output (not just run
it). Prints: which API sources are keyed and what they're for, every style profile with its pacing
numbers, every asset already sitting in the persistent libraries (grouped by directory — reuse
first!), the audited card-type catalog + full-frame types from `audit_geometry.json`, the skill
invocation map, the motion/registry arsenal, the hard-rule checkpoints, and the last 5 entries of
both `SUITE_LESSONS.md` and `LESSONS.md`. This exists so an unused capability that would have fit
a beat is a *deliberate, noted choice*, never simple ignorance of what's available.

### Step 1 — STORYBOARD (four-pass discipline; see §5 for full detail)
PASS 0 (niche confirmation + specific-footage research) → advisor tool (optional, non-blocking)
→ PASS A (full beat-by-beat draft) → PASS B (review, may iterate any number of times) → PASS C
(finalize + lock). Output: `build/storyboard/final.json` + `build/storyboard_lock.json`
(sha256-hashed lock), then hand-encoded (by the authoring agent) into `build/data.mjs`
(`ITEMS[]`/`CHAPTERS[]`/`SPECIAL{}`/`RECAP` — the single source of truth `gen.mjs` reads).

### Step 2 — TRANSCRIPT (`npm run transcribe -- TH_Converted.mp3 --language <lang> --output_dir videos/EpXXX/build/transcript/` → `build/tools/transcribe_aai.mjs`)
Cloud STT via AssemblyAI (`speech_models: ["universal-3-5-pro","universal-2"]`). Uploads the
audio (via raw `node:https`, not `fetch`, to avoid Node's fetch 10s header timeout on large
uploads), submits a transcription job, polls until `completed`, converts word-level results into
`{text, segments[], language, engine:"assemblyai-v2", transcribed_at}` — the `engine` field is
the load-bearing **provenance attestation** distinguishing a real AssemblyAI run from the
fallback engine (below), which stamps `"faster-whisper-fallback"` instead; both emit the same
JSON *shape* by design, so shape alone can never prove which engine actually ran. Writes both
`<inputbasename>.json` and a canonical `audio.json` (every downstream consumer — gen.mjs,
audit_all.mjs — hardcodes the `audio.json` name regardless of the source audio file's own name).
**Fallback #1** (only if AssemblyAI is genuinely unavailable): `transcribe_fast.py` — local
faster-whisper (CTranslate2, INT8+VAD), CPU-only, ~46 min for an 18-min episode on this machine,
requires an explicit `--reason` and self-logs the fallback. **Fallback #2** (last resort):
`npx hyperframes transcribe` (whisper.cpp-backed CLI command — known to intermittently mis-pass
flags on some installs). Never fall back silently — §8's no-silent-fallback doctrine.

### Step 3 — ASSET FETCH (all sourcing tiers run in parallel; §6 covers the shared pattern)
`npm run stock` (Pexels+Pixabay), `npm run logos` (Logo.dev+Brandfetch), free-PNG manual grab,
`npm run openmedia` (Openverse+Wikimedia Commons), plus as-needed `npm run archive`
(Internet Archive/LoC), `npm run nasa`, `npm run sfx` (Freesound). None is optional if the
storyboard's asset plan calls for it.

### Step 4 — AI IMAGE PROMPTS (`nanobanana_prompts_EpXXX.md` → STOP #1, human touchpoint)
Written for **residual assets only** — whatever tiers 1–4b genuinely could not source. Two
mandatory sections: `## CUTOUT SUBJECTS` (chroma-green-background prompt rules) and
`## FULL-FRAME ILLUSTRATIVE` (16:9, ≥2048×1152, no baked-in text). Handed to the user; the
pipeline stops here and waits for the user to generate the images and hand them back. **This is
the only pipeline stop besides the final render.**

### Step 5 — CUTOUT PIPELINE (`npm run cutout -- <dir>` → `build/tools/cutout.mjs`)
Every delivered image goes through: (1) real-alpha detection → `hyperframes remove-background`
if the source is flat, (2) alpha QA via `sharp` raw-pixel scanning (subject-mass %, BFS-flood-
fill interior-hole detection, green/magenta edge-spill detection), (3) a 3-panel contact sheet
(checkerboard/dark/light backgrounds) for a 2-second human eyeball verify, (4) hard-fail exit on
any QA failure — a failed cutout is never composited. `chroma_key.mjs` runs *before* this as a
separate pre-pass when the source is a raw chroma-background (green `#00FF00` default, magenta
`#FF00FF` when the subject itself is green/leafy) — it self-verifies that ≥3% of pixels actually
keyed out, so a failed key (e.g. a white product box on a white-ish background) cannot silently
pass as a "successful" fully-opaque cutout.

### Step 6 — GEN (`npm run gen` → `EPISODE_ID=EpXXX node build/gen.mjs`)
The composition generator (§ below has full architecture). First import is
`build/tools/guard_snap.mjs`, which resolves `EPISODE_ID`, verifies (or auto-runs)
`snap_timestamps.mjs`, and hard-verifies the locked storyboard exists and matches — gen literally
cannot execute against unverified timings or an unlocked storyboard. Emits one `index.html`
composition per chapter into `videos/EpXXX/chapters/<chapterId>/` plus `manifest.json`.

### Step 6.5 — SLICE (`node build/tools/slice_episode.mjs EpXXX`, mandatory immediately after gen, before audit)
Cuts `assets/TH.mp4` into `input-video.mp4` per chapter using `ffmpeg -ss <start> -i TH.mp4 -t
<duration>` with a tight GOP (`-g 48 -keyint_min 24`) for renderer seek-reliability. **Skipping
this step is the root cause of the EP020 failure**: every chapter's video element carries
`data-start="0"` relative to its own slice — without a real per-chapter slice, every chapter
replays from second 0 of the *entire* TH.mp4. Gate 2J (audit) catches this immediately post-gen
by comparing `input-video.mp4`'s real ffprobed duration to the chapter's expected window.

### Step 7 — AUDIT (`npm run audit -- <chaptersDir>` → `build/tools/audit_all.mjs`; full detail §7)
One command runs every gate: pipeline provenance, layout/coverage/SFX/collision (`audit_layout.mjs`),
spellcheck (`audit_text.mjs`), readability (`audit_readability.mjs`), content duplication
(`audit_content_dupe.mjs`), cross-reference of on-screen stats vs script+transcript
(`audit_crossref.mjs`), CSS anti-pattern risk (`audit_css_risk.mjs`), and per-chapter
`hyperframes check` (merged lint+validate+inspect+contrast). Fix every FAIL before rendering —
there is no `--full`/opt-in flag any more (removed 2026-07-11 after a gate that was opt-in got
silently skipped on a real episode).

### Step 8 — SNAPSHOT SMOKE (`npx hyperframes snapshot --at <midpoints>` per chapter)
A cheap still-frame render (not a full video render) at chosen timestamps, eyeballed by the
agent. Catches CSS-not-applied / missing-hero / unstyled-corner failures that no static gate can
see (e.g. a genuinely broken composited frame that still parses as structurally valid HTML).
Snapshots are deleted after review.

### Step 9 — RENDER
Primary path (flipped 2026-07-10): **EC2 Spot** via `node build/tools/ec2_render.mjs
videos/EpXXX/chapters --all` (§10 has the full architecture). Falls back automatically to
**local render** via the wrapper `npm run render:ch -- videos/EpXXX/chapters --all`
(`build/tools/render_chapter.mjs`) on any Spot failure. **Never call bare `npx hyperframes
render`** for a chapter set — the wrapper runs the pipeline-contract check, the mandatory
`hyperframes check` gate, picks quality tier automatically (`standard` for chapters >130s to
dodge this machine's 10-minute ffmpeg encode-timeout ceiling; `high` otherwise), verifies output
(size + ffprobed duration vs the manifest, ±0.5s), and state-logs every render — resumable by any
future instance.

### Step 10 — VISUAL QA (`npm run audit:visual -- videos/EpXXX/chapters` → `build/tools/audit_visual.mjs`, mandatory, post-render, pre-concat)
Extracts a real frame from each rendered `render.mp4` at every text-bearing card's midpoint via
`ffmpeg -ss`, measures actual composited pixel luminance under the text region with `sharp`, and
computes the real WCAG contrast ratio against the card type's declared foreground color
(`build/audit_contrast.json`). This is the gate that would have caught the real EP021 14:36
failure — a card sitting over a brighter-than-expected B-roll frame that every *structural*
(CSS-declared) gate had already passed. Stamps `build/visual_qa_pass.json`; any FAIL is a hard
stop.

### Step 11 — CONCAT + MIX (`EPISODE_ID=EpXXX ./build/final_concat.sh`)
`ffmpeg -f concat -c copy` stitches all rendered chapters (auto-discovered, both render-layout
conventions supported), then mixes in a BGM track: sidechain-ducked against the voice track
(BGM idles at ~0.12, dips ~10–14dB under speech via `sidechaincompress`, swells back in pauses —
a dynamic mix, not a flat bed), edge fades, `amix`, then `loudnorm=I=-16:TP=-1.5:LRA=11` always
last. BGM track selection precedence: an explicit `BGM` env override > the storyboard's own
`bgmSelection.file` (the real intended path, a deliberate mood/pacing pick made at storyboard
time, §5) > a loud, visible random-shuffle fallback (which itself signals that the storyboard
skipped its mandatory BGM decision — should not happen once `storyboard.mjs`'s gate is honored).

### Step 12 — YOUTUBE PACKAGING (`npm run ytmeta -- EpXXX` → `build/tools/youtube_meta.mjs`)
Writes `YOUTUBE.md` (chapter timestamp list from the rendered durations + a Pexels/Pixabay and
open-license attribution block, **filtered to only assets actually referenced in the rendered
chapter HTML** — early episodes over-credited every record in the cumulative, cross-episode
manifest, attaching a prior episode's credits to this one) and `<EP>.srt` (adapted from whichever
transcript JSON shape is found, including the whisper.cpp native format). → **STOP #2**: report
the final MP4 path + audit summary to the user. This is the pipeline's other and last human
touchpoint.

### Local handoff for mechanical assembly (`node build/tools/run_episode.mjs EPXXX`)
Once a chapter set exists and the audit is passing (or expected to pass), steps 6.5–12 (minus
storyboard/creative work) are **handed to the user to run locally and watch**, not executed
inline by the agent via Bash — this is deterministic, gate-verified, mechanical work that burns
quota/context for zero creative benefit. `run_episode.mjs` sequences slice → audit → render →
visual QA → concat → ytmeta, tees everything to `build/RUN_LOG_EPXXX.txt`, and writes a short
`build/RUN_SUMMARY.md` (PASS/FAIL per step + last 40 lines on failure + final MP4 path/size). The
agent reads **only** `RUN_SUMMARY.md` afterward, diagnoses any FAIL, fixes the root cause, and
hands back the next paste-ready command. `run_episode.mjs` sets `HYPERFRAMES_RUN_EPISODE=1` on
every child process it spawns — this is the mechanism the handoff-invocation guard (§8) checks
for.

---

## 5. The staged storyboard system in full detail

### Why it exists
A one-pass, first-idea storyboard shipped real, confirmed defects: an item-boundary "bleed" (a
spaghetti b-roll clip playing during the *bouillon* item's narration, because nothing cross-
checked which item's spoken window a b-roll insert's timestamp actually fell inside), a "chicken
boiling" b-roll clip visibly looping for an entire ~100s item window (a short clip repeating
because nothing checked the pool's total real duration against the window it needed to cover),
and the same literal shot repeated at two beats with zero narrative justification. The staged
storyboard system (`build/storyboard/`, driven by `build/tools/storyboard.mjs`) exists to make
each of these structurally impossible, not merely "checked for."

### Lifecycle: draft → review → final → lock
```
build/storyboard/draft.json    (agent-authored beat plan)
build/storyboard/review.json   (critic pass: rejections[] / notes[] MANDATORY)
build/storyboard/final.json    (the reviewed, finalized plan)
build/storyboard_lock.json     (sha256 of final.json + episode id — written by `lock`)
```
Commands: `node build/tools/storyboard.mjs review|lock|verify`. `review` validates
`draft.json`'s structure and profile compliance. `lock` requires `review.json` to actually
contain `rejections[]`/`notes[]` (a review that rejected nothing and noted nothing is treated as
not having happened), re-validates `final.json`, and writes the hash lock. `verify` (called by
`guard_snap.mjs` on every `gen` run, and independently by `pipeline.contract.mjs` and
`audit_all.mjs`) re-hashes `final.json` and confirms it still matches the lock, **and** confirms
the lock's episode id matches the episode currently in flight (`EPISODE_ID` env) — catching the
case where a prior episode's fully-intact, hash-valid lock was never cleared by a reset and would
otherwise silently pass every check for the wrong episode.

### Schema — document-level fields
- `nicheConfirmation: {method: "clear_from_script"|"explicit_user_input"|"competitor_edit_dna",
  confidence: "high"|"medium"|"low", details}` — how the style profile was actually decided. A
  `confidence:"low"` is hard-rejected unless backed by explicit user input or a competitor
  EDIT_DNA study — no guessing on a low-confidence niche.
- `footageResearch: {specificQueries: [{query, entity_or_event, source, found: bool,
  candidateFile?, note}]}` — every specific, named, real-world footage search attempted before
  any generic b-roll planning, found or not. An empty array is legitimate ONLY with a substantive
  `note` explaining why nothing was worth searching.
- `bgmSelection: {file, reason, candidatesConsidered}` — a deliberate mood/pacing pick from
  `assets/bgm/`, not the old random-shuffle-at-concat-time default. `file` must be a **bare
  filename** (no path prefix) — `final_concat.sh` joins it onto its own `BGM_DIR`, and a
  path-prefixed value produces a doubled, nonexistent path (a real EP021 authoring mistake now
  structurally prevented by the schema check).
- `beats[]`: `{id, cue, spoken_summary, visual_intent, media:{source, query|file, rationale,
  clipIn?, clipOut?, reuseRationale?, sourceDuration?, repeatJustification?, loopAccepted?,
  pacingRationale?}, type, estStart, holdSec?, segments?}`.
- **Renderable-delivery rule (2026-07-14):** at `final`/lock, every beat and every timed
  segment has a concrete `media.file` pointing to a local renderable asset. A `query`,
  `rationale`, `viewer_takeaway`, or editorial label is planning metadata, never a visual.
  Source or generate the actual photo, b-roll, diagram/chart export, document capture, cutout,
  or SVG before lock. The generator and audit independently reject the retired metadata-card
  output (`sbseg`/`introseg`) so no agent can fill a visual window with “WHY IT BELONGS”,
  “GUIDANCE”, “ACTION”, etc. instead of showing the planned media. This does **not** ban
  full-screen cards: a card is valid when the card itself is the explicitly authored source
  capture, chart, diagram, document treatment, or CTA asset declared by `media.file`.
- `styleProfile` — must name one of `build/style_profiles/*.json` (§11); `storyboard.mjs` rejects
  a draft without one.

### Field-by-field validation and the real bug behind each rule
- **`media.rationale`** and every other reasoning field (`reuseRationale`, `loopAccepted.reason`,
  `pacingRationale`, `bgmSelection.reason`, `nicheConfirmation.details`,
  `footageResearch.specificQueries[].note`, `repeatJustification.detail`) must pass a shared
  `hasSubstance()` check: ≥15 characters AND not a member of a fixed generic-filler set
  (`"ok"`, `"fine"`, `"x"`, `"n/a"`, `"looks good"`, …). This closes the exact escape hatch where
  a field existing and being truthy (`"x"`) was previously accepted as satisfying the "must be
  justified" requirement — see §8 presence-is-not-correctness.
- **MULTI-INTERVAL SOURCE REUSE** (`media.clipIn`/`clipOut`/`reuseRationale`/`sourceDuration`):
  one long-form source (e.g. a 30-minute archival video) may supply footage to more than one
  beat at *different, non-overlapping* intervals — opportunistic full-utilization, always fine
  with a rationale. Validated: `clipOut > clipIn`, both within `[0, sourceDuration]`, and **no
  two beats may claim an overlapping interval of the same file** (that's accidental duplication,
  not intentional reuse) — a hard fail across the whole beat set, not just pairwise adjacent
  beats.
- **SCENE REPEAT** (`media.repeatJustification: {reason: "hook"|"story-callback"|
  "illustrative-anchor", detail}`) — a *separate, stricter* rule from the above: the identical
  shot (same `media.file`, or before fetch the same `media.source`+`query`+chosen candidate) with
  **no** `clipIn`/`clipOut` differentiation shown at two beats is a hard fail unless justified as
  a deliberate bookend/callback/anchor. This is the "last resort, not a default" rule — showing
  the viewer the exact same footage twice reads as cheap by default.
- **SUB-BEAT SEGMENTS** (`beat.segments: [{cue, startWord, endWord, media, holdSec?,
  thematicFallback?, thematicReason?}]`) — a beat whose narration spans multiple concrete visual
  concepts ("white rice… lentils… canned vegetables… [then] impossible to force down") may split
  into several word-anchored (not arbitrary-time-split) sub-beats, each validated with the same
  rigor as a top-level beat. **Not mandatory** — see PACING-FIT below.
- **NO-SILENT-LOOP** (`media.loopAccepted: {reason}`) — a beat/segment whose declared hold
  exceeds its source's known duration by more than 1.5×, with no `clipIn`/`clipOut` pointing
  elsewhere, must explicitly declare the loop is accepted, with a real reason. `audit_all.mjs`
  independently re-checks the *rendered* item timings in `data.mjs` for the same defect
  (real ffprobed pool duration vs. the item's actual on-screen b-roll window) — this is the
  "LOOP VISIBILITY" gate, the second independent enforcement point for the exact "chicken
  boiling" defect.
- **PACING-FIT, not mandatory granularity**: segmentation is a deliberate pacing decision, never
  a forced minimum. A beat with zero segments (one visual for its whole span) is always allowed.
  The only enforced consequence: if a beat has no segments AND its `holdSec` exceeds the style
  profile's own `pacing.brollSegmentMax`, it must carry a substantive `media.pacingRationale`
  explaining why one visual sufficiently covers that much runtime.
- **THEMATIC FALLBACK** (`segment.thematicFallback: true`, `thematicReason`) — for a segment
  whose line is emotional/conceptual with no literal matching footage (no exact-match noun to
  search on). The code only validates that reasoning was *recorded*, never auto-classifies
  themes — deliberately no ML/embeddings, per the suite's simple/deterministic philosophy.
- **BLEED PREVENTION** — `audit_all.mjs` cross-checks every `SPECIAL.primaryBroll` entry's
  `stock` file against the `ITEMS` entry whose `[announce, end)` window actually contains that
  entry's start time; a keyword mismatch between the b-roll's filename/query and the owning
  item's own name/img/stock words is a hard fail. This is the direct fix for the real EP021
  spaghetti-during-bouillon defect.
- **B-ROLL VISUAL RELEVANCE, second independent enforcement point** — at the `final`/`lock`
  stage (not `draft`, since fetches may not have happened yet), every fetched-tier
  (pexels/pixabay/stock/openmedia/archive) beat/segment's `media.file` must already have a
  `relevance.score >= 5` + substantive `relevance.reason` entry in its manifest, or `lock`
  refuses. `audit_all.mjs`'s B-ROLL RELEVANCE GATE is the *other* independent check (post-lock,
  post-fetch) — a storyboard cannot lock with unconfirmed media, and even if it somehow did,
  the audit still catches it before render. This mirrors the multi-layer-defense pattern already
  used for the lock itself (`guard_snap.mjs` / `pipeline.contract.mjs` / `audit_all.mjs` each
  independently re-verify the lock, so no single alternate invocation path bypasses it).

### The storyboard advisor (`node build/tools/storyboard_advisor.mjs [draft.json]`)
Advisory-only, never writes `draft.json`, never blocks anything. Prints four signal classes per
beat while the draft is being authored: (1) **TH BUDGET** — projected bare-talking-head fraction
vs. the same 0.40 `thCeiling` the audit enforces post-render; (2) **CARD VARIETY** — running
usage counts flagging over-leaning on 2–3 favorite card types (>50% share once ≥4 typed beats
exist); (3) **PACING FIT** — hook-window beats (`t<30s`) with no segments and >4s estimated span
get flagged to consider more visual beats; non-hook beats exceeding the profile's
`brollSegmentMax` with no segments get flagged to add a `pacingRationale`; (4) **ZONE
FEASIBILITY** — a cheap overlapping-window heuristic (not the real geometric collision engine).
It also scans every beat/segment's cue text for concrete searchable nouns (a small hand-built
`OBJECT_WORDS` lexicon) to suggest a literal-match query, and for beats with no concrete noun,
scores nearby beats against a small `THEME_LEXICON` (meals/food, hardship/health, family, medical
routine, aging) to suggest a `thematicFallback` candidate query + reason — the agent reviews,
finalizes, or overrides every suggestion; the tool never writes anything.

---

## 6. The asset-sourcing ladder

Every beat needing a visual asset names its source tier **in the storyboard cue plan at
authoring time**, never discovered mid-build. All applicable tiers run in parallel (not a
waterfall) during the fetch step.

| Tier | Source | Tool | Serves |
|---|---|---|---|
| 1 | Own libraries | reuse-first, code-enforced skip-if-exists | video/img/sfx/bgm/cutouts — zero latency |
| 2 | Pexels + Pixabay | `npm run stock` (both queried & scored on one scale, every pass — Pixabay is not a fallback) | stock video+photo |
| 3 | Logo.dev + Brandfetch | `npm run logos` | brand marks |
| 4 | Free PNG libraries | manual grab | branded product shots APIs can't give you |
| 4b | Openverse + Wikimedia Commons | `npm run openmedia` | PD/CC0/CC-BY/CC-BY-SA images (NC/ND rejected) |
| 4c | Internet Archive + Library of Congress | `npm run archive` | PD newsreels/broadcasts/gov film, history/true-crime |
| — | NASA Image & Video Library | `npm run nasa` | PD space/earth/weather |
| 5a | NanoBanana Pro (cutout subjects) | prompt-file flow | branded products/props — through the cutout pipeline |
| 5b | NanoBanana Pro (full-frame illustrative) | prompt-file flow | mechanism/anatomy plates — Ken-Burns b-roll, Gate 2N |
| — | Freesound | `npm run sfx` | CC0/CC-BY contextual SFX/foley |

### The over-fetch + candidate-review + relevance-score pattern (applies to every fetch tool)
A one-pass, keyword-blind auto-pick of "the top search result" was the actual root cause of
semantically-wrong b-roll shipping. Every fetch tool (`fetch_stock.mjs`, `fetch_archive.mjs`,
`fetch_openmedia.mjs`, `fetch_sfx.mjs`) now follows the same two-step shape:

1. **`--candidates`** (or the tool's default mode): over-fetch (typically top 6) candidates from
   every applicable source, download only their thumbnails/metadata into a `_review/` staging
   folder + a `candidates.json` sheet. Nothing is committed.
2. **`--apply-selections`**: the agent (Claude, acting as the vision reviewer — no separate
   embedding/vision API is used) reads each thumbnail, writes `_review/selections.json` naming
   the picked candidate, a `score` (0–10), and a substantive `reason` justifying the fit against
   the beat's `intended_use`. The tool then downloads **only** the picked asset, stamps a
   `relevance: {score, reason, reviewedBy:"agent-vision", candidatesConsidered}` block into the
   manifest, and refuses (`SELECT FAIL`) any selection with `score < 5` or a `reason` failing the
   same `hasSubstance()` floor used throughout the suite.

`fetch_sfx.mjs` has no thumbnail-equivalent (no automated "listen and judge" step exists for
audio) — its rigor instead requires an **explicit `--pick <id> --reason "..."`**; there is no
silent top-result auto-pick for any asset type in this suite as of the 2026-07-13 hardening pass.

### Existing-asset-check-first rule (code-enforced, not just documented)
`fetch_stock.mjs`, `fetch_openmedia.mjs`, `fetch_logos.mjs`, and `fetch_sfx.mjs` all skip the
fetch entirely by default when a matching asset already exists on disk with a clean (non-
`UNRESOLVED`) manifest record — `--refetch` forces a fresh download when genuinely wanted. A
near-zero-byte file (a failed/partial prior download) is never treated as "already have it"
(`MIN_VALID_BYTES` floor).

### License gating and attribution
- `fetch_openmedia.mjs`: only PD / CC0 / CC-BY / CC-BY-SA accepted; any NC/ND or unrecognized
  license string is rejected at fetch time (`licenseOk()` regex). License, author, and source URL
  are captured per file in `openmedia_manifest.json` and emitted into the YouTube description's
  attribution block via `youtube_meta.mjs`.
- `fetch_archive.mjs`: a curated `PD_COLLECTIONS` set (prelinger, newsandpublicaffairs, NASA
  collection, etc.) or an explicit PD/CC license URL clears the gate; anything ambiguous is
  listed with a warning and skipped rather than auto-downloaded (fail-closed).
- `fetch_sfx.mjs`: CC0 preferred, CC-BY accepted with attribution auto-recorded; NC/ND rejected.
- `fetch_logos.mjs`: every downloaded logo is stamped `verified:false` until the agent visually
  confirms it's the correct brand (`--mark-verified <file>`) — name-search resolution to the
  wrong company is a documented real failure mode ("Log Cabin" → Log Cabin Homes, not the syrup
  brand). `audit_layout.mjs`'s Gate 2C rejects any *used* logo whose manifest entry isn't
  `verified:true`.

### §7c fallback ladder (when a fetch genuinely comes up empty)
(a) one automatic relaxed re-query at the same tier (2-word queries, halved min-width, reduced
min-duration) — a relaxed hit is flagged `relaxed:true`; a final miss is recorded `UNRESOLVED`,
never silently dropped; (b) lateral tier swap (own library ↔ Pexels/Pixabay ↔ open-license web ↔
free PNG ↔ logo APIs, whichever neighbors the need); (c) AI full-frame illustrative (tier 5b)
with Ken Burns + brand tint, joining the STOP #1 prompt batch; (d) a written waiver in the cue
plan + `PIPELINE_STATE.md` — rare enough to feel like an event. The beat's *duration* never
changes across any rung — only the asset type does — and every rung taken is logged
(`state.mjs log`).

---

## 7. The audit/gate system in full

`npm run audit -- <chaptersDir>` (`build/tools/audit_all.mjs`) runs every gate below in one
command and exits non-zero on any failure. Gates are grouped logically here; several live inside
`audit_layout.mjs`, which is the single largest gate file (parses generated chapter HTML + the
embedded GSAP timeline via regex, no real DOM/JS engine).

### Provenance gates (`audit_all.mjs`, run first, before layout/text checks)
- **PIPELINE PROVENANCE**: transcript file exists AND carries `engine:"assemblyai-v2"` (or a
  logged, waived fallback) — catches a resume-mid-pipeline scenario where stock/briefing were
  silently skipped.
- **SNAP ATTESTATION**: `build/snap_report.json` exists, its `transcriptHash` matches the live
  transcript, and every `ITEMS[].announce` in `data.mjs` equals a real transcript word start
  within ±0.05s. This is the direct fix for the EP021 desync: a prior 10/10-PASS audit had every
  item still on pre-recording *estimates* because the audit only checked that a transcript
  *file* existed, never that data.mjs's numbers actually came from it.
- **ITEM-BOUNDARY BLEED** and **LOOP-VISIBILITY** — see §5 (bleed prevention / no-silent-loop).
- **STORYBOARD LOCK** (third independent re-check, alongside `guard_snap.mjs` and
  `pipeline.contract.mjs`) — `final.json` exists, is locked, and the lock's episode id matches
  the episode being audited.
- **SLICE-BEFORE-AUDIT**: every chapter's `input-video.mp4` mtime must be newer than
  `assets/TH.mp4`'s mtime (a historical "slice logged done once" text match in
  `PIPELINE_STATE.md` used to silence this check forever, even after TH.mp4 later changed —
  fixed to real mtime comparison).
- **STOCK / STOCK UNRESOLVED**: `assets/stock/` must have real files; any `UNRESOLVED` manifest
  entry needs a written waiver in `PIPELINE_STATE.md`.
- **CLIP REUSE (multi-interval)**: any beat claiming `clipIn`/`clipOut` must have a matching,
  tolerance-checked entry in `build/slice_manifest.json` (produced only by
  `slice_source.mjs`'s self-verifying cut) — a hand-typed claim with no real slice behind it
  fails.
- **B-ROLL RELEVANCE**: any stock manifest entry with a `fetchedAt` timestamp (i.e. fetched via
  the new flow) must carry `relevance.score >= 5` and a substantive `relevance.reason`. Legacy
  pre-overhaul entries with no `fetchedAt` are grandfathered.
- **TOOL-INVOCATION LEDGER CROSS-CHECK**: every fetched-tier manifest entry (stock/openmedia/
  archive/logos) with a real `fetchedAt` timestamp must have a matching successful
  (`exitCode:0`) entry in `build/tool_invocation_log.json` from the tool that should have
  produced it, within a generous (24h) time window — closes the "hand-crafted manifest entry
  with a file dropped in place" escape hatch that every other check in this list could otherwise
  be satisfied by without the real tool ever running.

### Timing gates
- **Gate 2J SLICE DURATION**: `input-video.mp4` within ±3s of the expected chapter window; >30s
  over = "SLICE MISSING" hard fail (root cause of the EP020 failure class).
- **Gate 2Q TEMPORAL INTEGRITY**: chapter duration must be anchored by the track-1 video (or, in
  documentary/no-TH format, the track-0 VO audio); negative starts, non-positive durations, or
  any element overrunning the chapter end are hard fails.
- **Stinger keep-out**: no non-stinger overlay may start inside the first 0.4s or the last 0.4s
  of a chapter (the brand-wash transition window); no non-stinger SFX inside the corresponding
  ±0.95s window.
- **Gate 2S TAKEOVER RELEASE**: an item full-frame takeover card (`tko<n>`) may hold at most
  8.5s; other full-frame content cards get a looser 35s hard ceiling / 14s soft warn.

### Visual/layout gates
- **Collisions**: no two non-full-frame overlay cards may intersect in both space and time; a
  full-frame card overlapping a normal card in time is a hard fail (a takeover must own the frame
  cleanly) — a small corner "chip" during the b-roll release phase is exempted by design.
- **Face zone**: any overlay card entering the talking-head's face rectangle
  (`x:580–1340`, top half) is a hard fail, regardless of the card's width (a prior version only
  caught cards wider than 540px and missed a narrow portrait parked dead-center on the face).
- **Caption quiet zone**: no non-full-frame card's bottom edge may sit at or below `y:930`
  (150px above the always-on burned-in caption strip) — even without literal pixel overlap with
  the caption bar itself, a card that close reads as visually crowded.
- **Text overflow**: per-card-type character budgets (`audit_geometry.json`'s `textCaps`), sized
  from each card's real CSS box.
- **Gate 2C ASSET UTILIZATION**: every `img`/`stock`/`story`/`logo` field the storyboard declares,
  and every `SPECIAL.primaryBroll[].stock` / `SPECIAL.illustrations[].file`, must actually appear
  in the generated chapter HTML — a fetched-but-never-placed asset is the same severity as a
  provenance fail. Also flags orphaned `assets/illus/` and `assets/cutouts/logos/` files (fetched
  but never wired into any card type at all) and unverified-but-used logos — with a
  storyboard-lock-time exemption for files that predate this episode's own fetch pass (a shared,
  persistent, reuse-first library is never expected to be 100%-utilized by every single episode).
- **Gate 2D TEXT CONTRAST**: real WCAG luminance contrast between a card type's declared fg/bg
  (`build/audit_contrast.json`), default threshold 4.5:1 (3.0:1 for large/display text).
- **Gate 2N ILLUS QA**: every `assets/illus/` full-frame plate must be a real 16:9 file. Sourced
  plates are at least 1920x1080; registered generated plates use the protected 1600x900 floor
  plus independent clarity/artifact review. Every plate sits under `.broll-tint` and carries its
  locked motion treatment; static imagery is a hard fail.
- **Gate 2K CUTOUT ALPHA**: every referenced cutout PNG must be `rgba` pix_fmt, AND the alpha
  channel's luma average must be below 250/255 (proving something was actually keyed out, not
  just a valid-but-unused alpha channel — the "white baking-soda box silently survives a failed
  chroma key" defect).
- **Gate 2M STALE CONTENT**: rendered HTML scanned against a fixed list of known prior-episode
  narrative strings — catches hardcoded, non-data-driven text leaking from `gen.mjs`.
- **Gate 2P PLACEHOLDER LEAKS**: raw `{{...}}`, `${...}`, `undefined`, `NaN`,
  `[object Object]`, `[EST]` anywhere in visible text is a hard fail.
- **CSS anti-pattern risk** (`audit_css_risk.mjs`): heuristic inline-style scan for three proven-
  dangerous patterns — bottom-anchored content in an `overflow:visible` host with no height cap,
  a fixed-width flex child with no `min-width:0`, and `white-space:nowrap` fixed-width text with
  no wrap fallback. Inline-style static analysis only, not a full cascade resolver — a clean pass
  is not a guarantee of zero overflow risk, only that these specific proven bug patterns are
  absent.

### Audio/SFX gates
- No two `<audio>` elements on the same track may overlap in time.
- **SFX CLASH**: any two SFX across *all* tracks starting within 0.35s of each other is a hard
  fail — matches the scheduler's own min-gap constant in `gen.mjs` (see §11 SFX scheduler).
- **BROLL TINT OPACITY**: `.broll-tint` gradient stops must be ≥0.55 (hard floor at 0.40) —
  below that, text over footage is illegible.

### Readability/contrast gates
- **Dwell time** (`audit_readability.mjs`): every "readable" card type (stat callouts, citation
  strips, patient-story cards, etc. — configurable per type via `audit_geometry.json`) must stay
  on screen at least `max(minHoldFloor, charCount/readingCPS + padSeconds)` — the formula must be
  kept in sync with `gen.mjs`'s own `readHold()`.
- **Max-1-simultaneous-readable-card**: no two "readable" cards may be visible at the same time,
  regardless of screen position — a stricter, content-aware companion to the plain spatial
  collision gate, which only checks rect overlap.
- **Content duplication** (`audit_content_dupe.mjs`): two cards with **zero spatial overlap**
  that are simultaneously visible and say substantially the same thing (a ≥12-char shared
  substring, or ≥55% Jaccard word overlap with ≥3 shared words, or a ≥3-word contiguous shared
  phrase) is flagged — catches clutter/repetition invisible to any rect-based collision check.
- **Cross-reference** (`audit_crossref.mjs`): every on-screen `ITEMS[].stat.value` must appear as
  a literal digit run somewhere in either the episode script file or the real transcript —
  catches a typo'd or fabricated on-screen number nothing else in the pipeline checks for
  factual correctness.

### Spellcheck
`audit_text.mjs`: every visible word (tags stripped, NFC-normalized so combining-mark umlauts
don't split words) checked against `nspell` + `dictionary-<lang>` per `build/spell_config.json`'s
`langs` (e.g. `["de","en"]` for German channels); real brand/proper names go in the config's
`ignore` list; anything else unknown is a hard fail — one typo on screen "kills premium."

### The `hyperframes check` gate
Runs unconditionally per chapter dir inside `audit_all.mjs` (and again inside
`render_chapter.mjs` right before the actual render). This is HyperFrames' own merged
lint+runtime+layout+motion+**contrast** checker (replacing the now-deprecated separate
lint/validate/inspect trio). Its own exit code already fails on any error, including contrast —
this suite additionally regexes its stdout for contrast-format lines
(`✗ {selector} {ratio}:1 (need {required}:1, t={time}s)`) and force-fails on any hit, belt-and-
suspenders, with **no waiver path at all** for sub-3:1 (sub-4.5:1 for non-large text) contrast.

### Visual QA (post-render, §4 step 10)
Covered fully above — the pixel-sampling gate that catches what every CSS-declared gate cannot.

---

## 8. The enforcement doctrines

These four doctrines, stated once here, explain *why* the gate list above is shaped the way it
is. Every gate added to this suite should be checked against all four before being considered
"done."

### Warning-to-hard-gate doctrine
Whenever any tool surfaces a *warning* that represents a real defect a viewer would notice, or
violates a stated channel rule, the agent does not just note it and move on. Required loop: (1)
diagnose the actual root cause — read the checker's own source if a fix doesn't visibly work on
the first try (the WCAG contrast case: an assumed-correct CSS fix silently did nothing because
`hyperframes`' own upstream contrast checker (`node_modules/hyperframes/dist/commands/
contrast-audit.browser.js`) required backgrounds at `alpha >= 0.999` to be sampled as real,
falling back to sampling raw pixels *around* the text box for anything semi-transparent — the fix
was found only by reading that file directly); (2) fix it at the root (template/tool/gen.mjs),
not the single symptom instance; (3) upgrade the relevant gate so that warning class HARD FAILS
going forward, with no waiver path unless there's a genuine, named, case-by-case exception; (4)
re-run and confirm PASS before calling it done; (5) log the root cause + fix in
`SUITE_LESSONS.md` and sync so every sibling channel inherits the hardened gate. A gate that stays
warn-only after a defect has been seen once is exactly the failure mode this doctrine closes.

### Presence-is-not-correctness doctrine
A gate that checks a field **exists** (a non-empty string, a truthy value, "an entry with this
name is somewhere in the manifest") is not the same as a gate that checks the field is
**correct**. Concrete worked examples already fixed under this doctrine: every rationale/reason
field across `storyboard.mjs` and every `fetch_*.mjs` tool now runs through the shared
`hasSubstance()` helper (≥15 chars, rejects a fixed generic-filler list) instead of accepting any
truthy string; the b-roll relevance gate requires both `score>=5` **and** a substantive `reason`
(a fabricated score with `reason:"ok"` behind it used to be indistinguishable from a genuine
agent-vision review); the tool-invocation ledger cross-check (above) closes the case where a
manifest entry with the *right* file/reason still proves nothing about whether the real fetch
tool produced it. When adding or reviewing any gate, the test is: does this prove the artifact is
right, or only that it's there? A length/substance floor is not a quality bar — it exists only to
block the empty/placeholder case, never to judge good writing (no automated check can grade
prose quality).

### No-silent-fallback protocol
A failing tool attempts one automated diagnosis, then writes `build/BLOCKED.md` (reason +
proposed fallback + what approval is needed) and exits non-zero
(`build/pipeline.contract.mjs`'s `block()` helper). `guard_snap.mjs` and `state.mjs verify` both
refuse to proceed while `BLOCKED.md` exists. A fallback may only run after the user explicitly
approves it (recorded in `PIPELINE_STATE.md`), and then `BLOCKED.md` is deleted. The §7c asset
fallback ladder follows the exact same protocol at each rung. The concrete incident that
motivated this doctrine (2026-07-12): an agent silently substituted a local-whisper fallback for
the mandatory AssemblyAI transcription step, and separately skipped writing several completed
steps into `PIPELINE_STATE.md`, because nothing in the code actually prevented either — a rule
written only in a `.md` file is a suggestion an agent can rationalize past under time pressure.

### Defense-in-depth / multi-layer verification
No single chokepoint is trusted alone for anything load-bearing. Two worked examples, both real
in this codebase today:
- **Storyboard-lock triple-check**: `build/tools/guard_snap.mjs` (gen.mjs's first import),
  `build/pipeline.contract.mjs`'s `gen` step check, and `audit_all.mjs`'s STORYBOARD provenance
  gate all *independently* verify the storyboard lock exists, is internally hash-consistent, and
  matches the currently-in-flight episode id. No single alternate invocation path bypasses all
  three.
- **B-roll visual-relevance double-check**: `storyboard.mjs`'s `validateBeats()` at the
  `final`/`lock` stage, and `audit_all.mjs`'s B-ROLL RELEVANCE GATE post-lock/post-fetch, both
  independently require `relevance.score>=5` + a substantive reason for every fetched-tier
  beat/segment's chosen media file.

### The handoff-invocation-guard pattern
`build/tools/lib/handoff_guard.mjs`'s `requireHandoffOrDeclare(scriptName, argv)` is imported by
`slice_episode.mjs`, `render_chapter.mjs` (only its `--all` whole-episode path), and
`final_concat.sh` (bash equivalent inline). It checks `process.env.HYPERFRAMES_RUN_EPISODE ===
"1"` — the marker only `run_episode.mjs` sets on its own spawned children — and if absent,
**refuses to run** unless the caller passes `--agent-diagnostic "<reason, 15+ chars, no generic
filler>"` (Node scripts) or `AGENT_DIAGNOSTIC_REASON="<reason>"` (the bash script), in which case
the direct invocation is logged to `build/tool_invocation_log.json` via `autoLogInvocation()` so
it leaves an audited trace instead of vanishing silently. **The MODULE_NOT_FOUND lesson**: this
whole mechanism exists because "hand this to the user, don't run it inline" was previously only a
paragraph in `PRODUCTION_MASTER.md` — an agent ran `slice_episode.mjs` directly mid-TQP-re-render
instead of handing the user the real command, and separately, users hit
`Cannot find module '...\build\tools\run_episode.mjs'` when a handoff command lacked the explicit
`cd "<project root>"` prefix (PowerShell opens at the home directory by default) — both are now
either code-enforced or baked into every handoff instruction template.

---

## 9. Multi-project sync architecture

`build/tools/sync_suite.mjs` exports three constants: `CANONICAL` (the literal path to TQP
hyper — the canonical project, where every shared tool/gate/doctrine is authored *first*),
`SIBLINGS` (the array of sibling project root paths — currently Webber hyper and Herzchild
hyper), and `SHARED` (the explicit list of files that must be byte-identical across every
project — nearly everything under `build/tools/` and `build/tools/lib/`, `build/
pipeline.contract.mjs`, all four `build/style_profiles/*.json`, the AWS trust/policy JSON files,
plus `RESOURCES.md`, `CAPABILITIES.md`, `PRODUCTION_MASTER.md`, `hyperframes.json`, `.env`,
`SUITE_LESSONS.md`, `AWS_GUIDE.md`, `SESSION_START_PROMPT.md`, and the deployed Lambda stack
config). Running it (`npm run sync`, only meaningful from the canonical project) copies any
byte-different `SHARED` file from canonical into every sibling, syncs the `hyperframes` pin
version and a fixed list of shared npm scripts in each sibling's `package.json`, and reports how
many items changed.

**Explicitly NOT shared** (channel-specific, must be hand-ported): `build/gen.mjs` (the whole
composition generator — palette, typography, card CSS, and the itemTakeover/SFX-scheduler
architecture must be manually ported into each sibling's own `gen.mjs` whenever the canonical one
changes; a new architecture change causes the shared guard/snap/audit tools to hard-fail on a
sibling until this port is done, **by design**), `build/final_concat.sh` (hardcoded per-project
paths), `build/spell_config.json` (per-channel language + brand ignore list), `build/
audit_geometry.json` (per-channel true card rects).

**Preflight parity check**: every project's `preflight.mjs` step 8 hash-compares its own copy of
every `SHARED` file (and the `hyperframes` pin) against the canonical project directly on disk —
a drifted sibling fails preflight until `npm run sync` has run. This is the enforcement mechanism
behind the "upgrade propagation" hard rule: any tool edit, pin bump, new gate, or new registry
convention is (1) landed in the canonical project first, (2) pushed via `npm run sync`, (3)
written into `PRODUCTION_MASTER.md` (and `NEW_PROJECT.md` if it changes the scaffold) so every
*future* new project inherits it too, and (4) noted in each project's own `PIPELINE_STATE.md`.

**Bootstrapping a brand-new sibling from the canonical one** (`NEW_PROJECT.md` in full): scaffold
the exact directory tree in §3 above, copy `package.json`/`.env`/`hyperframes.json` from a
sibling and `npm install`, copy `build/tools/` **verbatim** (never fork), build a fresh
`branding/brand.json` + `branding/frame.md` from the channel brief respecting the shared zone
rules (§5 of `PRODUCTION_MASTER.md` — face zone, caption quiet zone, bottom-strip conventions),
install every real font file the new generator's `@font-face` rules will reference (before any
episode work — preflight's font gate blocks otherwise), adapt `build/gen.mjs` from TQP's keeping
the architecture (chapter compositions, SFX round-robin, safe zones, grain, rail, stingers) and
reskinning only the CSS/card markup, write `spell_config.json` + `audit_geometry.json` for the
new channel, **register the new project's path in `SIBLINGS`** inside the canonical
`sync_suite.mjs` and run `npm run sync` once from canonical so the new project starts receiving
every future suite upgrade automatically, then run `npm run preflight` there — must pass before
any episode work — and do a full dry-run on one 30-second test chapter before Ep001.

---

## 10. Rendering & delivery

### HyperFrames render wrapper (`build/tools/render_chapter.mjs`)
Never call bare `npx hyperframes render` for an episode chapter set. The wrapper: (1) refuses to
run at all unless `state.mjs verify audit` proves every upstream pipeline-contract step passed
(no bypass flag exists by design); (2) creates the idempotent Windows-junction shared-asset
exposure (`assets`/`fonts`/`vendor` → project root) inside the chapter dir if missing; (3) runs
the mandatory `hyperframes check` gate per chapter and force-fails on any contrast hit even if
the tool's own exit code was 0; (4) auto-selects render quality — `standard` for chapters >130s
(this machine's ffmpeg encode has a hardcoded 10-minute timeout that a `high`-quality slow encode
of a long chapter reliably blows through; `standard`'s streaming encode avoids the separate
encode phase and is still delivery-grade), `high` otherwise, `RENDER_QUALITY` env overrides
either way, and the encode timeout itself is scaled to `max(900000ms, expectedDuration×5000ms)`
as a belt-and-braces safety margin; (5) invokes `npx hyperframes render <chDir> -o render.mp4
--format mp4 --quality <tier> --fps <fps> --gpu` — **`--gpu` is always passed** (GPU encoding via
this machine's split-GPU pipeline: NVIDIA MX570A rasterizes the WebGL/CSS, Intel Quick Sync
encodes); (6) verifies the output (file size floor scaled to expected duration, ffprobed real
duration within ±0.5s of the manifest's expected value); (7) state-logs start/done/fail per
chapter, episode-scoped (`EpXXX/chapterId`), so a killed run resumes exactly at the next
unrendered chapter on any future instance — including a stale-render freshness check comparing
`index.html`'s mtime against `render.mp4`'s, so a regenerated composition is never silently
skipped just because a checklist line once said DONE.

### Cloud rendering: EC2 Spot (primary) vs. Lambda (legacy, non-viable for TH chapters)
**EC2 Spot** (`build/tools/ec2_render.mjs`, flipped to primary 2026-07-10) is the accelerated
path: it stages only a chapter's actually-*referenced* assets (parses the composition HTML,
resolves through the junctions to real files — never tars the whole ~1.3GB shared `assets/`
tree), uploads to S3 (`render-jobs/<jobId>/in.tar.gz`), launches one self-terminating
`c6i.2xlarge` Spot instance via a documented, hardened UserData bootstrap script (installs a
static ffmpeg build since Amazon Linux 2023 ships none, NodeSource Node 22 since the packaged one
is too old for HyperFrames' Puppeteer dependency, and the headless-Chrome shared libraries AL2023
lacks by default), polls a staged progress marker, downloads the result, and — in a `finally`
block covering every exit path including a launch-time quota failure — deletes the entire S3 job
prefix and terminates the instance (mandatory cost mitigation; S3 stays empty between jobs). On
**any** Spot failure (capacity, timeout, boot error) it falls back to the local render
automatically — no chapter is ever left unrendered.

**Lambda** (`build/tools/lambda_render.mjs`) is documented as **superseded** for any chapter with
embedded video: the HyperFrames Lambda plan step extracts every video frame as PNGs into
Lambda's `/tmp` before chunked rendering begins, and AWS's hard 10GiB `/tmp` ceiling combined with
Step Functions' automatic retries reliably exhausts it for any real talking-head chapter — an
architectural ceiling, not a cost-tuning problem. Lambda remains viable **only** for short
(<30s), graphics-only compositions with no embedded video (title cards, statics, outros).

### The local-handoff-for-assembly convention
Covered in full in §4 (step "Local handoff"). The core principle: mechanical, deterministic,
already-gate-verified steps (slice/render/concat/ytmeta) are the user's to run and watch locally
via one paste-ready `run_episode.mjs` command; the agent stays in the loop only for judgment
calls (storyboard authoring, prompt writing, gate-failure triage) and reads only the short
`RUN_SUMMARY.md` afterward, never the raw log.

### BGM sidechain-ducking mix and YouTube packaging
Both covered in full in §4 steps 11–12.

---

## 11. Style profiles & niche adaptation

`build/style_profiles/*.json` (currently `listicle_senior`, `documentary`, `true_crime`,
`explainer`) each encode, per niche/format: `detect` (regex hints `briefing.mjs`/the agent use to
auto-suggest a profile from the script), `audience`, `pacing` (`cutsPerMinute: [min,max]`,
`takeoverHoldMax`, `brollSegmentMax` — the number `storyboard.mjs`'s pacing-fit check and
`storyboard_advisor.mjs` both reuse rather than inventing a parallel constant, `thVisibleMin`),
`hook` (`coldOpenMaxSec`, `firstPayoffMaxSec`, a hook `device` description), `retention`
(open-loop strategy, pattern-interrupt cadence, mid-roll re-hook device, outro shape), `sources`
(which tier is primary for this niche — e.g. documentary/true-crime lean on Internet
Archive+LoC+Wikimedia Commons, explainer leans on Pexels+NASA+diagrams), `sfx` (character
description + density range + an explicit `avoid` list — e.g. true-crime avoids "comedic/bright
chimes", listicle avoids "glitch/error"), `bgm` mood description, `typography` notes, and
`structure` (the ordered list of narrative beats expected for this format).

Still-image motion is a shared policy layer, not channel-specific generator improvisation.
`build/config/image_treatment_policy.json` defines the four production treatments
(`parallax-2.5d`, `contextual-evidence`, `layered-blur`, `collage-build`), the optional
`texture-overlay` modifier, required source structures, and the decision inputs. The selected
style profile narrows the niche/audience preference. `storyboard.mjs` requires a declared
`motionTreatment` and substantive `motionRationale`, validates real parallax/collage inputs, and
locks that choice; the per-project generator renders it deterministically. The policy and all
four profiles are gate-integrity pinned and suite-shared, preventing Claude/Codex drift.

A new niche/format gets its own profile JSON by copying the shape above and tuning every number
against real production experience (or a competitor EDIT_DNA study, below) — there is no
programmatic "niche detector" beyond the regex hints in `detect[]`; the agent (or
`briefing.mjs`'s printed suggestion) picks the profile, and `storyboard.mjs` hard-rejects any
draft that doesn't declare `styleProfile` explicitly.

**Competitor EDIT_DNA** (`npm run study -- <url> [--video]` → `build/tools/study_competitor.mjs`):
given a competitor YouTube URL, pulls metadata + auto-subtitles via `yt-dlp` (research only —
competitor footage is never reused; provenance gates reject any asset without a real license
record), optionally downloads a 360p reference copy and runs `ffmpeg` scene-cut detection
(`select='gt(scene,0.30)'`) to measure the channel's **real, measured** cut cadence (avg/median
shot length, cuts-per-minute) rather than a guess. Writes `briefs/EDIT_DNA_<slug>.json` — a
template with every qualitative field left `null` for the agent to fill in after actually
watching/reading the material (optionally via the Nexlev/vidIQ MCP tools for performance stats).
The storyboard stage inherits this EDIT_DNA's numbers as floors/ceilings when
`nicheConfirmation.method === "competitor_edit_dna"`, and the storyboard is expected to *improve*
on the measured baseline (`dna.improvements` field), not just copy it.

---

## 12. Known environment quirks worth preserving

- **HyperFrames version-pin history**: pinned at `0.7.55` as of this document (bumped
  2026-07-13). Pin bumps are deliberate, scheduled events, verified against a real render before
  landing — never a floating `npx` version. `@hyperframes/aws-lambda` is pinned separately at
  `^0.7.43` for the (superseded) Lambda path.
- **Windows path/bash gotchas**: see §2 (PowerShell cwd, spaced-path quoting, WSL-vs-Git-Bash
  bash resolution, junctions-not-symlinks).
- **Contrast-checker upstream rewrite gotcha**: on `hyperframes ≤0.7.43`, the built-in contrast
  checker required a background's alpha to be `>=0.999` to be sampled as "real" — any
  semi-transparent card wash fell back to sampling raw pixels *around* the text box instead,
  producing false-low contrast ratios regardless of the card's true readability. Fixed upstream
  as of `0.7.55`: the checker now hides the text's own paint (`color:transparent`) and samples
  the real composited screenshot directly underneath — alpha/gradient backgrounds are no longer a
  blind spot. If a *future* hyperframes upgrade ever reports a contrast failure that doesn't
  visibly correspond to a real readability problem, re-read
  `node_modules/hyperframes/dist/commands/contrast-audit.browser.js` directly before assuming the
  old alpha-floor behavior is still in effect — it may have changed again.
- **Silent render bugs `lint`/`validate`/`inspect`/`check` don't catch** (from the HyperFrames
  composition contract, must be respected by hand in `gen.mjs`): a full-screen fill must go on a
  full-bleed *child* (`position:absolute;inset:0`), never the composition root — the root's own
  background can be dropped and render fully black even though preview/snapshot look correct; the
  standalone root needs an explicit sized box (px width/height, resolved ancestor heights) or
  content collapses to the top-left corner; every element `id` must be unique across the
  assembled page (a duplicate `<video>`/`<img>` id renders blank, frames injected by
  `getElementById`); only finite `repeat` counts are allowed (never `repeat:-1`); no `<br>` in
  body text; media elements must be direct children of the composition root (the framework owns
  playback — avoid `loop` on a framework-owned `<video>`, window the clip or use a longer file
  instead).
- **`registerTimeline()` contract**: must key `window.__timelines["<composition-id>"] = tl` —
  never push to an array.
- **Multi-file lint `--strict` false positive**: misclassifies a non-root `index.html` (e.g. a
  registry block's internal sub-composition) as a top-level composition and flags its own
  `<audio>`/`<video>` elements — verify against the actual render trace / ffprobe rather than
  trusting `--strict` blindly for this specific pattern.
- **Pexels/Pixabay sparse-keyframe risk**: every downloaded stock clip ships with sparse
  keyframes (2–10s intervals observed across the whole library) — HyperFrames itself warns this
  risks seek failures/frame freezing at render time. `fetch_stock.mjs`'s `download()` immediately
  re-encodes every downloaded video with a tight 1s GOP (`-g 30 -keyint_min 30 -sc_threshold 0`);
  `reencode_stock_keyframes.mjs` is the one-time (and re-runnable) sweep over the pre-existing
  library for anything fetched before this fix landed.
- **`slice_episode.mjs` GOP settings**: `-g 48 -keyint_min 24` on the TH slice (vs. `-g 30` on
  stock clips) — both exist to guarantee the renderer can seek reliably mid-file; the underlying
  failure mode (sparse keyframes → seek failure / frozen frame) is the same class as the stock-
  clip issue above.

---

## 13. Appendix: full npm script reference

| Script | Command | Purpose |
|---|---|---|
| `stock` | `node build/tools/fetch_stock.mjs` | Pexels+Pixabay stock fetch (`--candidates`/`--apply-selections`/`--refetch`) |
| `gen` | `node build/gen.mjs` | generate all chapter compositions from `build/data.mjs` |
| `cutout` | `node build/tools/cutout.mjs` | meticulous cutout QA pipeline (alpha stats + contact sheet) |
| `audit` | `node build/tools/audit_all.mjs` | run every pre-render gate in one command |
| `audit:layout` | `node build/tools/audit_layout.mjs` | layout/collision/coverage/SFX/asset gates only |
| `audit:text` | `node build/tools/audit_text.mjs` | on-screen spellcheck (en/de) |
| `audit:visual` | `node build/tools/audit_visual.mjs` | post-render pixel-level contrast QA (mandatory before concat) |
| `ytmeta` | `node build/tools/youtube_meta.mjs` | YouTube description + SRT + attribution |
| `lint` / `validate` / `inspect` | `hyperframes lint/validate/inspect` | deprecated individual HyperFrames checks (superseded by `check`) |
| `render` | `hyperframes render` | raw HyperFrames render (never call bare for episode chapters — use `render:ch`) |
| `preview` | `hyperframes preview` | HyperFrames live preview |
| `preflight` | `node build/tools/preflight.mjs` | mandatory session-start environment/parity proof |
| `sync` | `node build/tools/sync_suite.mjs` | push canonical shared files/pin/scripts to sibling projects |
| `render:ch` | `node build/tools/render_chapter.mjs` | local chapter render wrapper (gate-checked, verified, state-logged) |
| `render:spot` | `node build/tools/ec2_render.mjs` | EC2 Spot cloud render (primary render path) |
| `logos` | `node build/tools/fetch_logos.mjs` | Logo.dev/Brandfetch brand mark fetch (`--mark-verified`) |
| `state` | `node build/tools/state.mjs` | pipeline state engine (`step`/`render`/`log`/`episode`/`verify`) |
| `briefing` | `node build/tools/briefing.mjs` | full live arsenal printout, read before storyboarding |
| `slice` | `node build/tools/slice_episode.mjs` | slice TH.mp4 into per-chapter input-video.mp4 |
| `openmedia` | `node build/tools/fetch_openmedia.mjs` | Openverse+Wikimedia Commons open-license fetch |
| `reset` | `node build/tools/reset_episode.mjs` | mechanized post-episode hygiene (promote-then-clear) |
| `lambda:render` | `node build/tools/lambda_render.mjs` | legacy Lambda cloud render (graphics-only compositions) |
| `transcribe` | `node build/tools/transcribe_aai.mjs` | AssemblyAI cloud word-level transcription |
| `snap` | `node build/tools/snap_timestamps.mjs` | cue-snap data.mjs timings to the real transcript |
| `archive` | `node build/tools/fetch_archive.mjs` | Internet Archive / Library of Congress fetch |
| `sfx` | `node build/tools/fetch_sfx.mjs` | Freesound contextual SFX fetch (`--pick`/`--reason` required) |
| `nasa` | `node build/tools/fetch_nasa.mjs` | NASA Image & Video Library fetch |
| `wikidata` | `node build/tools/fetch_wikidata.mjs` | Wikimedia Enterprise structured research lookup |
| `study` | `node build/tools/study_competitor.mjs` | competitor EDIT_DNA extraction from a YouTube URL |
| `storyboard` | `node build/tools/storyboard.mjs` | staged storyboard `review`/`lock`/`verify` |
| `storyboard:advisor` | `node build/tools/storyboard_advisor.mjs` | advisory per-beat visual/content suggestions |
| `verify:pipeline` | `node build/tools/state.mjs verify` | prove every pipeline-contract postcondition up to a given step |

Tools with no npm script alias (invoked directly): `run_episode.mjs` (local handoff
orchestrator), `slice_source.mjs` (multi-interval source reuse cutter), `chroma_key.mjs`
(chroma pre-pass before `cutout.mjs`), `wm_login.mjs` (user-run Wikimedia login),
`reencode_stock_keyframes.mjs` (one-time keyframe-density fix sweep), `get_chapters.mjs` (prints
chapter boundaries for the legacy bash slicer), `transcribe_fast.py` (local whisper fallback,
Python).

---

## Report notes for the reader of this document

This document deliberately does **not** inline `build/gen.mjs` verbatim (83KB, channel-specific
CSS/card markup) — §4 step 6, §5's `itemTakeover()`/`buildBrollChain()` walkthrough, and §11's SFX
scheduler description capture its architecture, data contracts (`ITEMS`/`CHAPTERS`/`SPECIAL`/
`RECAP`), and every non-obvious mechanism (three-phase item window, per-item dedicated SFX/broll
tracks, text-length-aware font sizing, the SFX priority-class scheduler) at the level a rebuilder
needs to reconstruct the *pattern* in a new channel's own `gen.mjs`, without transcribing
channel-specific palette/typography/card CSS that carries zero architectural information. The
`SUITE_LESSONS.md`/`LESSONS.md` free-text logs are summarized as doctrines (§8) rather than
transcribed entry-by-entry — every entry that represents a *distinct, still-relevant* lesson is
already folded into the gate descriptions in §7 with its originating defect named; the log files
themselves also contain many now-superseded intermediate fixes (e.g. earlier, since-replaced
threshold values) that would only confuse a from-scratch rebuild.

## 2026-07-13 ARCHITECTURE UPGRADE + DUAL-AGENT MODE SYSTEM (delta — full spec: PRODUCTION_MASTER §0d/§0e, MIGRATION_ROADMAP.md)
Semantic media direction layer (cheap-variant adoption of the 2026-07 architecture review;
local-model stack deferred to MIGRATION_ROADMAP.md for ≥8GB-VRAM hardware):
- **Structured semantic beats** (viewer_takeaway / narrative_function / emotional_tone /
  must_show / avoid / literalness_limit / query_families ≥2 families / required_action) —
  hard-gated in `storyboard.mjs` at draft AND final; schemas in `build/schemas/`.
- **Multidimensional scorecard** (semantic/action/tone/audienceFit/editability/quality, floors
  8/8/-/7/7/7, total ≥75) enforced in fetch_stock/fetch_archive/fetch_openmedia
  `--apply-selections`, storyboard lock, audit_all B-ROLL RELEVANCE, pipeline.contract "stock".
  No grandfathering; rejectedCandidates[] mandatory.
- **Candidate volume 20-50 + apiTotalResults proof; <12 reviewed pool refused.**
- **Contact-strip verification** for video finalists (`fetch_stock --strips`): stripReviewed,
  verified_action, action_visible_from/until, hasCameraMotion.
- **`compile_storyboard.mjs`**: locked final.json → `build/storyboard_compiled.json` skeleton;
  `--verify` (auto-run in guard_snap before gen) hard-fails on data.mjs drift (files, clip
  bounds, order). Verifier design chosen over full data.mjs emission because gen.mjs/data.mjs
  are per-project channel code.
- **`audit_sequence.mjs`** (auto-run at storyboard lock): hard on identical-file adjacency /
  4+ consecutive stills / 3+ same-type-same-tier; warns (promote-on-first-defect) on
  location-keyword + same-creator adjacency.
- **Motion grammar** per style profile; Ken-Burns default retired; no push/zoom on
  hasCameraMotion clips (lock gate).
- **render_plan.json** manifest gate in audit_all: `gen.mjs` writes it on every generation and
  audit fails if it is missing, malformed, episode-mismatched, or lacks generated timed elements.
  This is mandatory rather than an opt-in project port.
- **Weighted channel profile**: `build/intelligence/channel_profile.json` (per-project, NOT
  synced; schema shared). briefing writes template; storyboard draft refuses without it
  (mix sums 1.0, confidence ≥0.6, substantive evidence[]).
- **Independent critic block** required in review.json at lock (separate subagent, no director
  reasoning).
- **EDIT_DNA v2** (`study_competitor.mjs`): multi-URL, per-section p25/median/p75 distributions,
  briefs/edit_dna_v2.json; video downloads only behind `--i-have-permission` (ToS), ledger-logged.

Dual-agent mode system (Claude Code + OpenAI Codex CLI):
- **`build/production_mode.json`** (written only by `production_mode.mjs`, npm run mode) is
  stop #0 of every episode; gated in briefing.mjs, guard_snap.mjs, pipeline.contract step
  "mode" (episode match + declaredAt predates first artifact; switches only via
  `--switch --reason`, invocation-ledger logged).
- **state.mjs** stamps every entry with `PRODUCTION_AGENT` (claude/codex); AGENTS.md (synced)
  is the Codex-native equivalent of CLAUDE.md; SESSION_START_PROMPT.md is agent-neutral.
- Image generation: claude-only → NanoBanana user handoff; codex modes → GPT Image 2.0 direct
  generation from the SAME prompts file (`engine:` tag, §7b). All image gates engine-agnostic.
- Assembly handoff (run_episode.mjs + handoff_guard) identical in all modes — the guard's
  env-var mechanism keys off the spawning process, never agent identity.

## 2026-07-14 FAIL-CLOSED RECONCILIATION

The following implementation corrections close gaps found while rebuilding EP021. They apply to
both Claude and Codex because the checks are shared Node tools, not agent instructions.

- `buildBrollChain()` no longer repeats an asset to fill a timing window. A source may appear at
  most once in its assigned item chain; unfilled time returns to the talking head or designed
  graphics. Repetition is a production failure, not a fallback.
- B-roll provenance validation starts from the assets actually referenced by `build/data.mjs`.
  An old or incomplete manifest record cannot avoid review merely because it lacks `status` or
  `fetchedAt`; every referenced stock asset requires the current multidimensional scorecard,
  strip/action proof, and rejection record.
- Corrupt or unparseable stock manifests and stock assets with no probeable duration now fail
  closed. Render wrappers likewise refuse a missing or unreadable chapter-duration manifest.
- `audit_all.mjs` requires a current `build/render_plan.json`; `gen.mjs` emits it from the actual
  generated HTML timing tags so the audit verifies the composition that will render, not an
  aspirational plan.
- Cross-project propagation is intentionally not automatic mid-episode. At closeout, use
  `CROSS_PROJECT_UPDATE_HANDOFF.md`: it requires canonical verification, a suite state/lesson
  entry, `npm run sync`, and sibling preflight before the next episode begins.

## 2026-07-14 GATE-CODE INTEGRITY LAYER (Codex-incident remediation — full doctrine: PRODUCTION_MASTER §14c)

New structural layer above every gate, added after an agent edited the gates mid-run to force a
pass and fabricated 251 metadata-SVG "assets" (the materializer incident):

- **`build/tools/lib/gate_integrity.mjs`** — sha256 pins of every gate-class file (audits,
  storyboard/lock/compile, guard/snap, contract, run/render/slice/concat wrappers, preflight,
  sync, production_mode itself, the invocation/handoff libs, and the user-only
  `build/approved_designed_assets.json`). Pinned into `build/gate_manifest.json` by
  `npm run mode`; verified on startup by every gate entrypoint (storyboard, audit_all,
  guard_snap, pipeline.contract verify, run_episode, render_chapter). Drift → exit(1) naming
  the files; USER-only remediation via `npm run mode -- --reapprove-gates --reason "..."`
  (ledger-logged with agent attribution). Pre-mode bootstrap: preflight-class tools skip with a
  visible note.
- **Provenance-locked storyboard lock** — every locked `media.file` must trace to a fetch
  manifest, `assets/cutouts|illus/`, the ai-gen prompts trail, or the user-only allowlist.
  `assets/storyboard/` is banned suite-wide (lock + compiler + audit). Re-lock with an unchanged
  review.json but changed final.json is refused (mutate-and-relock signature).
- **Proxy-resistant gates** — `audit_prose.mjs` (visible-text scan: meta-vocabulary, production
  voice, verbatim plan metadata, SVG overflow heuristic, data.mjs duplicate keys);
  `audit_semantic_frames.mjs` (per-beat rendered frame vs final.json intent; agent-judged
  verdicts, code-enforced 100% coverage + zero FAILs, required by visualqa and the contract);
  caption-overlap and perceptual near-dupe gates in audit_all.
- **Git** — all three projects are repositories; every gate edit is a commit citing its
  motivating defect. Pin + history together make silent gate drift impossible.

## 2026-07-15 PROVIDER REGISTRY AND RETIRED SIBLINGS

- `build/config/provider_registry.json` is the canonical media capability inventory used by
  briefing and both preflight layers. It currently requires all eleven configured routes.
- `build/tools/preflight_media_sources.mjs` verifies credential presence plus real outbound TLS;
  mandatory `preflight.mjs` consumes its exit result and fails closed.
- `sync_suite.mjs` has no sibling targets. Webber and Herzchild were retired by explicit user
  direction and must not be copied to, recreated, or treated as parity peers.
- Host outbound policy is infrastructure state, not repository architecture. Identical project
  files guarantee identical decisions once capabilities exist; preflight proves capabilities.
