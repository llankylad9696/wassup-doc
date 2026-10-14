# W560 P04 wall budget is per run, not per attempt: a rerun replays saved pages and does not re-spend 30 minutes

Kind: complex

START FROM: current HEAD (26702c4 or later; W559 93a659d in).
HISTORY: (read, do not redo) W552/W552B demand P04 (build/tools/p04_discovery.mjs runDemandFrontier: `started=wallClock()`,
loop breaks at `wallClock()-started>=wall`; duration_budgets.json P04 budgetMs 30 min), W559 hand-off edges, W538 reuse
finished work, W528 stage wall-clock budgets, handoff follow-up "P04 wall budget should be cumulative across attempts".

Evidence (live EP001): run run-v1-4d28f30c... P04 attempt 1 (engine 3cbd32f) ended at elapsedMs=1,791,727 (budget) with
met=452 unmet=11, requests=372. Ship 119 (engine bc60409, only p04_discovery merge-key/assert + P05 changes) re-ran P04 in the
SAME run: it replayed the saved pages and then started new yt-dlp searches for the 11 unmet requirements / mix shortfall,
spending another full 30 minutes. Every engine release that touches P04 code costs EP001 30 minutes again.

Do:
1. Record P04 search-budget consumption durably per run (the run's P04 demand checkpoint, alongside page checkpoints;
   identity = runId + P03 requirements hash + demand config hash + target lock hash). On a rerun of the same run, the
   remaining budget = budget - already spent. When remaining <= 0, P04 replays checkpointed pages only
   (allowQuery:()=>false) and hands off with reason "wall-budget" and the same typed gaps. Engine/code changes alone do not
   reset it; a change to P03 requirements, p04_demand.json, the target lock or duration_budgets P04 does (new identity).
2. Print the reuse: P04_DEMAND ... budgetSpentMs=X budgetRemainingMs=Y.
3. Never silent (W541): the handoff/demand artifact records budgetSpentMs, priorSpentMs and the identity used.
Ownership: build/tools/p04_discovery.mjs (runDemandFrontier only), build/tools/lib/p04_demand.mjs (artifact fields only),
P04 demand schema under build/schemas if it validates the artifact, new test build/tools/test_p04_budget_carry.mjs
(register in gate_integrity.mjs if required). Do NOT edit p05 files, provider_frontier.mjs, candidate_normalizer.mjs.
No network. Do NOT run a ship. Do NOT write to the live channel.
Acceptance (run all, report each): node --check on changed files; new test (attempt 1 spends budget -> attempt 2 same identity
dispatches zero queries and finishes in < 5 s on fixtures; changed demand config -> fresh budget); test_p04_demand.mjs;
test_p04_handoff_edges.mjs; test_p04_p06_contract.mjs; test_w358_p04_p06_real.mjs; test_architecture_regressions.mjs;
test_rule_registry.mjs; then `npm run test:affected -- --base HEAD` and report its summary line.
