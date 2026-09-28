1. **Fixtures:** moved W23/W37/W48/W63 inputs to [build/fixtures/orders](/C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W140/build/fixtures/orders), repointed consumers and tests, and confirmed tests no longer read those fixtures from `plan/`. Focused fixture and consumer tests passed.

2. **Archive ownership:** added `research/_archive/**` to [engine_tree_policy.json](/C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W140/build/config/engine_tree_policy.json). Sync/adoption regression passed in `test_engine_release_train.mjs`.

3. **Fingerprinting:** updated [capability_lease.mjs](/C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W140/build/tools/lib/capability_lease.mjs) to skip nested Git repositories and ignored directories. The nested-repo fixture regression passed.

4. **Ship logs:** added a concise sweep summary and full report output under `build/runtime/ship_reports/`. The ship sweep regression passed.

5. **Release contention:** added a PID-aware marker and reduced heavy-suite concurrency while it is active. Marker lifecycle and release regressions passed.

`node --check`, `git diff --check`, `test:affected -- --base HEAD`, architecture, rule registry, execution blueprint, and focused tests passed. Nothing was skipped. No commit or release was run. I preserved the preexisting control-packet modification.