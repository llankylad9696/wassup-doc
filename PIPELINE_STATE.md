# PIPELINE STATE — Grocery Verdict

## Current position

- Project is the active Grocery Verdict EP001 production workspace.
- Resume front door for either agent: `CONTINUE_HERE.md`. It points to every mandatory
  doctrine/state file and the generated cursor’s stage-specific `contextFiles.requiredNow`.
- Exact cross-agent execution contract:
  `PRODUCTION_EXECUTION_BLUEPRINT.md` with machine-readable stage graph at
  `production/EXECUTION_MAP.json`. Claude and Codex must use these before attempting the
  next stage; no stage may be inferred from chat context.
- Live episode cursor: refresh with `node build/tools/refresh_episode_cursor.mjs EP001` and
  read `build/episode_cursor.json`. It carries the exact stage/run/item cursor plus the
  whole-episode acquisition budget, so sourcing is sized before provider calls rather than
  discovering coverage shortages during storyboarding.
- Episode identifier standard: `EP###`; first episode target: `EP001`.
- Production mode: `claude+codex` declared for EP001.
- Episode inputs: staged and intake-verified from the user-supplied MP3 and script.
- Narration interface: one final user-supplied MP3 plus one final Markdown/text script.
- No EP021 assets, selections, storyboard, or render evidence exist here.
- EP001 AssemblyAI transcript is complete at `videos/EP001/build/transcript/audio.json`.
- EP001 channel profile and schema-v3 media plan are authored and validated.
- Five downloaded reference videos: quantitatively analyzed and visually reviewed.
- Format authority: `production/FORMAT_DNA.json`.
- Forensic evidence: `research/reference_videos/REFERENCE_VIDEO_FORENSICS.md` and
  `research/reference_videos/analysis/reference_metrics.json`.
- Current vidIQ strategy snapshot: `research/VIDIQ_SNAPSHOT.md`.
- Operational contract: `production/OPERATIONAL_PLAN.md`.
- Credited third-party excerpt lane: optional, local-only, rights-gated, six-second cap,
  entire-clip source credit, no automated YouTube audiovisual download.
- Project dependencies installed and locked locally.

## Verification status

- Architecture regression: PASS — 139 tracked gate files, 19 provider contracts,
  17 executable adapters.
- Provider contract test: PASS.
- Gate security audit: PASS — 97 HARDCODED, 42 AUTO, zero findings.
- Architecture lint: PASS — 53 required artifacts, 11 routed skills, two approved
  GPT Image 2 routes.
- Grocery irrelevant-filler/cross-allocation uniqueness regression: PASS.
- Dependency audit: PASS — HyperFrames 0.7.55 CLI verified; `adm-zip` overridden to
  patched 0.6.0; zero npm vulnerabilities.
- Full production preflight: PASS — 16/16 provider routes reachable, current skills,
  credentials, fonts, geometry, libraries, and required project files verified.

## Trust boundary

The user-approved HARDCODED baseline is sealed in `build/gate_manifest.json` and bound
to the committed Grocery preflight/stage fixes. User-only reapproval remains required
for future HARDCODED edits.

## Exact next steps

1. **DO NOT start another candidate process while run
   `db03df79-0b3a-4cf8-9179-210a6f143c57` is alive/fresh.** At the Codex handoff it had
   completed 181/194 API allocations, last `safe03_shot016_stock`, zero terminal failures.
   Its stage-runner PID is 30692 and the live Node process set was 5080, 27980, 30692.
   Authoritative partial state is
   `assets/history/_review/candidate_progress.json`; `candidates.json` is the previous
   stale batch until the active worker atomically replaces it at 194/194.
2. Read `build/STAGE_STATUS.md`. If the same run is still fresh, wait. If its processes have
   exited, confirm `candidate_progress.json` is gone and the current `candidates.json`
   `planSha256` equals the committed `build/media_plan.json`. If the run was interrupted,
   rerun `npm run media:preflight` when its 30-minute stamp is expired, then
   `npm run history:candidates`; commit `30869c7` checkpoints every completed item and
   commit `53e1a81` reuses each exact `__sourcingKey`, so only the unfinished tail reruns.
3. After a current 194-item immutable batch exists, create a minimal comparative shortlist,
   materialize previews/strips, independently review visible content, apply selections,
   and run `media:census`. Never reuse the old 18-item review/selections.
4. Rebuild all three storyboard revision/review stages from the new census. The retired
   18-still storyboard is structurally invalid and must not be repaired or locked.
5. Compile, generate, audit, and hand the guarded assembly command to the user. Verify only
   `build/RUN_SUMMARY.md` after user-owned assembly.

## Handoff

Claude and Codex resume from this file, `AGENTS.md`, `PRODUCTION_MASTER.md`, and
`build/STAGE_STATUS.md`. No private chat context is required. No step may be marked
complete without real evidence and a real commit.

### 2026-07-19 Codex quota handoff

- Root cause fixed: the old plan used 18 stills across 878.419 seconds and could never pass
  cadence, no-loop, hero, or visual-class gates.
- Current committed plan (`5207850`) has 194 gap-free transcript-bound allocations:
  image 36.7%, video 39.1%, document 24.2%. Exact proof is assigned to source-document
  allocations; contextual stock is explicitly forbidden from impersonating named packaging.
- Current producer hardening commits:
  - `30869c7` persists non-usable item checkpoints and fails fast on a doomed terminal.
  - `0f147af` permits the truthful two-provider comparison ceiling for exact-domain logos.
  - `53e1a81` reuses byte-identical item checkpoints across a one-allocation plan correction.
  - `ccb6e6b`, `517fbf1`, `5207850` are the media-plan/cadence/evidence-intent corrections.
- Architecture, provider-contract, and Grocery irrelevant-filler regressions passed after
  the sourcing changes.
- Owned-library inventory/review passed for the current plan: 194 hash-bound misses, zero
  compatible local files.
- The active candidate batch is intentionally long because documentary allocations execute
  all seven evidence passes. Do not classify low CPU as a hang while
  `candidate_progress.json` or the stage heartbeat advances.

## Live log (machine-appended)
- [2026-07-18 20:02] STEP DONE [codex]: transcribe TH_Converted.mp3 (assemblyai-v2) — 15 segments (auto: tool-verified)
