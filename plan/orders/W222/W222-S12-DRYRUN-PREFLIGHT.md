# Work order W222-S12-DRYRUN-PREFLIGHT

Worker: gpt-6-luna. Work ONLY in `.worktrees/W222` (fresh at HEAD). ORDER = W222.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W219, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Problem (backlog item 31)
`.worktrees/W216` holds an offline S12 job-plan dry run (`plan/tools/s12_job_plan_dryrun.mjs`, `build/tools/lib/s12_pool_routing.mjs`, wired in `plan/tools/preship_check.sh`). It reports 74 stranded entities, because its routing treats a preflight stamp bound to the previous W103 gate (`cutoverGateSha256`) as no provider being authorized.

## Tasks
- Start from the W216 diff: run `git -C ../W216 diff` and apply it in your worktree, together with its untracked files.
- In offline mode, evaluate provider authorization from the registry, credential presence (names only, never values) and the latest stamp, ignoring only the gate-hash binding.
- Run it against a copy of `../channels/titanic-works`. It must report realistic job counts per tier and provider, with zero stranded entities, in under 60 s.
- Keep the preship wiring generic across all channels.

## Rules
- Never write the live channel `../channels/titanic-works`; read it only, or copy it into a temp directory. No network unless stated. No commits.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, and `node build/tools/affected_tests.mjs --base HEAD` (report pre-existing failures separately; `engine/tests/youtube_excerpt_pool_pipeline.test.mjs` is known pre-existing).
- No hardcoded episode ids. Ready-to-ship work must not change any production behaviour beyond the order scope.

End with exactly `W222-READY-TO-SHIP: yes` or `W222-READY-TO-SHIP: no`.
