# Work order W216-S12-REAL-PLAN-DRYRUN: an offline S12 job-plan dry run against the real channel plan, wired into preship

Worker: gpt-6-luna. Work ONLY in `.worktrees/W216` (fresh at HEAD). ORDER = W216. Read the live channel read-only; never write it. No network. No commits.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W215, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Why
Two S12 failures in a row reached production only after a 40-minute release:
1. `pool-first S12 has no media-compatible provider for entity-001/image` (W213 routing with unprofiled providers; caught by the release suite).
2. `pool-first S12 has no preflight-authorized provider for coverage-claim-9f395cd3334037c883e502b7/map` (W213 routing in `fetch_history_media.mjs` `providersFor`; hit the live run).

Unit fixtures did not cover the real plan's media-type fallbacks and entity shapes.

## Tasks
1. Add a director dry-run tool under `plan/tools/` (a director tool, not a package route) that runs the exact S12 job-building path offline:
   - inputs: `--channel <path>` and `--episode`;
   - it loads the channel's `build/media_plan.json`, provider registry, capability profiles, the last preflight stamp and the planner;
   - it runs the same `providersFor`, `queryJobsForSlot` and `buildPoolSearchJobs` logic `fetch_history_media.mjs` uses, importing it rather than copying it (export what is needed);
   - it reports job counts per provider, tier and content class, entities with no providers, routing skips and exceptions.
   - With no network and no writes it finishes in under 60 s and exits non-zero on any exception or stranded entity.
2. Run it against `../channels/titanic-works` for the current episode and include its output in the report.
3. Wire it into `plan/tools/preship_check.sh`: for every channel listed in the channels config that has a current media plan, so it stays generic and has no hardcoded channel. The tool skips cleanly when no plan exists.
4. Add a fixture test for the tool, covering: no-provider stranding, the media-type fallback map/document to image, and an unprofiled provider.

## Rules
- Acceptance: focused tests, `node --check`, `bash -n plan/tools/preship_check.sh`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, and `node build/tools/affected_tests.mjs --base HEAD`.
- No hardcoded episode ids.
- End with exactly `W216-READY-TO-SHIP: yes` or `W216-READY-TO-SHIP: no`.

## Amendment 1 (director, after the first report)
Your first run stopped at "The current engine tree differs from the tree validated by W103; republish the gate". This is expected, not a defect. The dry run always runs on an unreleased tree, before the ship publishes W103 (preship runs before `publish W103 media-flow gate`). It is a false blocker for this tool.
- Resolve the flow selection for the dry run without the W103 engine-tree identity assertion. Reuse the same resolver, with an explicit offline/dry-run option that only skips the tree-identity check. Every other check stays. Production S12 must keep the assertion.
- The `test_pool_slice_stream.mjs` failure under `affected_tests` has the same cause in your worktree. Make sure the test does not depend on the live W103 gate identity, or explain why it fails.
- Continue in the existing `.worktrees/W216`. Rerun against `../channels/titanic-works` and include the job-count output.
