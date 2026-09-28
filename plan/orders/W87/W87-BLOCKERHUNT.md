# Work order W87-BLOCKERHUNT — find and fix, ahead of Video 1, every remaining instance of today's blocker classes

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Agent.Space). Work ONLY in the worktree `.worktrees/W87` (detached at the director's HEAD; node_modules and build/runtime/{tools,bin} are junctions — never delete through them). Do not edit the main checkout.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W87-BLOCKERHUNT" in .codex/control-packet.json; packet next_action authorizes every dispatched order; active EP001 engine delegation; architecture amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_ARCHITECTURE_99ba175.json). Local-only: no network, no paid calls, no git commits (director integrates), do not edit the control packet, never touch ..\channels\*. Lane route is plan/tools/lane.sh; the codex-router routing contract does not apply to lanes.

## Why
Titanic Works Video 1 (live) was stopped today, one at a time, by these classes of defect (each already fixed at the instance found — see `git log --since=2026-09-26 --oneline`):
1. **Runtime writes into tracked/pinned files**: provider contract watch stamping `build/config/provider_docs_audit.json` and `build/config/provider_specs/*`; doctor reports; auto repair orders; episode folders — each blocked channel sync or drifted the HARDCODED gate. Runtime state must be listed in `build/config/engine_tree_policy.json` runtimeStatePaths or written under build/runtime/.
2. **Private duplicate parsers/validators drifting from the shared one**: director-structure anchors (now lib/director_structure.mjs), ASR transcript text (now `extractAsrText` in lib/job_revision.mjs; channel_doctor had its own).
3. **Job folder assumed to equal jobId** (`path.join(root,"production","jobs",jobId, ...)`) — now lib/job_store.mjs `jobStoreDirectory` / `jobWorkOrderFile`.
4. **CLI flag values arriving as ""** treated as present (prepare_episode `value()` returns "" for absent flags).
5. **Windows transient rename locks** (EPERM/EACCES/EBUSY) on hot atomic writers — now `renameWithRetry` in lib/files.mjs.
6. **Network operations with too-short timeouts or no retry** (HyperFrames skills clone had 180 s).

## Task
For each class, search the WHOLE engine (build/tools/**, build/tools/lib/**, production/*.json maps) for remaining instances that a live S05–S30 run could hit. For every real instance: fix at the root (reuse the shared helper; never create a new copy), add a focused regression test to an existing test file where possible (a new test file must be registered in lib/gate_integrity.mjs and build/config/affected_tests.json), and run `node --check` plus the affected tests from the worktree. For class 1 also statically list every file that stage runners, maintenance and preflight write, and flag any tracked path that is not runtime-classified. Prioritize by the stage Video 1 reaches next (S05 transcription, S06 script, S07–S14 media/sourcing, S15 review, S19–S21 storyboard/render).
Do not change stage semantics, gate strictness, or creative/review policy. Rank anything too large as a separate recommendation.

## Final message (<250 words)
Per class: instances found, fixed (file:line), tests added/run with results, deferred recommendations; protected (HARDCODED) files changed; `git -C .worktrees/W87 diff --stat`.

## Control packet note (director, 2026-09-26 13:05)
The authoritative control packet is the main checkout's working copy: C:\Users\munya\Desktop\TQP hyper\Wassup Doc\.codex\control-packet.json (director-maintained, uncommitted by design). It has been copied into .worktrees/W87/.codex/control-packet.json; it registers W87-BLOCKERHUNT as dispatched with next_action authorizing every dispatched order. Proceed.


## Resume after host restart (director, 2026-09-26 18:36) — FINISH, no new scope
The host restarted mid-run. Your edits so far are intact in `.worktrees/W87` (about 133 files). Do NOT redo or widen them. Finish now:
1. `node --check` every changed .mjs file; revert any edit you cannot justify against the six classes.
2. Run the affected tests for the changed files (`npm run test:affected -- --base HEAD` from the worktree, or the specific test files) and fix failures you introduced.
3. Write the report and final message as specified. Keep the diff reviewable: group fixes per class.
