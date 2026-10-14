# W576 - P04 frontier identity memo + live CPU profile tool

## Evidence
EP001 P04 2026-10-14 22:30-22:41: 554 s wall, 446 s CPU (STAGE_WALLCLOCK_REVIEW CPU_BOUND_HOTSPOT) for 27 provider requests.
CPU profile (build/runtime/stage_profiles/EP001/P04/beebf3e5-...): getPageCheckpoint 42% inclusive;
admitProtectedContext -> readAdoptedProviderQualification -> quickSignature (about ten statSync per call) 22%;
pageVariantId -> buildQueryVariant 12%; the P-stage fs tracer wrapping those calls 22%.

## Fix
- provider_frontier.mjs: `frontierMemo` memoizes protected admission per query and the page variant per (query, cursor)
  for 60 s of the frontier clock. Errors are never memoized; a provider-returned variant is always validated fresh; a
  backwards clock recomputes.
- plan/tools/node_inspect.mjs: `profile [sec]` mode (read-only sampling CPU profile of a live stage process).

## Verification
New test_w576_frontier_identity_memo PASS; all 17 provider_frontier tests PASS (test_p04_frontier_scale 29 s).
Live measurement: next P04 run (the STAGE_WALLCLOCK_REVIEW line) after this ships.
