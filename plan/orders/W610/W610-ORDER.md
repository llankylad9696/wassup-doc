# W610 P05 judges strongest metadata matches first; weaker candidates only fill gaps

Kind: complex

START FROM: HEAD 0afa0d8 or later. Read DECISIONS rows W608, W609 and W610 first, then build/tools/lib/p05_demand.mjs
(orderP05Options, selectP05Wave, acceptedState) and build/config/p05_demand.json.
HISTORY: (read, do not redo) User 2026-10-15 (verbatim): "yes surely first choice in media selection are metadata matches those
should be validated first and confirmed first because they are likely to fit exactly what is being looked for then it fills the
gaps im just adding to what you said also consider how a top professional in the field would approach this to get the best results".
Today orderP05Options sorts: open rights before fair-use fallback, then media-type preference (moving footage first when the
channel target asks for it), then candidate relevance score, then tier. So a weak-metadata video outranks a still whose metadata
names the exact subject/place. Measured: the W566C false accept (youtube:PhW2BjFQCZM) had P04 metadata coverage 0.33 with a
warning; all correct accepts had coverage >= 0.5 and no warning. EP001: 39 of 173 eligible pairs carried a P04 metadata warning.

Professional baseline: an archive researcher starts from items whose catalogue record names the subject, place and era, confirms
those, and only searches looser material for beats still unfilled. Precision first; volume only to fill gaps.
Do:
1. Order each requirement's options: rights tier (open first, as today) -> metadata match band (strong: no warning and coverage
   >= the strong threshold; medium: no warning; weak: warning) -> media-type preference -> metadata score -> tier. Thresholds in
   build/config/p05_demand.json (start strong coverage 0.67), not literals.
2. Waves: a requirement's first wave takes only its strong band (up to maxWaveOptionsPerRequirement); medium/weak options are
   dispatched only while the requirement is still unmet after its stronger bands are exhausted or judged. Never let weak options
   displace untried strong ones. Keep the existing stop-when-enough-accepted behaviour (W557) and the moving-footage target.
3. Record on each check which band the candidate came from, so P07/P08 and the W609 corroboration rule can see it.
4. Measure on the EP001 run (channels/titanic-works .../runs/<current run>/discovery/candidates.json + requirements.json; no live
   calls): per band counts, how many requirements have >= 1 strong option, and the projected judge-call count for the first wave
   before vs after.
Ownership: build/tools/lib/p05_demand.mjs, build/config/p05_demand.json, test_p05_demand.mjs (+ a new test if needed),
lib/gate_file_tiers.mjs + build/config/affected_tests.json for new files (keep existing line endings), build/config/rule_registry.json
(one row: p05-strongest-metadata-first). Do NOT touch p05_claude_judge.mjs, p_media_adapters.mjs, candidate_checks.mjs (W609 owns
them) or P12/P09 files (W606). No live channel, no ship.
Acceptance (run all, report PASS/FAIL each): node --check every changed file; every changed test alone; test_p05_demand;
test_p05_batch_relevance; test_perf_invariants; test_rule_registry; test_architecture_regressions; `npm run test:affected -- --base HEAD`
summary; the item-4 measurements with exact counts.
