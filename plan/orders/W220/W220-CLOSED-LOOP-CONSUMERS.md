# Work order W220-CLOSED-LOOP-CONSUMERS

Worker: gpt-6-luna. Work ONLY in `.worktrees/W220` (fresh at HEAD). ORDER = W220.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W219, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Problem (live Video 1, 2026-10-02; backlog item 33 in plan/POST_VIDEO1_BACKLOG.md)
S12 per-slice review consumers (`build/tools/lib/pool_slice_stream.mjs` `consumePoolSlice`, routes `media:shortlist:stream`, `history:strips:stream`, `media:review:llm:stream`) never produce verdicts:
1. Concurrent consumers fail with `stage pool-s12-slice-index already has a fresh active run <id>` (`build/tools/lib/stage_journal.mjs:462`), because every slice uses the same stage-runner name.
2. The S14 stream fails with `<slot>: candidate [object Object] not found` at `build/tools/fetch_history_media.mjs` materializeStrips (`if(!selected)throw new Error(`${job.name}: candidate ${job.id} not found`)`); `job.id` is an object in the pool-slice path.
3. As a result outcomes are `{ok:true, passingCandidates:[]}`, `stoppedAllocations` stays at 0, nothing early-stops, and the review gate never stops or widens per allocation.

## Tasks
- Give each slice consumer a per-slice stage identity (or a sub-run key) so concurrent consumers are legal, while journal and lease semantics hold.
- Fix the S14 id bug at its source.
- Prove end to end on a copied channel, with stubbed providers and a stubbed review model returning deterministic verdicts, that sealed slices produce real verdicts, that passing allocations early-stop their pending tiers with proof, and that failing allocations widen to the next coarse tier.
- Report the timings with 1 and with 3 consumers.

## Rules
- Never write the live channel `../channels/titanic-works`; read it only, or copy it into a temp directory. No network unless stated. No commits.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, and `node build/tools/affected_tests.mjs --base HEAD` (report pre-existing failures separately; `engine/tests/youtube_excerpt_pool_pipeline.test.mjs` is known pre-existing).
- No hardcoded episode ids. Ready-to-ship work must not change any production behaviour beyond the order scope.

End with exactly `W220-READY-TO-SHIP: yes` or `W220-READY-TO-SHIP: no`.
