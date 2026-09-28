# Work order W156-RESUME-ANYTIME — a job must resume from any stage after any time gap with zero human steps, and every future blocker must be visible up front

Director: Claude Opus 5.5. Worker: gpt-6-astra. Work ONLY in `.worktrees/W156`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user demands the engine "should easily be able to pick up from where it was at a stage without crashing and failing simply because time has passed" and "ALWAYS" pick up "without much drama". Full authority to change supervisor/resolver/staleness code. No attestation records required; strict-JSON output contract does not apply. Protected edits authorized; never re-pin gates. Live Video 1 is running (S08 refresh then S12): do not touch channel runtime state; prove legacy identities unchanged where you touch stage code.

## Evidence (2026-09-28: 8 hours lost getting Video 1 past S12, one blocker discovered per 15-20 min ship)
Chain: S08 preflight TTL expired -> S12 failed nonretryable -> (W155) stale S08 unclassified = class c human input -> class a rejected step kind -> blocked-engine-defect-repair-pending not re-admitted until a 5-minute slow poll after adoption.
A read-only audit (`build/tools/resume_audit_draft.mjs`, copied into this worktree; run as `node <it> <engine>/build/tools/lib` from a channel root) now shows for EP001:
- S08 COMPLETED_STALE cause=provider-preflight-refresh (class a, provider-health-probe).
- S09, S10, S11 COMPLETED_STALE cause=unclassified-stale class=c, reason "required canonical stage S08 is not valid" — pure upstream cascade reported as human input.
- S15 transmission: TRANSMISSION_AUTHORIZATION_REQUIRED (discovered hours before the job reaches it).
- `staleReconciliationAlreadyUsed` (build/tools/lib/autopilot_supervisor.mjs ~5737) allows one auto-reconcile per (episode, stage, cause) EVER: a TTL expiry that recurs later in the same episode will park the job again.

## Task (class fixes)
1. Upstream-cascade staleness: a stage stale only because a required upstream stage is not valid is classified `upstream-pending` (not class c); the supervisor reconciles the earliest stale stage first and re-resolves downstream rows. Test: S08 stale + S09..S11 cascade -> after S08 refresh, S09..S11 resolve COMPLETED_VALID with no human stop.
2. Repeat guard keyed by evidence fingerprint (the stale binding/validator inputs + expiry window), not once-ever: a new TTL expiry is a new cause instance; the same unchanged fingerprint repeating still stops. Tests for both.
3. Time-based staleness (TTL, provider health, quota windows) of any completed stage is always a bounded zero-cost class-a refresh; audit build/config/staleness_reconciliation.json and the resolver for every other TTL/time-bound validator and give each one a class-a/b cause. List them in the report.
4. Repair-pending re-admission: when a newer engine release is adopted, the supervisor re-evaluates blocked-engine-defect-repair-pending jobs immediately at watcher start / adoption (no 5-minute slow-poll wait).
5. Promote the draft to `build/tools/resume_audit.mjs` + package script `resume:audit` (runs from a channel root, read-only): for the episode, print every stage's recovery state, stale class/cause, and whether the supervisor would auto-proceed or stop; also every upcoming authorization/budget gate (S15 transmission authorization, provider budgets, AI33 credits, image routes) with the exact missing authority. Exit non-zero if any stage would stop for human input. `plan/tools/ship_release.sh` runs it (non-blocking, printed) after adoption; the autopilot watcher runs it at start and records the result in build/runtime.
6. Tests for all of the above; add rows to docs/DEFECT_LEDGER.md (append with node, preserve newlines).

## Acceptance
Focused tests; node --check; `npm.cmd run test:affected -- --base HEAD`; architecture, rule registry, execution blueprint, undefined-identifier scan, staleness reconciliation tests.

## Final message (<200 words)
Changes, tests, the audit output format, and what Video 1 would do after adoption.
