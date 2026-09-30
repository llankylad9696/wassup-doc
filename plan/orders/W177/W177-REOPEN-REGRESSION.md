# Work order W177-REOPEN-REGRESSION - W176 broke the input-changed reopen path; make preship green and ship-ready

Director: Claude Opus 5.5 (quota nearly exhausted; self-verify). Worker: gpt-6-luna (Codex). Work ONLY in `.worktrees/W177` (HEAD 8579915 = W176 committed). Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Never write the live channel. No provider calls.

## Authorization
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Protected edits authorized; never re-pin gates by hand.

## Problem
Preship for the W176 commit fails: build/tools/test_staleness_reconciliation.mjs:120 expects a parked failed-nonretryable job to resume ("progressed") after a protected input (STANDING_USER_AUTHORIZATIONS_FILE, carried by a release sync) changes the real stage input fingerprint; with W176 it stays {"status":"failed-nonretryable","reason":"no machine-authorized committed reapproval"}. W176 (plan/orders/W176) replaced per-case reopen rules with a general "once per newly adopted engine tree" rule in build/tools/lib/autopilot_supervisor.mjs and evidently cut off the existing input-fingerprint-changed reopen (reopenInputChangedFailure / stale reconciliation path).

## Task
Keep BOTH reopen paths: (a) W176's once-per-adopted-engine-tree reopen, and (b) the pre-existing input-fingerprint-changed reopen with its own repeat guard. Do not weaken either test. Then run `bash plan/tools/preship_check.sh 38eedb2` affected tests (hardening all-suite may refuse the dirty tree; report), plus test_autopilot_supervisor, test_staleness_reconciliation, test_recovery_resume, test_execution_blueprint, `npm.cmd run test:affected -- --base HEAD`.

## Acceptance
All listed tests pass. Defect ledger row. Last line exactly `W177-READY-TO-SHIP: yes` or `W177-READY-TO-SHIP: no`.
