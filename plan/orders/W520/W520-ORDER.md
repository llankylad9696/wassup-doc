# W520 Wall clock: stop re-verifying the whole qualification release history in every stage process

Kind: complex

START FROM: current HEAD. Read first: build/tools/lib/provider_qualification_release.mjs (readAdoptedProviderQualification memo keyed by the
lineage stat signature AND the current minute; readVerifiedLineage -> readQualificationLineage -> validateLineageRow -> validateReleaseEvidence,
whose memo comment documents the 2026-10-11 profile), the protected release evidence verifier (verifyAnnotatedReleaseEvidence /
validateProtectedValidationEvidence; find its file with grep), build/tools/lib/engine_tree.mjs (computeEngineTreeHash). DECISIONS.md: reuse
everywhere, validate once (W450: reuse passed checks until identity changes), lowest wall clock, fail closed.

Measured 2026-10-12 (director, titanic-works channel, 15+ lineage generations): one uncached readAdoptedProviderQualification = 46-77 s
(CPU profile: validateReleaseEvidenceUncached 41.8 s; verifyAnnotatedReleaseEvidence 36 s incl. computeEngineTreeHash of historic release
commits 14.6 s, git spawns ~25 s, stableStringify 7.9 s, globPathMatches 4.2 s); the memoised second read = 34 ms. The memos are per process,
so EVERY P-stage process (P03..P13), every P05 transfer and every supervisor restart pays it again: ~10-17 min per episode, growing with each
new lineage generation. It also grows with every release (one more row to verify).

Design (director decision):
1. Persistent success cache for validateReleaseEvidence, channel-local under build/runtime/verified_release_evidence/ (runtime state, never
   synced, never committed). Key = sha256 of {verifier version constant, sha256 of the verifier source files' bytes (so any verifier code change
   invalidates every entry), real channel root, target, the exact evidence object, the tag object oid, the peeled commit oid}. HEAD is NOT in
   the key; instead the cached entry stores the HEAD it was verified against, and a hit requires `git merge-base --is-ancestor <storedHEAD> HEAD`
   (one git call) - ancestry is transitive, so the tag commit stays an ancestor of the new HEAD. Only successes are stored; any mismatch,
   unreadable or malformed entry -> full verification (fail closed to the slow path, never to acceptance).
2. Persistent immutable memo for computeEngineTreeHash of a COMMIT oid (pure function of the commit; key = commit oid + engine_tree.mjs source
   hash + algorithm version), same directory.
3. readAdoptedProviderQualification: separate the time-independent lineage verification (memo for the process lifetime, keyed by the lineage
   stat signature + env file stat) from the time-dependent row usability (expiry, credential fingerprints), which is recomputed on every call
   (cheap). No more per-minute full re-verification.
4. Authority moments stay full strength: engine release, channel_sync, adopt-release and P00 bind-qualify call the verifier with
   {cache:"bypass"} (full verification, then refresh the cache). Only repeated in-episode reads use the cache.
Ownership: provider_qualification_release.mjs, the protected release evidence verifier file, engine_tree.mjs (memo only), the P00 / adoption
call sites you must touch to pass cache:"bypass", lib/gate_integrity.mjs (registration), tests. Report which of these are HARDCODED gate files.
Tests: hit path performs no tree hash and at most two git calls per row; a changed tag oid, evidence object, verifier source or a HEAD that
does not descend from the stored HEAD -> full verification; a forged/garbled cache entry -> full verification (and failure stays failure);
bypass at authority moments; the time-dependent expiry still applies on a cache hit (an expired qualification is not usable).
Measure: before/after wall time of readAdoptedProviderQualification in a fresh process against ../channels/titanic-works (read-only use of
the channel; write the cache only under a scratch copy or the engine checkout - do not modify the channel), report both numbers.
Acceptance (run all, report each): node --check on changed files; your tests; node build/tools/test_provider_qualification_release*.mjs
(all matching), test_provider_qualification_genesis.mjs, test_provider_protected_context.mjs, test_p04_frontier.mjs, test_engine_tree*.mjs
(all matching), test_architecture_regressions.mjs.
Report header lists exact files changed. Commit naming W520 (if the sandbox blocks git, leave the diff and say so).
