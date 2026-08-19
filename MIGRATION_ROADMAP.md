# MIGRATION_ROADMAP — deferred architecture upgrades (suite-shared, synced)

> **Status correction, 2026-08-06.** This file's framing — "blocked until a ≥8GB VRAM GPU lands" —
> is no longer accurate for half its table. TwelveLabs covers shot segmentation, multimodal
> retrieval, reranking, per-shot description and post-render semantic QA as a cloud service with no
> GPU at all. It does not *replace* them at scale: the free tier is 600 minutes **lifetime per key**,
> cumulative, non-refunding on delete (see `TOOLING_DECISIONS.md`), so it is wired as tier-2
> arbitration on contested picks rather than as an indexing stage. Read the rows below as "what a
> local GPU would buy us that a metered cloud call cannot", not as a queue waiting on hardware.
>
> **Status correction, 2026-08-19.** Post-render semantic QA itself is no longer deferred. S27 is
> the live, independently reviewed `semantic-and-visual-qa` stage: a separate multimodal reviewer
> inspects current rendered frames against the hash-bound review sheet/storyboard and a deterministic
> verifier consumes that evidence before delivery may proceed. What remains deferred below is only
> a *local/GPU-backed replacement or supplement* for that already-live S27 capability. Do not build
> a second semantic-QA authority from this roadmap.

Source: the 2026-07 architecture review (`C:\Users\munya\Desktop\Architecture upgrade.md`).
Everything ADOPTABLE on current hardware was adopted 2026-07-13 in cheap-variant form (see
PRODUCTION_MASTER §0d). This file is the concrete plan for the items REJECTED purely for
hardware, so a future machine upgrade unlocks them without re-deriving the design.

## Hardware trigger
Current machine: NVIDIA MX570A (2GB VRAM) + Intel Iris Xe — enough for browser rasterization
and Quick Sync encode, NOT for local multimodal inference (SmolVLM2 alone quotes 5.2GB GPU RAM).
**Unlock condition: a discrete GPU with ≥8GB VRAM** (12GB comfortable: embedder + reranker +
VLM resident together), ≥32GB system RAM recommended for FAISS + decode buffers. CPU-only/
quantized operation was evaluated and rejected: per-episode indexing latency would exceed the
time the pipeline saves.

## The deferred stack (exact per the review doc §11) and what each replaces

| Component | Role | Replaces (current cheap variant) | Slots into (today's files/gates) |
|---|---|---|---|
| **PySceneDetect** (+FFmpeg) | shot segmentation — retrieval unit becomes `file.mp4 00:04.20-00:09.80`, not whole files | contact-strip eyeballing of whole clips (`fetch_stock.mjs --strips`) | new `segment_candidates.py`; feeds the shot catalog; `--strips` step becomes per-shot |
| **Qwen3-VL-Embedding-2B** | multimodal text↔image/video retrieval over indexed shots | keyword query families sent to stock APIs (`query_families` in storyboard.mjs → fetch_stock.mjs) | new `index_media.py`/`retrieve_shots.py` between storyboard draft and fetch; query families become embedding queries; API fetch stays for NEW media acquisition |
| **Qwen3-VL-Reranker-2B** | rerank top-50 → top-15 before agent vision review | agent thumbnail/strip triage + the six agent-scored scorecard dims (`--apply-selections` in fetch_stock/archive/openmedia) | `rerank_media.py` before `_review/candidates.json` is written; scorecard floors stay as the final deterministic gate |
| **FAISS + SQLite shot catalog** | dense-vector index + metadata/license/usage store over ALL owned+downloaded assets | manual "check own libraries first" (§7 Tier 1, briefing inventory listing) | `build/media_catalog/{catalog.sqlite,vectors.faiss}`; briefing.mjs queries it; reset_episode.mjs feeds new episode assets into it; kills re-fetch duplication structurally |
| **SmolVLM2-2.2B** | per-shot descriptions (action, people, setting, mood, motion, colors) written into the catalog | agent-written `verified_action` from contact strips | populates `verified_action`-equivalent at INDEX time; strip review becomes spot-check |
| **LAION CLAP** | semantic audio search ("soft medical interface beep") over assets/bgm + assets/sfx | filename/manifest keyword matching in `fetch_sfx.mjs` + agent listening | audio embedding table in catalog.sqlite; `fetch_sfx.mjs` gains `--semantic` local-first pass before Freesound |
| **MediaPipe Face Detector** | time-indexed `protected_zones.json` per episode (face boxes per frame window) | static TH zone rectangle (audit_layout zone config / audit_geometry.json) | new `detect_zones.mjs` after slice; `audit_layout.mjs` + gen.mjs consume `build/protected_zones.json` when present, static rect stays fallback |
| **WhisperX / faster-whisper INT8** | local word-level ASR + alignment | AssemblyAI (stays FIRST choice; local is quota-outage resilience) | `transcribe_fast.py` upgrade path; engine attestation field already distinguishes engines — no gate change needed |
| **Local post-render semantic QA VLM** | optional local replacement/supplement for S27's already-live independent cloud multimodal frame review | metered/cloud S27 reviewer only when a measured canary proves the local route is cheaper/faster without reducing verdict quality | must feed the existing S27 `review_sheet.json` / `semantic_qa_pass.json` contract and remain producer!=reviewer; it may not create a parallel QA authority |
| **9-subagent roster + MCP plugin packaging** | niche-analyst / script-director / media-retriever / vision-reranker / media-critic / sequence-editor / motion-designer / rights-fact-auditor / semantic-qa as a packaged plugin | single-session direction + the ONE separation that matters most (independent critic subagent, enforced at lock) | `.claude-plugin/` + `agents/*.md`; hooks replace nothing — existing Node gates stay the enforcement |

Migration order when hardware lands: catalog first (PySceneDetect → FAISS/SQLite → Qwen3
embedder), because every other component reads from it; then reranker; then SmolVLM2
descriptions; then CLAP; then MediaPipe zones; then an evidence-gated local S27 reviewer option;
subagent roster last (it is orchestration, not capability).

## 2026-07-14 enforcement clarification

The following are live deterministic safeguards on the current laptop; they are not deferred and
do not require a GPU: no-repeat b-roll scheduling, fail-closed stock-manifest parsing and media
duration probing, provenance checks for every asset actually referenced by `data.mjs`, and a
mandatory generated `render_plan.json` audit. GPU-dependent semantic understanding remains deferred
only as a local implementation option; semantic frame QA itself is live at S27.

## All 15 sections of the review doc, accounted for

| § | Topic | Disposition |
|---|---|---|
| 1 | No turnkey skill; build own plugin | **Adapted-cheaper**: no plugin/MCP packaging (deferred to roadmap); capabilities built directly into the suite's Node tools + skills already in use |
| 2 | Three-layer split (editorial / retrieval / compiler) | **Adopted now** conceptually: semantic beats (editorial) → fetch tools + scorecard (retrieval) → existing deterministic compiler; full model-backed retrieval layer deferred |
| 3 | P0/P1 gap list (incl. weighted channel profile, dynamic face zones, dynamic source tiers, render_plan) | **Adopted now**: channel_profile.json (gate at draft), render_plan.json audit gate, scorecard, candidate volume, strips, compiler, sequence auditor, critic. **Deferred**: MediaPipe time-indexed zones (roadmap). **Rejected-with-reason**: fully dynamic source tiers (preferred/allowed/forbidden per beat) — current per-beat source routing + §7c ladder covers the need without loosening provenance gates; revisit with the catalog |
| 4 | Structured semantic beat system | **Adopted now** verbatim (storyboard.mjs hard gate, schema in build/schemas/) |
| 5 | Intelligent retrieval pipeline (concept expansion → broad fetch → shot segmentation → multimodal retrieval → action verification) | **Adopted-cheaper**: query families + 20-50 over-fetch + contact-strip action verification live now; shot segmentation + embedding retrieval deferred (roadmap) |
| 6 | Multidimensional scorecard | **Adopted now** (all fetch tools, storyboard lock, audit_all, pipeline.contract; no grandfathering; rejectedCandidates mandatory) |
| 7 | Separate director/critic agents | **Adopted now** (independent critic block enforced at lock; full 9-agent roster deferred) |
| 8 | Whole-video sequence optimization | **Adopted-cheaper**: deterministic audit_sequence.mjs penalties at lock; beam-search sequence optimizer deferred until per-beat top-3 candidates exist (needs catalog) |
| 9 | Intelligent motion treatment / motion grammar | **Adopted now** (motionGrammar per profile, Ken-Burns default retired, no-zoom-on-camera-motion gate); intrinsic_motion_score via optical flow deferred (cheap ffmpeg heuristic acceptable future add) |
| 10 | Competitor study upgrade (multi-video, per-section, distributions) | **Adopted now** (EDIT_DNA v2, study_competitor.mjs); full 5-15-video automated reference-set analytics partially manual until catalog exists |
| 11 | Free/local technology stack | **Deferred-to-roadmap** (this file — hardware), except semantic frame QA is already live via the current cloud multimodal S27 route |
| 12 | "Free" definition / FREE_LOCAL / FREE_TIER_CLOUD / PAID_FAST modes | **Rejected-with-reason**: cost-mode taxonomy adds a second mode axis with no enforcement value today — quota alerts + BLOCKED.md already stop paid-path surprises; superseded by the (agent) production_mode system, which IS enforced. Revisit if a genuinely paid media tier is added |
| 13 | New files/tools + plugin structure | **Adopted now**: build/schemas/, build/intelligence/, compile_storyboard.mjs, audit_sequence.mjs. **Deferred**: python retrieval tools, media_catalog/, plugin dirs (roadmap) |
| 14 | Implementation order (steps 1-4) | **Adopted now**: step 1 complete (all eight items). Steps 2-4 map to this roadmap's migration order |
| 15 | Final priority five | **Adopted now: 5 of 5 at the capability level** (semantic beats, shot-level inspection via strips, director/critic separation, scorecard+sequence, post-render semantic QA at S27). A local-GPU semantic-QA implementation remains adoption-gated, not the capability itself. |
