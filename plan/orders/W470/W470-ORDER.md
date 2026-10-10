# W470 engine:release refuses the W464 canonical test plan inputs (ship 43 blocker) (director, 2026-10-10)

Kind: diagnosis

Ship 43: preship PASSED (403/403), engine:release critical 42/42 + all 403/403 passed, then failed:
"engine:release: canonical test plan input manifest is malformed" — build/tools/protected_validation_evidence.mjs:~218
requires every plan.inputs row to have a relative clean path, 64-hex sha256, and unique path. W464 (commit 6f16271:
build/tools/lib/canonical_test_cache_inputs.mjs, test_input_trace.mjs, affected_tests.mjs, verify_project_hardening.mjs)
added content-bound runtime/external inputs, directory listings, executables and git queries — some rows evidently use
pseudo-paths, prefixed hashes, absolute paths or duplicates. Log: .worktrees/ENG-rel/.tmp/release.log.
Fix at the root: find which rows fail (reproduce with the ENG-rel plan), then either encode non-file inputs in a separate
typed field the validator accepts (preferred: keep plan.inputs = repo files only; put external/tool/dir/git identities in
a new validated `plan.externalInputs` with its own schema check in protected_validation_evidence.mjs) or normalise them.
Never weaken validation of real file inputs. Keep W464 reuse working.
Files: build/tools/protected_validation_evidence.mjs, build/tools/lib/canonical_test_cache_inputs.mjs, build/tools/affected_tests.mjs,
build/tools/verify_project_hardening.mjs, build/tools/engine_release.mjs (only if the plan is assembled there),
build/tools/test_canonical_test_reuse.mjs, build/tools/test_engine_release_train.mjs, build/tools/test_w470_plan_inputs.mjs (new).
Acceptance:
- node build/tools/test_w470_plan_inputs.mjs (must build a plan the way engine_release does after a real traced run and validate it)
- node build/tools/test_canonical_test_reuse.mjs
- node build/tools/test_affected_tests_pool.mjs
- node build/tools/test_engine_release_train.mjs
No commits.
