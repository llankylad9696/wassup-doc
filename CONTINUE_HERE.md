# Current entry point

This page is an index, not a duplicate status log.

- FINAL STRETCH (2026-10-20): plan/ONE_SHOT_BUILD/FINAL_SYSTEM_PLAN.md - the ordered step plan with checkpoints; resume from its first open step.

- Current handoff (durable log for every agent and every Claude account): plan/HANDOFF_CODEX_20261004.md — read its LAST numbered UPDATE first; plan/HANDOFF_CLAUDE.md is the 2026-10-07 state snapshot. Older log: plan/OVERNIGHT_20260927.md.
- Latest checked-in engine release record on this base: build/releases/317cc2f455bcf385b4604940691da4f9bc349ea64026fb2fb807f91ce1622530.json. Its engine-tree hash is 317cc2f455bcf385b4604940691da4f9bc349ea64026fb2fb807f91ce1622530 and it was built from source commit cbbf43bd8f96a6b0a52bd1abff15b77f10a25473. Confirm newer releases with git log --grep="^release: engine"; a release record does not mean later checkout edits are shipped.
- The current machine cursor is build/episode_cursor.json. It is episode-bound only when it records a valid episode and current map/plan hashes.

## Resume or begin work

Read this page, AGENTS.md, CLAUDE.md, the current schema-v3 section at the top of PRODUCTION_MASTER.md, PRODUCTION_EXECUTION_BLUEPRINT.md, production/EXECUTION_MAP.json, PIPELINE_STATE.md, and build/STAGE_STATUS.md when present. Read .codex/control-packet.json, .codex/control-packet.runtime.json when present, and the active order before acting; resolve the effective packet through build/tools/lib/control_packet.mjs, verify current_revision_sha against live git rev-parse HEAD, and reconcile ownership, leases, checkpoints, evidence, and next_action. Read every contextFiles.requiredNow path. Run npm.cmd run resume only when the active order authorizes runtime resume. Never infer the current stage from conversation, filenames, or an old render.

Normal production is the persistent supervisor in the approved channel checkout: npm.cmd run autopilot -- --watch. It selects only P00-P13 from production/EXECUTION_MAP.json; retained S01-S30 artifacts are read through explicit adapters and never count as P completion. P00 binds retained narration/script inputs, and P13 closes only after delivery verification and actual purge evidence. See the operator runbook in AGENTS.md. Do not run production, providers, or release operations outside the active order's scope.
