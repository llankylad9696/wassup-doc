# Work order W72-INTEGRATE — make W65–W70 green together on the committed tree and cut the first engine release

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra. Runs after W68, W69, W70 and W71; integrates W65–W71.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W72-INTEGRATE" in .codex/control-packet.json; standing user amendment + Video 1 amendment; user 2026-09-25: "make sure all fixes and considerations are done … just improve everything as we go along"). Local-only: no network, no paid calls, no git commits/tags (the director commits and tags), do not edit the control packet, never weaken a protected property. Tests fixture-only in os.tmpdir().

## Context
Lanes W65 (input-change retry), W66 (release train, content-addressed evidence, runtime state out of git, affected tests), W67 (channel doctor), W68 (failure taxonomy + auto-repair + autopilot:status), W69 (HyperFrames catalog adoption) and W70 (provider capability gaps) worked concurrently on shared files and each verified only its own tests; the canonical runner refused the shared dirty tree, and W66 saw cross-lane failures (W65 import, W67/W69 fixture ids). W67 could not register its npm route (`channel:doctor`) or gate entries because W66 owned package.json and gate_integrity.mjs — its report (plan/orders/W67/W67-DOCTOR.report.md) contains the exact snippets.

## Additional findings to resolve
- W68: `npm run autopilot:status` not yet registered in package.json; W68 changed plan/tools/lane.sh and added plan/tools/dispatch_auto_repair.mjs (check both).
- W68: S06 has no execution-map-declared author route, so under the new failure policy S06 would be human-blocked. S06 authoring (evidence queries, script evidence/beats/sources) is research/structure work: route it to the implementation lane (Codex/Luna) with the existing evidence contracts, and let the W62 creative-author (Opus) own only creative decisions. Declare it in production/EXECUTION_MAP.json and prove Video-1-shaped S06 is not human-blocked.
- W69: gate registrations staged in plan/orders/W69/proto/gate-integrity-w69-registration.json — merge them.
- W71 (full catalog index, catalogPolicy, on-demand install) finished concurrently — integrate and test it too.
- Engine repo idle state: lanes' startup instructions refresh build/episode_cursor.json / stage_journal / STAGE_STATUS in the ENGINE repo (a W71-FINISH startup derived "EP002 at S04" and rewrote ~100k lines). The engine checkout must stay channel-neutral idle: apply W66's runtime-state-out-of-git to the engine repo too (or make lane startup read-only there) and make the startup resume check report idle instead of inventing a next episode in the engine repo.

## Task
1. Apply the pending W67 registrations (package.json route stage_runner-wrapped; gate_integrity tiers) and any other cross-lane registration gaps (every new build/tools file registered in the right tier; every new npm script wrapped).
2. On a clean checkout of the combined commit (make a new worktree under .worktrees/ from HEAD; junction node_modules and build/runtime/{tools,venv-cv,bin}; hard-link .env the same way TW-val4 does — never copy secrets; remove junctions before deleting the worktree), run `npm run engine:release` (or, if the release tool itself fails, the canonical --critical, --all and --stress runners). Fix every failure at the root in the main tree (never delete assertions; update fixtures/pins to the new contracts), re-run until green.
3. Also run the suites against .worktrees/TW-val4 after checking out the channel branch head there with the engine merged (director will provide by syncing; if not yet synced, copy the changed engine files over a clean TW-val4 checkout, run, restore clean).
4. Report the release report path (build/releases/<engineTreeHash>.json) and the printed tag command — do NOT tag.

## Final message (<250 words)
Failures found + fixes, suite counts (engine + channel), release report path, tag command, protected files changed.
