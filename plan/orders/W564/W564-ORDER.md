# W564 P05 throughput: judge a requirement's candidates in one call, use every Luna account in parallel, carry the budget per run

Kind: complex

START FROM: current HEAD (the ship-122 tree or later: W557 demand P05, W560 P04 budget carry, ee03778 transport deferral).
HISTORY: (read, do not redo) W557 (p05_checks.mjs produceP05 waves, lib/p05_demand.mjs createP05Limiter keys host +
route:p05-relevance + route:media-triage-visual, p05_demand.json limits), W560 (P04 per-run budget checkpoint - same pattern
needed for P05), llm_routing.json productionLunaTransport (tasks incl. p05-relevance; accounts codex-a/b/c; transport
operator-host), worker_orchestration.json classes.luna maxConcurrent 2, p_actual_media_review.mjs / p_codex_admission_services.mjs
(how a P05 relevance call reaches Codex), checks_cache reuse (W504), W541 (no silent alternate route), DECISIONS (Luna owns
p05-relevance; do NOT change the model/route).

Evidence (live EP001, 2026-10-14 14:49-15:10, engine c2678f0): P05 attempt makes ONE codex exec (gpt-6-luna) at a time;
model_calls records show ~1.2 calls/min (10-40 s each) and a 10-minute gap 14:57-15:07 with no call; checks_cache grew 9 in
10 min. P04 handed P05 2,261+ pairs over 463 requirements; at this rate P05 checks a few dozen pairs per 30-min budget and
every attempt restarts the budget (same defect W560 fixed for P04).

Do:
1. Find why only one Luna call is in flight (limiter, operator-host transport lock, account lease, worker class, or the wave
   loop awaiting per-candidate groups) and why there was a 10-minute gap (download? moment index? lease wait?). Prove it from
   code + the live logs/records (read-only).
2. Batch: one p05-relevance call judges ALL of a wave's candidates for one requirement (bounded by boundedContextCeilingTokens
   and a configured max per call), returning a per-candidate verdict with the same CandidateCheckV1 / Luna receipt contract
   per pair (receipts may reference the shared call). Cache stays per pair (checks_cache unchanged identity semantics: a pair
   judged in a batch is reusable alone).
3. Use all configured accounts concurrently up to config limits (no literal in code); the limiter must actually run N calls.
4. P05 wall budget per run (like W560): spent time checkpointed by run + inputs identity; reruns continue, never re-spend.
5. Shadow on live EP001 (read-only): calls and projected minutes for wave 1 and to "met" vs today.
Ownership: build/tools/p05_checks.mjs, build/tools/lib/p05_demand.mjs, build/config/p05_demand.json, the P05 relevance call path
in p_actual_media_review.mjs / p_codex_admission_services.mjs (only the batching + concurrency you prove necessary),
worker_orchestration.json only if the luna class limit is the proven cap, tests (new test_p05_batch_relevance.mjs +
test_p05_budget_carry.mjs; update test_perf_invariants.mjs with invariant "p05-relevance-calls-per-wave" = requirements in
wave, ceiling locked). Do NOT change the model or route. No network. Do NOT run a ship. Do NOT write to the live channel.
Acceptance (run all, report each): node --check changed files; new tests; test_p05_demand.mjs; test_p05_pair_checkpoint.mjs;
test_w497_p05_visual_judge.mjs; test_w510_p05_moment_index.mjs; test_p04_p06_contract.mjs; test_perf_invariants.mjs;
test_rule_registry.mjs; test_architecture_regressions.mjs; `npm run test:affected -- --base HEAD` summary (say if git EPERM).
Report: root cause of serial calls + the gap, calls/min before/after, projected EP001 P05 minutes.
