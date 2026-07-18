# PIPELINE STATE — Grocery Verdict

## Current position

- Project is a clean Grocery Verdict production workspace.
- Episode identifier standard: `EP###`; first episode target: `EP001`.
- Production mode: not declared.
- Episode inputs: not staged.
- Narration interface: one final user-supplied MP3 plus one final Markdown/text script.
- No EP021 assets, selections, storyboard, render evidence, or episode state exist here.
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
- Full production preflight is intentionally pending because no user-approved gate
  baseline, production mode, MP3, or script exists yet.

## Trust boundary

The user approved the HARDCODED patch documented in
`research/GATE_HARDENING_AUDIT.md`. The code is repaired and tested. The agent must
commit the patch but may not run the user-only reapproval command. Until the user
reapproves from an interactive terminal, no production mode or episode stage may run.

## Exact next steps

1. User runs:
   `$env:PRODUCTION_AGENT='user'; npm.cmd run mode -- --reapprove-gates --reason "Approved Grocery Verdict hardening, EP### standardization, and reference-led format lock"`
2. User supplies the final EP001 MP3 and script and names the production mode.
3. Agent runs:
   `npm.cmd run prepare:episode -- --episode EP001 --audio "<mp3>" --script "<script>"`
4. Agent declares the selected mode, runs `npm.cmd run preflight`, and continues the
   exact media-first pipeline autonomously to the guarded assembly handoff.

## Handoff

Claude and Codex resume from this file, `AGENTS.md`, `PRODUCTION_MASTER.md`, and
`build/STAGE_STATUS.md`. No private chat context is required. No step may be marked
complete without real evidence and a real commit.
