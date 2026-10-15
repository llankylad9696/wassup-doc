# W609 P05 false-accept defence: wrong media must never reach the finished video

Kind: complex

START FROM: HEAD 0afa0d8 or later (W607 no Claude CLI, W608 Gemini-high decides alone, both integrated). Read DECISIONS rows
W608 and W609 first, plus build/tools/lib/p05_claude_judge.mjs (createP05ClaudeBatchJudge, p05RelevanceFromVisual),
build/tools/lib/p_media_adapters.mjs (~line 255-270, scoredCandidate.relevance) and build/tools/lib/candidate_checks.mjs (~100-130).
HISTORY: (read, do not redo) User 2026-10-15 (verbatim): "how would a top professional in this field stop false accepts that's what
you need to do or set up. We don't want wrong media showing up in the finished video." Measured facts (do not re-derive):
- W566C bake-off (.worktrees/W566/plan/orders/W566, judge_tasks/all.json + judge_out/reference_opus.json, scorer compare_judges.mjs;
  Gemini runner plan/orders/FREE_ROUTES/gemini_judge.mjs): Gemini-high alone 77/80, 1 false accept (youtube:PhW2BjFQCZM: a
  dyed-blue spillway on green hills accepted IDEAL as "Central Arizona Project canal carrying water across the desert").
- That false accept was the ONLY bake-off accept whose P04 discovery metadata relevance had warning:true (coverage 0.33,
  matched "aqueduct" of aqueduct/canal/desert); the six correct accepts all had warning:false (coverage >= 0.5).
- EP001 run (channels/titanic-works .../runs/<run>/checks/units joined with .../discovery/candidates.json): 173 pairs are
  ELIGIBLE_FOR_EDITORIAL_REVIEW (IDEAL 6, SUBSTITUTE 26, GENERIC 141); 39 of them (all GENERIC) carry a P04 metadata
  warning:true. In P05 the candidate's relevance is rebuilt from the vision verdict (p05RelevanceFromVisual), so the P04 metadata
  warning is discarded and candidate_checks' "relevance.warning => REJECT" rule never sees it.
- Second-pass LLM verifiers as blanket checks failed (plan/orders/FREE_ROUTES/verify_*.json): Flash-Lite re-checking itself
  confirmed its own false accept and rejected a correct substitute; gemini-3.8-flash rejected 3 correct substitutes and hit
  503s; 3.8 Flash is 20 RPD/key (~380/day over 19 keys) - usable only for a small targeted set.

Do (asymmetric cost: a false accept is far worse than a false reject):
1. Keep the P04 discovery metadata relevance as an independent signal on the P05 check (e.g. discoveryRelevance alongside the
   vision-derived relevance; never overwritten). Bind it into the check/pair identity.
2. Corroboration rule: a vision accept (IDEAL/SUBSTITUTE/GENERIC) whose discovery metadata has warning:true is NOT eligible on
   vision alone. It goes to one strict gemini-3.8-flash tie-break (thinkingLevel high, Google request format, max admissible
   budget, per-key paced through the llm_client ledger, per-episode cap in config, start 60). Tie-break CONFIRM => eligible;
   REJECT, unavailable, cap reached or unparsed => REJECT with a typed reason recorded (fail closed, never silent).
3. Named-place rule: a GENERIC grade cannot make a pair eligible when the beat names a specific place, landmark or subject in
   mustShow / place / subject (decide the exact test from the requirement fields; document it). Only IDEAL/SUBSTITUTE can fill
   those beats. Beats without a specific named place/subject may still use GENERIC.
4. Hard rules: a protected-context VIOLATED term or a mustAvoid hit rejects regardless of grade (verify the current code; add the
   rule only where missing).
5. Measure on both sets and report: (a) W566C 80 pairs - false accepts must be 0, report false rejects; (b) the 173 EP001
   eligible pairs - how many stay eligible, how many go to tie-break, how many are rejected and by which rule (no live calls
   needed for (b) except the tie-break dry count). Live tie-break check: run the 3.8 Flash tie-break on PhW2BjFQCZM and on 3
   correct W566C accepts; report verdicts.
Ownership: build/tools/lib/p05_claude_judge.mjs, build/tools/lib/p_media_adapters.mjs (relevance/eligibility only),
build/tools/lib/candidate_checks.mjs (eligibility rules only), build/config/llm_routing.json (one new tie-break route) and
build/config/p05_demand.json (tie-break cap), their tests, lib/gate_file_tiers.mjs + build/config/affected_tests.json for new
files (keep existing line endings), build/config/rule_registry.json (rows: p05-metadata-corroboration, p05-generic-not-for-named-place,
p05-hard-reject-rules). Do NOT touch P12/P09 files (W606 owns them), claude_local_client.mjs, or provider code. No live channel, no ship.
Acceptance (run all, report PASS/FAIL each): node --check every changed file; every changed test alone; test_p05_claude_judge;
test_p05_pair_checkpoint; test_perf_invariants; test_rule_registry; test_architecture_regressions; `npm run test:affected -- --base HEAD`
summary; the two measurements in item 5 with exact counts.
