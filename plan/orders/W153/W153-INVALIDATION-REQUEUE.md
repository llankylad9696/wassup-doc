# Work order W153-INVALIDATION-REQUEUE — a supported S12-S15 invalidation must re-queue the blocked job

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W153`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user gave full authority to make the engine "work better, faster, more reliably and more predictably across episodes, channels and projects" and to remove bloat. No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin gates. Live Video 1 (legacy flow, at S14+) must not be disturbed: prove legacy identities/artifacts unchanged where you touch stage code.


URGENT: live Video 1 waits on this.

## Evidence
`npm run history:invalidate -- --episode EP001 --reason ...` (W150; build/tools/lib/history_sourcing_invalidation.mjs via reset_episode.mjs --sourcing-invalidation) succeeded on the live channel (receipt build/runtime/history_sourcing_invalidations/EP001/.../receipt.json). But production/jobs/titanic-works-v1/job.json keeps state.status "blocked-infrastructure" (failure classification engine-not-ready, stage S15, "candidate batch hash is stale or tampered"). AutopilotSupervisor.isClaimable (build/tools/lib/autopilot_supervisor.mjs) only re-admits blocked-infrastructure when the environment fingerprint changes, so the supervisor stays idle and S12 is never re-run.

## Task
1. After a successful invalidation, re-queue the job through the supervisor's canonical job-state persistence (the same writer/normalizer the supervisor uses, e.g. AutopilotSupervisor.persist or a shared helper; never a raw JSON edit): clear the failure/failureDisposition for stages the receipt invalidated, record a typed transition (e.g. status "ready", reason "sourcing-invalidation", receipt path + sha) in job state history, so isClaimable returns true and the resolver starts at S12. Only when the job's failure stage is within the invalidated range (S12-S15) and the episode matches; otherwise leave the job untouched and report.
2. Idempotent; refuses with a live supervisor/stage owner (existing check).
3. Tests: fixture job blocked-infrastructure at S15 -> after invalidation isClaimable true and next stage S12; job blocked at S20 -> untouched.
4. Provide a way to apply the requeue for an already-completed invalidation receipt (Video 1's): e.g. `--requeue-from-receipt <path>` on the same npm script, validating the receipt sha.

## Acceptance
Focused tests; node --check; `npm.cmd run test:affected -- --base HEAD`; architecture, rule registry, execution blueprint, undefined-identifier scan.

## Final message (<150 words)
Change, tests, exact command for Video 1's existing receipt.
