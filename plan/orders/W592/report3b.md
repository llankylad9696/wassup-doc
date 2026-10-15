Updated [test_w578_p05_judge_route.mjs](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W592/build/tools/test_w578_p05_judge_route.mjs>) to check `lib/p05_pair.mjs`. No commit was made.

| Acceptance command | Result |
| --- | --- |
| `node --check` every changed file | PASS (14 files) |
| `test_w578_p05_judge_route.mjs` | PASS |
| `test_autopilot_drain.mjs` | PASS |
| `test_p05_demand.mjs` | PASS |
| `test_perf_invariants.mjs` | PASS |
| `test_p05_claude_judge.mjs` | PASS |
| `test_p05_batch_relevance.mjs` | PASS |
| `plan/tools/test_director_watch.mjs` | PASS |
| `test_rule_registry.mjs` | PASS |
| `test_architecture_regressions.mjs` | PASS |
| `npm run test:affected -- --base HEAD` | **FAIL** — `AFFECTED_TESTS_SUMMARY passed=175 failed=2` |

The two affected-suite failures were `test_job_revision.mjs` and `test_w583_stage_unit_errors.mjs`. `test_job_revision.mjs` passed directly and in an isolated affected-runner check (`AFFECTED_TESTS_SUMMARY passed=2 failed=0`). The W583 test still searches `p05_checks.mjs` for code moved to `lib/p05_pair.mjs`; updating that test is outside this order’s ownership. I’ve asked for that narrow ownership extension and am awaiting your answer.