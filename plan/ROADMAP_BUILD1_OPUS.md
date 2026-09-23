# Build-1 roadmap — Opus architect (2026-09-23)

Goal (user): one engine that takes a job (script + narration + channel) and runs S01→S30 unattended to a
verified video, for any episode, project, niche and channel, and produces visuals clearly better than
competitors. EP002's old S15 failure is evidence of a prototype design defect, not a job to rescue.

Hardware envelope: i5-1334U, 16 GB RAM, MX570A 2 GB VRAM + Iris Xe, ~25 GB free disk. Local ML models are
out; CPU tracking/OCR, WebGL (three.js/MapLibre) at modest scene complexity, FFmpeg QSV encode are in.
Disk budget is a first-class constraint (cache eviction + render cleanup required).

Adoption policy override: `TOOLING_DECISIONS.md` / `MIGRATION_ROADMAP.md` gated 3D/maps/advanced
visuals behind "a failing fixture or canary". The user's explicit capability requirement is that
justification. What stays binding: deterministic frame capture, commercially safe rights captured at
fetch, unattended operation, one renderer (HyperFrames) and one QA authority (S27), every asset through
registration/hash/rights/review/census.

## Phase 1 — engine wired to the real pipeline (in progress)
- [x] S01–S30 engine stages committed; evidence mappers for all 30 stages (W08).
- [x] Engine gate in stage_runner (W09-A, observe mode); `npm run engine:run`, `npm run test:engine`.
- [ ] Producer gaps (W10-A/B/C): channel/profile identity, per-check preflight, real audio duration,
      rights/provenance on library/candidate/generated/music/SFX, frameIndex, durable run ids.
- [ ] S05 contract: bounded edge silence (blocked by the auto-mode permission check; needs user approval).

## Phase 2 — reliability: no dead ends, channel-agnostic
- S15/S16/S17 resolution ladder: real footage → treated still/document/context → designed explanatory
  scene (only for explanatory beats) → generated residual → typed, actionable stop. "Resourcing
  exhausted" becomes a routing decision, never a terminal state. Root causes from W12-A.
- Channel-agnostic audit: move every Grocery/episode-specific assumption into channel profile /
  domain strategy config. Add synthetic test channels (e.g. space documentary, landmark/travel history)
  with fixture jobs; tests run the planner/mappers across channels.
- Disk hygiene: media-cache eviction policy + render/intermediate cleanup after S30.
- Engine gate → enforce after the acceptance run proves no false blocks.

## Phase 3 — visual capability layer ("treatments")
A treatment registry: each treatment declares the beat intents it serves, required asset classes,
rights rules, renderer module (HyperFrames sub-composition), and QA checks. S09 plans treatments per beat
from the channel's enabled set; acquisition lanes fetch/register assets; S22 compiles parameters; S23
renders; S27 verifies. Initial treatments:
1. Evidence annotation — highlight/circle/underline/zoom callouts on documents, labels, screenshots;
   targets located by OCR / vision bounding boxes; deterministic draw-on animation.
2. Tracked annotation — labels/rings that follow a subject in video; CPU tracker precomputes keyframes.
3. Maps — MapLibre + Protomaps (key present): pins, routes, region highlights, fly-to camera moves.
4. 3D objects — NASA 3D Resources (public domain), Smithsonian Open Access (CC0, via api.data.gov key),
   Poly Haven (CC0); glTF rendered with three.js inside HyperFrames, deterministic turntable/orbit/zoom.
5. Data visualisation — animated charts for sourced numeric claims (d3 already installed).
6. Archival/primary sources — NASA Images, Library of Congress, Smithsonian, Europeana, DPLA, Internet
   Archive, Wikimedia (keys present), with rights captured at fetch.
7. Existing: brand logos (Logo.dev/Brandfetch), kinetic text, lower thirds, transitions — consolidated
   into the same registry.

## Phase 4 — acceptance
Fresh jobs from raw script+audio, gate in enforce mode: (a) a Grocery Verdict episode, (b) a synthetic
space/landmark channel episode exercising maps/3D/annotations. User confirms before paid provider spend.
