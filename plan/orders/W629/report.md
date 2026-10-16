# W629 report (written by the director: the Sonnet agent died at the 5-hour limit with the code done, before live checks/report)

F22 fix: deterministic HyperFrames check gate first, then a pinned, calibrated S27 reviewer.
- build/tools/lib/treatment_check_gate.mjs (new): `runTreatmentQaGate({fixtureDir, treatments, root, hyperframesRoot, cliPath, samples=9,
  minTextPx=32, runCheck, probeRunner, writeSidecar})` -> `{gateVersion, hyperframesVersion, passed, results:[{treatmentId, passed,
  findings, summary, identitySha256, checkSummary, projectDir}], projects}`. treatments: `[{id, family, rootSelector, startSec?,
  durationSec, projectDir?, params?, disclosure?, motionKind?, numeric?:{selector,target|fractionDigits}, marker?:{boxSelector,
  textSelector}, transition?:{outgoing,incoming}, overlaySelectors?, decorativeSelectors?}]`. Pinned CLI via the isolated wrapper; a
  missing CLI is a typed check_unavailable FAIL (fail closed). Writes index.motion.json per project.
- build/tools/lib/treatment_qa_review.mjs: pinned semantic-frame-review (gemini-3.5-flash-lite, thinking high, no fallback; other model =
  route-model-mismatch), per-frame request (label + full-res frame), cache by render identity, 3 votes + one 3.8-flash tie-break, split
  never passes, calibration receipt; `reviewTreatmentContactSheet` requires the deterministic result and never overrides its FAIL.
- calibrate_treatment_reviewer.mjs (new), publish_treatment_qualification.mjs (receipt check), llm_routing.json (two S27 entries),
  5 registry rows, tiers, affected_tests, tests.

Acceptance (director, 2026-10-16 ~21:20-21:45):
1. node --check OK; test_treatment_check_gate, test_calibrate_treatment_reviewer, test_treatment_qa_review, test_treatment_qa_profiles,
   test_gemini_routing PASS.
2. LIVE gate (live_check_gate.json, runner live_check_gate_run.mjs), HyperFrames 0.8.67, 92 s for 2 projects: good composition PASS
   (0 errors, motion + contrast enabled); known-bad FAIL deterministically: motion_frozen #root 0-6 s, probe_duplicate_disclosure
   `section#root > div.disc:nth-of-type(4)` at 0.333..5.667 s, each with snapshot. Without node_modules the gate failed closed
   (check_unavailable), as designed.
3. LIVE votes (live_reviewer_votes.json): 3/3 PASS gemini-3.5-flash-lite, ~3.9k prompt + 0.4-1k thought tokens each, 15.4 s; second run
   same render identity = cacheHit true, 14 ms, no call.
4. test_rule_registry, test_architecture_regressions PASS; `npm run test:affected -- --base HEAD` in the worktree: AFFECTED_TESTS_SUMMARY passed=14 failed=0 (195 s).
5. Calibration labels: director labelled all 46 sheets (9 FAIL / 37 PASS). Labels follow each item's QA-profile checks (calibration runs
   the semantic reviewer alone); deterministic-owned defects (duplicate disclosure x7, decimal precision x2) are in notes.
   Open: the real calibration run needs full-resolution frames (`--frames-dir`, <id>-10/50/90.png); the catalog fixture must emit them
   when runTreatmentQaGate is wired in (next director step). contact-sheet-panel calibration is not publishable by design.
