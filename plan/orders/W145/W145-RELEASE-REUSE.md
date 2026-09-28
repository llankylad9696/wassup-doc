# Work order W145-RELEASE-REUSE — a release must not re-run tests that preship already ran on the same tree

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W145`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user gave full authority to make the engine "work better, faster, more reliably and more predictably across episodes, channels and projects" and to remove bloat. No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin gates. Live Video 1 (legacy flow, at S14+) must not be disturbed: prove legacy identities/artifacts unchanged where you touch stage code.

## Evidence (2026-09-28)
plan/tools/ship_release.sh runs preship (plan/tools/preship_check.sh: affected + CRITICAL + stage-matched tests, ~28 min) and then build/tools/engine_release.mjs runs its own validation:affected-tests (~26 min, largely the same tests on the same engine tree) and suite:critical (~11 min) again. The canonical test cache (build/tools/affected_tests.mjs getCanonicalTestCache) exists but preship runs in the main checkout while the release runs in .worktrees/ENG-rel, so nothing is reused.

## Task
Make preship results recorded against the candidate engine tree hash reusable by the release in ENG-rel (shared cache location via the git common dir, the way lib/release_marker.mjs shares its marker, or pass the evidence file), keyed by engine tree hash + test input identity, with source isolation preserved. A test is reused only when its identity matches exactly; anything else runs. Keep the all and stress suites honest. Measure: expected release time drop. Regression tests; ledger row.

## Final message (<150 words)
Design, files, measured/expected savings, tests.

## Addendum (2026-09-28)
Now that the all-suite takes ~6.5 min (was >60), preship must also run the all suite (release parity), so a failure like test_current_production_docs is caught before a 10-25 min release starts, and the release then reuses those results by identity.
