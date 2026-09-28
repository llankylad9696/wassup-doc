# Work order W98-S09-REOPEN — a failed stage must reopen with a fresh workflow generation after a fix ships

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna. Work ONLY in `.worktrees/W98` (junctions: never delete through them). Do not edit the main checkout or ..\channels\*.

## Authorization
Continuity satisfied — proceed. Authorized (work_orders id "W98-S09-REOPEN" in the main checkout's .codex/control-packet.json, copied here; active EP001 delegation with protected-engineering-repair; architecture amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_ARCHITECTURE_99ba175.json). User (verbatim): "You are the architecht with full authority ... I should be able to 'set and forget'". Protected edits authorized; never re-pin. No commits; do not edit the control packet. Offline only.

## Evidence (live Video 1 copies in .tmp/evidence/: job.json, work_orders.json, s09_orders.txt)
Job is `failed-nonretryable` at S09, classification `workflow-order-not-ready`, message "workflow order WO-EP001-S09-RUN_STAGE_WORKFLOW-600aba5e58059bba is failed". After a new engine release (every adopted release should restore one retry per stage: see `reopenInputChangedFailure` + `inputChangeRetriesUsed` in build/tools/lib/autopilot_supervisor.mjs), the watcher still reports "reapproval predates terminal failure" and the stage never reopens. S09's work orders hold several generations: an older `job-revision` generation whose author order is still READY, and three `input-change` generations whose author orders failed (Claude CLI not logged in; one hit creative-call-ceiling, since fixed).

## Task
1. Reproduce with a fixture shaped like the evidence (copy job/work-orders into a temp channel fixture as the existing tests do) and find why `reopenInputChangedFailure` returns null (or why a reopen reuses a terminal/older generation instead of publishing a fresh one).
2. Fix at the class level: after a failed stage reopens (new engine release / new input / restored budget), the next pass must publish a fresh workflow generation for that stage and supersede ALL older live or terminal generations of that stage (including a stale READY job-revision generation), never resume a terminal order.
3. Regression test with the fixture. `node --check`; run test_autopilot_supervisor, test_work_orders, test_stage_input_fingerprint, test_failure_policy, test_recovery_resume.
Do not weaken any gate or budget rule.

## Final message (<150 words)
Root cause, fix, tests.
