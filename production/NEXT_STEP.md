# Next step

Current Build-1 work order: **B1-004 — final Codex-only integration-readiness qualification**.

## Verified boundary

Exact head `8dd3daa9f8bc7a58144d202e1986cdd12a7688ca` is green in the Codespace:

- rights-recorded real-media integration: 26 assets (13 videos and 13 stills), with provenance, rights evidence, hashes, FFprobe identity, loudness, silence and peak diagnostics;
- critical hardening: 51/51;
- full offline hardening: 143/143, zero failures/timeouts, one explicit live-provider skip;
- five-round stress: 60/60.

This evidence qualifies the reusable agent for continued integration-readiness work. It is not real EP002 execution and is not `PRODUCTION_PROVEN`.

Real EP002 is deliberately deferred until after the user integrates the completed Build-1 branch. Its workspace or job state is not required for the remaining Build-1 qualification.

## Required autonomous sequence

1. Re-fetch and pin the exact current `origin/Build-1` head.
2. Recheck the canonical 900-second lease; never compete with a valid owner.
3. Preserve the primary worktree and use the clean detached worktree for exact-SHA evidence.
4. Perform the final source-level adversarial review across stage contracts, restart/recovery, repeatability, multi-episode identity, cross-project/profile/channel portability, provider degradation, media QA, S15 semantics and S30 delivery contracts.
5. Turn every genuine gap into a bounded reproduce/root-cause/regression/repair/focused/dependent/broader/stress loop.
6. Remove bloat only when tests or architecture evidence prove it unnecessary; do not perform speculative rewrites.
7. Confirm the PR #5 event continuation and hourly watchdog recover a stopped Codespace without duplicate writers.
8. Persist exact-SHA evidence and continue until the integration-readiness completion standard is genuinely met.

Do not use GitHub-hosted Actions, paid compute, force push, main changes, or PR #5 merge/retarget/close. Do not manufacture real EP002 or `PRODUCTION_PROVEN` claims.

Owner: canonical Codex-only Build-1 writer under the repository lease. Real EP002 production execution remains a later user-controlled post-integration step.
