# W593 P00 (and every qualification read) must not get slower with every ship: verify the qualification lineage incrementally

Kind: complex

START FROM: current HEAD (6a2fbc4 or later).
HISTORY: (read, do not redo) EP001 P00 wall clock grew with every ship for the same work: 124 s (10-12 22:38) -> 129 -> 142 -> 155 ->
178 -> 184 -> 215 s (10-14 17:58); channel build/runtime/stage_wallclock_reviews/EP001/P00/*.json. CPU profile of the latest P00
(channel build/runtime/stage_profiles/EP001/P00/9c7cea43-2783-4372-a9c7-a0d414f01252.cpuprofile): 88% inclusive in
readQualificationLineage -> validateLineageRow -> validateReleaseEvidence -> verifyAnnotatedReleaseEvidence (git spawns,
computeEngineTreeHash, stableStringify of protected validation evidence) for EVERY historical lineage row
(build/tools/lib/provider_qualification_release.mjs ~149-185, lib/protected_validation_evidence.mjs ~446-476). Each ship appends
one row (130+ ships so far), so every read is O(number of releases) and P00, P04 (readAdoptedProviderQualificationUncached) and
ship adoption all slow down forever. User 2026-10-15 (verbatim): "is everything optimised tot the fastest possible way and runs i
feel like the engine is getting slower and it shouldnt only be fast for this episode but for all future episodes and works".

Do:
1. Incremental lineage verification: the anchored prefix is already content-addressed (anchor.ledgerByteLength + ledgerSha256).
   Persist a verified-prefix record (runtime file, e.g. build/runtime/qualification_lineage_verified/<slug>-<episode>.json:
   verifier version digest = hash of the verifying source files, ledger prefix byte length + sha256, sequence, tail entryDigest).
   On read: the hash chain (entryDigest/previousEntryDigest, canonical encoding, anchor match) is still checked for every row
   (cheap, no git); the expensive per-row release-evidence verification runs only for rows AFTER the recorded verified prefix,
   plus always for the tail row (the row production uses). A prefix mismatch, verifier change or missing/corrupt record falls back
   to full verification and rewrites the record (fail closed: never trust a record whose prefix bytes do not hash-match).
2. Measure: before/after wall clock of readQualificationLineage on the live-shaped fixture with 1, 50 and 150 rows; after must be
   flat (independent of row count) apart from the cheap chain check.
3. Look for the same O(history) pattern in the other per-ship growth paths you touch (engine_release adoption evidence,
   protected_validation_evidence, release evidence lists) and report each one with its growth rate; fix only those inside the
   ownership list.
Ownership: build/tools/lib/provider_qualification_release.mjs, build/tools/lib/protected_validation_evidence.mjs, a new test
build/tools/test_w593_lineage_incremental.mjs (register in lib/gate_file_tiers.mjs + build/config/affected_tests.json, keep CRLF),
one rule_registry.json row "qualification-lineage-verified-incrementally". No network, do NOT run a ship, do NOT touch the live
channel (../channels/*). NOTE: the lane sandbox blocks spawning node/git (EPERM, seen in W591); still write the tests, run what
can run, and list exactly which acceptance commands could not run so the director runs them.
Acceptance (run all, report each): node --check every changed file; node build/tools/test_w593_lineage_incremental.mjs;
node build/tools/test_provider_qualification_genesis.mjs; node build/tools/test_provider_protected_context.mjs;
node build/tools/test_rule_registry.mjs; node build/tools/test_architecture_regressions.mjs; `npm run test:affected -- --base HEAD`.
Report: the before/after timings at 1/50/150 rows, the fallback cases, and every other O(history) path found.
