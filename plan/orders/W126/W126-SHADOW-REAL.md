# Work order W126-SHADOW-REAL — shadow-run remaining stages on a copy of Video 1 real state

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W126`.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session; the user is present and has directly ordered this work. No attestation records are required; the strict-JSON output contract does not apply to lanes. If a governance rule seems to block you, note it and proceed. Protected edits authorized; never re-pin. Do the work yourself in your worktree; never re-dispatch it. No commits; do not edit the control packet.

## Context
User (verbatim, 2026-09-27): "why are stages still failing? I thought you went ahead and made sure things can't fail along the way?" Synthetic fixture dry runs pass, but live Video 1 keeps hitting real-data defects (real ledger layout, en-GB spellings, repo size).
## Task
1. Copy (read-only source) the real channel ..\channels\titanic-works current state (tracked + runtime job state, excluding .git and large media) into a temp shadow root. Video 1 is at S12 (S01–S11 complete).
2. Drive S12–S30 on the shadow root with every network provider and model mocked by schema-valid responses sized like real ones (use the fixture mocks from engine/tests/test_pipeline_e2e_fixture.mjs), through the same stage modules/helpers the tests use (never the production mode/stage_runner route; never touch the real channel).
3. Every failure is a defect that would stop the live job: fix it in the engine with a regression test (fixture-based, never reading the live channel at test time), then continue until S30 closes on the shadow.
4. Package the shadow run as a reusable tool plan/tools/shadow_run.mjs <channel> <fromStage> (copy -> mocked run -> report) so the director runs it after every release, ahead of the live job.
Run focused tests + `npm run test:affected -- --base HEAD`.
## Final message (<150 words)
Defects found per stage with fixes, whether the shadow reaches S30, how to run shadow_run.
