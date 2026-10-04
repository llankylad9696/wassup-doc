# Universal agent contract

This file sets the shared rules for work in the engine checkout and its channel projects. Follow the active work order and live machine state; conversation history is not production state.

## Architecture and source of truth

- This checkout owns shared engine code, policies, schemas, provider adapters, and the execution map. Channel projects live separately under ../channels/<slug>; they own channel identity, approved voice and style, episode inputs, evidence, runtime state, and outputs. See docs/CHANNELS.md.
- The executable gates and live state are authoritative. For stage order, dependencies, commands, evidence, and recovery, use production/EXECUTION_MAP.json. This file and the human guide PRODUCTION_EXECUTION_BLUEPRINT.md explain it; they do not override code or state.
- The production lifecycle is the supervisor-owned P00-P13 graph in production/EXECUTION_MAP.json. P00 binds the claimed job, retained narration boundary, approved profile, capabilities, and frozen inputs; P01 adapts the retained script; P02 validates word alignment; P03-P10 derive requirements, discover/check/select sources, plan audio, and compile the render graph; P11 renders; P12 independently reviews, assembles, and verifies delivery; P13 purges transient media and closes the job. S01-S30 remain historical readers/adapted primitives and are not selectable production stages.
- Normal production runs from the channel project through the persistent supervisor: npm.cmd run autopilot -- --watch. The supervisor owns intake, leases, P-stage dispatch, bounded recovery, guarded assembly, QA, delivery, and non-destructive close. Individual stage commands are diagnostics or authorized recovery tools, not the normal episode workflow.
- Engine changes are released against a tested engine-tree hash, then overlaid into the channel project through release synchronization and adopted using release evidence. See the operator runbook and docs/CHANNEL_LAUNCH_PLAYBOOK.md. Sync preserves channel-owned inputs and runtime state; it is not permission to publish.

## Continuity, authority, and work orders

On a new session, restart, recovery, or agent switch, read in this order: CONTINUE_HERE.md, this file, CLAUDE.md, the current schema-v3 section at the top of PRODUCTION_MASTER.md, PRODUCTION_EXECUTION_BLUEPRINT.md, production/EXECUTION_MAP.json, PIPELINE_STATE.md, and build/STAGE_STATUS.md when present. Then read .codex/control-packet.json, .codex/control-packet.runtime.json when present, and the active order. The tracked packet owns governance; the ignored runtime sidecar owns current_revision_sha, updated_at, and next_action.exact_head. Validate the effective packet using build/tools/lib/control_packet.mjs and require current_revision_sha to equal live git rev-parse HEAD before any lane or production action; reconcile next_action, orders, worker checkpoints, leases, and evidence. Never hand-edit either packet file; governance changes use the canonical writer, and packet_sync owns runtime identity. Run npm.cmd run resume only when the active order authorizes runtime resume; otherwise do not turn a documentation or read-only order into production work. Refresh/read build/episode_cursor.json and every contextFiles.requiredNow path when the order permits it.

The tracked .codex/control-packet.json names the active authority, delegation, and bounded orders. The ignored .codex/control-packet.runtime.json carries current_revision_sha, updated_at, and next_action.exact_head; packet readers combine them through build/tools/lib/control_packet.mjs. In Build-1, Astra is primary; Opus may take authority only under a fresh typed unavailability record and attested fallback response. Astra and Opus are never concurrent authorities. Codex is the execution host. Build-1 authority ends with its durable delegation and never carries into a later build. A Luna lane follows one exact order in its named .worktrees/<id> checkout, writes only allowed artifacts, and reports; it does not make policy decisions, widen scope, or redispatch work. Every Astra/Opus-authority request and Luna work order declares max_output_tokens, reserves at least 35 percent of that ceiling for the final response, and requires strict compact JSON. Reports include requested/returned model and effort, protocol, authority mode, request/response identifiers when available, exact usage or explicit unavailable status, completion, changed paths, tests, evidence hashes, blockers, and next permitted action.

Never impersonate the user, mint authorization, expand a delegation, or weaken a validator. Engineering repair, production recovery, protected gate re-approval, network access, and media transmission are separate capabilities. Use each only when the active exact-head order grants it. Never re-pin a protected gate as a side effect of ordinary work. Final gate changes require current validation evidence through the canonical route.

## Routing and editorial rules

- Resolve engine task routes from build/config/llm_routing.json and build/tools/autopilot.mjs. Resolve worker routes from build/config/worker_orchestration.json and plan/tools/lane.sh. Use only the configured, qualified route for the task; a model catalog or credential alone proves no route is available or authorized. The active lane route is dispatched only through plan/tools/lane.sh into its own .worktrees/<id> worktree.
Routing (current, user decisions 2026-09-24..27): lanes are dispatched ONLY through `plan/tools/lane.sh` into their own `.worktrees/<id>` worktree. Engineering and supervisor workers remain Luna-only (`gpt-6-luna`); the exact four P07-P09 editorial tasks configured in `build/config/llm_routing.json` may use Astra/Sol through Codex subscription/session transport. Agent.Space may serve any tier (`gpt-6-luna`, `gpt-6-sol`, `gpt-6-astra`) only when separately admitted. Astra is the flagship for decisions and reviews. `claude-opus-5-5` (Claude Code subscription) is the director and the creative author only where `build/config/llm_routing.json` routes a task to it; use it conservatively. The local Codex Router (`codex-router`, loopback port 4202) and `gpt-5.6-luna` are RETIRED: never require, wait for, or refuse work because of them. A lane that receives a work order does the work itself in its worktree; it never re-dispatches the order to another route. Engine runtime routing is `build/config/llm_routing.json` (tasks) and `build/tools/autopilot.mjs` (supervisor worker adapter).

HARD RULE: token-lean Opus, in development and in video production (user, 2026-09-27: "this needs to be a hard rule going forward from here on out and anytime we work on this project" / "not just as we work on this project when we are producing actual videos as well"). Every Claude/Opus call the engine makes goes through `build/tools/lib/claude_local_client.mjs`, which launches the bundled `claude.exe` directly (no shell) with `CLAUDE_LEAN_ARGS`: no tools, `--strict-mcp-config`, empty `--setting-sources`, and a one-line `--system-prompt`. That cuts the default ~48k-token CLI context per call to ~2.6k and keeps prompt caching effective. Never add another Claude CLI launcher, never drop a lean flag, never use `--bare` (it disables subscription login); `test_architecture_regressions.mjs` enforces this. Build prompts with the stable instructions first and the per-episode data last, so repeat and repair calls reuse the cached prefix. Reuse an existing current artifact and repair only the failing parts rather than re-authoring the whole. The spend log records real input, including prompt-cache writes and reads. The director session follows the same spirit: delegate bulk work to Luna lanes and use Opus only for decisions and integration.

HARD RULE: no local media library (user, 2026-09-27). The durable media library stores only metadata, content hashes, rights evidence, and a re-fetch recipe; it never stores episode video, image, or audio bytes. Persist binary assets only when the caller explicitly declares an allow-listed small-asset class and both per-file and total limits in `build/config/disk_budget.json` pass. P04 inventories only the user's declared owned roots and this metadata; re-fetch bytes into transient run storage when a stage needs them. P13 purges episode candidates, previews, strips, selected/generated assets, audio stems, slices, chapter renders, and other intermediates while retaining the delivered final video and small JSON evidence. The stale-state sweeper applies the same purge to terminal or closed jobs. Never copy episode downloads into a durable library.

HARD RULE: Spoken narration writes all numbers, dates, measurements, and percentages as spoken words; it contains no digits or numeric notation.
HARD RULE: AI33 narration uses only the stable voiceId explicitly selected by the user, records selectionSource=user, uses en-GB, and never auto-selects a voice.
HARD RULE: Generated images use only gpt-image-2.5-flare or gpt-image-2 on registered routes.
HARD RULE: Never print or persist secret values; redact stage output, JSON writes, durable work-order state, and provider errors.
HARD RULE: Never upload or publish to a platform or run git push.
HARD RULE: Paid provider spend requires a current recorded task-route authorization and stays within the configured episode ceiling.
HARD RULE: Every HyperFrames render invocation includes --gpu.
HARD RULE: Engine code must never import from plan/.
HARD RULE: Never hardcode an episode ID; resolve it from active episode identity.
HARD RULE: Producer and reviewer identities must differ at every independent review gate.
HARD RULE: Missing or malformed inputs fail closed; a gate must never skip an item and report PASS.
HARD RULE: Never use shell:true outside the three audited, manually quoted .cmd shim wrappers.
HARD RULE: Authority records store only verbatim user statements with a content hash; never infer or impersonate user intent.

## State and evidence rules

- The control packet, job/work-order state, lease, stage journal, cursor, and hash-bound artifacts are durable state. Never hand-edit them to manufacture progress. A stage is complete only when its current run/input identity and evidence satisfy its real gate.
- A fresh owner or lease is not duplicated. A stale heartbeat triggers inspection of the owner and checkpoint, then the smallest current idempotent action. Matching input identity reuses completed evidence; changed identity invalidates only dependent work.
- A transient provider failure is not a semantic miss. Persist its typed defer/cooldown and eligibility time, continue independent ready work, and resume only when current. Repeated identical failures without new evidence circuit or stop.
- S12-S14 preserve completed work and resumable checkpoints according to current hashes. S15 recovery is typed, global, bounded, and limited to its authorized frontier; no generic widening after a consumed recovery. S16 applies only a current final assignment; S17 accepts only terminal-attested eligible residuals; S18 requires hash-bound, gap-free primary coverage.
- `assets/history/_review/candidate_checkpoint.json` is resumable interrupted S12 acquisition evidence (build/tools/fetch_history_media.mjs); it is not a usable final candidate batch until a complete current `candidates.json` is published.
- P10 locks and compiles the accepted allocation, overlays, audio, asset closure, and chapter inputs. P11 renders each current chapter with GPU and audits its output. P12 performs independent chapter/final review, guarded assembly, and delivery verification. P13 finalizes only from current verification, records actual purge evidence, and closes the run. Historical S-stage evidence cannot satisfy a P receipt.
- A green fixture or release suite is not proof of a complete real episode. build/audit/production_readiness_registry.json owns the production-proof boundary.

## Operator runbook

### Start and stop the watcher

From the approved channel checkout, start normal production with npm.cmd run autopilot -- --watch in a dedicated terminal. To stop a foreground watcher, use Ctrl+C in that owning terminal and let the stage/work-order journal record interruption; do not kill a producer child or use a broad process-name match. package.json defines no standalone autopilot stop command. plan/tools/ship_release.sh owns shutdown/restart during its release workflow; --no-restart leaves it down after that workflow and --restart-only restarts it without a release.

### Read current state

From the channel checkout, npm.cmd run autopilot:status reports supervisor readiness and blockers. Reconcile it with production/inbox, production/jobs, production/reservations, production/completed, build/production_mode.json, build/episode_cursor.json, build/stage_journal.json, and build/STAGE_STATUS.md. The job manifest/work orders and valid leases identify ownership; cursor and status are projections, not permission to edit evidence.

### Dispatch a lane

The authority prepares an isolated .worktrees/<id> worktree and one bounded order. Dispatch only through plan/tools/lane.sh with its order, report, log, selected model, and explicit network flag. The lane works in that checkout, respects allowed paths and restrictions, checkpoints before handoff, and returns one compact report. Do not start a duplicate owner or retry a blocked order without a new authority decision.

### Release an engine change

From the engine root, the authorized operator runs bash plan/tools/ship_release.sh <channel-slug> <EPxxx>. The script snapshots itself, performs preship checks and a read-only live supervisor probe, creates or reuses the hash-bound engine release, synchronizes it to the channel, adopts the release, and restarts the watcher unless --no-restart is set. Use --restart-only only for the script's documented restart case. The release process requires its own authorization; it is not part of ordinary lane completion and does not authorize push or publication.

### Classify blockers

Use build/config/failure_policy.json and the exact job/work-order reason. Common classes are transient (persist defer and wait for eligibility), infrastructure (route or dependency unavailable), engine-defect (repair the owning engine path through an authorized order), input-config (repair the channel input/profile and revalidate), policy-rights (hold; no bypass), creative-quality (resolve findings and obtain the required independent review), and control-flow (follow the supervisor's next action, lease, or work-order state). Keep the machine's typed cause; do not turn every failure into a retry.
