# PIPELINE STATE — Grocery Verdict

## Current position

- Project is the active Grocery Verdict EP001 production workspace.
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

1. Run `npm run media:library`, then independently review the owned-library inventory.
2. Run the complete historical provider candidate batch, review current strips, and apply
   only independently attested selections.
3. Run `media:census`, the three storyboard revision/review stages, compile, generate, and audit.
4. Hand the guarded assembly command to the user and verify only `build/RUN_SUMMARY.md`.

## Handoff

Claude and Codex resume from this file, `AGENTS.md`, `PRODUCTION_MASTER.md`, and
`build/STAGE_STATUS.md`. No private chat context is required. No step may be marked
complete without real evidence and a real commit.

## Live log (machine-appended)
- [2026-07-18 20:02] STEP DONE [codex]: transcribe TH_Converted.mp3 (assemblyai-v2) — 15 segments (auto: tool-verified)
