# Work order W56-CHANNELGREEN — `--all` green on a real channel project (blocks the Titanic Works Video 1 re-pin)

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W56-CHANNELGREEN" in .codex/control-packet.json; standing user amendment + Video 1 amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_VIDEO1_bcc376c.json). Local-only: no network, no paid calls, no git commits (the director commits), no real-episode state; do not edit the control packet. Never weaken the protected property a test checks: make the test fixture-based and independent of the active channel's editorial config.

## Evidence
Engine `--all` passes (W55). On the Titanic Works channel project (engineering-megaprojects, own channel_profile / FORMAT_DNA / BRAND_SYSTEM / narration_profile, idle cursor) at commit d8182fa, `--critical` passes 31/31 but `--all` fails 5/149. Log: .tmp/tw_all2.log. A clean checkout of that commit is at .worktrees/TW-val4 (detached; you may run tests there and restore it with `git -C .worktrees/TW-val4 checkout -- . ; git -C .worktrees/TW-val4 clean -fd -e .tmp -e node_modules -e build/runtime -e .env` — never touch its junctions/.env).
- test_channel_portability: expects active domain null, channel has `engineering-megaprojects`.
- test_disk_budget: assertion at line 68 false (find why; likely reads real disk/runtime state).
- test_retention_thumbnail: expects palette `#0e1626`, channel palette gives `#071a2b`.
- test_treatment_fixture_render: `map-locator contact sheet missing: ../../../AppData/Local/Temp/wassupdoc-treatment-fixture-render/contact-sheets/map-locator.png` (relative tmp path; also check it under the channel's profile).
- test_w23_cv: SOURCE_MUTATION — rewrites tracked plan/orders/W25/W25-TRK.benchmark.json. Tests must write only to os.tmpdir().

## Task
1. For each failure, classify (active-channel config leak / real-state dependency / repo write / engine defect) and fix at the root: tests load their own fixture profile (or explicitly resolve through the channel/domain layer and assert the property, not the default values); no repo writes.
2. Sweep the whole `--all` and `--stress` lists for the same pattern (tests reading production/*, build/intelligence/channel_profile.json, build/config/narration_profile.json, FORMAT_DNA, cursor/journal, and asserting defaults) and fix proactively.
3. Prove it: run `--critical`, `--all` and `--stress --rounds 2` in the engine AND in .worktrees/TW-val4 after applying your diff there (copy your changed files over, run, then restore TW-val4 to clean). Report counts from both.
List protected (HARDCODED) files changed.

## Final message (<300 words)
Per failure: class, fix; sweep findings; suite results engine + channel; protected files changed.
