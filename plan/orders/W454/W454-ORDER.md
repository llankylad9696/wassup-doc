# W454 reuse everywhere (director, 2026-10-09)

Authority: DECISIONS row "Reuse everywhere (W454)" (user verbatim). Goal: nothing is redone whose input identity did
not change, at every level. Highest wall-clock value first.

A. Test evidence (concrete, do first). build/tools/affected_tests.mjs canonicalTestInputIdentity forces cacheScope
   "candidate" (identity bound to the whole engine tree) for any test listed in build/config/affected_tests.json
   (mappedTest), any child_process use, broad scans and runtime reads; the last 800 recorded results are ALL
   "candidate", so one small commit re-runs all 374 tests in preship AND release (45-75 min). Fix:
   - mapped tests: add the mapping's path(s) (globs expanded over tracked files) to the input closure instead of
     downgrading scope;
   - child_process tests: include literal spawned script paths (already partly via the literal-path scan) and the
     node/ffmpeg binaries identity; downgrade only when a spawned target cannot be resolved;
   - getCanonicalTestCache + canonicalTestEvidence (release) + verify_project_hardening: an isolated PASS with the same
     identitySha256 for an input-closure test is reused across engine trees (not only hotfix/trustedBaseline);
   - report the scope mix (count per scope) in preship output; target >70% input-closure.
B. Pipeline/system inventory: every P00-P13 stage, provider probe, qualification, preflight, model call (Luna/Opus),
   media fetch, render, review and ship step: list file:line where work is recomputed although its inputs are
   unchanged, and specify content-addressed reuse (input identity -> recorded result) for each. Reuse must stay
   fail-closed: identity covers every input that can change the output.
Architect writes plan/orders/W270/SCHEMATICS/W454A.astra.md (part A, small, dispatch immediately) and W454B.astra.md
(part B items, split further if large). Disjoint Files: from W453.
