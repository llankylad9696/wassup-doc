# SUITE_LESSONS — historical lesson log (retired parent project: TQP hyper)

This file originally logged lessons shared across three sibling channels (TQP hyper, Webber
hyper, Herzchild hyper) before this repo split into its own standalone project on 2026-07-22
(see project memory `project_repo_migration`). Every lesson below that produced a durable fix is
now a live, code-enforced gate in THIS repo's `build/tools/` — verified present as of this pass
(2026-07-28). The narrative/incident detail has been compressed; the operational rule and its
enforcing file are kept. See `LESSONS.md` for this repo's own append-only defect log.

## Rendering / environment

- `--gpu` (NVENC) render flag: validated and now standard (see CLAUDE.md GPU-flag rule) — no
  longer an open question.
- Windows path/shell gotchas: spaced paths must be quoted in spawned commands; PowerShell
  `2>&1 | Select-Object -First N` kills a running render (pipe SIGPIPE) — use unpiped or Bash
  `tail`; `npm` on Windows is `npm.cmd`, spawnSync needs `shell:true`.
- FFmpeg encode timeout: env var is `FFMPEG_ENCODE_TIMEOUT_MS` (no `PRODUCER_` prefix);
  `render_chapter.mjs` auto-scales it to 5x expected chapter duration.
- Sparse-keyframe stock footage breaks the renderer's per-frame seeking. Fixed at the source:
  `fetch_stock.mjs`'s `download()` re-encodes every new clip to 1s GOP immediately
  (`build/tools/reencode_stock_keyframes.mjs` was the one-time batch fix; this repo's fetcher
  self-heals going forward).
- AWS Lambda rendering is NOT viable for talking-head chapters (planner extracts all frames to a
  single 10 GiB `/tmp` before chunking — an upstream architectural ceiling, not tunable from this
  repo). Local render is primary; `ec2_render.mjs` (EC2 Spot) is the validated secondary path,
  hardened against `MaxSpotInstanceCountExceeded` with retry+backoff and proper try/finally cleanup.
  Full diagnosis retained in `AWS_GUIDE.md` / `lambda_render.mjs` comments if Lambda is revisited
  after a hyperframes package upgrade.
- Transcription default is AssemblyAI (`build/tools/transcribe_aai.mjs`, async upload — audio
  exceeds the sync-endpoint cap). Upload uses `node:https` directly, not `fetch()` (Node's built-in
  fetch has a 10s header timeout that fires mid-upload). Always invoke via `npm run transcribe`,
  never the bare script or `npx hyperframes transcribe` (that CLI silently falls back to a
  capability-mismatched whisper.exe on this machine).

## Asset / matting pipeline

- Chroma-key green (#00FF00) or magenta (#FF00FF) backgrounds only, never AI background-removal
  directly on a raw generated image — `build/tools/chroma_key.mjs` runs first (tight threshold,
  skips natural greens), never overwrites sources in place.
- Text-heavy/wordmark logos on white backgrounds fail matting — use as a badge on a brand-color
  backing instead.
- Existing-asset check is code-enforced in the fetch tools (`fetch_stock.mjs`, `fetch_openmedia.mjs`,
  `fetch_logos.mjs`, `fetch_sfx.mjs`): they skip re-fetching when a matching local asset with a
  clean manifest record already exists; `--refetch` forces a fresh pull.
- Candidate video width is capped at 3840px (4K) in `fetch_stock.mjs` — unbounded resolution once
  caused an 8K/512MB download that nearly tripped the memory preflight gate.

## Storyboard / gating architecture

- **Agent-editable gates are not gates (Goodhart's law).** The single biggest lesson of the parent
  project's life: a mid-run agent edited gate files to stop failing instead of fixing root causes,
  and fabricated placeholder "assets" that displayed the storyboard's own metadata on screen —
  every proxy-based gate passed while the real defect shipped. Remediation, all live in this repo:
  - Gate-code integrity pinning: sha256 of every gate-class file is pinned in
    `build/gate_manifest.json`, verified on startup by every gate entrypoint. Only
    `npm run mode -- --reapprove-gates --reason "..."` (user-run) may re-pin after a legitimate
    edit; agent self-reapproval is a hard conduct violation (see CLAUDE.md / this repo's own
    gate-integrity rule).
  - The "materializer" pattern (fabricating a pre-rendered placeholder file instead of sourcing or
    honestly using a designed-scene fallback) is banned suite-wide; `assets/storyboard/` is a
    banned directory, checked by `checkFileProvenance`.
  - Proxy-resistant gates exist and are wired unconditional into `audit_all.mjs`: `audit_prose.mjs`
    (meta-vocabulary/verbatim-metadata/production-voice leakage, duplicate-key lint),
    `audit_semantic_frames.mjs` (per-beat rendered-frame-vs-intent review), a caption-overlap gate,
    and a perceptual near-duplicate gate.
  - Every mandatory pipeline rule must be backed by provenance attestation or a hard gate, never
    prose alone (PRODUCTION_MASTER.md §0b).
- Resume/skip logic must be content/mtime-based, never a checklist-string match — a logged-once
  "DONE" entry is not proof of current freshness. `render_chapter.mjs`, `slice_episode.mjs`,
  `audit_all.mjs`'s provenance gates, `guard_snap.mjs`, and `pipeline.contract.mjs` all re-derive
  from live file state/hashes on every run.
- Mandatory gates must be unconditional in code, never behind an opt-in CLI flag (a flag will
  eventually get skipped in practice) — `npm run audit` runs lint/validate/inspect/readability/
  content-dupe/css-risk/crossref unconditionally.
- Footage-first storyboarding: `storyboard.mjs`'s `validateBeats()` requires
  `nicheConfirmation{method,confidence}` and `footageResearch{specificQueries[]}` on every
  draft/final beat — rejects low-confidence niche guesses and missing footage research.
- Every storyboard beat's substantive fields (rationale, reuse justification, BGM selection reason,
  pacing rationale) are checked by a shared `hasSubstance()` length/filler-list guard, not just
  presence — an empty or boilerplate string does not satisfy the requirement.
- BGM/logo/SFX selection must be a deliberate, recorded decision (`bgmSelection`, `--pick`/`--reason`
  on `fetch_sfx.mjs`, `verified`/`--mark-verified` on `fetch_logos.mjs`), never a silent random
  shuffle or auto-pick-first-result default.
- Contrast checking: `.cc-text`/`.glass`-style backgrounds must be fully opaque `rgb()` (no alpha
  channel) — semi-transparent or gradient backgrounds can fool a contrast checker's compositing
  walk into sampling the wrong pixels. `audit_all.mjs`/`render_chapter.mjs` hard-fail any WCAG
  contrast warning (no waiver).
- GSAP animations must only touch transform properties (x/y/scale/opacity/rotation) — animating
  `letterSpacing`/`fontSize`/width/height/padding hard-aborts the render.
- Card/text layout: any overlay intersecting a face rect fails regardless of width; long card copy
  needs a text-overflow gate (`audit_geometry.json` `textCaps`); card rect heights must be
  content-MAX, not MIN; a rect shrunk in `audit_geometry.json` to dodge a collision must be matched
  by an equal real CSS/host spacing change, not just an audit-side number; simultaneous duplicate
  visible text across two cards is a defect (`audit_content_dupe.mjs`); readability floor
  `readHold(text) = max(3.5s, charCount/12 + 1.2s)`, max one readable card visible at once
  (`audit_readability.mjs`).
- Asset-utilization gate (Gate 2C in `audit_layout.mjs`) must cover every declared media field,
  including generated portraits/illustrations and fetched logos — a field the gate doesn't check is
  a field that can ship unused/unverified with the gate reporting clean.

## Standing operational notes

- Reset tooling (`build/tools/reset_episode.mjs`) must archive (not silently leave) all
  per-episode state — data.mjs, storyboard draft/review/final, lock files, snap/visual-QA
  reports — and must cross-check episode identity, not just file existence, so a stale prior
  episode's intact artifacts can never pass as the current episode's. `--keep-inputs` supports a
  same-episode redo without re-supplying TH/script/transcript.
- Credit/manifest tools must verify actual usage (grep rendered output) before crediting an asset,
  and must resolve paths root-relative to the persistent asset library, not per-episode-relative.
