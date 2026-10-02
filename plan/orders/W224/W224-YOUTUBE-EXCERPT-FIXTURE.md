# Work order W224-YOUTUBE-EXCERPT-FIXTURE

Worker: gpt-6-luna. Work ONLY in `.worktrees/W224` (fresh at HEAD). ORDER = W224.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W223, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Problem (backlog item 30)
`node --test engine/tests/youtube_excerpt_pool_pipeline.test.mjs` fails with "S18 visual validator requires the resolved domain sourcing contract with provenance". It already failed at 83a065e, which is likely a gap in the W196 domain-strategy fixture.

## Task
Find the cause. Fix the fixture (or the validator, if the validator is wrong according to the blueprint resolver) so the test passes, without weakening S18.

## Rules
- Never write the live channel `../channels/titanic-works` (read or copy only). No network unless stated. No commits. Never print or persist secret values.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, and `node build/tools/affected_tests.mjs --base HEAD`.
- No hardcoded episode ids.

End with exactly `W224-READY-TO-SHIP: yes` or `W224-READY-TO-SHIP: no`.
