# Work order W174-LADDER-VERIFIER-CONSISTENCY — ladder receipt and verifier disagree on identity; prove it with a real sequential shadow run

Director: Claude Opus 5.5 (quota nearly exhausted; self-verify). Worker: gpt-6-luna (Codex). Work ONLY in `.worktrees/W174` (HEAD = shipped engine incl. W173). Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. NEVER write the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works`; copy the non-media state you need into `.worktrees/W174/.tmp/shadow/`. No provider calls.

## Authorization
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Protected edits authorized; never re-pin gates; never weaken verifier truthfulness.

## Live evidence (W173 adopted; 2026-09-30 ~08:00Z)
S12-S14 widened 67 gaps, S15 draft + ladder ran, then `history:review` (build/tools/verify_media_review.mjs) refused and the job is failed-nonretryable. Refusal classes from channel build/runtime/autopilot_watch.stderr.log (latest block):
- 204 x "ladder allocation does not identify the current candidate row"
- 5 x "recorded designed-registry rung differs from current reviewed or registered treatment evidence"
- 5 x "designed-registry rung has no current registered designed scene or evidence card"
- 4 x "recorded generated-illustrative-last rung differs from current reviewed or registered treatment evidence"
- 4 x "generated rung lacks a current eligible narrative-only generated allocation"
- 3 x "recorded still-motion rung differs from current reviewed or registered treatment evidence"
- 3 x "ladder status resolved differs from its current selection state"; 3 x "ladder status provisional differs from its current selection state"
W172 and W173 each shipped producer/verifier changes whose shadow proofs never ran the producer before the verifier. That is the process defect to fix here.

## Tasks
1. Make the ladder receipt producer and the verifier use ONE shared identity function (allocation -> current candidate row id/hash, rung evidence, selection state) from a single module, so they cannot drift. Fix the ordering: the receipt must be (re)written after the final selection/apply state it describes, and designed/generated rung evidence must reference artifacts that exist at verify time (if designed scenes/generated allocations are produced later at S17, the verifier must check the planned registry assignment, not a not-yet-produced artifact).
2. Build a reusable offline shadow harness `build/tools/shadow_s15.mjs <copied-channel-dir>` that runs the S15 workflow steps in their real order on copied state with providers stubbed to ledger-only verdicts (no new provider calls; unreviewed pairs recorded as deferred), including the ladder/resolve steps, then `history:review`. Add it to the lane toolkit docs. This is the acceptance proof for this and future S15 changes.
3. Run the shadow on the copied live state and iterate until `history:review` passes. Report rung mix, moving-footage share, and designed/generated counts.
4. Supervisor: after adoption this job must reopen (W173 once-per-engine-tree rule) — confirm on the copied state via supervisor_probe.

## Acceptance
Shadow transcript summary showing history:review PASS, focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, defect ledger rows. Last line exactly `W174-READY-TO-SHIP: yes` or `W174-READY-TO-SHIP: no`.
