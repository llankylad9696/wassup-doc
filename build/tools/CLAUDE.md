# build/tools — rules for editing pipeline tooling

## Gate tiers

Every file here is tracked in `lib/gate_file_tiers.mjs` (enforced by `lib/gate_integrity.mjs`), in one of two tiers:

- **HARDCODED** — content is pinned to a user-approved baseline. Editing one makes every gated command
  hard-exit until the user reapproves. That is intended. Never try to clear it.
- **AUTO** — self-repins with a ledger entry after the HARDCODED block is clean.

Normal agents must not invent gate authority or clear a drift failure. Direct user reapproval is
interactive, but an explicitly active user-delegated stabilization build may use the canonical
delegated route when its capability scope includes `protected-gate-repin`:

`npm.cmd run mode -- --reapprove-gates --episode EPxxx --validation-evidence <repo-local-json> --reason "<substantive defect and repair>"`

The delegated route requires `PRODUCTION_AGENT=agent`, active unexpired user provenance, the exact
episode/capability scope, a clean committed protected baseline, and validation evidence bound to
an engine-tree hash matching the target checkout and protected-file hashes matching the changed
files. Text-file gate hashes normalize LF and CRLF checkout endings so separate Git worktrees keep
the same protected identity. The source commit remains provenance; an engine commit that changes only
channel-owned or runtime files does not invalidate the evidence. It records `pinnedBy=agent`,
`authority=delegated-by-user`, the delegation ID, reason, timestamp and evidence. It is not a
general bypass and must be revoked at S30 or when stabilization ends.

## Engine releases and channel adoption

Create a release from a clean committed engine tree with `npm run engine:release`. It runs the
selected affected tests first, then the protected critical and all suites, and runs five stress
rounds only when `build/config/engine_release_policy.json` says a supervisor/concurrency/lease/journal
path changed since the prior annotated release. A failed test is compared with the previous
annotated release, or the configured comparison-base merge-base when no release exists. A new
failure blocks; a pre-existing failure is reported and queued under `plan/orders/auto/` unless a
protected critical/all/stress suite also fails. The attempt report is written under
`build/runtime/engine_release_reports/`; successful content-addressed evidence is
`build/releases/<engineTreeHash>.json`. Commit the release evidence and any queued repair orders,
then use the printed annotated-tag command.

`plan/` contains director tooling and is not synchronized into channel projects. Tests that inspect
`plan/tools/` must wrap those assertions with `runEngineOnly(root, label, callback)` from
`build/tools/lib/director_tooling.mjs`; channel projects are identified by
`build/channel_project.json` and log an explicit skip. Gate hashing uses the same project marker to
exclude `plan/` targets in channels while retaining those protected targets in the engine checkout.

Sync a tagged release with `npm run channel:sync -- --channel <slug> --release <tag-or-engine-tree-hash>`.
An unreleased engine head is refused unless `--unreleased` is explicitly supplied. Channel runtime
state is preserved locally and removed from the channel Git index; dirty channel-owned configuration
still blocks the sync. After a released sync, adopt its evidence with
`PRODUCTION_AGENT=agent npm run mode -- --adopt-release --episode EPxxx`. Adoption requires an active
delegation carrying `protected-gate-repin`, a matching engine-tree hash, the annotated release tag,
and matching protected-file hashes. It reuses release suites without rerunning them. If no protected
gate file drifted, it records that the release is already covered and does not create a redundant pin.

Lanes can run impacted tests with `npm run test:affected -- --base <ref>`; path-to-test overrides
live in `build/config/affected_tests.json`, with local import traversal supplying the dependency map.

New file here? Register it in `lib/gate_file_tiers.mjs` in the correct tier, or
`test_architecture_regressions.mjs` will fail. Judges and orchestrators (`audit_*`, `verify_*`,
`validate_*`, `stage_*`, `reset_episode`, `run_episode`, `final_acceptance`) must be HARDCODED — the test
asserts this.

## Invocation

Gated tools refuse direct `node build/tools/X.mjs` once `build/production_mode.json` exists. Always go
through the `npm run` wrapper — `stage_runner.mjs` issues the stage capability. `STAGE CONTEXT FAIL` means
the wrapper was bypassed. Adding a tool means adding its npm script too; every package script must be
`stage_runner`-wrapped unless it is in the `allowedDirect` set.

## Non-negotiable

- Run `node --check <file>` after every edit. No exceptions.
- **No `shell: true`, anywhere.** `test_architecture_regressions.mjs` walks this whole tree (and `plan/tools`) and
  fails on it; the allow-list is empty (W775). Use `shell: false`.
- Spawn and kill through `lib/process_tree.mjs`: `spawnTree` (hidden window, no shell), `killTree` (Windows
  `taskkill /T /F`, POSIX process group), `directCommand` (an npm `.cmd` shim run as `node.exe <script>`) and
  `localBinCommand(root, ["hyperframes", ...])` for what used to be `npx hyperframes ...` (the pinned local bin;
  never a global npx). New raw `.kill(` sites fail the ratchet in `test_process_tree.mjs`.
- **Fail closed.** A check that cannot evaluate its input must FAIL, never silently `continue` or report
  PASS. Five gates in this repo were dead for weeks because missing config made them skip every item.
- **Authority quotes.** Any delegated authority record must carry the exact user statement and its
  content hash. Do not paraphrase the user or infer authority from a task request.
- **Never hardcode an episode id.** Resolve it via `episodeFrom()` from `lib/stage_journal.mjs`.
  `test_execution_blueprint.mjs` scans for `EP001` literals.
- Producer ≠ reviewer: `verify_*` tools refuse when `manifest.producerRunId === runId`. Never weaken that.
- Constants used by more than one tool go in `lib/` and are imported. Two copies of a check drifting apart
  is this repo's single most repeated failure (see `lib/episode_mode.mjs`'s header).
