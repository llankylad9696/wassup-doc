# W558 Design: one streaming source-and-fill stage (search -> review -> allocate per beat until filled)

Kind: architecture

START FROM: current HEAD (68858fb or later).
HISTORY: (read, do not redo) DECISIONS W558 (user verbatim 2026-10-14) and W557; W552/W552B demand P04 (p04_demand.mjs,
p04_discovery.mjs runDemandFrontier), W557 demand P05 (lib/p05_demand.mjs, p05_checks.mjs produceP05 waves, checkpointPair
checks_cache), W554 locked channel targets (loadChannelTargetLock, projectP04VisualMix, assessVisualMix), W511 channel media
memory, W510 moment index, W517 fingerprints, P06 inventory gate (p06_inventory_gate.mjs buildPOverlayOptionSet), P07
allocation inputs (read p07_*.mjs to see what allocation needs), W538 reuse finished work, W541 no silent alternate paths,
W528 stage wall-clock budgets, W210/W211 review-gated sourcing + streaming (older S-era intent), concurrent W559 (P04
hand-off edge fix; do not depend on its code). PRODUCTION_EXECUTION_BLUEPRINT.md + production/EXECUTION_MAP.json stage
contracts.

Goal: a design, not the build. Today P04 searches until a candidate count says "enough", then P05 reviews, then P06/P07
allocate; each waits for the previous to finish and their "enough" rules can disagree (W559). Design one stage (or a
P04+P05+P06 fused stage with the same external outputs) where many beats run concurrently: shared searches by
query/subject -> cheap metadata filter -> review best few (download once per source, visual judge, moment index) ->
accepted media reserved into the beat by ONE central allocator (channel targets, cross-beat reuse limits, diversity) ->
beat stops when its slots + spare are filled -> otherwise next candidate, next page, then widened query -> typed gap when
exhausted or at budget. Final rebalance pass. Every page, check and allocation is a checkpointed, identity-bound reusable
unit (resume after reboot loses nothing).

Deliver:
1. plan/orders/W558/W558-DESIGN.md: data flow; unit identities and checkpoints (reuse existing page cache, checks_cache and
   work units unchanged where possible); scheduler (per-host / per-model concurrency from config, priorities: unfilled
   beats with fewest options first, channel target shortfalls); allocator contract and how it keeps global quality
   (avoid one clip claimed by every beat, footage share); stop/widen rules from ONE "enough" definition (accepted
   media); outputs and how P06/P07 consumers and the stage gates/schemas/EXECUTION_MAP change (or stay identical);
   failure/retry/deferral semantics; budgets; migration (which existing modules are reused verbatim, which retire);
   tests; risks and what would make it slower than today.
2. build/tools/shadow_source_fill.mjs (read-only, no network, no writes to the channel): replays the live EP001 P04 pages
   and any cached P05 checks through the designed scheduler with a declared latency model (search page s, review s per
   media type, from measured EP001 timing where available: P04 31.7 min/372 requests; P05 STAGE_WALLCLOCK lines) and
   reports projected wall clock, requests, reviews, beats filled/gaps, vs today's P04+P05 sequence.
Ownership: only those two new files (+ register the shadow tool in gate_integrity.mjs / package script only if the
architecture test requires it). No production code changes. No network. Do NOT run a ship.
Acceptance (run all, report each): node --check build/tools/shadow_source_fill.mjs; run the shadow on live EP001 and paste
its summary; test_architecture_regressions.mjs. Report: the design's key decisions, shadow numbers, open questions for
the director.
