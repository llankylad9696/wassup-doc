# W544 Harden the silent alternate paths found by W542 (excluding p_engine_rebind.mjs, owned by W540)

Kind: complex

START FROM: current HEAD. Read plan/orders/W542/W542.report.md (inventory, HEAD 660fff8) and DECISIONS row W541 (verbatim user
rule: the system must never choose a path different from the declared code behaviour; every outcome is declared, logged and
tested, or it is a hard typed failure). Also DECISIONS W450 (optional providers never block: an optional-provider skip is
legitimate but must be RECORDED), W535 (no global provider query defaults), the P09 audio policy rows.

Do, for each W542 row marked "looks undeclared" outside p_engine_rebind.mjs:
workflow_resume_cursor.mjs:424-435/461-464; sourcing_query_planner.mjs:49-59; sourcing_policy.mjs:65-89; review.mjs:9-22;
review_provider_pool.mjs:39-40 (decision-bearing callers only; metrics reads may stay optional but must say so); s12_pool_routing.mjs:37-45
(record when the fallback ladder fires); stage_journal.mjs:506-517 and 525-530; audit_final_media.mjs:30-35 and
audit_final_watchthrough.mjs:21-23 (record the resolved binary path + version in the gate evidence; no silent PATH swap);
author_sfx_autoplace.mjs:115-120; sfx_autoplace.mjs:350-358; author_music_plan.mjs:104-112; auto_repair_runner.mjs:18.
1. Decide per row (cite the governing DECISIONS row/doc in a code comment): (a) HARD FAIL with a typed code naming the input
   and cause (default when a decision input is missing/unreadable/malformed), or (b) DECLARED optional outcome: emitted as a
   named event/field in the stage's evidence (what fired, why), never silent. Implicit numeric/word defaults on decision inputs
   become explicit config values or hard failures.
2. Add a focused test per row: the failure injection now produces the typed failure or the declared, recorded outcome.
3. Add rule_registry.json row "no-silent-alternate-path" (W541) whose enforcement is a guard test that scans the decision modules
   above for bare `catch {` / `catch (e) {` returning a default without a recorded event or rethrow (allowlist by explicit
   inline marker `// W541-declared: <DECISIONS row>`), so a new silent fallback cannot ship.
Ownership: exactly the files above, build/config/rule_registry.json (append one row only; W541 also appends one row - keep
yours separate), new tests. Do NOT edit p_engine_rebind.mjs, p_stage_runtime.mjs, affected_tests.mjs, test_input_trace.mjs,
preship_check.sh, verify_project_hardening.mjs, ship_wallclock_review.mjs. No network. Do NOT run a ship.
Acceptance (run all, report each): node --check; new tests; existing tests named in W542 for each row (test_workflow_resume_cursor,
test_provider_profiles, test_sourcing_query_planner, test_sourcing_policy, test_review_provider_pool, test_p04_discovery_routing,
test_p04_provider_degrade, test_artifact_journal, test_p_audio_sourcing); test_rule_registry.mjs; test_architecture_regressions.mjs.
Report header lists exact files changed and, per row, the decision (a or b) with its cited authority.
