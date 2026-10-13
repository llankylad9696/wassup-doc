# W551 P04 hot path: stop re-reading the same files per page/candidate (memoize per run, batch writes, batch face checks)

Kind: complex

START FROM: current HEAD (b8edf7e or later).
HISTORY: (read, do not redo) ea4d5ed fixed the P04 circuit lockout (DEFERRAL_SOURCES); W538 test_input_trace.mjs added a
P-stage path-only identity mode (pathsOnly) that hooks fs in production P stages; W535 per-provider query profiles;
W454/W538 reuse identity rules (stale = wrong identity; never reuse across a changed input). DECISIONS W538 (never redo
finished work), W541 (no silent alternate paths), W528 (every P stage reviewed for wall clock and sped up).
User 2026-10-13: P04 taking 6+ hours "is completely unacceptable"; wants "ultimate efficiency and reduced wall clock".

Evidence: CPU profile of the last completed P04 (channel build/runtime/stage_profiles/EP001/P04/4a1c9b6f-...cpuprofile, 05:39):
5634 s total, 3423 s idle, ~2200 s CPU, almost all repeated file work, every fs call wrapped by test_input_trace.mjs traced():
- readCheckpoint (checkpoint_store.mjs:64) from getPageCheckpointCore (provider_frontier.mjs:415) and recordCandidate (:799):
  ~250 s read+existsSync - re-reads checkpoint JSON per page and per candidate.
- quickSignature (provider_qualification_release.mjs:406-410, readAdoptedProviderQualification): ~170 s stat.
- face_check.mjs:27 runPython via spawnSync per image: ~132 s.
- providerCredentialIdentity (provider_frontier.mjs:289) from pageIdentity (:189): ~117 s - reads a file per page identity.
- loadProviderContract/readContractsDocument (provider_contracts.mjs:52-60) + canonicalJson (:31): ~85 s.
- writeCheckpoint rename per candidate (checkpoint_store.mjs:75 via recordCandidate/recordPage): ~48 s.
- schema_check inspectSchema/validate: ~113 s (find what is re-validated per item).
The restarted P04 (19:31) sits at ~85% of one core with one network connection while replaying 13,089 cached pages.

Do:
1. Per-run memo (keyed by path + size + mtimeMs, re-read on change) for: checkpoint reads (or keep the checkpoint in memory
   as the single owner, writing through), provider credential identity (once per provider per run), provider contracts doc
   and its canonical JSON, adopted provider qualification signature, compiled schemas. Identity values must be byte-identical
   to today's (prove with a test comparing old vs new identities on fixtures) so existing page reuse still hits.
2. Batch checkpoint writes: coalesce candidate/page writes (flush on interval, on page completion, and on exit/signal) with
   atomic rename; a crash loses at most the unflushed interval and resume re-derives it (prove with a kill test).
3. Face checks: one long-lived python worker (or one batch call per page) instead of a spawn per image; same verdicts.
4. Production P stages must not pay the test tracer: confirm whether pathsOnly tracing in P stages wraps every fs call; make
   it record only what the reuse identity needs (or hook once at module level with a cheap path filter). Identity unchanged.
5. Print P04_HOTPATH reads=N memoHits=M writes=W faceBatches=F at stage end; add a P04 replay benchmark on a fixture of
   >=2000 cached pages: before/after CPU seconds in the report. Target: replaying cached pages >=5x faster.
Ownership: build/tools/lib/provider_frontier.mjs, build/tools/lib/checkpoint_store.mjs, build/tools/lib/provider_contracts.mjs,
build/tools/lib/provider_qualification_release.mjs (read memo only), build/tools/lib/face_check.mjs (+ its python worker),
build/tools/lib/test_input_trace.mjs (P-stage mode cost only), build/tools/lib/schema_check.mjs (compile cache only), new tests.
No network. Do NOT run a ship. Do NOT touch the running channel.
Acceptance (run all, report each): node --check; new tests (identity equality, kill/resume, batch face verdicts, benchmark);
test_p04_circuit_lockout.mjs; test_p04_frontier.mjs; test_p04_frontier_scale.mjs; test_p04_discovery_routing.mjs;
test_p04_provider_degrade.mjs; test_p04_transient_classification.mjs; test_w538_trace_tools.mjs; test_canonical_test_reuse.mjs;
test_rule_registry.mjs; test_architecture_regressions.mjs. Report: files changed, benchmark before/after, P04_HOTPATH sample.
