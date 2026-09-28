# Work order W154-INVALIDATION-FRESH-RUN — invalidated S12-S15 must run as fresh stages, not as stale reconciliation

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W154`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user gave full authority to make the engine "work better, faster, more reliably and more predictably across episodes, channels and projects" and to remove bloat. No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin gates. Live Video 1 (legacy flow, at S14+) must not be disturbed: prove legacy identities/artifacts unchanged where you touch stage code.


URGENT: live Video 1 waits on this.

## Evidence
After `history:invalidate` (W150) + `--requeue-from-receipt latest` (W153), the supervisor claimed Video 1 and immediately stopped: failed-nonretryable, stale-reconciliation-provider-budget ("S12 stale cause candidate-source-refresh requires paid/provider work but no existing budget or authorization covers it"). reconcileStaleBoundary (build/tools/lib/autopilot_supervisor.mjs ~5724) only runs for COMPLETED_STALE stages; staleProviderAuthorization (~224) finds no authorization. The invalidation left S12-S15 as COMPLETED_STALE (journal terminal records still bind the archived artifacts), so re-running S12 is treated as a class-b stale refresh instead of a normal first run under the episode's existing provider policy (S12 originally ran without any extra authorization record).

## Task
1. A receipted sourcing invalidation must retire the S12-S15 terminal completion records for that episode through the canonical stage-journal API (e.g. a typed `invalidated` terminal event bound to the receipt sha, never a raw edit) so the resolver reports S12 NOT_STARTED/ready and runs it as a normal stage; S13-S15 follow normally.
2. Apply the same retirement for an existing receipt: `npm run history:invalidate -- --requeue-from-receipt latest --episode EP###` must (idempotently) retire the terminal records and re-queue the job (W153 path) so Video 1 needs only that one command.
3. Stale reconciliation and its provider-budget gate remain unchanged for genuinely stale (not invalidated) stages.
4. Tests: fixture with S12-S15 completed + invalidation receipt -> resolver next=S12 NOT_STARTED, no stale-reconciliation stop; genuinely stale S12 without receipt -> still provider-budget stop.

## Acceptance
Focused tests; node --check; `npm.cmd run test:affected -- --base HEAD`; architecture, rule registry, execution blueprint, undefined-identifier scan.

## Final message (<150 words)
Change, tests, exact command for Video 1.
