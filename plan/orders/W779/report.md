# W779 report

## Result

Facts-only work completed for the three configured Git repositories. RenderComp and remotion-bits were installed from their own npm lockfiles with lifecycle scripts disabled. RenderComp's fifty compositions indexed successfully. remotion-bits installed, but its sole entry point still fails on an import that escapes the pinned checkout. `remocn` uses `bun.lock`; I could not execute Bun on this Windows host, so its install size and post-install bundle result remain unavailable. Its current eleven exclusions are therefore explicitly pre-install results.

All detailed answers and entry-point exclusions are in [facts.md](facts.md). Evidence includes the raw index, intake output, install measurements, lockfile counts, and all direct dependency registry license fields in [evidence](evidence/).

## Changed paths

- `plan/orders/W779/facts.md`
- `plan/orders/W779/report.md`
- `plan/orders/W779/evidence/` (text and JSON evidence only)

No engine, configuration, or channel file remains changed. No tests were run; the authorized installs and Remotion intake/bundle enumeration were run as the requested measurements. The intake temporarily rewrote `build/config/remotion_catalog_index.json`; I restored that tracked file byte-for-byte from HEAD. The generated source checkouts, two `node_modules` trees, and npm cache remain as worktree-local measurement scratch under `build/cache/remotion_library` so the install evidence can be reproduced. They are not deliverable source changes.

## Route and usage

- Order requested: `gpt-6-luna`, high effort, facts-only.
- Returned model/effort: this report was produced in the Codex execution session; no separate Luna provider invocation was available to report.
- Protocol/authority mode: W779 work order, dispatched under the supplied standing authority; no additional authority decision was made.
- Request/response IDs and token usage: unavailable (no separate provider invocation).
- Completion: complete for the measurable scope; `remocn` is blocked at install by the Bun executable/runtime compatibility failure described in facts.md.
- Next permitted action: a Bun-capable compatible host can run `bun install --frozen-lockfile --ignore-scripts` in the pinned `remocn` checkout and repeat the intake to close the remaining measurement.

## Validation and evidence hashes

- Worktree HEAD was `59e96ba16113512a2d0bff64db8067a764464c9c`; it matched the runtime sidecar.
- `git status --short` was checked: tracked changes are absent outside `plan/orders/W779/`; `build/cache/` is untracked install/fetch scratch created for this order.
- SHA-256 values for the principal evidence files and this report are recorded in [evidence-sha256.txt](evidence/evidence-sha256.txt).
