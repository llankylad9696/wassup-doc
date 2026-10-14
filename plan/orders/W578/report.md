# W578 - the W567 Haiku judge never ran in production (P05 judged with Gemma + Luna)

## Evidence (EP001 P05, 2026-10-14 22:41-23:05)
- 44 new pair checks: visualAssessment.model `gemma-4-31b-it`, requestId null; relevance UNKNOWN on 27 ("protected-context
  assessment is missing", source authenticated-luna-response) and REJECT on 17; zero Haiku bridge requests; no
  checks_cache/judgements directory ever created.
- Cause: lib/p_stage_runtime.mjs spread every production media service into context.services, including the legacy Gemma
  `p05VisualJudge`. p05_checks.mjs treats any context.services.p05VisualJudge as an injected (test) judge, so it kept Gemma and
  set p05ClaudeJudgeActive=false, which routes relevance through Luna text. Tests always injected their own judge, so they passed.
- Same run: the first 11 minutes were four native-resolve 600000 ms sleeps with no log line (see W577 LONG_TIMER audit).

## Fix
- p_stage_runtime.mjs strips p05VisualJudge from the production services before they enter the stage.
- p05_checks.mjs: in production (no injected judge) a visual verdict from any model other than P05_JUDGE_MODEL throws
  ROUTE_DRIFT (not a deferral code, so the stage fails loudly instead of accepting off-route verdicts).
- p05_checks.mjs is part of the pair identity's implementationHash, so every Gemma-judged pair is recomputed; media is reused.
- test_w497 fixture now declares its injected judge.

## Verification
test_w578_p05_judge_route (new), test_p05_claude_judge, test_w497/w510/w515/w517, and 18 P05/runtime tests: all PASS.
Live proof needed after ship: Haiku bridge requests appear, checks_cache/judgements fills, verdict model claude-haiku-5-5.
