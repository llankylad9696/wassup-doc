# W552 Demand-driven P04: each requirement closes when it has enough reviewable candidates; hand off by the wall budget

Kind: complex

START FROM: current HEAD (625f0ab or later).
HISTORY: (read, do not redo) DECISIONS W552 (user verbatim, 2026-10-13: discovery must determine if it has enough media
instead of fetching for hours), W535 per-provider query profiles + provider_capabilities tierOrder (best-fit first),
W210/W211 review-gated sourcing + streaming (memory: tiered review-first search; per-allocation accept/deny/widen loops),
sourcing-first architecture (inventory -> real-allocation storyboard -> gap fill), W511 channel media memory (P05
accepted/rejected ledger = measured accept rates), ea4d5ed circuit fix, W551 (in flight, other lane: P04 hot-path memo in
provider_frontier.mjs/checkpoint_store.mjs - do not duplicate; touch provider_frontier.mjs only where listed below).
DECISIONS W538 (reuse finished work), W541 (no silent alternate paths), W528 (stage wall-clock budgets).

Evidence (EP001 now): P03 produced 463 requirement rows (one per shot opportunity, build/tools/p03_requirements.mjs ~L360-390).
P04 is exhaustive: run checkpoint holds 8,636 work units (4,896 completed, 3,374 deferred, 359 terminal); the deferred
backlog is wikimedia 1,426 / smithsonian 1,014 / pexels 582 / unsplash 353 page requests. Rate limits alone
(build/config/provider_rate_limits.json mediaProviderLimits) make pexels (190/h) ~3 h and unsplash (50/h demo) ~7 h, with
historical hit rates 6.9% and 1.3%. No coverage/enough rule exists in p04_discovery.mjs or provider_frontier.mjs.

Do:
1. Need per requirement (new build/tools/lib/p04_demand.mjs): need = ceil(slots / acceptRate) + spare, where slots comes
   from the P03 row (1 shot unless the row says more), acceptRate from the channel's P05 accepted/rejected ledger for that
   requirement's content class (W511 memory), with a declared default when no history (config, not a literal), spare from
   config (build/config/p04_demand.json, registered in the rule registry/config tiers). Count only distinct, reviewable
   candidates (dedupe by canonical asset identity; rights-incompatible and technically unusable excluded by the same
   cheap checks P04 already applies).
2. Scheduling: per requirement, issue best-fit work first (provider tierOrder for its content class, query stage 1, page 1),
   and stop enqueueing more work for a requirement once its need is met (cancel its queued/deferred units as
   status "not-needed" with the reason, never delete). Unmet requirements widen in order: next query variant -> next page ->
   next provider tier. A provider whose rate window is exhausted never blocks: its units for met requirements become
   not-needed; for unmet requirements other eligible providers are tried first.
3. Hand-off: P04 completes when every requirement is met, or at its wall budget (duration_budgets.json P04 -> 30 min target;
   update the basis text with this order id). At hand-off, each still-unmet requirement is written as a typed gap row
   (P04_REQUIREMENT_GAP requirementId need have reason) in the P04 output for the existing widen/gap-fill path; nothing is
   dropped silently. Print P04_DEMAND met=N unmet=M notNeeded=K requests=R.
4. Reuse: already-fetched pages/candidates count toward need (the current EP001 run must close most requirements from its
   4,896 completed units without new requests). Changing the demand config reopens P04 only (W540 rebind table row).
5. Tests: need computation (history vs default); a requirement stops issuing work once met; unmet widens in the stated
   order; a rate-exhausted provider never blocks hand-off; budget hand-off writes typed gaps; existing completed pages
   satisfy need without requests; dedupe; P05 contract still satisfied (test_p04_p06_contract.mjs).
   Shadow (read-only): compute met/unmet for the live EP001 run checkpoint (channel
   build/runtime/checkpoints/run-v1-7d3e.../) and report how many of 463 requirements are already met.
Ownership: build/tools/p04_discovery.mjs, new build/tools/lib/p04_demand.mjs, new build/config/p04_demand.json,
build/config/duration_budgets.json (P04 row), build/tools/lib/provider_frontier.mjs (only: a hook to mark a requirement
met and skip/cancel its queued work - no hot-path refactor), the W540 rebind table row for the new config, rule registry row,
new tests. No network. Do NOT run a ship. Do NOT write to the live channel.
Acceptance (run all, report each): node --check; new tests; test_p04_frontier.mjs; test_p04_frontier_scale.mjs;
test_p04_discovery_routing.mjs; test_p04_p06_contract.mjs; test_p04_circuit_lockout.mjs; test_p04_provider_degrade.mjs;
test_rule_registry.mjs; test_architecture_regressions.mjs. Report: files changed, shadow met/unmet on live EP001, projected
P04 wall clock for EP001 and for a fresh episode.
