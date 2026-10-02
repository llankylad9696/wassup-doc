# Work order W210-S12-THROUGHPUT: slow and failing providers block slice sealing, so S12 takes 8-10 h

Worker: gpt-6-luna. Work ONLY in `.worktrees/W210` (fresh at HEAD). Lane W209 edits the same pool adapter in parallel (adapters, provider relevance, circuit breaker, supplemental harvest); keep changes minimal and local so they merge. ORDER = W210. Never write the live channel; read its checkpoint read-only.

## Authority
The director dispatches this order through lane.sh under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved".

## Live evidence (Video 1 S12, `../channels/titanic-works/assets/history/_review/pool_candidate_checkpoint.json`, 21:39)
- 38 min into the run: 347 jobs completed, 7 of 95 coverage entities sealed (66 slices).
- Jobs completed per provider: fast providers ~34 each (nara 21, pexels/pixabay 27), slow ones far behind (openverse 8, unsplash 7, smithsonian 13, wikimedia 17).
- A slice seals only when ALL of its jobs are completed or early-stopped (`build/tools/lib/media_pool_adapter.mjs` `deliverReadySlices`), and publication requires `completed.size + earlyStopped.size === jobs.length` (line ~1089). The slowest provider sets the pace.
- 32 failed jobs (nara/dpla `provider-request-failed`, smithsonian `POOL_CANDIDATE_SOURCE_UNAVAILABLE`, `PROVIDER_TRANSFER_FAILED` on several). S12 already died once (20:42, `history:candidates exit: exit 1`) because failed jobs block publication.
- `earlyStoppedJobs` is 0: the quota-stop path (`stopPendingQuotaJobs`) never fires.
- Concurrency (`build/config/provider_rate_limits.json` `mediaAcquisition.searchConcurrency`): maxGlobal 10, defaultPerProvider 2.

## Tasks
1. **Terminal-failure outcome.** A job that fails after its bounded retries (transport/defer retries included) gets a terminal, proven outcome (e.g. `provider-exhausted` with failure proof bound into the seal), so slices seal and the batch publishes. Never count it as a hit; coverage/role floors still decide adequacy downstream.
2. **Per-provider time budget.** Each provider gets a wall-clock budget per S12 run (config, default proportional to the planned job count). Pending jobs of a provider over budget are terminally skipped with proof, after the role floors for their allocations are met, or at the run deadline otherwise.
3. **Quota early stop (needed by task 5).** Find why `stopPendingQuotaJobs` never fires on the live run (e.g. the slice review never reports `minimumPassingCandidates` passing), and fix it so allocations that already have enough passing candidates stop their pending jobs.
4. **Scheduling.** Order jobs so that each entity's slice completes early (entity-major across providers), not provider-major. Raise the policy defaults for providers that tolerate it (nara, pexels, pixabay, openverse: per-provider 4; maxGlobal 16), staying within each provider's published free limits in `provider_rate_limits.json`.
5. **Review-gated tiers (user design, 2026-10-01: "if you have enough first choice candidates you should check them first and then only go try look for more fill if it doesn't pass after review").** This is the primary design; tasks 2-4 are its safety nets.
   - Tier 1 runs only the first-choice provider/query jobs for each allocation, following the visual fill priority (real footage, then real still with motion, then catalog, then generated) and the planner's specific-first queries.
   - When an allocation's tier-1 results arrive, review them at once through the existing slice review, the source of `minimumPassingCandidates`.
   - Allocations that pass stop. Every remaining job for them ends early-stopped, with proof.
   - Only allocations that fail review (too few passing candidates) unlock tier 2 (next providers/broader queries), then tier 3. Each tier is reviewed before the next one unlocks.
   - Tier membership comes from config/planner roles, not hardcoded provider lists.
   - The review must stay the real review. Never skip it or lower its floors to get early stops.
6. **Throughput test.** Add a deterministic simulated-latency test: with 95 entities, one slow provider (10x latency) and 5% failing jobs, the run completes and publishes within the budget, and allocations passing tier-1 review issue no tier-2 requests.

## Rules
- Do not change request identity for unchanged jobs: completed jobs must stay reusable.
- Never loosen rights or quality floors.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, and `node build/tools/affected_tests.mjs --base HEAD`.
- No hardcoded episode ids. No commits.
- End with exactly `W210-READY-TO-SHIP: yes` or `W210-READY-TO-SHIP: no`.
