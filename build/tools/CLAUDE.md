# build/tools — rules for editing pipeline tooling

## Gate tiers

Every file here is tracked in `lib/gate_integrity.mjs`, in one of two tiers:

- **HARDCODED** — content is pinned to a user-approved baseline. Editing one makes every gated command
  hard-exit until the user reapproves. That is intended. Never try to clear it.
- **AUTO** — self-repins with a ledger entry after the HARDCODED block is clean.

Normal agents must not invent gate authority or clear a drift failure. Direct user reapproval is
interactive, but an explicitly active user-delegated stabilization build may use the canonical
delegated route when its capability scope includes `protected-gate-repin`:

`npm.cmd run mode -- --reapprove-gates --episode EPxxx --validation-evidence <repo-local-json> --reason "<substantive defect and repair>"`

The delegated route requires `PRODUCTION_AGENT=agent`, active unexpired user provenance, the exact
episode/capability scope, a clean committed protected baseline, and validation evidence bound to
that full commit and the changed protected-file hashes. It records `pinnedBy=agent`,
`authority=delegated-by-user`, the delegation ID, reason, timestamp and evidence. It is not a
general bypass and must be revoked at S30 or when stabilization ends.

New file here? Register it in `lib/gate_integrity.mjs` in the correct tier, or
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
- **No `shell: true`.** `test_architecture_regressions.mjs` walks this whole tree and fails on it. The
  allow-list is three exact filenames, each of which manually quotes its command string for the Windows
  `.cmd` shim. Use `shell: false`, or fix the caller.
- Prefer `spawnSync(exe, args, {shell:false})`. If you truly need the npx shim, copy the audited helper in
  `render_chapter.mjs`, and add the file to the allow-list in the same commit.
- **Fail closed.** A check that cannot evaluate its input must FAIL, never silently `continue` or report
  PASS. Five gates in this repo were dead for weeks because missing config made them skip every item.
- **Never hardcode an episode id.** Resolve it via `episodeFrom()` from `lib/stage_journal.mjs`.
  `test_execution_blueprint.mjs` scans for `EP001` literals.
- Producer ≠ reviewer: `verify_*` tools refuse when `manifest.producerRunId === runId`. Never weaken that.
- Constants used by more than one tool go in `lib/` and are imported. Two copies of a check drifting apart
  is this repo's single most repeated failure (see `lib/episode_mode.mjs`'s header).
