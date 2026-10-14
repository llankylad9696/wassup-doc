# W557 Demand-driven P05: judge each requirement's options best-first and stop at enough accepted media

Kind: complex

START FROM: current HEAD (2b11dab or later).
HISTORY: (read, do not redo) DECISIONS W557 (user verbatim, 2026-10-14: P05 must be set up as fast and efficiently as the
other stages, saving and caching where necessary), W552/W552B (demand-driven P04: build/tools/lib/p04_demand.mjs, the model to
follow - need = ceil(slots / acceptRate) + spare, met requirements stop, typed gaps at the wall budget, P04_DEMAND line),
W554 (hard-locked channel visual targets via loadChannelTargetLock; P04 mix projection projectP04VisualMix), W511 channel media
memory (P05 accepted/rejected ledger = measured accept rates), W504 P05 cross-run reuse (checkpointPair checks_cache), W510
moment index for long videos, W517 perceptual fingerprints, W538 reuse finished work, W541 no silent alternate paths, W528
stage wall-clock budgets. A separate director change (not yours) is fixing rights evidence for wikimedia/commons-agency/
smithsonian candidates in candidate_normalizer.mjs, p_media_adapters.mjs (rights gate only), p04_demand.mjs
(reviewableCandidate only) and p_production_media_services.mjs: do not edit those lines.

Evidence (live EP001, run on engine 3cbd32f): P04 completed with P04_DEMAND met=452 unmet=11. Its motion-options artifact holds
463 requirement ledgers and 9,195 candidate/requirement pairs (median 17 options per requirement, max 153): youtube 3,507,
pexels 2,124, wikimedia 1,804, commons-agency 1,032, smithsonian 677, unsplash 51; 5,631 video pairs, 3,564 image pairs.
build/tools/p05_checks.mjs produceP05 checks EVERY pair: open-rights pairs on a pool of P05_PAIR_CONCURRENCY=4 grouped by
candidate, then fair-use pairs serially. Each pair can download media, probe it, run the visual judge and (long video) the
moment index. At that shape P05 is many hours; its budget (duration_budgets.json P05) is 45 min.

Do:
1. Need per requirement (new build/tools/lib/p05_demand.mjs, config build/config/p05_demand.json registered like
   p04_demand.json): accepted-needed = slots (same slot rule as p04_demand slotsFor) + spare from config; the channel P05
   accept rate (W511 memory, declared default when no history) sets how many options are dispatched per wave
   (ceil(remaining / acceptRate), bounded by config). A requirement is met when its accepted, distinct, technically usable
   pairs reach accepted-needed AND, where the P03 row requires footage, enough of them are footage.
2. Order options best-first per requirement: open rights before fair-use fallback (existing orderFallbackLast rule), then the
   channel's locked visual targets (loadChannelTargetLock: real/moving footage preference for Titanic Works), then P04
   relevance score, then provider tier. Dispatch waves; after each wave recompute; stop dispatching for met requirements;
   unmet requirements widen to their next options. Fair-use pairs still need the open checks they cite, so only cite the
   checks that exist.
3. Concurrency: replace the fixed pool of 4 with config-declared limits per download host and per model route (the visual
   judge / moment judge routes), sharing one materialization per candidate across requirements (keep the existing
   one-candidate-one-worker rule). No limit may be a literal in code.
4. Reuse: every finished pair check (checks_cache / run units, W504) counts immediately without new work; deferred pairs keep
   their typed cause. Changing p05_demand.json reopens P05 only (W540 rebind table row in build/tools/lib/p_engine_rebind.mjs,
   P00 freeze hash in p_stage_runtime.mjs addHash list, plus test_p_engine_rebind's static freeze scan must stay green).
5. Hand-off: P05 completes when every requirement is met or every option is exhausted, or at its wall budget
   (duration_budgets.json P05 -> 30 min target, basis text names W557). Options never dispatched are recorded with status
   "not-needed" (reason requirement-met or budget) - never as REJECT, and never silently dropped. Unmet requirements become
   typed P05_REQUIREMENT_GAP rows (requirementId, needed, accepted, reason) in the P05 output for the existing gap/widen path.
   Print P05_DEMAND met=N unmet=M notNeeded=K checked=C reused=R. P06 (p06_inventory_gate.mjs) and every P05 consumer must
   accept the new statuses; update the P05 output schema(s) accordingly.
6. Tests: need computation (history vs default); a met requirement dispatches no further pairs; widening order; footage
   requirement; reused checks count without work; budget hand-off writes typed gaps and not-needed rows; concurrency limits
   read from config; P05->P06 contract still holds. Shadow (read-only, no network): with the live EP001 P04 artifacts (channel
   build/runtime/pipeline/EP001, current run) compute how many pairs the new scheduler would dispatch in wave 1 and in total
   if every dispatched pair were accepted at the historical rate; report against 9,195.
Ownership: build/tools/p05_checks.mjs, new build/tools/lib/p05_demand.mjs, new build/config/p05_demand.json,
build/config/duration_budgets.json (P05 row), build/tools/p06_inventory_gate.mjs (only to accept the new statuses), P05
output schema files under build/schemas/ that need the new statuses, build/tools/lib/p_engine_rebind.mjs (one row),
build/tools/lib/p_stage_runtime.mjs (one addHash line), build/config/rule_registry.json (config coverage + governance row,
like treatment_categories.json), build/tools/lib/gate_integrity.mjs (register the new config, HARDCODED), new tests and the
existing P05 tests listed below. No network. Do NOT run a ship. Do NOT write to the live channel.
Acceptance (run all, report each): node --check on every changed file; new tests; test_p05_pair_checkpoint.mjs;
test_w497_p05_visual_judge.mjs; test_w510_p05_moment_index.mjs; test_p04_p06_contract.mjs; test_w358_p04_p06_real.mjs;
test_p_engine_rebind.mjs; test_rule_registry.mjs; test_architecture_regressions.mjs. Report: files changed, shadow numbers,
projected P05 wall clock for EP001 and for a fresh episode.
