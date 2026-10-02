# Work order W255-S12-REASSEMBLE-NOT-RESEARCH: fixing how S12 assembles a batch must never re-run its searches

Kind: implementation

Worker: gpt-6-astra. Work ONLY in `.worktrees/W255` (fresh at HEAD). ORDER = W255.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W254, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## User (2026-10-02, verbatim)
"but it should be able to pick up from what it has already done why does s12 keep having to run and we keep losing alot of wall clockk time even in real full production times for real episodes that would be unacceptable"

## What happened today
Three S12 batches were rejected by S13 for assembly defects (per-slot cap, entity alias filtering). Each fix needed `history:invalidate`, which archives `pool_candidate_checkpoint.json` and forces S12 to search again from scratch (about 20-60+ min each), although the provider search results themselves were valid. The checkpoint is also deleted at publish. Provider responses are separately cached under `build/task_cache/provider_search/` (helped, not sufficient).

## Tasks
1. Split S12 into search (provider jobs: completed/failed/deferred results with proofs, keyed by stable requestId/request key) and assembly (merge, cap, aliases, slices, publish). Persist search results durably per episode (not deleted at publish; deleted at episode close with the rest of the episode's media metadata, per the no-local-media rule — metadata only, no media bytes).
2. Reuse rules: when only assembly code/config changed (identity of the assembly step), S12 re-assembles from stored search results in seconds; when the plan, provider adapters or query planning changed for a job, only those jobs re-run (per-job identity), the rest are reused. Bind both identities via the shared reuse-identity approach (see W226 held patch / `feedback_reuse_identity` rule: stale = wrong identity).
3. `history:invalidate` gains a mode that invalidates S12-S15 outputs but keeps valid search results (default for assembly defects); full search reset stays available explicitly.
4. Tests: assembly-only change re-publishes without any provider call; adapter change re-runs only that provider's jobs; a deadline/failed run resumes all completed jobs; publish keeps search results; episode close deletes them.
5. Report the expected re-publish time for Video 1 after an assembly fix.

## Rules
- Never write the live channel, `.worktrees/ENG-rel`, or another lane worktree. No commits. Never weaken proofs, rights checks or coverage rules; never remove providers.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, `node build/tools/test_pool_slice_stream.mjs`, `node --test build/tools/tests/astra_recovery_policy.test.mjs engine/tests/pool_harvest.test.mjs engine/tests/pool_provider_preflight.test.mjs engine/tests/test_history_sourcing_invalidation.mjs`.
- End with exactly `W255-READY-TO-SHIP: yes` or `W255-READY-TO-SHIP: no`.

## Resume note (2026-10-02 19:22)
Your previous run stopped on a provider 429 before writing the report. Your changes are still in `.worktrees/W255` (12 files). Review them, finish the remaining tasks, run the acceptance checks, and write the report.

## Resume note (2026-10-02 19:35)
The previous run of this order failed on infrastructure (elevated Windows sandbox account lockout, error 1909, and/or Agent.Space 429). Lanes now run the unelevated sandbox. Any changes already in this worktree are yours: review them, finish every task, run the acceptance checks, and write the full report.


## Astra takeover (2026-10-02 19:50)
This order is complex work and now runs on gpt-6-astra (user hard rule: complex work goes to Astra, not Luna). Any changes already in this worktree were made by a Luna worker and are UNREVIEWED drafts: review them critically, keep only what is correct and complete, redo what is not, then finish every task and write the full report.

## Reasoning effort (user, 2026-10-02)
Astra and every model call use medium or high effort only. Do not add or keep xhigh, max or ultra anywhere (lanes, production engine calls, decision records). Earlier drafts recommending max/xhigh are superseded.
