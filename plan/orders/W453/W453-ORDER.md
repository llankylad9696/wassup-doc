# W453 cut test_engine_release_train wall clock (director, 2026-10-09)

User 2026-10-09: "reduce wall clock time at every stage possible". build/tools/test_engine_release_train.mjs takes
~476 s alone (was ~130 s on 2026-09-26) and runs in every preship affected set, the full suite and the release.
Profile it (per-section timing), find what grew (fixture repo builds, repeated sync/adopt replays, full engine-tree
hashing, npm/node_modules copies, git clone/worktree count), and cut it below 150 s without dropping any assertion.
Prefer shared fixtures built once per process, shallow/--shared clones, and pruning the fixture tree to the files the
assertions need. Schematic to plan/orders/W270/SCHEMATICS/W453.astra.md (house format, Files:, Acceptance: with the
measured before/after time).
