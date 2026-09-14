# Agent.Space Build-1 handoff scope

This branch is a reviewable continuation surface for Astra in Agent.Space. It is not a release
branch and it does not promote any provider, bypass a gate, or claim EP002 production completion.

## Source of truth

- Base project: local `Build-1` at the handoff checkpoint recorded in `CROSS_AGENT_HANDOFF.md`.
- Published Agent.Space continuation branch: `codex/agent-space-build1-handoff-20260914`.
- The published branch is the source export identity. The sender supplies its exact current
  commit separately; if the receiving Workspace is a source snapshot without `.git`, treat the
  supplied branch/commit pair and archive checksum as the export identity, and do not claim live
  Git verification until a real checkout is attached.
- The receiving Workspace must use the branch revision it actually clones; it must not infer a
  revision from an old transcript or from `origin/Build-1`.
- `CROSS_AGENT_HANDOFF.md` is the authority capsule when the receiving Runtime cannot access the
  Windows checkout.

## Included for direct Astra work

- The complete committed Build-1 source, tests, documentation, and configuration tree.
- The current handoff and doctrine files, including authority, exact-head, EP002, and recovery
  boundaries.
- The uncommitted but source-only Agent.Space Messages and local-Luna S06 adapter/executor
  preparation plus their focused tests:
  `build/tools/lib/agent_space_messages_worker_executor.mjs`,
  `build/tools/lib/local_luna_worker_adapter.mjs`,
  `build/tools/lib/local_luna_worker_adapter.test.mjs`,
  `build/tools/s06_local_luna_bridge.mjs`,
  `build/tools/s06_local_luna_executor.mjs`,
  `build/tools/s06_local_luna_qualification.test.mjs`, and
  `build/tools/test_agent_space_messages_worker_executor.mjs`.
- The EP002 script and narration text under `scripts/EP002/` for inspection. The authoritative
  audio file remains a Workspace upload, not a Git-tracked binary.

## Deliberately excluded

- `.env`, API keys, OAuth/session files, credentials, `node_modules`, and browser data.
- `.tmp_*`, logs, caches, worker pools, detached worktrees, leases, live job state, and other
  generated runtime directories that can be stale or contain machine-specific paths.
- The EP002 narration MP3 and other large media binaries. Upload those separately to the
  destination Workspace only when the user authorizes the intended media task.

## First Astra action

Open the Workspace files, read `CROSS_AGENT_HANDOFF.md` and `AGENTS.md`, verify the branch/HEAD
and included file set, then reconcile what is missing before editing. If the Workspace has only
this scope file and the handoff summary, report the missing project files instead of inventing a
repository. Continue with one bounded, reversible task and record changed files, checks, failed
checks, unverified assumptions, and the next action.
