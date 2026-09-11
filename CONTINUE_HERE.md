# Grocery Verdict — entry point

The one-page entry point for Claude and Codex, for both a new episode and a resume.
Claude and Codex use the same EP-numbered commands, gates, evidence, and resume state.
No agent-specific production branch exists.

Substitute the real episode id for `<EPxxx>` throughout. Never copy a literal episode
number out of this file — `build/tools/CLAUDE.md` bans hardcoded episode ids, and
`test_execution_blueprint.mjs` scans for them.

## Normal production entry

Normal new-job intake and resume are owned by the persistent supervisor. Jobs enter through the production inbox; the supervisor claims them, allocates the episode, prepares inputs, establishes the configured mode, runs preflight, and drives the recorded lifecycle through S30.

```powershell
npm.cmd run autopilot -- --watch
```

`--once` and `--dry-run` are diagnostic/testing modes. The manual commands in the legacy section below are engineering/recovery diagnostics, not normal per-project lifecycle instructions.

The watcher can reclaim durable work after a process restart, but process launch after a Windows reboot/logon is a separate host boundary. The repo-owned, opt-in Task Scheduler contract is documented in `docs/AUTOPILOT_STARTUP.md`; it is never installed implicitly. Linux/Codespaces currently have no repo-owned boot daemon and must not be described as reboot-autonomous merely because leases are recoverable.

## Build-1 strict authority override

For the active Build-1 build, Sol is the sole architecture and important-decision authority. Use the exact external `gpt-5.6-sol` route through OmniRoute first (`OMNIROUTE_KEY`); direct AgentRouter (`AGENTROUTER_KEY`) is the authorized workaround. **Temporary user-directed exception (ACTIVE until explicit revocation):** internal/native Sol may be used only for the named Build-1 project analysis, architecture and important-decision work, planning, and Luna/Luna-xhigh work-order generation. Internal/native Sol remains prohibited for routine production, monitoring, ordinary review, canonical execution, media transmission/egress, evidence fabrication, gate bypass, or replacing deterministic work. Luna/Luna-xhigh are execution-only and require a current signature-verified Sol work order bound to the exact target, repository, inputs, route telemetry, and expiry. Deterministic work remains model-free; safe preparation may run in parallel, while canonical integration and acceptance remain serialized. Other OmniRoute providers are permitted only when the current Sol order names that exact route with complete telemetry. No Ox or substitute worker may execute Build-1 work.

When Sol is unavailable because its provider batch or budget pool is exhausted, the build must continue with independent deterministic work and Luna/Luna-xhigh execution. For a genuinely difficult Build-1 decision that cannot safely wait for Sol, the authorized secondary decision tier is Claude through the user's OmniRoute subscription: choose Claude Opus 5 for the highest-complexity decision and Claude Sonnet 5 for a lighter bounded decision. Select an explicit non-opaque route (currently catalogued as `cc/claude-opus-5` / `cc/claude-sonnet-5`), require live route/provider telemetry before treating the result as authoritative, and never use this tier for routine production or to bypass Sol's authority. This secondary tier does not broaden the temporary internal-Sol planning exception above and does not authorize any substitute worker to execute Build-1.

### Build-1 parallel execution and compaction rule

Build-1 work must minimize wall-clock time through safe parallelism. Keep Luna/Luna-xhigh lanes
active whenever independent work is ready; do not park every lane behind the current failing stage.
Downstream gates, UI/operator preparation, host-start and analytics preparation, diagnostics, and
isolated EPxxx lanes may proceed concurrently when their evidence contracts do not depend on the
unresolved boundary. Use separate branches/worktrees for independent source or episode work and
merge only reviewed, source-only changes through the canonical single-writer boundary. Runtime
acceptance, protected-engine changes, and release evidence remain serialized and exact-head bound.
After context compaction or an agent handoff, reconcile live owners, checkpoints, leases and work
orders before dispatching new lanes; redirect or replace idle/finished lanes without duplicating a
fresh owner. Provider calls are reserved for qualified, non-deterministic work: never blind-retry
or spend a model call where deterministic/local work is sufficient.

## OpenCode/Ox primary build director (normal non-Build-1 production)

Ox Alpha Free is wired through the existing direct OpenCode Go adapter as the primary integrating
engineering writer and build director for architecture diagnosis, ordinary repairs, regression
planning, and durable work-order planning. Ox owns the canonical checkout through the guarded
writer boundary; Luna and any discovered specialist are optional isolated-worktree delegates.
The live model catalog is refreshed by `npm.cmd run workers:refresh`; the current route records the
model identity, zero-cost metadata, structured-output capability, and chat-completions transport.

The writer does not change gates, authorize recovery, or transmit media. Those remain separate
capabilities. Ox is preferred at zero cost; the engineering pool is catalog/health/capability
constrained and cost-safe, discovering additional zero-cost or explicitly included subscription
models rather than hard-coding an Ox-plus-Luna pair. Luna remains available for difficult
reasoning, adversarial review, regression design, or isolated implementation when that improves
confidence or wall-clock time. Newly discovered models may be used only after focused
transport/structured-output qualification; discovery never grants production authority.

A free model listing is not provider qualification or <EPxxx> transmission authority: production
provider-pool admission still requires the repository qualification contract, lane health, exact
work-order capability, and scoped episode/purpose/provider transmission authorization. Only one
primary agent may write this checkout at a time.

## Legacy manual diagnostic/recovery routes

1. Read `AGENTS.md`, `PRODUCTION_MASTER.md`, `PIPELINE_STATE.md`, then
   `build/STAGE_STATUS.md` when present.
2. Put the final narration MP3 and the final, placeholder-free script anywhere accessible
   to this machine.
3. Stage both inputs:

   ```powershell
   npm.cmd run prepare:episode -- <EPxxx> --audio "C:\path\voice.mp3" --script "C:\path\script.md"
   ```

4. In the user's interactive terminal, declare the selected mode. For the shared
   Claude/Codex path:

   ```powershell
   $env:PRODUCTION_AGENT='user'; npm.cmd run mode -- claude+codex --episode <EPxxx>
   ```

5. Run `npm.cmd run preflight`, then continue the media-first pipeline from its next
   recorded stage. Every meaningful stage writes durable state.
6. The outer supervisor launches guarded assembly only through:

   ```powershell
   npm.cmd run run:episode -- <EPxxx>
   ```

## Simple interface, strict internals

The user supplies two files. The agent handles AssemblyAI transcription, script-package
completion, evidence-first media planning, owned-library and provider search, independent
visual review, storyboard revision and lock, HyperFrames authoring, audits, and delivery
preparation.

Ordinary review stages are autonomous. The intentional user boundaries are enumerated in
`build/audit/DOCTRINE_CONFLICTS.md` §B — do not restate a count here, because every prose
copy of that count has drifted at least once.

Never put credentials in Markdown, prompts, manifests, or committed JSON.

## Resuming — mandatory startup sequence

1. Set `PRODUCTION_AGENT` to the current agent name.
2. Read, in order:
   - `AGENTS.md`
   - `CLAUDE.md`
   - the current schema-v3 section at the top of `PRODUCTION_MASTER.md`
   - `PRODUCTION_EXECUTION_BLUEPRINT.md`
   - `production/EXECUTION_MAP.json`
   - `PIPELINE_STATE.md`
   - `build/STAGE_STATUS.md`
3. Run:

   ```powershell
   npm.cmd run resume
   node build/tools/refresh_episode_cursor.mjs
   ```

4. Read `build/episode_cursor.json`.
5. Read every file listed in its `contextFiles.requiredNow` array.
6. If its stage has a fresh heartbeat, do not duplicate it. Monitor its item cursor.
7. If interrupted, resume the exact command in `stage.exactCommand` using the smallest
   incomplete item scope.
8. If no stage is active, execute only the first incomplete stage identified by the cursor and
   `PIPELINE_STATE.md`.
9. Refresh the cursor before and after every stage.
10. Update and commit `PIPELINE_STATE.md` at verified milestones so the other agent needs no
    private chat context.

Never infer completion from chat, filenames, or an old final. Evidence hashes, stage records,
review attestations, and the current execution-map transition decide what is complete.

