Completed. The [W75 report](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/plan/orders/W75/W75-ENGINETESTS.report.md>) records evidence and hashes.

- `run_w06_l4_bound.mjs` and `test_w06_l4_conformance.mjs`: bound to historical HEAD and untracked W06 evidence; archived outside release discovery.
- `test_l3_ownership_guard.mjs`: depended on an untracked report; now uses a cleaned-up `os.tmpdir()` fixture.
- W07 tests `test_w07_a_resume_intake`, `test_w07_b_narrative_evidence`, `test_w07_c_media_planning`, `test_w07_d_storyboard_audio_bridge`, `test_w07_e_s23_s26`, and `test_w07_e_s27_s30`: assumed `.git/HEAD` was a file inside a directory. A shared `git rev-parse` resolver now works in linked worktrees; no engine defect or stale channel expectation was found.

Releases compare against the previous valid annotated release, or `main`’s merge-base. New failures block; pre-existing failures get queued repair orders and do not block unless critical, all, or stress suites fail. Fixture tests cover each protected suite.

`test:engine` passed (71); release-train passed. The affected plan selected 13 tests with no unmapped files, and all passed individually. The batch runner stopped after release-train because its checkout mutation guard observed shared-workspace changes.

Hardcoded protected files changed: `package.json`, both affected/release policy configs, `build/tools/CLAUDE.md`, `affected_tests.mjs`, `engine_release.mjs`, `test_engine_release_train.mjs`, and `verify_project_hardening.mjs`. No commit or gate re-pin was made; the director owns the commit.