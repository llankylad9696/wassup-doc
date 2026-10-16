# W619 P03 beat claim levels: literal / representative / abstract drive search, judging and fill

Kind: design

START FROM: HEAD (after 689a9ef). Read DECISIONS "Archive-first sourcing", "W609 as built" and the W613 row.
HISTORY: (read, do not redo) p03_requirements.mjs sets namedEntityRequired = beat.entityIds.length > 0, so all 463 EP001 beats demand
the named place on screen, including conceptual lines ("water rights", "the drought deepened") that a documentary editor covers with
representative footage or a chart. W613 corroboration and the P12 watch-through are the false-accept defence and stay.
Do:
1. VisualRequirementV1 (+ SetV1, PipelineArtifactSet sync, CandidateCheckContextV1 if it projects it): claimLevel enum
   literal | representative | abstract, required. literal = narration asserts what the named place/object/event looks like or the
   viewer must recognise it; representative = the beat's subject TYPE, region and era must match but the exact place need not be
   verifiable; abstract = numbers, concepts, comparisons, timelines -> chart, map, data graphic or catalog treatment first.
2. The P03 visual plan (p03-visual-plan authored output, its prompt and validator) emits claimLevel per beat with a one-line reason;
   a missing or invalid level is literal (fail closed). namedEntityRequired becomes claimLevel === "literal" (keep the field).
3. Consumers: the P05 judge receives claimLevel in the shot (p05JudgeShot). For literal beats the shot projection must stay
   byte-identical to today so cached EP001 judgements are reused. Representative allows GENERIC only through W613 corroboration
   (unchanged). Abstract beats prefer designed/catalog fill (fallback_ladder.mjs, p_media_adapters gap eligibility) and do not
   demand footage.
4. Fixture tests: a literal beat keeps today's judge key; representative + strong corroboration GENERIC accepted while stock GENERIC
   is still rejected; an abstract beat routes to catalog/data fill; a missing claimLevel is literal.
5. rule_registry row p03-beat-claim-levels.
Ownership: VisualRequirementV1/SetV1 schemas (+ synced artifact set), p03_requirements.mjs and its visual-plan prompt/validator,
p05_claude_judge.mjs (p05JudgeShot projection only, NOT the rubric text), fallback_ladder.mjs, p_media_adapters.mjs (the gap
eligibility line only), their tests, rule_registry (one row). Do not touch lib/p04_demand.mjs (W617) or provider adapters (W618).
No live channel, no ship.
Acceptance: node --check; changed tests alone; test_p03_requirements; test_p05_claude_judge; test_rule_registry;
test_architecture_regressions; `npm run test:affected -- --base HEAD` summary in report.md.
