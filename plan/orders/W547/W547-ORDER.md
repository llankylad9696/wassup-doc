# W547 Storage: test and ship temp space can never accumulate; disk budget enforced; preflight walk reused

Kind: complex

START FROM: current HEAD.
HISTORY: (read, do not redo) MANDATE.md "Disk hygiene" (2026-10-07) and memory rule "never recycle links"
already define safe deletion (inside repo only, unlink links first, refuse if any remain); W474B (2026-10-11) moved test temp into the
repo; build/tools/lib/test_temp.mjs removeTempDirSafe only WARNS when removal fails; plan/tools/retire_worktrees.sh retires lane
worktrees; plan/tools/lane_close.sh --sweep exists.
What happened (2026-10-13, director): C: dropped to 3.6 GB free. .worktrees/ENG-rel/.tmp held 106 GB in 98 leftover test temp
directories (42 x w358-adopted-* ~3.3 GB each, 26 x w309e-p-supervisor-*, w102-*, w454b7-recovery-memo-*), main .tmp another 10, plus
12 retired-but-not-removed lane worktrees (~20 GB). Every preship run in the release worktree left its timed-out/killed tests' fixture
copies behind, because cleanup lives in each test's finally block, which a killed process never reaches. The director cleaned up by
hand (guarded script). User 2026-10-13: "storage is an issue right now sort it out clean up you're supposed to be cleaning up after
yourself anyway". DECISIONS W541: no silent paths (a failed cleanup that only warns is one).

Do:
1. Runner-owned cleanup: the test runner (affected_tests pool + verify_project_hardening) owns each test's temp. Give every test
   process a per-test temp root (env, e.g. TQP_TEST_TEMP_ROOT under <root>/.tmp/t/<run>/<test>/) that makeTestTempDir and the
   tracer's generated dirs use; when the test process exits for ANY reason (pass, fail, timeout kill), the runner removes that root
   with the guarded remover. Tests that still mkdtemp elsewhere inside the repo: the tracer already records generated dirs - the
   runner removes those too after exit.
2. removeTempDirSafe: a failure to remove is a typed failure recorded in the run summary (TEMP_CLEANUP_FAILED <path> <reason>), and
   the runner retries after the child tree is dead; never a bare warning.
3. Preship and engine:release start: sweep the release worktree's .tmp of directories older than the current run start with no live
   owning pid (guarded remover). Print PRESHIP_TEMP_SWEEP removed=N bytes=B.
4. Disk budget: ship_release.sh preflight (and the autopilot before a P stage that writes media) checks free space on the repo
   volume; below a configured floor (build/config/disk_budget.json, default 30 GB) it runs the sweeps above + lane_close.sh --sweep,
   and if still below the floor fails with DISK_BUDGET_LOW naming the largest repo-owned directories. Never deletes outside the repo.
5. Ship preflight walk: ship_preflight.mjs parses ~155k channel JSON files on every ship (52 s). Reuse: record (path, size, mtime)
   of the last verified walk; re-parse only changed files (validate-once rule W450/W538). Print SHIP_PREFLIGHT_REUSE parsed=N reused=M.
6. Tests: a killed test's temp root is removed by the runner; a cleanup failure is reported, not swallowed; the sweep never touches
   a dir owned by a live pid or outside the repo, and unlinks a junction without touching its target (fixture junction to a sentinel
   dir that must survive); disk floor triggers sweep then DISK_BUDGET_LOW; preflight re-parses only a changed file.
Ownership: build/tools/lib/test_temp.mjs, the temp/cleanup parts of build/tools/affected_tests.mjs and build/tools/verify_project_hardening.mjs,
build/tools/ship_preflight.mjs, plan/tools/preship_check.sh (sweep line only), plan/tools/ship_release.sh (preflight disk check only),
new build/config/disk_budget.json, new tests. No network. Do NOT run a ship. Do NOT delete anything outside fixture dirs you create.
Acceptance (run all, report each): node --check / bash -n; new tests; test_preship_single_pool.mjs; test_affected_tests_pool.mjs;
test_canonical_test_reuse.mjs; test_w474b_temp_containment.mjs; test_ship_release*.mjs (whatever exists); test_rule_registry.mjs;
test_architecture_regressions.mjs. Report header lists exact files changed and measured preflight time before/after on a fixture.
