# Grocery Verdict cross-agent handoff

## Current status

The clean channel workspace, reference-video analysis, format system, API layer,
credited-excerpt lane, and gate hardening are complete. No production mode, episode
input, storyboard, render, or final is claimed. EP001 is waiting for the user-only
gate reapproval plus final MP3/script and mode choice.

## Verified architecture

- Schema-v3 media-first planning across owned, documentary/open, stock, logo, and
  generated-last tiers.
- Immutable candidate batches, separate independent review, transactional apply,
  exact provenance/rights, cross-allocation uniqueness, and no generic proof media.
- 19 provider contracts and 17 executable adapters with retry, rate-limit handling,
  24-hour request caching, and relevance-first ranking.
- AssemblyAI transcription only; Codex connected image generation or AI33 according
  to the declared mode; project-pinned HyperFrames, FFmpeg, FFprobe, and Sharp.
- Three distinct storyboard revisions and independent reviews, locked media census,
  measured Grocery cadence, two-line burned captions plus SRT, hard-cut-first edits,
  restrained light-leak/radial accents, and sparse purposeful SFX.
- Optional six-second credited local excerpt lane with exact source/rights records,
  muted-by-default source audio, and full-duration top-corner credit. No automated
  YouTube audiovisual download.
- User-owned guarded EP assembly, two-phase final acceptance, and token-bound reset.
- Persistent gate baseline: 97 HARDCODED trust files and 42 committed AUTO producers.

## Verification evidence

- `npm.cmd run test:architecture` — PASS.
- `npm.cmd run test:providers` — PASS.
- `npm.cmd run test:gates` — PASS, zero findings.
- `npm.cmd run test:grocery` — PASS.
- `npm.cmd run lint:architecture` — PASS.
- `npx.cmd hyperframes --version` — 0.7.55.
- `npm.cmd audit --audit-level=high --omit=optional` — zero vulnerabilities.
- `research/reference_videos/analysis/reference_metrics.json` — five reference records.
- `research/reference_videos/REFERENCE_VIDEO_FORENSICS.md` — direct visual synthesis.

## Exact resume boundary

1. Read `AGENTS.md`, `PRODUCTION_MASTER.md`, `PIPELINE_STATE.md`, and
   `build/STAGE_STATUS.md`.
2. The user runs the explicit `--reapprove-gates` command; an agent must never do it.
3. User supplies EP001 MP3/script and selects `claude-only`, `codex-only`, or
   `claude+codex`.
4. Agent runs `prepare:episode`, declares the mode, runs preflight, then continues
   autonomously from transcription through guarded assembly handoff.
5. The user launches:
   `npm.cmd run run:episode -- EP001`
6. Agent reads only `build/RUN_SUMMARY.md` and follows its exact next action.

No private chat context is required. `.env` remains local and must never be copied,
printed, committed, or summarized.
