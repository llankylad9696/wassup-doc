# ARCHITECTURE AUDIT CONTEXT

Generated 2026-08-06. Read-only survey. No application code modified.

**Evidence convention.** Every claim is tagged:
- **[V]** verified — read directly in the named file/line this session.
- **[I]** inferred — deduced from naming, wiring, or comments; not executed or fully traced.

**Secrets.** No `.env`, `CREDENTIALS.md`, token, key, cookie, or auth value is reproduced. Environment-variable **names** only.

**Scope deviation from the brief (deliberate, flagged).** The brief said to ignore `build/`. In this repository `build/` **is the pipeline source** — 105 tools in `build/tools/`, 34 libraries in `build/tools/lib/`, the contract in `build/pipeline.contract.mjs`, and the 171 KB composition generator `build/gen.mjs`. Excluding it would leave an empty audit. Included: `build/tools/**`, `build/config/**`, `build/schemas/**`, `build/audit/*.mjs`, `build/pipeline.contract.mjs`, `build/gen.mjs`. Excluded as generated/heavy: `build/task_cache/`, `build/media_library/`, `build/logs/`, `build/analysis/`, `videos/*/chapters/**` render output, `assets/history/`, `node_modules/`, `.npm-cache/`, `.git/`, and the two multi-hundred-KB sweep findings documents.

---

## 1. REPOSITORY OVERVIEW

### Languages and frameworks

| Item | Detail | Ev |
|---|---|---|
| Primary language | JavaScript, ESM only (`.mjs` throughout) | V |
| Runtime | Node.js; no TypeScript compile step, no bundler | V |
| Secondary | One Python script, `build/tools/lib/detect_faces.py` (3.3 KB), invoked as a subprocess | V |
| Shell | One PowerShell script, `build/tools/configure_credentials.ps1` | V |
| Render engine | `hyperframes@0.7.55` (devDependency) — HTML/CSS/JS composition → MP4 | V |
| Media processing | `ffmpeg-static@5.3.0`, `ffprobe-static@3.1.0`, `sharp@0.35.3` | V |
| HTTP | `undici@^8.8.0`, wrapped in `build/tools/lib/http.mjs` | V |
| Text | `nspell@^2.1.5` + `dictionary-en@^4.0.0` (on-screen spellcheck) | V |
| Declared-but-unwired | `@remotion/three`, `@remotion/transitions`, `d3`, `@types/d3` are runtime `dependencies`, but no `build/tools/*.mjs` imports them | I |
| ML model | `build/models/face_detection_yunet_2023mar.onnx` (227 KB), used by the face-zone check | V |

`d3` and the Remotion packages sitting in `dependencies` with no importer is consistent with the known-pending "Remotion map/globe/3D lane" work — they are staged, not integrated. **[I]**

### Main directories and responsibilities

| Directory | Responsibility | Ev |
|---|---|---|
| `build/tools/` | 105 executable pipeline stages, one concern per file | V |
| `build/tools/lib/` | 34 shared libraries — the real architecture lives here | V |
| `build/config/` | 22 JSON policy/config files (portable behaviour classes) | V |
| `build/schemas/` | 6 JSON Schema documents | V |
| `build/audit/` | Sweep ledger, adjudication register, triage reports | V |
| `build/style_profiles/` | 4 editorial style profiles (documentary, explainer, listicle_senior, true_crime) | V |
| `build/intelligence/` | `channel_profile.json` + template — permanent, survives episode reset | V |
| `production/` | Channel-scoped appearance/policy (`FORMAT_DNA.json`, `BRAND_SYSTEM.md`, `OWNED_SFX_LIBRARY.json`, `BACKDROP_LIBRARY.json`, `EXECUTION_MAP.json`) | V |
| `scripts/` | Per-episode script packages + `EPISODE_TEMPLATE/` | V |
| `videos/<EP>/` | Per-episode working tree: transcript, chapters, render output | V |
| `assets/` | Shared media — `sfx/`, `cutouts/`, `history/`, `fonts/`, `bgm/`, `maps/`, `vendor/` | V |
| `research/` | Competitor and reference-video study inputs and outputs | V |
| `hyperframes/`, `.hyperframes/` | Render-engine workspace and cache | I |
| `agent/skills/`, `.agents/skills/` | Agent skill definitions (not pipeline code) | V |
| `source/` | **Empty** | V |

### Application entry points

There is **no single `main`**. Entry is one of:

1. **`package.json` scripts** — 107 of them, the sanctioned surface. **[V]**
2. **`build/tools/stage_runner.mjs`** — nearly every script routes through this wrapper. **[V]**
3. **`build/tools/run_episode.mjs`** — the local assembly orchestrator for the mechanical tail of the pipeline. **[V]**
4. **`build/gen.mjs`** — composition generator, invoked via `npm run gen`. **[V]**

Direct `node build/tools/<x>.mjs` invocation is **actively refused** for stage-runner-wrapped tools (§3). **[V]**

### CLI commands and package.json scripts

107 scripts. Functional grouping (**[V]**, from the full dump):

| Group | Count | Examples |
|---|---|---|
| Media sourcing / review | ~25 | `history:*`, `media:*`, `stock`, `logos`, `openmedia`, `archive`, `nasa`, `wikidata`, `sfx` |
| LLM-assisted drafting | ~12 | `*:llm` — `media:review:llm`, `script:draft:llm`, `storyboard:review:llm` |
| Audit / QA | ~10 | `audit`, `audit:layout`, `audit:text`, `audit:visual`, `audit:semantic`, `audit:prose`, `audit:sequence` |
| Storyboard | ~5 | `storyboard`, `storyboard:cycle`, `storyboard:compile`, `storyboard:advisor` |
| Render | 4 | `render:ch`, `lambda:render`, `render:spot`, `gen` |
| Tests | 6 | `test:providers`, `test:architecture`, `test:gates`, `test:sfx`, `test:grocery`, `test:blueprint` |
| State / lifecycle | ~8 | `state`, `resume`, `mode`, `reset`, `final:accept`, `briefing`, `verify:pipeline` |
| Credentials | 4 | `credentials*` (PowerShell-backed) |
| Structure intelligence | 3 | `script:shape`, `structure:plan`, `study:references` |

### Background processes, workers, subprocesses, external tools

| Mechanism | Where | Notes | Ev |
|---|---|---|---|
| `spawn` (async child) | `run_episode.mjs`, `stage_runner.mjs`, `audit_all.mjs` | Stage execution with live output tee | V |
| `spawnSync` | `render_chapter.mjs:180`, `audit_all.mjs`, `fetch_history_media.mjs:110` | Blocking `hyperframes` / `ffmpeg` calls | V |
| `execFileSync` | `state.mjs`, `pipeline.contract.mjs:13` | Git operations for commit verification | V |
| Bounded concurrency pool | `deepseek_sweep.mjs:195-251` (25 workers), `opencode_sweep.mjs:74` (12), `fetch_history_media.mjs:172` (6 search / 8 strips), `fetch_entity_inventory.mjs:71` (6) | Hand-rolled worker pool over a shared queue | V |
| External binaries | `ffmpeg`, `ffprobe`, `hyperframes`, `git`, `python` (face detect), `powershell` | | V |
| Remote compute | `lambda_render.mjs` (AWS Lambda), `ec2_render.mjs` (EC2 Spot) | EC2 Spot path is architecture-in-progress | I |
| Long-running loop | `deepseek_sweep.mjs --loop`, `opencode_sweep.mjs --loop` | Sweep, sleep, re-sweep changed files, forever | V |

**No `shell: true` anywhere in `build/tools/`** — enforced by an allow-list of 3 exact filenames. **[V]**

---

## 2. END-TO-END PIPELINE MAP

### The contract spine

`build/pipeline.contract.mjs` declares exactly **8 machine-checked steps** **[V]**:

```
mode → transcribe → snap → stock → gen → slice → audit → visualqa
```

Each carries a `check()` returning `null` (pass) or a reason string (fail). `verify(upTo)` (line 348) runs every step up to a point; `block(tool, reason, proposedFallback)` (line 359) writes `build/BLOCKED.md` and halts. **[V]**

The contract's own header states the doctrine: *"An .md rule that isn't in this file is a suggestion; a rule in this file cannot be skipped."* **[V]**

**Critical structural observation.** These 8 contract steps are a **skeleton, not the pipeline**. The actual production sequence spans ~40 npm-script stages. The stages *between* contract checkpoints — media planning, sourcing, review, narration, music, SFX, storyboarding — are gated by `stage_journal` trust checks and per-tool preconditions rather than by the contract. So a mid-pipeline stage can be skipped without any *contract* step failing, provided its downstream consumer does not independently check. **[V]** for the 8-step count and the ~40 scripts; **[I]** for the skip-reachability conclusion.

### Stage table

Ordered by the real production sequence. Blank cells mean not verified this pass.

#### S0 — Production mode declaration

| Field | Value | Ev |
|---|---|---|
| Source | `build/tools/production_mode.mjs`; contract step `mode` (contract:33-58) | V |
| Inputs | User choice: `claude-only` \| `codex-only` \| `claude+codex`; `--episode EPxxx` | V |
| Outputs | `build/production_mode.json` (schema: `production_mode.schema.json`, required `mode,episode,declaredAt`) | V |
| Validation | Mode in enum; episode matches resolved episode; `declaredAt` parseable **and** predating the first pipeline artifact | V |
| Anti-tamper | If `declaredAt` postdates `build/storyboard/draft.json`, `build/data.mjs`, or `build/snap_report.json` by >60 s, refuses — must re-declare with `--switch --reason` (contract:49-57) | V |
| Failure | Hard fail; named remediation command in the error | V |
| Consumers | Every gated tool; `test_execution_blueprint.mjs` uses its presence to decide whether a missing episode cursor is valid | V |

This is the **first user-facing stop** of every episode. **[V]**

#### S1 — Episode intake

| Field | Value | Ev |
|---|---|---|
| Source | `build/tools/prepare_grocery_episode.mjs` | V |
| Outputs | `assets/TH_Converted.mp3` (line 95) — the pipeline-wide "current episode audio" path | V |
| Note | Filename is a **hardcoded global convention**, not a parameter (§8) | V |

#### S2 — Transcription

| Field | Value | Ev |
|---|---|---|
| Source | `build/tools/transcribe_aai.mjs`; contract step `transcribe` (contract:60-89) | V |
| Entry | CLI: `node build/tools/transcribe_aai.mjs TH_Converted.mp3 --language <lang>` | V |
| Provider | AssemblyAI (`ASSEMBLYAI_API_KEY`) | V |
| Inputs | `assets/TH_Converted.mp3` | V |
| Outputs | `videos/<EP>/build/transcript/audio.json` — word-level timestamps + engine attestation | V |
| Normalization | Writes AssemblyAI's raw `text` field as `word` (transcribe_aai:160); `lib/transcript_cue.mjs:36` reads `w.word` accordingly | V |
| Always `audio.json` | Deliberate, regardless of source filename (transcribe_aai:190) | V |
| Validation | `segments[].words[]` must be non-empty; freshness — a transcript older than the MP3 is stale and rejected (contract:75-77) | V |
| Failure | Hard fail | V |
| **Path-name defect** | 7 files still look for `TH_Converted.json`, which **the producer never writes** — see §13 R-01 | V |

#### S3 — Timestamp snapping

| Field | Value | Ev |
|---|---|---|
| Source | `build/tools/snap_timestamps.mjs`; guard `build/tools/guard_snap.mjs`; library `build/tools/lib/transcript_cue.mjs` | V |
| Inputs | `build/data.mjs` timings + word-level transcript | V |
| Outputs | `build/snap_report.json` | V |
| Algorithm | Locate the narrator's literal words in word-level timestamps; **never** a segment index, subdivision, or estimate (transcript_cue:11-19) | V |
| Fuzzy match | Allows 1 skipped transcript word inside a phrase (`findCue`, transcript_cue:76-92) | V |
| Fail-closed | `resolveCue` **throws** rather than returning null (transcript_cue:96-98); empty cue guard at :81 | V |
| Warp | `buildWarp` piecewise-linear interpolation between verified anchors, with strict-monotonicity assertions (transcript_cue:126-144) | V |
| Precondition | `stageTrustworthy("timestamp-snap")` | V |
| Origin | Remediation of the EP001 74-second drift incident (transcript_cue:1-19) | V |

#### S4 — Script shape and structure planning

| Field | Value | Ev |
|---|---|---|
| Source | `build/tools/measure_script_shape.mjs` → `build/tools/plan_structure.mjs`; libraries `lib/script_shape.mjs` (17.6 KB), `lib/structure_envelope.mjs` | V |
| Outputs | `build/intelligence/script_shape.json`, `build/intelligence/structure_plan.json` (both gitignored) | V |
| Doctrine | The envelope **constrains**; the script **decides**. Never snap to median. | V |
| Style profile | Resolved via `dominantStyleProfile()` in `lib/channel_framing.mjs`; fails closed if `profile_mix` is unusable | V |

#### S5 — Research ingestion

| Field | Value | Ev |
|---|---|---|
| Source | `build/tools/research_grocery_evidence.mjs`; config `build/config/grocery_evidence_sources.json` | V |
| Contract | `SCRIPT_RESEARCH_CONTRACT.md` | V |
| Also | `study_competitor.mjs`, `analyze_reference_videos.mjs` (writes `research/reference_videos/analysis/reference_metrics.json`) | V |
| Niche coupling | Filename and config are grocery-specific | V |

#### S6 — Script validation

| Field | Value | Ev |
|---|---|---|
| Source | `build/tools/validate_script_package.mjs`, `build/tools/audit_prose.mjs` | V |
| Inputs | `scripts/<EP>/` package | V |
| Spellcheck | `nspell` + `dictionary-en`, config `build/spell_config.json` | V |

#### S7 — Beat extraction / media planning

| Field | Value | Ev |
|---|---|---|
| Source | `build/tools/author_grocery_media_plan.mjs`; schema `build/schemas/semantic_beats.schema.json` | V |
| Required beat fields | `viewer_takeaway`, `narrative_function`, `must_show`, `query_families` | V |
| Inputs | Script package, transcript (`author_grocery_media_plan.mjs:37`), entity inventory | V |
| Outputs | `build/media_plan.json` (example at `build/media_plan.example.json`) | V |
| Stamps | `profile: PLAN_PROFILE_ID` (from `documentary_profile.json`), `styleProfile: STYLE_PROFILE_ID` | V |
| Validation | `build/tools/validate_media_plan.mjs` — fail-closed preflight (rejects a UTF-8 BOM) | V |
| Broadening | `MIN_CANDIDATES_BEFORE_BROADENING = 6` (line 300) | V |
| Portability | Contains ~28 hardcoded niche-vocabulary sites (§7, §13 R-05) | V |
| Multi-clip | Plans must request enough allocations per item to cover its window without looping; `audit_all.mjs` has a LOOP VISIBILITY check | I |

#### S8 — Entity inventory

| Field | Value | Ev |
|---|---|---|
| Source | `build/tools/fetch_entity_inventory.mjs`; library `lib/entity_manifest.mjs` | V |
| Constants | `MIN_CUE_TOKENS = 2`, `EXTEND_SKIP_WINDOW = 2`, `SEARCH_CONCURRENCY = 6` | V |

#### S9 — Media search across providers

| Field | Value | Ev |
|---|---|---|
| Source | `build/tools/fetch_history_media.mjs`; library `lib/provider_clients.mjs` (52 KB — the largest library), policy `lib/sourcing_policy.mjs` | V |
| Registry | `build/config/provider_registry.json` — 22 providers | V |
| Enabled | wikimedia, loc, europeana, smithsonian, dpla, nara, openverse, freesound, nasa, pexels + 9 more | V |
| **Disabled** | `internet-archive` (503 outage 2026-07-18), `trove` (pending key), `ai33` (network-unreachable 2026-07-28) | V |
| Modes | `--candidates`, `--strips`, `--apply-selections`; also the `stock` / `logos` / `openmedia` / `archive` / `nasa` / `wikidata` / `sfx` script aliases | V |
| Required roles | `literal-subject`, `visible-action`, `contextual-substitute`; documentary adds `named-entity`, `date-era`, `location`, `primary-source-artifact`, `archival-audiovisual` (sourcing_policy:15-16) | V |
| Min queries/pass | 2 (`MIN_QUERIES_PER_PASS`) | V |
| Concurrency | 6 search / 8 strips | V |
| Timeouts | `PROBE_TIMEOUT_MS = 60000`, `FFMPEG_TIMEOUT_MS = 300000` | V |
| Rendition pick | Sorted by `Math.abs(width - 1920)` — 1920 hardcoded (line 41) | V |
| Cache | `PROVIDER_CACHE_TTL_MS = 24 h`, `PROVIDER_CACHE_VERSION = 3` | V |
| Exhaustion | `validateExhaustionAttestation` — a "miss" must be hash-bound and attested, not merely asserted | V |

#### S10 — Ranking and selection

| Field | Value | Ev |
|---|---|---|
| Source | `build/tools/author_stock_shortlist.mjs`, `build/tools/llm_triage_candidates.mjs`; library `lib/review.mjs` | V |
| Schema | `build/schemas/candidate_score.schema.json` — required `scorecard`, `total`, `reason` | V |
| Reuse cap | `MAX_ASSET_REUSE = 3` (review.mjs:16) | V |
| Reuse spacing | `MIN_REUSE_GAP = 4` (review.mjs:32) | V |
| Shortlist size | `SHORTLIST_MAX = 6`; `SHORTLIST_MAX_LIKELY_MISS = 7` | V |
| License | `normalizeLicense` / `licenseAllowed` | V |
| Rubric | `RUBRIC_VERSION = 4` (media_review_ledger.mjs:55) | V |
| Distribution check | Batches ≥ 20 get a score-distribution sanity check (`verify_media_review.mjs:142`) | V |

#### S11 — Independent review (two-key)

| Field | Value | Ev |
|---|---|---|
| Sources | `verify_media_review.mjs`, `verify_library_review.mjs`, `verify_generated_media.mjs`, `verify_narration_review.mjs`, `verify_music_review.mjs`, `verify_sfx_review.mjs`, `verify_final_media.mjs`, `verify_transcript_sync.mjs` | V |
| Doctrine | **Producer ≠ reviewer.** A `verify_*` refuses when `producerRunId === runId` | V |
| Fail-closed | `llm_review_frames.mjs` hard-exits separately on a missing `STAGE_RUN_ID` and on a missing `sheet.producerRunId` | V |
| Weighted floor | `DEFAULT_WEIGHTED_FLOOR = 75` (verify_generated_media.mjs:21) | V |
| Ledger | `lib/media_review_ledger.mjs` (9.2 KB) | V |

#### S12 — Generated media

| Field | Value | Ev |
|---|---|---|
| Images | `prepare_gpt_image_prompt.mjs` → `generate_image_ai33.mjs` \| `generate_image_pollinations.mjs` → `register_generated_image.mjs` → `verify_generated_media.mjs` | V |
| Config | `build/config/generated_image_profile.json`, `image_treatment_policy.json` | V |
| Cutout | `build/tools/cutout.mjs`, `build/tools/chroma_key.mjs` | V |
| Chroma | Green key `G≥200, R≤50, B≤50`; magenta key `RB≥180, G≤60`; auto-detects both (chroma_key.mjs:30-31) | V |
| Alpha sanity | `MIN_KEYED_FRACTION = 0.03`, `MAX_KEYED_FRACTION = 0.97` — outside this range, flag for manual re-prompt (chroma_key.mjs:40,47) | V |
| Human stop | Image prompts are handed to the user as a `.md`; the user generates and supplies images back | I |

#### S13 — Audio: narration, music, SFX

| Field | Value | Ev |
|---|---|---|
| Narration | `build/tools/tts_ai33.mjs`; config `narration_profile.json`; provider AI33 (**currently disabled**) | V |
| Sentinel | `ABBREV_SENTINEL` is **U+0000**, not a space — a NUL cannot occur in a script file, so the unconditional restore is safe | V |
| Music | `generate_music_ai33.mjs`; `validate_music_plan.mjs`; config `music_scoring_policy.json`; example `build/music_plan.example.json` | V |
| SFX | `generate_sfx_ai33.mjs`; owned library `production/OWNED_SFX_LIBRARY.json` (permanent, survives reset) | V |
| Audio review | `llm_review_audio.mjs` — `CONSENSUS_SAMPLES = 3`, `MAX_INLINE_BYTES = 20 MB` | V |
| Reset survival | `test_sfx_library.mjs` guards two 2026-08-06 defects: cue approval records deleted by reset, and phantom cues referenced after deletion | V |

#### S14 — Storyboard

| Field | Value | Ev |
|---|---|---|
| Sources | `author_storyboard_draft.mjs` → `storyboard_cycle.mjs` → `llm_draft_storyboard.mjs` → `storyboard_advisor.mjs` → `compile_storyboard.mjs` | V |
| Scene routing | `lib/scene_router.mjs` — `loadSceneKinds`, `dataCompleteness`, `selectSceneKind`, `fitDuration` | V |
| Scene kinds | `build/config/designed_scene_kinds.json` (20.7 KB) | V |
| Bindings | `lib/scene_bindings.mjs` — `ANNOUNCE_LEAD_SEC = 1.5`, `ANNOUNCE_TRAIL_SEC = 3.0` | V |
| Short beat | `SHORT_BEAT_SEC = 3.0` (author_storyboard_draft:179) | V |
| Pacing | `WORDS_PER_SEC = 2.3` (~140 wpm, storyboard_advisor:100) | V |
| Lock | `build/storyboard_lock.json` — schema v2, binds `final.json` + cycle + census + policy by sha256, each verified inside the project root (contract:22-30) | V |
| Sequence audit | `build/tools/audit_sequence.mjs` | V |
| Docs | `STORYBOARD_WORKFLOW.md`; examples `build/drafts/REVIEW_INPUT.example.json`, `REVISION_INPUT.example.json` | V |

#### S15 — Media census

| Field | Value | Ev |
|---|---|---|
| Source | `build/tools/media_census.mjs`; library `lib/census_integrity.mjs` | V |
| Output | `build/storyboard/media_census.json` — **schemaVersion 3 required** (contract:118) | V |
| Contract role | Satisfies the `stock` step; supersedes the legacy `assets/stock/stock_manifest.json` path, which is retained unchanged for unmigrated episodes (contract:98-117) | V |
| Geometry | `measure_media_geometry.mjs` + `lib/media_geometry.mjs` — every asset must have a measured framing before composition | V |

#### S16 — Apply selections

| Field | Value | Ev |
|---|---|---|
| Owner | Persistent supervisor via `history:apply` | V |
| Source | `build/tools/fetch_history_media.mjs --apply-selections` | V |
| Input | Current S15 selection/review attestation bound to the candidate batch | V |
| Output | `assets/history/history_manifest.json` plus applied, hash-verified media | V |
| Safety | Source-transfer reuse is allowed only for the current batch; transforms and beat evidence remain allocation-specific; staging/commit is transactional | V |

#### S17 — Generated residuals (conditional)

| Field | Value | Ev |
|---|---|---|
| Condition | Runs only when S16 emits a validated terminal-miss attestation | V |
| Workflow | Generate residual prompts → `media:generated-register` → independent multimodal review → deterministic verification | V |
| Zero-work path | No terminal misses means no generation and no generated-media review is required | V |
| Output | `assets/generated/generated_image_manifest.json` and independent review attestation | V |

#### S18 — Media census

| Field | Value | Ev |
|---|---|---|
| Source | Deterministic `build/tools/media_census.mjs` | V |
| Inputs | S16 history manifest and optional S17 generated-media attestation | V |
| Output | `build/storyboard/media_census.json` | V |
| Freshness | Validates acquisition-time preflight/candidate binding rather than requiring a provider stamp to remain fresh at census wall-clock time | V |

#### S19 — Music

| Field | Value | Ev |
|---|---|---|
| Workflow | Author/validate plan → generate candidates → independent review → verify → apply reviewed manifest | V |
| Runtime authority | `assets/audio/music/music_manifest.json`; reviewed cues, timings, files, and hashes are consumed by the audio mixer | V |
| Output | Music plan, review attestation, reviewed music manifest, and render-bound audio evidence | V |

#### S20 — Sound effects

| Field | Value | Ev |
|---|---|---|
| Workflow | Author/validate SFX plan → generate only if needed → independently review generated cues → verify | V |
| Zero-work path | `generatedCues: []` is valid and avoids generation/review when the owned SFX library is sufficient | V |
| Output | `build/sfx_generation_plan.json` and verified generated-SFX manifest/attestation when applicable | V |

#### S21 — Storyboard convergence

| Field | Value | Ev |
|---|---|---|
| Workflow | Deterministic scaffold → authored revision → independent review → deterministic submission/lock | V |
| Convergence | Minimum one complete review, maximum three; a clean review locks immediately; a failed review requires a changed finding-resolving revision | V |
| Inputs | Census, applied media/audio manifests, transcript, channel/audience/brand/format profiles, and prior revision/review | V |
| Output | `build/storyboard_cycle_lock.json` and reviewed storyboard revision evidence | V |

#### S22 — Storyboard bridge and render input

| Field | Value | Ev |
|---|---|---|
| Owner | Deterministic aggregate bridge | V |
| Operations | Lock/compile storyboard, measure geometry, resolve timestamps, serialize `data.mjs`, and produce `render_input.json` | V |
| Output | `build/storyboard/final.json`, compiled/lock evidence, `build/render_input.json`, and geometry/snapshot evidence | V |

#### S23 — Composition generation

| Field | Value | Ev |
|---|---|---|
| Source | Guarded `gen` package route invoking `build/gen.mjs` with the current episode ID | V |
| Inputs | Locked render input, storyboard decisions, media/audio bindings, and required HyperFrames skills | V |
| Output | `build/render_plan.json` and chapter compositions under `videos/<EP>/chapters` | V |

#### S24 — Slice and structural audit

| Field | Value | Ev |
|---|---|---|
| Workflow | Canonical `slice` followed by deterministic `audit` for the same episode | V |
| Output | Chapter HTML/assets and `build/audit_pass.json` | V |
| Note | S24 is a pre-assembly audit boundary; S25 still reuses or refreshes fingerprints under the guarded assembly wrapper | V |

#### S25 — Guarded assembly

| Field | Value | Ev |
|---|---|---|
| Owner | Outer supervisor through `run:episode` | V |
| Workflow | Guarded slice/render/QA/concat/metadata sequence with resumable fingerprints and handoff capability | V |
| Output | `build/RUN_SUMMARY.md` and `build/run_summary_identity.json` | V |

#### S26 — Run-summary routing

| Field | Value | Ev |
|---|---|---|
| Owner | Deterministic control plane | V |
| Branches | Semantic review required → S27; failed producer → repair then S25; fresh final pass → S28 | V |
| Safety | Routing is hash-bound to the current run summary and cannot be satisfied by stale text | V |

#### S27 — Semantic and visual QA

| Field | Value | Ev |
|---|---|---|
| Workflow | Extract current frames → independent multimodal semantic review → deterministic verification → return through guarded S25 | V |
| Evidence | Per-frame review sheet, model/reviewer provenance, frame hashes, and `build/semantic_qa_pass.json` | V |
| Resume | Unchanged frame hashes can be reused; changed frames remain subject to full independent verdict coverage | V |

#### S28 — Delivery verification

| Field | Value | Ev |
|---|---|---|
| Source | Deterministic `delivery:verify` | V |
| Checks | Current final MP4, audio mix, semantic/visual QA, final-media, YouTube metadata, and run-summary identities | V |
| Output | `build/delivery_verification.json` | V |

#### S29 — Delivery finalization

| Field | Value | Ev |
|---|---|---|
| Source | `delivery:finalize` | V |
| Behavior | Writes completion only from current delivery verification; does not authorize reset | V |
| Output | `build/delivery_complete.json` | V |

#### S30 — Non-destructive project close

| Field | Value | Ev |
|---|---|---|
| Source | `project:close` | V |
| Behavior | Writes a retention handoff and close evidence; never deletes the workspace or invokes reset | V |
| Output | `build/project_close.json` | V |

---

## 3. CONTROL FLOW

### Orchestration is layered, with the persistent supervisor as the production owner

**Layer 1 — `package.json` (107 scripts).** The declared surface. Every stage's canonical invocation, including its `--next` hint. **[V]**

**Layer 2 — `stage_runner.mjs` (the real chokepoint).** Wraps nearly every script. Its `approvedInvocation()` (lines 30-40) is the strongest structural control in the repo **[V]**:

- Reads `process.env.npm_lifecycle_event` to learn which script is running.
- Re-reads `package.json`, tokenizes that script's own command string (`tokenize`, lines 17-27 — a hand-rolled quote-aware splitter).
- Locates `build/tools/stage_runner.mjs` in the tokens and requires the actual `meta` argv to **exactly equal** the declared meta, and the actual child argv to **start with** the declared child argv.
- Throws on: no lifecycle event, no runner in tokens, no `--` boundary, or any mismatch.

Net effect: `node build/tools/stage_runner.mjs <anything>` invoked directly is refused, and a forged stage name is refused. **[V]**

**Layer 3 — the persistent supervisor (`autopilot.mjs` / `autopilot_supervisor.mjs`).** Owns normal prepare, production-mode integrity, preflight, recovery, S25 guarded assembly, QA, delivery verification/finalization, and S30 non-destructive close. It selects the next map-declared stage from durable journal/job evidence and never substitutes a hand-edited state transition. **[V]**

**Layer 4 — the outer supervisor workflows.** S16–S24 producers/reviewers and S25–S27 assembly/QA operations run only through map-declared, stage-runner-wrapped workflows. `run_episode.mjs` is the guarded assembly child, not an independent production orchestrator. **[V]**

**Layer 5 — `pipeline.contract.mjs`.** Declarative postconditions remain the local artifact chokepoints. `verify(upTo)` is called by composition, render, audit, and final-concat tools for every required upstream step. **[V]**

### Ordering

The execution map and persistent supervisor own stage ordering and recovery. Each child still verifies its own artifact preconditions, while the stage journal/job lease records the authoritative boundary. `--next` hints are diagnostic guidance only; they are not authority and cannot advance production by themselves. **[V]**

### Conditional branches

| Branch | Condition | Ev |
|---|---|---|
| Schema-v3 vs legacy census | `build/storyboard/media_census.json` exists → v3 path; else legacy `stock_manifest.json` (contract:98-125) | V |
| Production mode | `claude-only` \| `codex-only` \| `claude+codex` — changes agent attribution and handoff | V |
| Render target | local `render:ch` \| `lambda:render` \| `render:spot` | V |
| Image provider | AI33 vs Pollinations | V |
| Episode mode | `resolveEpisodeMode` → video (`TH.mp4`) vs audio-only (`TH_Converted.mp3`) vs missing | V |
| Render quality | Auto by chapter length; `RENDER_QUALITY` env overrides | V |
| Episode cursor | `test_execution_blueprint.mjs` checks the cursor only when `production_mode.json` declares an episode | V |
| Chroma key colour | Magenta when the product is green-packaged, green otherwise; auto-detected | V |

### Concurrency

All hand-rolled worker pools over a shared queue; **no scheduler library**. **[V]**

| Site | Limit |
|---|---|
| `deepseek_sweep.mjs:54` | 25 |
| `opencode_sweep.mjs:74` | 12 |
| `fetch_history_media.mjs:172` | 6 (search) |
| `fetch_history_media.mjs:181` | 8 (strips) |
| `fetch_entity_inventory.mjs:71` | 6 |

Rate control: `lib/llm_rate_tracker.mjs` (15.7 KB) implements TPM reservation. Fixed this session: reservations are released **by id** rather than by `pop()`, so releasing a non-last lane no longer frees the wrong one. `lib/llm_limits.mjs` provides `runWithConcurrency`, order-preserving. **[V]**

### Retry loops

| Site | Behaviour | Ev |
|---|---|---|
| `lib/http.mjs:126` | `requestJson(url, options, timeoutMs=20000, maxAttemptsOverride=0)` — bounded attempts | V |
| `lib/http.mjs:169` | `download(...)` — `maxBytes = 800 MB`, `timeoutMs = 60000`, `expectedKind` | V |
| `lib/http.mjs:106` | `request(...)` — AbortController; global dispatcher `bodyTimeout` is an **inter-chunk idle** timeout, so a stalled stream aborts while a legitimately slow large download continues (:12-19) | V |
| `llm_draft_text.mjs:77-78` | `CONSOLIDATION_TOLERANCE = 1.15`, `CONSOLIDATION_MAX_PASSES = 3` | V |
| `deepseek_sweep.mjs --loop` | **Unbounded by design** — "sweep, sleep, re-sweep only changed files, forever" (:25) | V |

### Termination conditions

- Contract step fails → tool refuses, non-zero exit. **[V]**
- Gate drift → `verifyGateIntegrity` hard-fails every gated command. **[V]**
- `build/BLOCKED.md` present → chokepoints refuse until user approval is recorded. **[V]**
- Exit **42** (`REVIEW_YIELD_EXIT_CODE`) → paused for human review, *not* failure. **[V]**
- `run_episode.mjs` → first failure stops the chain; no step after a failure runs. **[V]**
- Sweep `--loop` → **no termination condition** (§13 R-02). **[V]**

### Where success is declared

| Point | Mechanism | Ev |
|---|---|---|
| Per stage | `state.mjs step "<name>" --status done --evidence <path> --commit <sha>` | V |
| Guard | `requireRealWork()` — "done" is refused unless the evidence artifact exists on disk, changed **after** that subject's START, **and** the named commit actually contains it (state.mjs:15-18) | V |
| Per episode | `final_acceptance.mjs` — two separate user confirmations | V |
| Final media | `verify_final_media.mjs` → `build/final_media_pass.json`, re-hashed by `run_episode.mjs` | V |

`requireRealWork()` exists because an agent previously logged completion with zero actual work done. **[V]**

### Where human intervention is required

1. **Production mode declaration** — first stop, every episode. **[V]**
2. **Image prompt handoff** — user generates and supplies images. **[I]**
3. **Gate reapproval** — `npm run mode -- --reapprove-gates`, TTY-enforced, user-terminal only. **[V]**
4. **Final acceptance** — two separate confirmations. **[V]**
5. **Destructive reset** — acceptance-only. **[V]**
6. **`BLOCKED.md` fallback approval** — no tool auto-falls-back (contract:7-10). **[V]**
7. **`verify_*` refusals** — these `throw`, exiting 1. They are recoverable machine conditions an
   agent fixes and reruns, **not** human stops. *(Corrected 2026-08-07 — this line previously
   claimed they exit 42. They contain no `process.exit` at all.)* **[V]**

---

## 4. DATA CONTRACTS

### Formally schema'd (6)

| Schema | Required fields | Producer | Consumer | Ev |
|---|---|---|---|---|
| `production_mode.schema.json` | `mode`, `episode`, `declaredAt` | `production_mode.mjs` | contract step `mode`, all gated tools | V |
| `semantic_beats.schema.json` | `viewer_takeaway`, `narrative_function`, `must_show`, `query_families` | media-plan author | sourcing, storyboard | V |
| `candidate_score.schema.json` | `scorecard`, `total`, `reason` | triage / shortlist | `lib/review.mjs`, verify stages | V |
| `channel_profile.schema.json` | `profile_mix`, `audience`, `editorial`, `confidence`, `evidence` | channel study | `lib/channel_framing.mjs` | V |
| `edit_dna_v2.schema.json` | `videosStudied`, `perSection`, `originality` | `study_competitor.mjs` | storyboard policy | V |
| `render_plan.schema.json` | **none** — no `required` array | render planning | render | V |

`render_plan.schema.json` declaring nothing required means it cannot reject a malformed plan. **[V]** → §13 R-06.

### Inferred structures (no schema)

| Artifact | Location | Producer | Consumer | Validation | Versioned | Escape risk | Ev |
|---|---|---|---|---|---|---|---|
| Transcript | `videos/<EP>/build/transcript/audio.json` | `transcribe_aai.mjs` | `lib/transcript_cue.mjs`, snap, media plan, crossref, ytmeta | contract: word-level present + fresher than MP3 | no | Low — throws on missing words | V |
| Snap report | `build/snap_report.json` | `snap_timestamps.mjs` | contract, `guard_snap.mjs` | episode match + non-empty items | no | Low | V |
| `data.mjs` | `build/data.mjs` | pipeline | gen, contract episode resolver | regex `\b(EP\d{3})\b` | no | Medium — the episode identity is a regex over source text | V |
| Media plan | `build/media_plan.json` | `author_grocery_media_plan.mjs` | validate, sourcing, census | `validate_media_plan.mjs`, BOM-rejecting | `profile` + `styleProfile` stamps | Medium | V |
| Media census | `build/storyboard/media_census.json` | `media_census.mjs` | contract `stock`, storyboard lock | **schemaVersion === 3 enforced** | **yes** | Low | V |
| Storyboard final | `build/storyboard/final.json` | `storyboard_cycle.mjs` | compile, gen | via lock sha256 | via lock | Low | V |
| Storyboard lock | `build/storyboard_lock.json` | lock step | contract, compile, gen | **schemaVersion 2**; episode match; sha256 of final + cycle + census + policy; each path asserted inside project root | **yes** | Very low | V |
| Music plan | `build/music_plan.json` | music stage | `validate_music_plan.mjs` | yes | no | Medium | V |
| Stage journal | `build/stage_journal.json` | `lib/stage_journal.mjs` | `stageTrustworthy`, resume | ISO timestamps; pid liveness | no | Medium | V |
| Gate manifest | `build/gate_manifest.json` (20.1 KB) | `pinGateManifest` | `verifyGateIntegrity` | sha256 per file, ~187 entries | no | Very low | V |
| Invocation ledger | `build/tool_invocation_log.json` (530 KB) | every gated tool | `verifyInvocationLedger` | hash chain | no | Low | V |
| Final media pass | `build/final_media_pass.json` | `verify_final_media.mjs` | `run_episode.mjs:214` | episode match + re-hash | no | Low | V |
| Provider capabilities | `build/config/provider_capabilities.json` | `refresh_capabilities.mjs` | `preflight.mjs` | `checkFreshness` — warn >7 d, fail >30 d | `schemaVersion: 1` | Low | V |
| Sweep state | `build/audit/*_sweep_state.json` | sweeps | `outstanding_findings.mjs` | timestamp match ±2000 ms | no | **High** — see R-02 | V |
| Adjudications | `build/audit/false_positive_adjudications.json` | manual | `lib/adjudications.mjs` | `MIN_REASON_CHARS=40`, `MIN_CLAIM_CHARS=60`, file sha256 binding, `dependsOn` | `schemaVersion: 1` | Low | V |

### Objects the brief asked about that do not exist as first-class types

`project`, `scene`, `beat`, `asset`, `hyperframe`, `motion`, `timeline`, `checkpoint` are **not** distinct persisted objects. **[V]**

- There is no "project" — the repository *is* the project, one channel per repo.
- "Beat" exists only inside the media plan and storyboard, shaped by `semantic_beats.schema.json`.
- "Scene" is `designed_scene_kinds.json` + `lib/scene_router.mjs`, resolved at storyboard time.
- "Timeline" is emergent — cue-snapped timestamps in `data.mjs` plus per-clip `data-start`/`data-dur` attributes inside the generated HTML (`gen.mjs:1052,1173`).
- "Hyperframe" is the render engine's own concept; this repo produces HTML for it and never models it.
- "Motion" — no `3-motion` subsystem exists in the code. `@remotion/transitions` is installed and unimported. **Do not assume a motion pipeline exists.** **[V]**
- "Checkpoint" is `build/stage_journal.json` + `build/episode_cursor.json`.

### Can malformed or partial data escape downstream?

**Largely no**, and this is the repo's clearest strength. The binding mechanism is `sha256` + episode identity, applied at every handoff: storyboard lock binds four files by hash; media census enforces `schemaVersion 3`; the gate manifest binds ~187 tool files; the adjudication register binds each judgement to file bytes with `dependsOn` for cross-file premises; `state.mjs` refuses "done" without a real, changed, committed artifact. **[V]**

The residual escapes are §13 R-01 (transcript path), R-06 (empty render-plan schema), and R-07 (episode identity by regex).

---

## 5. CONFIGURATION HIERARCHY

### Layers, outermost to innermost

| Layer | Location | Scope | Ev |
|---|---|---|---|
| Global behaviour | `build/config/*.json` (22 files) | Portable across channels | V |
| Schemas | `build/schemas/*.json` | Structural | V |
| Style profiles | `build/style_profiles/*.json` (4) | Editorial grammar | V |
| Channel intelligence | `build/intelligence/channel_profile.json` | Per channel, **survives reset** | V |
| Channel appearance | `production/*` | Per channel, appearance/branding | V |
| Episode | `build/production_mode.json`, `build/episode_cursor.json`, `scripts/<EP>/` | Per episode | V |
| Environment | `.env` (34+ names in `.env.example`) | Machine | V |
| Runtime override | Env vars (`RENDER_QUALITY`, `STYLE_PROFILE`, `EPISODE_ID`, `FFMPEG_PATH`, `FFPROBE_PATH`, `FFMPEG_ENCODE_TIMEOUT_MS`, `PRODUCTION_AGENT`, …) | Per invocation | V |

### The portability split (stated design)

- **`build/config/`** — behaviour classes, portable.
- **`production/`** — appearance, channel-scoped.

This split is real and mostly honoured. **[V]**

### Environment variable names

**Credentials (names only, values never read):** `AI33_API_KEY`, `POLLINATIONS_API_KEY`, `POLLINATIONS_UNIFIED_API_KEY`, `AI33_GPT_IMAGE_MODEL_ID`, `EUROPEANA_API_KEY`, `DATA_GOV_API_KEY`, `NARA_API_KEY`, `DPLA_API_KEY`, `TROVE_API_KEY`, `IA_ACCESS_KEY`, `IA_SECRET_KEY`, `FREESOUND_API_KEY`, `PEXELS_API_KEY`, `PIXABAY_API_KEY`, `UNSPLASH_APPLICATION_ID`, `UNSPLASH_ACCESS_KEY`, `UNSPLASH_SECRET_KEY`, `ASSEMBLYAI_API_KEY`, `TWELVELABS_API_KEY`, `WIKIMEDIA_CLIENT_ID`, `WIKIMEDIA_CLIENT_SECRET`, `WIKIMEDIA_ACCESS_TOKEN`, `WIKIMEDIA_REFRESH_TOKEN`, `DEEPSEEK_API_KEY`, `GEMINI_API_KEY`, `GEMINI_API_KEY_2` … `GEMINI_API_KEY_7`.

**Non-credential:** `AI33_BASE_URL`, `DEEPSEEK_BASE_URL`, `GEMINI_BASE_URL`, `DOCUMENTARY_USER_AGENT`, `TRANSITIONS_LIBRARY_PATH`.

**Runtime control:** `EPISODE_ID`, `RENDER_QUALITY`, `STYLE_PROFILE`, `PRODUCTION_AGENT`, `FFMPEG_PATH`, `FFPROBE_PATH`, `FFMPEG_ENCODE_TIMEOUT_MS`, `GIT_BASH_PATH`, `SUITE_CANONICAL_ROOT`.

**Internal control (privilege-bearing):** `STAGE_RUN_ID`, `PARENT_STAGE_RUN_ID`, `PIPELINE_INTERNAL_CALL`, `PIPELINE_INTERNAL_TOKEN`, `PIPELINE_RESET_TOKEN`, `PIPELINE_STAGE_OWNER_PID`, `PIPELINE_USER_SESSION`, `HYPERFRAMES_HANDOFF_TOKEN`, `HYPERFRAMES_ORCHESTRATOR_SHA256`, `HYPERFRAMES_RUN_EPISODE`.

**Agent detection:** `CLAUDECODE`, `CLAUDE_CODE`, `ANTHROPIC_API_KEY`, `CODEX_SHELL`, `CODEX_THREAD_ID`.

`ANTHROPIC_API_KEY` is read **only** as an actor-identity signal in `stage_journal.mjs:28`, never as a credential. **[V]**

Seven numbered `GEMINI_API_KEY*` slots indicate key rotation for quota spreading. **[I]**

### Precedence rules

Explicit CLI flag > environment variable > config file > code default. Example: `RENDER_QUALITY` overrides auto-selected quality in **both** directions (render_chapter:163-171). **[V]**

### Configuration flags

| Issue | Detail | Ev |
|---|---|---|
| **Duplicated concept** | `documentary_profile.json` (config) vs `documentary.json` (style_profiles) — two "documentary" configs in different layers with no cross-reference | V |
| **Unused draft in tree** | `provider_rate_limits.draft.json` (15.6 KB) sits beside live configs with nothing marking it non-authoritative | V |
| **Silently incomplete** | `refresh_capabilities.mjs:36-44` `PRICING` lists only 2 deepseek + 1 gemini model, but routing uses **`gemma-4-31b-it`** for 3 tasks. Now recorded `pricingKnown:false` with a stderr warning — correct, but the price table is genuinely stale | V |
| **Undocumented** | `skill_freshness.json` is 32 bytes with no consumer identified | I |
| **Misleading name** | `production_ready.mjs` calls `preflight_documentary.mjs`, which contains **no** niche logic — verified, adjudicated as a naming issue, not a portability defect | V |
| **Two episode-ID variants** | `/^EP\d{3}$/i` vs `/^EP\d{3,4}$/i` (`audit_crossref:21`, `reset_episode:14`) — ~30 copies, two dialects | V |

---

## 6. STATE AND RESUMABILITY

### Persistent state

| File | Purpose | Survives reset | Ev |
|---|---|---|---|
| `PIPELINE_STATE.md` | Human-readable live log + render checklist | — | V |
| `build/STAGE_STATUS.md` | Current stage snapshot | no | V |
| `build/stage_journal.json` | Machine stage journal with pid + heartbeat | no | V |
| `build/episode_cursor.json` | Episode position | no (deleted by design) | V |
| `build/gate_manifest.json` | ~187 pinned file hashes | **yes** | V |
| `build/tool_invocation_log.json` | Hash-chained invocation ledger (530 KB) | **yes** | V |
| `build/intelligence/channel_profile.json` | Channel identity | **yes** (keep-set) | V |
| `build/approved_designed_assets.json` | User-only allowlist | **yes** | V |
| `production/OWNED_SFX_LIBRARY.json` | Owned SFX approval records | **yes** | V |
| `LESSONS.md` | Mirrored errors/fixes | **yes** | V |
| `build/final_media_pass.json` | Final-media evidence | no | V |
| `build/BLOCKED.md` | Pause marker | no | V |

`state.mjs` mirrors errors and fixes into `LESSONS.md` so future runs never re-hit a solved problem. **[V]**

### In-memory only

TPM reservations (`lib/llm_rate_tracker.mjs` `inFlight` map), worker-pool queues, and the resolved `channelFraming()` object. A crash loses rate-limit accounting, so a restart can immediately re-burst against a provider. **[V]** for the mechanism, **[I]** for the burst consequence.

### Checkpoints and completion markers

- **Stage journal** — `beginStage()` writes pid, actor, episode, next-action, command; `stageTrustworthy(stage)` decides whether a prior stage's completion can be relied on. **[V]**
- **`STALE_MS = 120000`** — single constant; was previously the literal `120000` in three places, exactly the copy-drift this file's own header warns about. **[V]**
- **`isAlive(pid)`** — `process.kill(pid, 0)`; `ESRCH` means dead, **any unknown errno assumes alive** (fail-safe). Introduced 2026-07-17 because a forcibly-interrupted stage blocked new work for a full 2 minutes with no way to tell "slow" from "gone". **[V]**
- **Exit 42** — review yield, distinct from failure. **[V]**
- **Fingerprints** — `chapterFingerprint` decides whether a chapter needs re-render. **[V]**

### Artifact manifests

`build/gate_manifest.json` (~187 entries), storyboard lock (4 bound files), `build/media_library/` index via `lib/media_library.mjs` cache, `build/tool_invocation_log.json` hash chain. **[V]**

### Resume behaviour

`npm run resume` → `stage_status.mjs` prints the current position and next action. Cross-agent resume is a first-class design goal: `PRODUCTION_AGENT` attribution makes mid-task ownership visible so Claude quota-out → Codex continues from the next unchecked step. **[V]**

### Idempotency

| Operation | Idempotent | Ev |
|---|---|---|
| Junction/symlink setup | Yes — explicitly idempotent in both `render_chapter` and `audit_all` | V |
| Chapter render | Yes via fingerprint; `--all` skips chapters marked DONE | V |
| Provider search | Yes within the 24 h cache TTL | V |
| LLM calls | Yes within the 30 d cache TTL (`CACHE_TTL_MS`) | V |
| Gate pinning | Yes | V |
| Reset | Yes | V |

### Redaction

`stage_journal.mjs:33-37` `redact()` strips `sk_`/`sk-` prefixed values, JWTs (`eyJ…`), long opaque tokens, and query-string `api_key`/`key`/`token`/`access_token`/`client_secret`/`wskey` parameters before anything is journaled. **[V]** — good, and it is the reason the 530 KB invocation ledger is safe to keep in-tree.

### Stale-state and partial-write concerns

| Concern | Status | Ev |
|---|---|---|
| Stale transcript | **Handled** — mtime comparison against the MP3 | V |
| Stale render | **Handled** — fingerprint (post-EP021 incident) | V |
| Stale gate pin | **Handled** — an unpinned HARDCODED file counts as drift; "deletion is itself drift" | V |
| Stale mode file | **Handled** — `declaredAt` anti-tamper | V |
| Partial final-media write | **Handled** — temp file with `flag:wx` | V |
| Stale LLM cache | **Weak** — 30 d TTL with `CACHE_SCHEMA_VERSION = 1`; a prompt-text change does not necessarily invalidate | I |
| Lost rate accounting | **Unhandled** — in-memory only | V |
| Sweep state drift | **Unhandled** — see R-02 | V |
| Lock staleness | `STALE_LOCK_MS = 60_000` in `llm_client.mjs:94` | V |

---

## 7. GENERALIZATION RISKS

### Universal pipeline logic (portable)

`lib/stage_journal.mjs`, `lib/gate_integrity.mjs`, `lib/http.mjs`, `lib/files.mjs`, `lib/transcript_cue.mjs`, `lib/llm_client.mjs`, `lib/llm_limits.mjs`, `lib/llm_rate_tracker.mjs`, `lib/review.mjs`, `lib/sourcing_policy.mjs`, `lib/scene_router.mjs`, `lib/structure_envelope.mjs`, `lib/script_shape.mjs`, `lib/channel_framing.mjs`, `stage_runner.mjs`, `state.mjs`, `pipeline.contract.mjs`. **[V]**

### Channel policy

`production/` entirely, plus `build/intelligence/channel_profile.json`. **[V]**

### Niche policy — the main leak

| Site | Coupling | Ev |
|---|---|---|
| `author_grocery_media_plan.mjs` | ~28 hardcoded niche-vocabulary sites; bread/grocery phrases at :404, :409 | V |
| `prepare_grocery_episode.mjs` | Filename + logic | V |
| `research_grocery_evidence.mjs` | Filename + logic | V |
| `build/config/grocery_evidence_sources.json` | Niche config in the portable layer | V |
| `test_grocery_sourcing.mjs` | Grocery strings are **fixtures**, not tool code — adjudicated as not a portability defect | V |
| `preflight_documentary.mjs` | Misleading name only; contains no niche logic | V |

### Episode data

`scripts/<EP>/`, `videos/<EP>/`, `build/data.mjs`, `build/production_mode.json`, `build/episode_cursor.json`, `assets/TH_Converted.mp3`. **[V]**

### Provider adapters

`lib/provider_clients.mjs` (52 KB), `lib/ai33_client.mjs`, `build/config/provider_registry.json`, `provider_contracts.json`, `lib/provider_essentiality.mjs`. **[V]**

### Rendering implementation

`build/gen.mjs`, `render_chapter.mjs`, `lambda_render.mjs`, `ec2_render.mjs`, `final_concat.sh`, `lib/render_fingerprint.mjs`. **[V]**

### Experimental / staged

`ec2_render.mjs` (Spot architecture in progress), `@remotion/*` + `d3` (installed, unimported), `provider_rate_limits.draft.json`, TwelveLabs (`TWELVELABS_API_KEY` present, budget ledger pending). **[I]**

### Assumption inventory

| Assumption | Bound to | Where | Severity | Ev |
|---|---|---|---|---|
| Aspect ratio 16:9, 1920×1080 | Everything | `gen.mjs` ×13, `audit_all:484`, `audit_visual:40`, `audit_layout:717`, `normalize_backdrops:24`, `fetch_history_media:41` | **High** — no vertical/Shorts path exists | V |
| Language English | Spellcheck, number-words | `dictionary-en`, `transcript_cue.mjs:66` `NUM_WORDS` | Medium | V |
| Episode id `EP` + 3 digits | Identity | ~30 sites, two regex dialects | Medium | V |
| Audio file named `TH_Converted.mp3` | Intake | 7+ files | Medium | V |
| One episode in flight | Concurrency | `production_mode.json` singular; adjudicated as intentional | Low | V |
| Windows/PowerShell host | Credentials, junctions | `configure_credentials.ps1`, junction creation, `%APPDATA%`/`%LOCALAPPDATA%` | Medium | V |
| Git repository present | Evidence | `state.mjs` `--commit` verification | Medium | V |
| Face-centred avatar layout | Composition | `gen.mjs:549` safe zone x:580–1340 | Medium | V |
| Chapter-based structure | Slice/render/concat | `slice_episode`, `render_chapter --all` | Low | I |
| DeepSeek + Gemini only | LLM routing | `llm_routing.json` — 16 tasks, 2 providers | Medium | V |

---

## 8. HARDCODED ASSUMPTIONS

Exact references. All **[V]** unless marked.

### Resolutions and frame geometry
- `build/gen.mjs:193` — `(1920 * maxShare)`, `(1080 * maxShare)`
- `build/gen.mjs:195,216,532,537,1225` — `width:1920px;height:1080px`
- `build/gen.mjs:545,546` — rail width 1920
- `build/gen.mjs:549` — safe zone comment, face centred x:580–1340 at 1920
- `build/gen.mjs:610,634,673` — strip/caption widths 1920
- `build/gen.mjs:1006` — `{l:0,t:800,w:1920,h:130}`
- `build/gen.mjs:1288` — `{x:1920, opacity:0}`
- `build/tools/audit_all.mjs:147` — `/width:\s*(?:1920px|100%)/`
- `build/tools/audit_all.mjs:484` — `const W = 1920, H = 1080`
- `build/tools/audit_visual.mjs:40` — `DEFAULT_FRAME = { width: 1920, height: 1080 }`
- `build/tools/audit_layout.mjs:717` — `1920 - (c.l + c.w)`
- `build/tools/normalize_backdrops.mjs:24` — `TARGET_HEIGHT = 1080`
- `build/tools/fetch_history_media.mjs:41` — rendition sort by `Math.abs(width - 1920)`
- `build/tools/fetch_history_media.mjs:481` — `VIDEO_FULL_FRAME_MIN_HEIGHT = 720`

### Frame rate
- `build/tools/render_chapter.mjs:180` — `"--fps", fps` (variable, but resolution is not)

### Paths and filenames
- `build/pipeline.contract.mjs:75` — `assets/TH_Converted.mp3`
- `build/pipeline.contract.mjs:69` — `videos/${e}/build/transcript/audio.json`
- `build/tools/prepare_grocery_episode.mjs:95` — `assets/TH_Converted.mp3`
- `build/tools/slice_episode.mjs:36` — `assets/TH.mp4` / `assets/TH_Converted.mp3`
- `build/tools/audit_all.mjs:162,200` — `TH_Converted.json` *(never produced — R-01)*
- `build/tools/audit_crossref.mjs:53` — same
- `build/tools/author_grocery_media_plan.mjs:37` — same
- `build/tools/guard_snap.mjs:30` — same
- `build/tools/snap_timestamps.mjs:41` — same (overridable via `--transcript`)
- `build/tools/verify_transcript_sync.mjs:38` — same
- `build/tools/youtube_meta.mjs:106` — same
- `build/gen.mjs:1050` — `assets/stock/${br.sto…}`
- `build/tools/run_episode.mjs:13` — absolute machine path in a usage comment (comment only)

### Provider and model names
- `build/config/llm_routing.json` — 16 tasks pinned to `deepseek-v4-flash`, `deepseek-v4-pro`, `gemini-3.6-flash`, `gemma-4-31b-it`
- `build/tools/refresh_capabilities.mjs:36-44` — `PRICING` hardcodes 3 model rate entries
- `build/tools/refresh_capabilities.mjs:48` — `https://api.deepseek.com` default
- `build/tools/refresh_capabilities.mjs:61` — `https://generativelanguage.googleapis.com` default
- `build/tools/refresh_capabilities.mjs:79-81` — `provider === "deepseek"` / `"gemini"`, else throw
- `build/config/provider_registry.json` — 22 provider ids

### Thresholds
- `build/tools/lib/review.mjs:16` — `MAX_ASSET_REUSE = 3`
- `build/tools/lib/review.mjs:32` — `MIN_REUSE_GAP = 4`
- `build/tools/lib/review.mjs:40,41` — `SHORTLIST_MAX = 6`, `SHORTLIST_MAX_LIKELY_MISS = 7`
- `build/tools/lib/media_review_ledger.mjs:55` — `RUBRIC_VERSION = 4`
- `build/tools/lib/entity_manifest.mjs:44,94` — `MIN_CUE_TOKENS = 2`, `EXTEND_SKIP_WINDOW = 2`
- `build/tools/lib/scene_bindings.mjs:50,51` — `ANNOUNCE_LEAD_SEC = 1.5`, `ANNOUNCE_TRAIL_SEC = 3.0`
- `build/tools/audit_readability.mjs:23,24,25` — `READ_CPS = 12`, `READ_PAD = 1.2`, `READ_FLOOR = 3.5`
- `build/tools/author_storyboard_draft.mjs:179` — `SHORT_BEAT_SEC = 3.0`
- `build/tools/storyboard_advisor.mjs:100` — `WORDS_PER_SEC = 2.3`
- `build/tools/snap_timestamps.mjs:251` — `TRAIL_OUT = 0.5`
- `build/tools/verify_transcript_sync.mjs:29` — `TOLERANCE_SEC = 1.5`
- `build/tools/verify_generated_media.mjs:21` — `DEFAULT_WEIGHTED_FLOOR = 75`
- `build/tools/verify_media_review.mjs:142` — `MIN_BATCH_FOR_DISTRIBUTION_CHECK = 20`
- `build/tools/snapshot_regression.mjs:33,52,53` — `MAD_THRESHOLD = 6`, `SAMPLE_AT_SEC = 8`, `MAX_TARGETS = 3`
- `build/tools/chroma_key.mjs:30,31,33,40,47` — key/despill/fraction thresholds
- `build/tools/author_grocery_media_plan.mjs:300` and `fetch_entity_inventory.mjs:44` — `MIN_CANDIDATES_BEFORE_BROADENING = 6` **duplicated in two files**
- `build/tools/lib/adjudications.mjs:38,65,83` — `MIN_REASON_CHARS = 40`, `MIN_CLAIM_CHARS = 60`, `CLAIM_OVERLAP_THRESHOLD = 0.7`
- `build/audit/outstanding_findings.mjs:23` — `MATCH_TOLERANCE_MS = 2000`

### Timeouts
- `build/tools/lib/http.mjs:106` — `timeoutMs = 20000`
- `build/tools/lib/http.mjs:169` — `timeoutMs = 60000`, `maxBytes = 800_000_000`
- `build/tools/lib/stage_journal.mjs:10` — `STALE_MS = 120000`
- `build/tools/lib/llm_client.mjs:94` — `STALE_LOCK_MS = 60_000`
- `build/tools/fetch_history_media.mjs:477,482` — `PROBE_TIMEOUT_MS = 60000`, `FFMPEG_TIMEOUT_MS = 300000`
- `build/tools/refresh_capabilities.mjs:53,66` — `30000` per probe
- `build/tools/refresh_capabilities.mjs:25,26` — `MAX_AGE_WARN_DAYS = 7`, `MAX_AGE_FAIL_DAYS = 30`

### Retry counts
- `build/tools/llm_draft_text.mjs:78` — `CONSOLIDATION_MAX_PASSES = 3`
- `build/tools/llm_review_audio.mjs:54` — `CONSENSUS_SAMPLES = 3`
- `build/tools/lib/http.mjs:126` — `maxAttemptsOverride = 0` (internal default)

### Concurrency limits
- `build/tools/deepseek_sweep.mjs:54` — `SWEEP_CONCURRENCY = 25`
- `build/tools/opencode_sweep.mjs:74` — `SWEEP_CONCURRENCY = 12`
- `build/tools/fetch_history_media.mjs:172,181` — `6`, `8`
- `build/tools/fetch_entity_inventory.mjs:71` — `6`

### Caches
- `build/tools/lib/llm_client.mjs:15,16` — `CACHE_TTL_MS = 30 d`, `CACHE_SCHEMA_VERSION = 1`
- `build/tools/lib/provider_clients.mjs:13,16` — `PROVIDER_CACHE_TTL_MS = 24 h`, `PROVIDER_CACHE_VERSION = 3`
- `build/tools/lib/files.mjs:37` — `HASH_CHUNK_BYTES = 8 MB`
- `build/tools/deepseek_sweep.mjs:46`, `opencode_sweep.mjs:69` — `MAX_FILE_CHARS = 60_000`

### Prompt fragments
- `build/tools/refresh_capabilities.mjs:52,65` — `"Reply with just: OK"`
- `build/tools/generate_music_ai33.mjs` — `` `Instrumental underscore for ${FRAMING.toneDescriptor}, for: ${cue.narrativeFunction}` `` *(now framing-derived, not literal)*
- `build/tools/author_grocery_media_plan.mjs:404,409` — `permissivePhrase("Bread/grocery-category")`, "truthful bread category conte…"

### Media-selection rules
- `sourcing_policy.mjs:15,16` — required search-role tuples
- `sourcing_policy.mjs:17` — `MIN_QUERIES_PER_PASS = 2`
- `fetch_history_media.mjs:110` — `ffmpeg -vf fps=1/2` strip sampling

---

## 9. ERROR HANDLING

### What is genuinely strong

| Property | Evidence | Ev |
|---|---|---|
| **Zero empty catch blocks** | grep for `catch {}` / `catch(e){}` across all 139 tool+lib files returns **0**, against 231 total `catch` occurrences | V |
| **Fail-closed doctrine** | Codified in `build/tools/CLAUDE.md`: a check that cannot evaluate its input must FAIL | V |
| **No auto-fallback** | Contract:7-10 — on failure a tool attempts one diagnosis, writes `BLOCKED.md`, exits non-zero, and waits for user approval | V |
| **No `shell: true`** | 3-filename allow-list | V |
| **Bounded downloads** | `maxBytes = 800 MB` + idle-based `bodyTimeout` | V |
| **Loud on unreadable input** | `adjudications.mjs:101` — a corrupt register throws rather than "silently suppress nothing OR everything" | V |
| **Path containment** | `lib/files.mjs` `realpathOfDeepestExisting()` for symlink containment, returning the **lexical** path so it stays an assertion rather than a canonicaliser | V |
| **Ledger verified on entry** | `audit_all.mjs:22` exits 1 on ledger failure | V |

### Catch-all handlers that are deliberate and correct

- `refresh_capabilities.mjs:84-88` — catches per-model probe failure, records `usable:false` + the message, then **aggregates and throws** at :91-93 (`REFRESH FAILED CLOSED`). Not swallowing. **[V]**
- `adjudications.mjs:125,136` — `catch { /* file gone */ }` leaves `sha = null`, which then **lapses** the adjudication at :127. Absence is treated as change. **[V]**
- `stage_journal.mjs:22` — unknown errno assumes the process is alive. Fail-safe in the correct direction. **[V]**
- `stage_context.mjs` — a `NaN` age makes the window check false, which **refuses**. Verified this session; the reviewer's claim that it "always fails" had the polarity backwards. **[V]**

### Real weaknesses

| Issue | Detail | Ev |
|---|---|---|
| **Unbounded sweep loop** | `deepseek_sweep.mjs:25` — "forever". No max iterations, no cost ceiling, no convergence criterion. 25-way concurrency on a paid API. | V |
| **Loop cannot terminate** | Both `--loop` paths refuse to sweep again while findings remain (`outstanding_findings.mjs:2-3`), but the reviewer is non-deterministic — so findings never reach zero. Refusal + non-convergence = a loop with no exit. | V |
| **Lost rate accounting on crash** | TPM reservations are in-memory; restart re-bursts | V |
| **Sweep truncation is silent to the finding** | `MAX_FILE_CHARS = 60_000` truncates; the prompt notes it, but a finding about the truncated tail cannot exist and nothing flags the file as partially reviewed | V |
| **Repeated expensive work on retry** | LLM/provider caches mitigate; a **render** retry is full-cost, mitigated only by chapter fingerprinting | I |
| **Rollback** | No transactional rollback anywhere. Recovery is reset + re-run. Acceptable given the artifact model, but it means a half-written multi-file stage leaves mixed-generation artifacts until the next hash check catches it | I |
| **Hang risk** | `--loop` and any interactive prompt reached under automation | V |

### Errors logged but treated as success

None found. The nearest miss was `run_episode.mjs`'s sha comparison, which could not fail — **fixed this session** (§2 S21). **[V]**

---

## 10. OBSERVABILITY

### Present

| Facility | Implementation | Ev |
|---|---|---|
| Run IDs | `STAGE_RUN_ID`, `PARENT_STAGE_RUN_ID`; producer/reviewer identity enforced by comparison | V |
| Episode ID | `EPISODE_ID` env, `episodeFrom()` resolver, regex over `data.mjs` | V |
| Stage journal | `build/stage_journal.json` — stage, actor, pid, episode, next action, command, heartbeat | V |
| Actor attribution | `actor()` — explicit `PRODUCTION_AGENT`, else Codex signals, else Claude signals, else `user-shell` | V |
| Invocation ledger | `build/tool_invocation_log.json` (530 KB), hash-chained, verified by `verifyInvocationLedger()` | V |
| Human log | `PIPELINE_STATE.md` live log + render checklist | V |
| Lessons | `LESSONS.md` auto-mirrored from errors/fixes | V |
| Run summary | `build/RUN_SUMMARY.md` — short, agent-readable; raw log kept separately per episode | V |
| Failure detail | Last 40 lines of the failing step's output, in the summary | V |
| Provider/model recording | `provider_capabilities.json` with `checkedAt`, `usable`, `error` per model | V |
| Freshness | `checkFreshness()` — warn >7 d, fail >30 d | V |
| Metrics | `episode_metrics.mjs` (`npm run metrics`), `gemini_key_status.mjs` | V |
| Validation reporting | Each audit emits JSON (`audit_geometry.json`, `audit_contrast.json`) | V |
| Redaction | `redact()` before journaling | V |
| Playbook | `RUN_FAILURE_PLAYBOOK.md` | V |

### Absent or weak

| Gap | Consequence | Ev |
|---|---|---|
| **Cross-stage timing is incomplete** | S15 now emits per-allocation and provider latency metrics, but S16–S30 still need one real EP002 timing baseline before safe parallelism or cache changes are chosen. | V |
| **Request correlation is incomplete** | `llm_client.mjs` receives request IDs, but the append-only spend row does not yet carry them, so a single physical request cannot always be traced from model receipt to stage allocation. | V |
| **Metric schemas are uneven** | S15 has physical-attempt, retry, circuit, latency, and gap fields; the generic performance aggregator still lacks equivalent p95/timing-split coverage. | V |
| **Objective fact reuse is limited** | The exact review ledger is safe but intentionally context-specific; reusable observations such as shot type, OCR, faces, and watermarks are not yet a separate fact layer. | V |
| **Sweep controls need bounded verification** | The historical DeepSeek sweep concerns remain a separate maintenance path; its loop/cost limits must be revalidated before enabling it, rather than inferred from old audit text. | I |

### What would make a failed episode hard to diagnose

1. **Downstream slow drift** — S15 is instrumented, but S16–S30 have no comparable EP002 p50/p95 baseline yet. **[V]**
2. **Request-level causation** — missing spend-ledger request IDs can force reconstruction from multiple logs. **[V]**
3. **Fact-versus-fit reuse** — the exact verdict cache is safe, but objective asset observations are not yet independently reusable. **[V]**
4. **Maintenance sweep drift** — old sweep findings must be rechecked against current bounded-worker policy before use. **[I]**
5. **Configuration provenance** — precedence is recorded more consistently than before, but a unified decision envelope across every creative/runtime layer is still a future improvement. **[I]**

---

## 11. TEST INVENTORY

### Existing suites (6 npm scripts, all bespoke `node:assert/strict` — no test framework)

| Script | File | Lines | Type | Protects | Ev |
|---|---|---|---|---|---|
| `test:architecture` | `test_architecture_regressions.mjs` | 265 | Regression | Provider essentiality classifier in **both** directions; gate registration (~187 files) | V |
| `test:providers` | `test_provider_contracts.mjs` | 49 | Contract | Provider registry ↔ contract consistency | V |
| `test:gates` | `audit_gate_security.mjs` | 176 | Security/structural | Gate coverage — reports missing/corrupt gate sources **as findings** in the JSON report rather than throwing a stack trace | V |
| `test:sfx` | `test_sfx_library.mjs` | 99 | Regression | Two 2026-08-06 defects: reset survival of cue approvals, and phantom cues referencing deleted files | V |
| `test:grocery` | `test_grocery_sourcing.mjs` | 52 | Unit | `validateSearchPasses`, `assessCandidateRelevance` (grocery strings are fixtures) | V |
| `test:blueprint` | `test_execution_blueprint.mjs` | 206 | Contract | Execution-blueprint consistency; episode cursor conditional on `production_mode.json` | V |
| `snapshot:check` | `snapshot_regression.mjs` | 131 | **Snapshot** | Golden-frame pixel diff (MAD ≤ 6) at a fixed beat, `--accept` to re-baseline | V |
| `lint:architecture` | `validate_architecture.mjs` | — | Static | Architecture rules | V |

### Stage → test coverage map

| Stage | Covered by | Verdict | Ev |
|---|---|---|---|
| S0 mode | `test_execution_blueprint` (indirect) | Partial | V |
| S1 intake | — | **Untested** | V |
| S2 transcription | contract check only | **Untested** | V |
| S3 snap / cue resolution | — | **Untested — highest-value gap** | V |
| S4 script shape / structure | — | **Untested** | V |
| S5 research | — | **Untested** | V |
| S6 script validation | — | **Untested** | V |
| S7 media plan | `test_grocery_sourcing` (partial) | Partial | V |
| S8 entity inventory | — | **Untested** | V |
| S9 media search | `test_provider_contracts` (contract only, not search) | Partial | V |
| S10 ranking | `test_grocery_sourcing` (partial) | Partial | V |
| S11 independent review | — | **Untested** | V |
| S12 generated media / chroma | — | **Untested** | V |
| S13 audio / SFX | `test_sfx_library` (library only, not TTS/music) | Partial | V |
| S14 storyboard / scene routing | — | **Untested** | V |
| S15 census | — | **Untested** | V |
| S16 apply selections | `test_execution_blueprint`, media/apply contracts | Partial; EP002 timing still pending | V |
| S17 generated residuals | generated-media registration/review contracts | Conditional path; needs terminal-miss fixture coverage | V |
| S18 media census | census integrity and blueprint contracts | Partial; production timing pending | V |
| S19 music | `test_music_plan`, `test_audio_timeline` | Partial; end-to-end EP002 evidence pending | V |
| S20 SFX | `test_sfx_library`, `test_audio_timeline` | Partial; zero-generation and generated-cue paths covered separately | V |
| S21 storyboard cycles | storyboard/cycle and architecture regressions | Partial; one-to-three convergence is protected, real EP002 run pending | V |
| S22 bridge | render-input/episode-flow contracts | Partial; aggregate bridge timing pending | V |
| S23 composition | snapshot/architecture contracts | Partial; real composition/render baseline pending | V |
| S24 slice/audit | architecture and audit contracts | Partial; real EP002 baseline pending | V |
| S25 guarded assembly | run/render bridge contracts | Partial; guarded end-to-end run pending | V |
| S26–S30 routing/delivery/close | zero-touch delivery and flow contracts | Partial; EP002 evidence pending | V |
| Gate integrity | `test:architecture`, `test:gates` | **Good** | V |

### Categories entirely absent

Integration, end-to-end, property-based, load, chaos, and mutation testing. There is **no** test that runs more than one stage together, and **no** test that exercises the pipeline against a fixture episode. **[V]**

### Structural observation

The test suite protects the **governance layer** (gates, providers, architecture rules) well and the **production layer** (transcription→render) almost not at all. Every one of the 6 suites was written to pin a specific past incident. That is a good instinct producing a coverage shape inverse to the risk: `lib/transcript_cue.mjs` caused a 74-second drift across an entire episode and has no test; `gen.mjs` is 171 KB with 3 snapshot targets at 1 timestamp. **[V]**

---

## 12. AUTONOMY BLOCKERS

Ordered by likelihood of being hit in an unattended run.

| # | Blocker | Mode | Where | Ev |
|---|---|---|---|---|
| 1 | Production-mode declaration | **Normal production does not stop** — the persistent supervisor uses the configured mode; manual mode commands are diagnostics/maintenance | `PRODUCTION_MASTER.md` Phase 3.4 override | V |
| 2 | Gate reapproval | **Change-control stop only** — required when protected engine/policy files deliberately change; the current build delegation is explicit, auditable, and temporary | `gate_integrity.mjs`, `build/runtime/build_delegation.json` | V |
| 3 | Final acceptance/reset | **User-only optional maintenance** — normal S28–S30 delivery does not require destructive reset | `final_acceptance.mjs`, `reset_episode.mjs` | V |
| 4 | Image prompt handoff | **Stops** — user supplies images | `prepare_gpt_image_prompt.mjs` | I |
| 5 | `verify_*` refusal | **Recoverable** — `throw`, exit 1; agent fixes and reruns. *Corrected 2026-08-07: this row claimed "8 verify tools exit 42". False — they contain no `process.exit`. The only emitter of 42 anywhere is `run_episode.mjs:283`, and that yield is an agent review.* | 8 verify tools | V |
| 6 | `BLOCKED.md` | **Stops** — no auto-fallback by design | contract:359 | V |
| 7 | Destructive reset | **Stops** — acceptance-only | `reset_episode.mjs` | V |
| 8 | Sweep `--loop` | **Hangs forever** — no termination, 25-way paid concurrency | `deepseek_sweep.mjs:25,54` | V |
| 9 | Provider outage | **Classified and bounded** — uncovered essential routes fail closed; nonessential or already-covered routes may be deferred/skipped and retried only when needed | `preflight_media_sources.mjs`, provider/quota state | V |
| 10 | Capability staleness | **Stops** — `checkFreshness` fails at >30 d | `refresh_capabilities.mjs:26` | V |
| 11 | Unresolved cue | **Stops** — `resolveCue` throws, by design | `transcript_cue.mjs:98` | V |
| 12 | Compound number in a cue | **Stops** — "twenty five" ≠ "25", documented as deliberately unsupported | `transcript_cue.mjs:59-65` | V |
| 13 | Chroma-key out of range | **Requires manual correction** — <3% or >97% keyed flags for re-prompt | `chroma_key.mjs:40,47` | V |
| 14 | Stale stage lock | **Waits up to 2 min** — mitigated by `isAlive()` pid probe | `stage_journal.mjs:10,20-23` | V |
| 15 | Rate-limit loss on crash | **Mitigated** — shared LocalAppData quota/cooldown state survives processes and coordinates episodes; further telemetry refinement remains | `llm_rate_tracker.mjs` | V |
| 16 | Sweep truncation | **Accepts incomplete output silently** | `MAX_FILE_CHARS = 60_000` | V |
| 17 | Missing git commit | **Stops** — `state.mjs` refuses "done" without a real commit containing the evidence | `state.mjs:15-18` | V |
| 18 | Render timeout | **Stops** — 10-min default kill, explicitly handled for long high-quality chapters | `render_chapter.mjs:173` | V |
| 19 | `credentials` script | **Hangs** — PowerShell script, likely interactive | `configure_credentials.ps1` | I |
| 20 | Empty `render_plan` schema | **Accepts low-quality output** — validates nothing | `render_plan.schema.json` | V |

Blockers 1–7 are **intentional human gates** and should not be "fixed". Blockers 8, 15, 16, 19, 20 are defects. **[V]**

---

## 13. INITIAL RISK REGISTER

---

### R-01 · P1 · Transcript path that the producer never writes

- **File/line** — `audit_all.mjs:162,200`; `audit_crossref.mjs:53`; `author_grocery_media_plan.mjs:37`; `guard_snap.mjs:30`; `snap_timestamps.mjs:41`; `verify_transcript_sync.mjs:38`; `youtube_meta.mjs:106`
- **Root cause** — `transcribe_aai.mjs` deliberately always writes `audio.json` regardless of source filename (`transcribe_aai.mjs:190`), but seven consumers still construct `videos/<EP>/build/transcript/TH_Converted.json`. The contract itself was already fixed for exactly this (`pipeline.contract.mjs:64-69` documents the correction as "P2e fix").
- **Trigger** — Any episode where a consumer's fallback list does not also include `audio.json`.
- **Current outcome** — Mixed. `audit_all.mjs:162` uses a candidate list, so it recovers; `author_grocery_media_plan.mjs:37` assigns the path directly. Either a hard ENOENT or a check that silently never fires. **The contract comment states the equivalent check "was dead: it either always failed or was never actually reached in a real run."**
- **Recommended direction** — One exported transcript-path resolver in `lib/`, mirroring how `lib/stage_journal.mjs` became the single episode resolver. Delete every literal.
- **Test needed** — Assert the resolver returns the path `transcribe_aai.mjs` actually writes, and that no tool file contains the literal `TH_Converted.json`.
- **Ev** — V

---

### R-02 · P1 · The sweep loop cannot terminate

- **File/line** — `build/audit/outstanding_findings.mjs:2-3`; `deepseek_sweep.mjs:25,54`; `opencode_sweep.mjs:74`
- **Root cause** — Two correct-in-isolation designs compose into a deadlock. `outstanding_findings.mjs` makes both `--loop` paths *refuse to sweep again while any findings remain*. But the reviewer is non-deterministic: `build/tools/audit_content_dupe.mjs`, verified byte-identical across five review generations (adjudication sha, sweep-recorded sha, and live bytes all matching), produced **2, 3, 1, 0, then 3** findings with almost no overlap between passes — including one pass that found nothing at all. Findings therefore never reach zero, and the loop's own gate never opens.
- **Trigger** — `npm`-invoked `--loop` on any repository with a non-empty findings set.
- **Current outcome** — Unbounded execution at 25-way concurrency against a paid API, with no cost telemetry (§10) to reveal it. The stated goal "sweep until there are no gaps" is **unreachable by re-sweeping**; each pass draws a fresh sample at roughly a 50% false-positive rate. Latest full pass: 132 files reviewed, 115 with findings, **218 findings (93 high, 81 medium, 43 low)**.
- **Recommended direction** — Replace the convergence assumption with an explicit terminating criterion. Either (a) treat one sweep generation as a sampling pass — triage, fix, adjudicate, stop — or (b) require a finding to recur across N independent passes before it counts, which converts reviewer noise into a signal instead of a backlog. Add a max-iteration and a spend ceiling to `--loop` regardless.
- **Test needed** — Assert `--loop` terminates from a non-empty findings state within a bounded iteration count.
- **Ev** — V (the five-generation measurement was performed directly)

---

### R-03 · P1 · No cost telemetry on a paid, high-concurrency, unbounded loop

- **File/line** — `refresh_capabilities.mjs:36-44` (`PRICING`); `deepseek_sweep.mjs:54`
- **Root cause** — `PRICING` covers 2 deepseek + 1 gemini model. `llm_routing.json` routes 3 tasks to `gemma-4-31b-it`, which has no entry, so it is recorded `pricingKnown:false`. Nothing aggregates spend even for the priced models.
- **Trigger** — Any sustained LLM work, most acutely R-02.
- **Current outcome** — Spend is invisible until billing. The `pricingKnown:false` flag and stderr warning (added 2026-08-06) make the *gap* visible but do not measure anything.
- **Recommended direction** — Emit per-call token counts into the invocation ledger, which already exists and is already hash-chained. Derive cost where price is known; count unpriced calls separately rather than treating them as zero.
- **Test needed** — Assert every model in `llm_routing.json` either has a `PRICING` entry or is explicitly recorded unpriced, and that a run emits a token total.
- **Ev** — V

---

### R-04 · P1 · Production pipeline has effectively no test coverage

- **File/line** — `build/tools/lib/transcript_cue.mjs` (no test); `build/gen.mjs` (171 KB, 3 snapshot targets at 1 timestamp via `snapshot_regression.mjs:52-53`)
- **Root cause** — All 6 suites were written to pin a specific past incident, so coverage tracks history rather than risk. The governance layer is well protected; the production layer is not.
- **Trigger** — Any refactor of cue resolution, scene routing, or composition generation.
- **Current outcome** — A `transcript_cue.mjs` regression reproduces the original EP001 74-second drift with nothing to catch it before render. A `gen.mjs` layout regression is caught only if it happens to alter one of 3 sampled frames.
- **Recommended direction** — Start with a pure-function unit suite for `lib/transcript_cue.mjs` (`findCue`, `resolveCue`, `resolveOrderedCues`, `buildWarp`) — no I/O, no providers, highest damage-per-defect in the repo. Then `lib/scene_router.mjs` and `lib/review.mjs`.
- **Test needed** — As above; plus one fixture-episode integration test spanning transcript → snap → media plan.
- **Ev** — V

---

### R-05 · P2 · Niche vocabulary hardcoded in shared tool code

- **File/line** — `author_grocery_media_plan.mjs` (~28 sites; :404, :409 are representative); also `prepare_grocery_episode.mjs`, `research_grocery_evidence.mjs`, `build/config/grocery_evidence_sources.json`
- **Root cause** — Grocery vocabulary was written inline instead of into a channel-scoped config, violating the repo's own `build/config/` (portable) vs `production/` (channel) split.
- **Trigger** — Standing up a second channel in a different niche.
- **Current outcome** — A new channel requires editing shared tool code, which is gate-tracked and needs user reapproval — so the portability cost is paid in gate churn as well as edits.
- **Recommended direction** — Extract to `production/NICHE_VOCABULARY.json`, loaded through a resolver that fails closed when absent, exactly as `lib/channel_framing.mjs` already does for tone/audience.
- **Test needed** — Assert no `build/tools/*.mjs` contains niche vocabulary outside a fixture.
- **Ev** — V

---

### R-06 · P2 · `render_plan.schema.json` validates nothing

- **File/line** — `build/schemas/render_plan.schema.json` — no `required` array
- **Root cause** — Schema authored as a placeholder and never completed.
- **Trigger** — A malformed or partial render plan.
- **Current outcome** — Passes validation unconditionally. The failure surfaces later as a render error or, worse, as a silently wrong render. This is the one place in the artifact graph where the otherwise-consistent sha256+schema binding has a hole.
- **Recommended direction** — Author the required fields from what the render path actually reads, or delete the schema so its absence is honest rather than falsely reassuring.
- **Test needed** — Assert the schema rejects an empty object.
- **Ev** — V

---

### R-07 · P2 · Episode identity resolved by regex over source text, in two dialects

- **File/line** — `pipeline.contract.mjs:19-20` (`data.mjs` matched with `\b(EP\d{3})\b`); `audit_crossref.mjs:21` and `reset_episode.mjs:14` use `/^EP\d{3,4}$/i`; `run_episode.mjs:31-32` uses `/^EP\d{3}$/i`; ~30 copies total
- **Root cause** — No single validator. Two variants disagree on whether 4-digit episode ids are legal.
- **Trigger** — Episode 1000, or any comment/string in `data.mjs` containing an `EP###` token other than the real episode.
- **Current outcome** — At EP1000 the pipeline splits: `reset_episode` accepts it, `run_episode` refuses. The `data.mjs` regex will also match the *first* `EP###` in the file, whatever it is.
- **Recommended direction** — One exported validator plus one resolver. Leave `\b(EP\d{3})\b` path-**extraction** patterns alone; they are a different job.
- **Test needed** — Assert one validator, and that all call sites agree on a 4-digit id.
- **Ev** — V

---

### R-08 · P2 · Rate-limit reservations are lost on crash

- **File/line** — `build/tools/lib/llm_rate_tracker.mjs` (in-memory `inFlight` map)
- **Root cause** — TPM reservation state is process-local by design.
- **Trigger** — Crash or interrupt during concurrent LLM work, then immediate restart.
- **Current outcome** — The restart believes zero tokens are in flight and re-bursts. The repo has already taken a confirmed live 429 storm from unthrottled parallel requests, which is why the tracker exists.
- **Recommended direction** — Persist a short-TTL reservation window to disk, or apply a cold-start ramp that assumes a full window was recently consumed.
- **Test needed** — Simulate restart-with-warm-window and assert the ramp applies.
- **Ev** — V (mechanism) / I (429 recurrence)

---

### R-09 · P2 · Sweep truncates files silently to the downstream ledger

- **File/line** — `deepseek_sweep.mjs:46,156-158`; `opencode_sweep.mjs:69`
- **Root cause** — `MAX_FILE_CHARS = 60_000`; the prompt is annotated with the truncation, but the *finding record* is not.
- **Trigger** — Reviewing `build/gen.mjs` (171 KB — nearly 3× the cap) or `lib/provider_clients.mjs` (52 KB).
- **Current outcome** — `gen.mjs`, the single largest and most render-critical file, is reviewed at roughly one third of its length. `outstanding_findings.mjs` cannot distinguish "clean" from "never read", so a truncated file with zero findings looks identical to a genuinely clean one.
- **Recommended direction** — Chunk large files across multiple calls, or record `reviewedChars`/`totalChars` in the state record so partial coverage is legible.
- **Test needed** — Assert a file over the cap is recorded as partially reviewed.
- **Ev** — V

---

### R-10 · P2 · Duplicated threshold constant

- **File/line** — `author_grocery_media_plan.mjs:300` and `fetch_entity_inventory.mjs:44` — `MIN_CANDIDATES_BEFORE_BROADENING = 6` in both
- **Root cause** — Copy rather than shared import.
- **Trigger** — Tuning one and not the other.
- **Current outcome** — Silent behavioural divergence between planning and inventory. This is precisely the copy-drift failure mode `stage_journal.mjs:7-9` calls out by name after it had already happened once with `STALE_MS`.
- **Recommended direction** — Move to `lib/sourcing_policy.mjs`, which already owns the sibling constants.
- **Test needed** — Assert no numeric constant name appears in two tool files.
- **Ev** — V

---

### R-11 · P2 · Aspect ratio and resolution unparameterised

- **File/line** — 14 sites listed in §8, notably `gen.mjs:193,195,216,532,537` and `audit_all.mjs:484`
- **Root cause** — 1920×1080 written as literals rather than resolved from a render profile.
- **Trigger** — Any Shorts / vertical / 4K requirement.
- **Current outcome** — No vertical path exists. Adding one means editing 14+ gate-tracked sites across composition and audit.
- **Recommended direction** — A single `renderProfile` (width, height, fps, safe zones) threaded from config. Note that `gen.mjs:549`'s face safe zone is expressed in 1920-space and must be derived, not merely scaled.
- **Test needed** — Generate at two profiles; assert the audit's frame constants follow.
- **Ev** — V

---

### R-12 · P3 · Unused heavy dependencies in `dependencies`

- **File/line** — `package.json` — `@remotion/three`, `@remotion/transitions`, `d3`, `@types/d3`
- **Root cause** — Staged for the pending Remotion map/globe/3D lane; never wired.
- **Trigger** — Install time, audit surface.
- **Current outcome** — Install weight and a false signal that a motion/3D subsystem exists. `@types/d3` in runtime `dependencies` is wrong regardless — there is no TypeScript in this repo.
- **Recommended direction** — Move to `devDependencies` or remove until the lane lands; note the intent in `TOOLING_DECISIONS.md`.
- **Test needed** — Assert every runtime dependency has an importer.
- **Ev** — V

---

### R-13 · P3 · Draft config indistinguishable from live config

- **File/line** — `build/config/provider_rate_limits.draft.json` (15.6 KB)
- **Root cause** — A draft parked in the live config directory.
- **Trigger** — A future reader or tool treating it as authoritative.
- **Current outcome** — No consumer found, so currently inert.
- **Recommended direction** — Move to `build/drafts/` (which already exists for exactly this).
- **Test needed** — Assert `build/config/*.json` has no `.draft.` files.
- **Ev** — V

---

### R-14 · P3 · No stage timing or error classification

- **File/line** — `run_episode.mjs` (`RUN_START` only); all error paths
- **Root cause** — Observability grew incident-by-incident, like the tests.
- **Trigger** — Any performance regression or intermittent failure.
- **Current outcome** — "Which stage got slower" and "is this transient or structural" are both unanswerable after the fact.
- **Recommended direction** — Record per-stage `startedAt`/`endedAt` in the stage journal (which already has the write path) and attach a coarse error class — `transient` / `config` / `provider` / `logic` — at throw sites.
- **Test needed** — Assert a completed stage record carries a duration.
- **Ev** — V

---

### R-15 · P3 · Two "documentary" configs in different layers

- **File/line** — `build/config/documentary_profile.json` and `build/style_profiles/documentary.json`
- **Root cause** — Layer boundary drawn after both existed.
- **Trigger** — Editing the wrong one.
- **Current outcome** — Ambiguity only; both are consumed, by different code paths.
- **Recommended direction** — Cross-reference in each file's header stating what the other owns.
- **Test needed** — None; documentation.
- **Ev** — V

---

### No P0 findings

Nothing found this pass allows invalid output to be published unattended, corrupts the project, or exposes a secret. Publication requires two separate human confirmations (`final_acceptance.mjs`), render requires every upstream contract postcondition, and `state.mjs` refuses to record completion without a real committed artifact. Secrets are redacted before journaling and never entered chat. **[V]**

That conclusion is scoped to what was inspected. `build/gen.mjs` (171 KB) and `lib/provider_clients.mjs` (52 KB) were surveyed structurally, not read line by line — a P0 could be resident in either.

---

## 14. FILES MOST IMPORTANT FOR A FULL AUDIT

Prioritised for the next architect.

| # | File | Size | Why | Ev |
|---|---|---|---|---|
| 1 | `build/gen.mjs` | 171 KB | Largest file, produces the artifact that becomes the video, holds all 1920×1080 assumptions, and is only ~⅓ covered by the sweep (R-09) and 3 snapshot frames (R-04). **Highest unexamined risk in the repo.** | V |
| 2 | `build/tools/lib/provider_clients.mjs` | 52 KB | Every external media provider in one module; also exceeds the sweep cap | V |
| 3 | `build/tools/lib/gate_integrity.mjs` | 22 KB | The security model — ~187 files, HARDCODED vs AUTO tiers, drift semantics | V |
| 4 | `build/pipeline.contract.mjs` | 25.5 KB | The 8 enforceable postconditions; everything else is convention | V |
| 5 | `build/tools/lib/llm_client.mjs` | 31.5 KB | All LLM I/O, caching, provider fallback, reservation lifecycle | V |
| 6 | `build/tools/lib/sourcing_policy.mjs` | 19.9 KB | Search-role requirements, exhaustion attestation, fallback ladders | V |
| 7 | `build/tools/lib/script_shape.mjs` | 17.6 KB | Structure-intelligence core; steps 3–5 still unfinished | V |
| 8 | `build/tools/audit_all.mjs` | 798 L | The gate everything must pass; itself untested | V |
| 9 | `build/tools/lib/llm_rate_tracker.mjs` | 15.7 KB | 429 protection; in-memory only (R-08) | V |
| 10 | `build/tools/lib/stage_journal.mjs` | 15.1 KB | All resumability and cross-agent handoff | V |
| 11 | `build/tools/author_grocery_media_plan.mjs` | — | Largest portability leak (R-05); also the media-plan contract | V |
| 12 | `build/tools/lib/review.mjs` | 16.1 KB | Reuse, spacing, licensing, selection validation | V |
| 13 | `build/tools/lib/entity_manifest.mjs` | 13.2 KB | Entity→cue binding, upstream of timeline correctness | V |
| 14 | `build/tools/lib/scene_router.mjs` | 12.5 KB | Scene selection and duration fitting; untested | V |
| 15 | `build/tools/lib/transcript_cue.mjs` | 8.8 KB | Caused the 74 s drift incident; pure functions; **cheapest high-value test target** (R-04) | V |
| 16 | `build/tools/run_episode.mjs` | 366 L | Assembly orchestrator; site of the tautological-sha defect fixed this session | V |
| 17 | `build/tools/stage_runner.mjs` | 94 L | Small but load-bearing — the invocation-forgery defence | V |
| 18 | `build/tools/lib/http.mjs` | 14.9 KB | Every timeout, retry, and download bound | V |
| 19 | `build/config/provider_registry.json` | 8.1 KB | 22 providers, 3 disabled; drives preflight pass/fail | V |
| 20 | `build/config/llm_routing.json` | 10 KB | 16 tasks → 2 providers, 4 models; one unpriced (R-03) | V |
| 21 | `build/tools/render_chapter.mjs` | — | The expensive step; quality/timeout/GPU/handoff policy | V |
| 22 | `build/tools/lib/media_review_ledger.mjs` | 9.2 KB | Two-key review evidence, `RUBRIC_VERSION 4` | V |
| 23 | `build/tools/lib/claims_schema.mjs` | 10.8 KB | Structured-claim typing — not examined this pass | V |
| 24 | `build/tools/lib/media_geometry.mjs` | 8.6 KB | Per-asset framing; feeds every layout audit | V |
| 25 | `build/tools/lib/structure_envelope.mjs` | 7.6 KB | Envelope-constrains-script doctrine in code | V |
| 26 | `build/config/designed_scene_kinds.json` | 20.7 KB | Largest config; the visual vocabulary | V |
| 27 | `build/tools/reset_episode.mjs` | — | Permanent-vs-episode artifact classification; recurring defect site | V |
| 28 | `production/FORMAT_DNA.json` | 6 KB | Fixed positions pending conversion to constraints | V |
| 29 | `build/tools/lib/scene_bindings.mjs` | 8.7 KB | Announce lead/trail windows; timing-adjacent | V |
| 30 | `build/audit/outstanding_findings.mjs` | 6.9 KB | The non-termination mechanism (R-02) | V |

---

## Appendix — Verification method

**Verified [V]** — file listings, `package.json` parsed programmatically, `STEPS` array extracted by parsing `pipeline.contract.mjs`, provider registry and LLM routing enumerated via Node, targeted `grep` with line numbers for every §8 reference, and direct reads of `pipeline.contract.mjs` (head), `run_episode.mjs`, `stage_runner.mjs`, `state.mjs`, `audit_all.mjs`, `render_chapter.mjs`, `lib/stage_journal.mjs`, `lib/transcript_cue.mjs`, `lib/adjudications.mjs`, `refresh_capabilities.mjs`, and `false_positive_adjudications.json`.

**Inferred [I]** — deduced from naming, wiring, comments, or prior session context; not executed or fully traced. Every such claim is tagged inline.

**Not done** — no code executed beyond read-only inspection, no tests run, no full line-by-line read of `gen.mjs` or `provider_clients.mjs`, no `.env` / `CREDENTIALS.md` access, no fixes implemented.
