# Work order W141-UNKNOWN-CLASSIFICATION — an emitted failure classification must never be unregistered, and an unknown-classification block must be re-evaluated after a release

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W141`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only. URGENT: live Video 1 is stuck on this.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user gave full overnight authority. No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin gates.

## Evidence (live Video 1, channel ../channels/titanic-works, production/jobs/titanic-works-v1/job.json)
build/tools/lib/autopilot_supervisor.mjs:~5717 calls `stop("stale-reconciliation-provider-budget", ...)`. That classification is not in build/config/failure_policy.json `classifications`, so resolution throws UnknownFailureClassificationError and the job is persisted `blocked-unknown-failure-classification` (humanRequired). `isClaimable` (~5860) returns false for that status unconditionally — so even after release W139 fixed the underlying S12 staleness, the supervisor probe reports "claimable=false <-- would stay idle". The job is stuck forever on a taxonomy gap.

## Task (class fixes)
1. Register `stale-reconciliation-provider-budget` in failure_policy.json with the correct class. It means "a stale cause needs paid provider work with no budget/authorization": the right disposition is re-evaluation when the input fingerprint changes (input-config semantics, one retry per fingerprint) — not permanent human block. Check every other classification the supervisor and stage tools can emit.
2. Guard (enforced in code + test): scan the sources that emit classifications (every `stop("…"`, `classification: "…"`, `failure(…"…")` pattern in autopilot_supervisor.mjs, autopilot.mjs, stage tools and lib — derive the patterns from the code; extend `auditSources` if that is the existing mechanism) and fail if any emitted literal is missing from failure_policy.json. Put it in the existing failure-policy test (test_failure_policy.mjs) or its audit.
3. Recovery: `blocked-unknown-failure-classification` becomes claimable exactly once per new adopted engine release (compare the adopted release engineTreeHash with one recorded on the block, the way `blocked-engine-defect-repair-pending` compares releases). On claim, the stage re-runs its normal resolution; if it fails with the same unknown classification under the same release, it blocks again (no loop). Record the release on the block so the probe and `isClaimable` agree.
4. Prove on a fixture copy of Video 1's job.json (copy read-only from the channel): with the current adopted release equal to the blocked one → not claimable; with a newer release → claimable once; and with the classification registered → resolves to the registered class. Regression tests for each. Row in docs/DEFECT_LEDGER.md.

## Acceptance
node --check; focused tests; `npm.cmd run test:affected -- --base HEAD`; test_failure_policy, test_autopilot_supervisor, test_recovery_resume, test_architecture_regressions, test_rule_registry, test_execution_blueprint.

## Final message (<150 words)
Classifications added, guard design, re-evaluation rule, how Video 1 unblocks, tests.
