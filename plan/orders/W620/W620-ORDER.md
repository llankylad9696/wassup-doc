# W620 Judged-only coverage loop (P05 gaps widen P04 for those requirements) and scene-level hero reuse

Kind: complex

START FROM: HEAD after W617 and W619 are integrated (read their report.md). Read DECISIONS "Archive-first sourcing".
HISTORY: (read, do not redo) W617 makes P04 count per-provider expected accepts; that is still a prediction. The user's rule: a
requirement is met only by JUDGED accepts. lib/autopilot_supervisor.mjs coverageReopen (W515) already reopens a named stage through
the engine-rebind archive, bounded per cause. The retention contract (lib/adaptive_contract.mjs) caps exactAssetReuseMax at 2; P05
verdicts carry bestScenes for long videos.
Do:
1. After P05, requirements whose judged accepts < slots emit a typed P05 coverage gap; the supervisor reopens P04 for ONLY those
   requirements (other requirements' P04/P05 work is reused), with providers ranked by measured accept rate and stock last, at most
   2 widen rounds per requirement per episode; after that the gap hands to P06/P08 fill as today. P05 judges only new candidates
   (judgement cache).
2. Hero reuse: a verified accepted long video counts distinct bestScenes (non-overlapping time ranges) as distinct shots for
   allocation; exact same-range reuse stays capped by exactAssetReuseMax with callbackMinSpacingSec spacing; a still may serve
   several beats only through distinct crops/motion recorded in the allocation.
3. Fixture tests for both; rule_registry rows p05-judged-coverage-widen and hero-scene-reuse.
Ownership: the P05 gap emission (p05_checks.mjs result + schema), the autopilot_supervisor coverageReopen cause table, the P04
requirement filter for a widen round, P07 allocation scene identity (p07_allocate.mjs / its lib), their tests, rule_registry (two
rows). No live channel, no ship.
Acceptance: node --check; changed tests alone; test_autopilot_supervisor*; test_p07*; test_rule_registry;
test_architecture_regressions; `npm run test:affected -- --base HEAD` summary in report.md.
