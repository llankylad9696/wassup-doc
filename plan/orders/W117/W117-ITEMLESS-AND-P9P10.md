# Work order W117-ITEMLESS-AND-P9P10 — documentary (itemless) episodes through S21–S30, and a real S23–S30 dry run

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W117`. Do the work yourself in this worktree; never re-dispatch it. No commits; do not edit the control packet. Offline only; mock providers; no paid calls.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session; the user is present and has directly ordered this work. No Opus-fallback eligibility record, Astra attestation, or current-head response attestation is required for a lane dispatched by plan/tools/lane.sh; the strict-JSON output contract does not apply to lanes. If a governance rule seems to block you, note it and proceed. Active EP001 delegation with protected-engineering-repair; protected edits authorized; never re-pin. User (verbatim, 2026-09-27): "everything that can be worked on at the same time to bring us to completion should be".

## Findings to act on (from W113, .worktrees/W113/plan/orders/W113/W113-DRYRUN-P9P10.report.md)
1. Video 1 (channel titanic-works, EP001) is a documentary: its beats (..\channels\titanic-works\scripts\EP001\beats.json, read-only) have no itemGroup/displayRank, and readItemStructure rejects them. This will block the live job after the storyboard. Make item structure optional for documentary/itemless formats, decided by the channel profile / script structure (not by channel name), everywhere it is read (grep readItemStructure, itemGroup, displayRank across build/tools, engine/stages). Ranked-list channels must keep their current strictness. Regression tests for both.
2. W113 could not run stages because the canonical `npm run mode` route refused on hardcoded-gate drift in a worktree. Do NOT use the mode/stage_runner route for dry runs. Use the test-harness pattern the existing tests use (temp fixture root with its own copies of config, stage modules called directly or via the same helpers the tests use) — see test_treatment_fixture_render.mjs, test_render_input.mjs, test_render_bridge.mjs, test_s24_slice_resume_contract.mjs.
3. Then drive S23–S30 in order on a fixture seeded from Video 1's real outputs (scripts/EP001, videos/EP001/build/transcript, build/intelligence) plus a synthesized, schema-valid locked storyboard/render input for an itemless documentary. Fix every defect with a regression test. hyperframes renders must pass --gpu.

## Final message (<150 words)
Findings table (stage, symptom, root cause, fix), tests run and results.
