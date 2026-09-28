Implemented W110-A as an offline shadow reporter and strict schema. It keeps measured and projected results separate, binds observations to current W101 hashes, and makes no provider calls. The existing metrics tool remains unchanged so it cannot alter legacy stage fingerprints.

Files: [reporter](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W110A/build/tools/pool_shadow_compare.mjs), [schema](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W110A/build/contracts/pool_shadow_telemetry.schema.json), [tests and legacy baseline](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W110A/engine/tests/pool_shadow_telemetry.test.mjs), plus gate, affected-test, and rule registrations.

The legacy fixture passed equality checks for flow and batch identities, journal bindings, stage fingerprint, and source artifact bytes.

Validation passed: syntax and JSON checks, telemetry tests (6/6), and `npm.cmd run test:affected -- --base HEAD` (12 tests, including architecture, rule registry, and execution blueprint). No commit or gate re-pin. The pre-existing modified control packet was left untouched.