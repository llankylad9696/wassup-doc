# Work order W176-GENERAL-REOPEN — a newly adopted engine must reopen a failed-nonretryable job once, generally, not via per-message special cases

Director: Claude Opus 5.5 (quota nearly exhausted; self-verify). Worker: gpt-6-luna (Codex). Work ONLY in `.worktrees/W176`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Never write the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works` (read/copy only). No provider calls. Touch only the supervisor reopen/eligibility path and its tests (a parallel lane W175 owns S15 review/ladder files).

## Authorization
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". User 2026-09-29: the system must continue from exactly where it left off, always, without manual steps. Protected edits authorized; never re-pin gates by hand.

## Live evidence
After the W174 release was adopted (2026-09-30 ~12:30Z), the job stays parked: supervisor `{"status":"failed-nonretryable","reason":"reapproval predates terminal failure"}`. job.json state.failure: stage S15, "history:review exit: exit 1", recordedAt 2026-09-30T10:11:08Z, engineContract {commit a313fab..., gatePinnedAt 2026-09-30T10:06:34Z}. Work order failures carry engineTreeHash (older trees). build/tools/lib/autopilot_supervisor.mjs has many per-message special cases (~lines 3880-3905 and 4840-4900: knownS15TypedResidualBoundary, typedOutcomeRebindRepair, knownS14InterruptedMaterialization, ...) each comparing authority.pinnedAt to failure time; W173 added a history:review case that evidently does not fire.

## Task
1. Replace the special-case gate with one general rule (keep the special cases only if still needed for non-engine reasons): a failed-nonretryable job reopens automatically, once per (stage, adopted engine tree hash), when the adopted engine tree differs from the tree recorded with the failure (failure.engineContract.commit / work-order failure.engineTreeHash / S-stage input fingerprint @engine files). The authority is the adopted engine release + the standing user authorization record (build/config/standing_user_authorizations.json); a gate pin time older than the failure must not block this. Repeat guard: the same engine tree never reopens the same stage twice. Reopen resets only the failed stage's workflow orders (reusing completed upstream work), through supported tools — no hand edits.
2. Tests: the live shape above (failure under older engine, newer adopted engine -> reopen once; same engine -> no reopen; second failure under the new engine -> no reopen until another release).
3. Verify with `build/tools/supervisor_probe.mjs` against a copied channel state (copy the job dir, runtime/adopted release marker and journal into `.worktrees/W176/.tmp/shadow`, not media) that the probe reports the job claimable at S15.

## Acceptance
Focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, execution blueprint test, defect ledger row, probe result. Last line exactly `W176-READY-TO-SHIP: yes` or `W176-READY-TO-SHIP: no`.
