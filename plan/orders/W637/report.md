Implemented W637’s P04 model3d routing, entity relevance filter, and rule registry entry. Eligible requirements now get up to two entity queries per qualified 3D provider while retaining ordinary media routes. The query ledger records `mediaType: "model3d"`.

Focused checks passed: the new routing fixture, `test_p04_discovery_routing`, `test_p04_protected_kinds`, `test_rule_registry`, and `git diff --check`.

`npm run test:affected` could not complete: its cache-trace writer hit `EPERM` trying to write under the read-only `.git/canonical_test_traces` directory. No commit was made.