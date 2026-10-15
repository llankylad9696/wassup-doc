# W592 follow-up: finish the pause in p_stage_runtime and replace the pinned-hash hack with a structural pair identity

Kind: complex

START FROM: the existing .worktrees/W592 worktree state (your uncommitted W592 edits on HEAD 6a2fbc4 or later).
HISTORY: (read, do not redo) plan/orders/W592/W592-ORDER.md and your report plan/orders/W592/report.md. Director review:
1. APPROVED: extend ownership to build/tools/lib/p_stage_runtime.mjs for the two changes you named (STAGE_PAUSED as the typed
   deferred cause; a paused stage records no retry attempt and is resumed, never parked).
2. REJECTED: the p05_checks.mjs implementationHash block that strips W592_PAUSE_BEGIN/END markers and compares the rest against a
   pinned sha256 (7407d61b...). It hardcodes a source hash and throws on any future unrelated edit, so every later P05 change would
   need the pin edited by hand. The director ships W592 only AFTER EP001 P05 completes, so a one-time pair-identity change is
   acceptable. Fix the cause instead: pair identity must not depend on P05 orchestration code at all.

Do:
1. Move the pair-production code (checkpointPair, pairIdentity, P05_JUDGE_ROUTE, candidateContentCodes/deferredCodes if they are
   only used there, and anything else checkpointPair needs) from build/tools/p05_checks.mjs into a new build/tools/lib/p05_pair.mjs;
   p05_checks.mjs imports it. The implementationHash file list becomes lib/p05_pair.mjs + the same libs/config as today (NOT
   p05_checks.mjs). Orchestration edits (waves, budget, pause, handoff) then never invalidate checkpointed pairs. Remove every
   W592_PAUSE_BEGIN/END marker and the pinned-hash check; keep the pause logic as normal code.
2. Add a test assertion (in test_p05_demand.mjs or test_perf_invariants.mjs, whichever already checks P05 identity inputs) that the
   implementationHash list names lib/p05_pair.mjs and not p05_checks.mjs, and that an edit to p05_checks.mjs orchestration does not
   change pairIdentity for a fixture pair.
3. Register lib/p05_pair.mjs in lib/gate_file_tiers.mjs in the same tier as p05_checks.mjs and in build/config/affected_tests.json
   if p05_checks.mjs is mapped there (keep CRLF). Update P_REUSE_STAGE_FILES.P05 in p_stage_runtime.mjs to include it.
4. p_stage_runtime.mjs: the two approved pause changes; a test in test_autopilot_drain.mjs or the closest existing p_stage_runtime
   test proving a paused stage records no retry attempt and resumes on the next pass.
Ownership: your W592 files + build/tools/lib/p_stage_runtime.mjs + new build/tools/lib/p05_pair.mjs + lib/gate_file_tiers.mjs +
build/config/affected_tests.json. Do NOT touch provider_qualification_release.mjs, protected_validation_evidence.mjs,
stage_wallclock_review.mjs, ship_wallclock_review.mjs (other lanes). No network, no ship, no live channel. The sandbox blocks
spawning node/git/ffmpeg (EPERM): run what can run and list what could not; the director runs the rest.
Acceptance (run all, report each): node --check every changed file; test_autopilot_drain.mjs; test_p05_demand.mjs;
test_perf_invariants.mjs; test_p05_claude_judge.mjs; plan/tools/test_director_watch.mjs; test_rule_registry.mjs;
test_architecture_regressions.mjs; `npm run test:affected -- --base HEAD`.
Report: the new module boundary, the before/after implementationHash file list, and the pause flow end to end.
