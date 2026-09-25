# Channel and project isolation

This project uses one engine checkout plus sibling Git worktrees. The engine branch owns the
implementation and registries; each channel branch owns its profile, voice, brand, SFX kit,
episode inputs, evidence, runtime state, and outputs. A new channel is created with:

```powershell
npm.cmd run channel:init -- --channel <slug> --name "<Channel Name>" --domain <strategyId>
```

The default worktree is `../channels/<slug>`. The registry is `../channels/registry.json`, outside
all channel worktrees. It records the worktree path, branch, engine branch/head, domain strategy,
bootstrap state, and the last sync identity. This avoids duplicating a registry into every channel
and makes status discoverable from the engine checkout.

## Live input inventory

| Input/read path | Ownership | How it is isolated or shared |
| --- | --- | --- |
| `build/intelligence/channel_profile.json` | Channel-owned | Permanent channel identity/audience/editorial/profile mix; resolved by `engine/runtime/engine_pipeline.mjs` and creative/domain readers. |
| `build/config/domain_strategies.json` | Engine-shared | Registered strategy adapters and look defaults; channel selects one through `channel_profile.domain_strategy`. |
| `build/config/style_profile_registry.json` and `build/style_profiles/*.json` | Engine-shared | Approved style vocabulary and reusable style behavior. A channel selects a mix in `channel_profile.profile_mix`. |
| `build/config/narration_profile.json` | Channel-owned | Voice selection and lock state; bootstrap writes `status: "unlocked"` and no voice. |
| `production/BRAND_SYSTEM.md`, `CHANNEL_PROFILE.md`, `AUDIENCE_STYLE.md`, `DESIGN.md`, `FORMAT_DNA.json` | Channel-owned | Brand, audience, format and design brief. The initializer writes neutral bootstrap templates for channel-owned content. |
| `production/OWNED_SFX_LIBRARY.json` plus `assets/sfx/*` | Channel-owned | Approved cues and role bindings are a per-channel kit. Bootstrap writes an empty kit; no other channel’s cue approval or audio bytes are copied. |
| `production/inbox/*`, `production/jobs/*`, `production/reservations/*`, `production/completed/*` | Channel-owned / episode-owned records | Supervisor intake, leases, jobs and reservations stay inside the channel worktree; jobs, reservations and completion records are runtime-local and untracked. |
| `production/SUPERVISOR_POLICY.json` | Engine-shared project policy | The file is copied with the engine and read from the current project root; it contains supervisor behavior, not channel voice/brand. Future policy changes arrive by engine sync. |
| `production/EXECUTION_MAP.json` | Engine-shared | Stage schema and evidence contract; copied per worktree so normal engine merges update every channel. |
| `scripts/*`, `research/*` | Episode/channel-owned | Scripts, research, source packages and niche studies are never shared between channels. Bootstrap removes prior episode/research folders while preserving only generic templates/docs where useful. |
| `videos/*` | Episode-owned output | Renders, chapters, QA and delivery artifacts are local to a channel; bootstrap leaves only the shared `CLAUDE.md` guidance. |
| `assets/history`, `assets/generated`, `assets/openmedia`, `assets/audio` | Episode-owned evidence/media | Candidate, selected, generated, narration, music and review media are cleared at bootstrap. Engine fixture/vendor assets remain shared. |
| `PIPELINE_STATE.md`, `build/episode_cursor.json`, `build/stage_journal.json`, `build/STAGE_STATUS.md`, `build/production_mode.json`, `build/intake`, preflight results, `build/runtime/*` | Episode/runtime-owned | Bootstrap removes copied runtime state, provider catalogs, watch outputs and delegation evidence, then writes a fresh idle cursor/journal/status. Runtime files remain available locally but are excluded from the channel Git index. |
| `.env` and provider keys | Engine/account-owned, not channel-owned | No `.env` is copied. `build/channel_project.json` points the channel env resolver at the engine checkout’s `.env`; `ENGINE_ENV_FILE` remains an explicit override. Values are loaded in memory only. |
| `build/config/disk_budget.json`, `build/tools/disk_evict.mjs` | Engine-shared policy, channel-local execution | Disk-budget commands resolve `process.cwd()` by default, so `npm run disk:budget`/`disk:evict` from a channel operate only on that channel. |
| `build/tools/maintenance_daily.mjs` and maintenance runtime reports | Engine-shared tool, channel-local state | Run from each channel root; reports and cache maintenance are written under that channel’s `build/runtime`. |

## Sync and lifecycle

`npm.cmd run channel:status` reports each registered channel’s branch/HEAD, clean state, engine
divergence, pending engine commits and last episode/journal status. Sync a release with
`npm.cmd run channel:sync -- --channel <slug> --release <tag-or-engineTreeHash>`. An unreleased engine
head is refused unless `--unreleased` is explicitly supplied. Sync preserves local runtime state,
removes runtime paths from the Git index, fast-forwards when possible, otherwise creates a normal
merge, and reports conflicts without resolving them. Dirty channel-owned configuration still blocks
sync; commit the bootstrap and later channel changes first.

The bootstrap is intentionally not a production authorization: narration remains unlocked, the
SFX kit is empty, confidence/evidence fields are placeholders, and the first episode must enter
through the normal supervisor after channel review. Existing episode lineage is not reused.
