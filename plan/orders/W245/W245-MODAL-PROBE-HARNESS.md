# Work order W245-MODAL-PROBE-HARNESS: a one-command local-vs-Modal chapter render probe, ready for S16

Worker: gpt-6-luna. Work ONLY in `.worktrees/W245` (fresh at HEAD). ORDER = W245.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W244, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Context
Backlog item 9: Modal cloud render (W207) is in main but disabled. When S16 builds real Video 1 chapters, the director renders one chapter locally and on Modal profile `munyad123` and compares per-frame time, start-up, cost and SSIM; the backend is enabled only if it passes. Local capture is about 2 s/frame (a full video about 10 h).

## Tasks
1. `plan/tools/modal_probe.mjs --channel <dir> --chapter <id> [--dry-run]`: renders one chapter through the engine's local path (HyperFrames with `--gpu`) and through the W207 Modal backend, then reports per-frame time, start-up time, estimated cost from Modal's billing data or documented rates, and SSIM (ffmpeg `ssim` filter) between the two outputs. Pass criteria in config (SSIM threshold, cost ceiling well under $30 per workspace per cycle, speed-up), not hardcoded.
2. `--dry-run` must work with no network and no Modal spend: validates inputs, the HyperFrames command line (asserts `--gpu`), the Modal job spec and credentials presence (never print secret values).
3. Tests with a tiny synthetic chapter fixture: dry run, SSIM computation, pass/fail evaluation. Do NOT call Modal or spend credits in this order.
4. Write the exact command the director will run at S16 at the end of the report.

## Rules
- Never write the live channel (`../channels/*`), `.worktrees/ENG-rel`, or another lane worktree. No commits. No network calls to Modal. Never print or persist secrets.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`.
- End with exactly `W245-READY-TO-SHIP: yes` or `W245-READY-TO-SHIP: no`.
