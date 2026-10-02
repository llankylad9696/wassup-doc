# Work order W252-SHIP-PATCHES-COMBINED: prove W238 + W242 together on a real engine:release before they ship

Worker: gpt-6-luna. Work ONLY in `.worktrees/W252` (fresh at HEAD). ORDER = W252.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W251, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Context
Held patches `.tmp/held/W238.patch` (ship preflight, pipefail, --then-invalidate-s12) and `.tmp/held/W242.patch` (preship and engine:release share one hash-bound test pass) both edit `plan/tools/ship_release.sh`. Earlier today a change to `verify_project_hardening.mjs` output broke engine:release with "delegated gate re-pin requires hash-bound critical suite output evidence". Flagship review (Astra) asked that the combined patches be validated against the hash-bound evidence and re-pin path before shipping.

## Tasks
1. Apply W238 then W242 (`git apply --3way`), resolve conflicts, keep both behaviours.
2. Commit inside a throwaway clone (not this repo's branches): `git clone --local` the worktree state into a temp dir, commit there, and run the real `preship_check.sh` then `node build/tools/engine_release.mjs` in that clone. Confirm: release evidence is written; `suiteResultsHash` and critical-suite `outputSha256`/`outputLineCount` evidence validate with the delegated re-pin validator (`build/tools/protected_validation_evidence.mjs`); tests executed once per tree (preship results reused by release). Report wall time per step.
3. Run the W238 preflight against a temp copy of a channel fixture (dirty file, oversize JSON, missing delegation) and show each fails in under 30 s.
4. Leave the combined, conflict-resolved diff in `.worktrees/W252` (uncommitted) for the director.

## Rules
- Never write the live channel, `.worktrees/ENG-rel`, or another lane worktree. No commits in this repository (commits only in the throwaway clone). Never print secrets.
- Acceptance: the throwaway-clone release passes; focused tests; `node build/tools/test_architecture_regressions.mjs`; `node build/tools/test_execution_blueprint.mjs`; `node build/tools/test_engine_release_train.mjs`; `node build/tools/test_hardening_harness.mjs`.
- End with exactly `W252-READY-TO-SHIP: yes` or `W252-READY-TO-SHIP: no`.
