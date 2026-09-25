# Work order W74-FIXTUREE2E — synthetic end-to-end episode S01→S30 in a fixture channel on the new engine release (find later-stage blockers before Video 1 reaches them)

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (plan/tools/lane.sh route; codex-router not required — see packet next_action.worker_route). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra. Runs after W72-INTEGRATE is committed and released.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W74-FIXTUREE2E" in .codex/control-packet.json; standing user amendment; the W32 fixture authority record for EP900 (.codex/overhaul-prep — user-authorized fixture-scoped delegation with protected-validation and protected-gate-repin, S27 Gemini semantic-frame-review of synthetic frames, no paid calls); Google Fonts amendment; user 2026-09-25 "just improve everything as we go along"). Network: free provider search/metadata within published limits, Gemini free-tier review of synthetic frames, Google Fonts, HyperFrames registry. No paid calls (no AI33, no AssemblyAI spend — use the fixture's supplied transcript/audio path), no uploads, no git commits in the engine repo (the director commits), do not edit the control packet, never print secrets.

## Relaunch note (2026-09-25 21:40)
The first W74 attempt held on packet next_action (stale W37/W42). The packet next_action now lists W74 with its allowed actions (fixture EP900 production + in-worktree gate re-pin under the fixture delegation; egress per this order). Existing runtime changes in .worktrees/W32 are fixture state you may reset/commit inside that worktree.

## Relaunch note 2 (2026-09-25 22:22)
The director reset .worktrees/W32 (branch codex/w32-fixture) to engine release 7b45c54 (commit f5fcd0d) and recommitted the EP900 fixture delegation — do NOT merge anything (lane sandboxes cannot write .git). Set up the fixture channel files inside W32 (channel profile/standards/catalogPolicy for a different niche, synthetic EP900 inputs), declare production mode, then run channel:doctor and the autopilot. Commits inside W32 are not needed; leave changes uncommitted and report them.

## Task
1. Use the W32 fixture worktree .worktrees/W32 (branch codex/w32-fixture): its build/runtime/build_delegation.json is the user-authorized EP900 fixture-scoped delegation (protected-validation + protected-gate-repin; revoked when the fixture reaches S30 or W32 ends). Merge the latest engine release tag (git tag -l 'engine-release-*', newest) into codex/w32-fixture (the worktree is yours; commit inside it is allowed), keep EP900 synthetic (~2–3 min, numbers as words, synthetic narration + transcript), and give its channel profile a different niche than Titanic Works plus standards and catalogPolicy. Do not create other delegations.
2. Run `npm run channel:doctor`, then the autopilot through every stage it can reach S01→S30, with the creative-author route mocked or pointed at the local claude-local route if available (report which), until completion or a blocker.
3. For every blocker: classify (engine defect / config / provider / expected-fixture limitation), fix engine defects at the root in the MAIN tree with tests (register in gate_integrity), and continue. Keep a running blocker log in plan/orders/W74/blockers.md (stage, symptom, cause, fix, test).
4. Deliverables: blocker log, final stage reached, render output location (fixture only), S27 review summary, and a list of anything Video 1 will hit that is channel-specific rather than engine.

## Final message (<320 words)
Stages reached, blockers + fixes (with tests), what Video 1 should expect, protected files changed.
