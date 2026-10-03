# Channel project boundary

The engine checkout owns shared code, the P00-P13 production map, schemas, provider adapters, and universal policies. A channel is a separate Git worktree under ../channels/<slug>; it owns its approved profile and voice, brand, channel standards, retained episode inputs/research, job records, media evidence, runtime state, and rendered outputs. P00 binds those retained inputs before production can proceed. The channel registry is ../channels/registry.json and is the inventory authority; do not infer the channel list from this page.

## Ownership

| Area | Owner | Current source |
| --- | --- | --- |
| Episode lifecycle and stage evidence | P00-P13 engine policy executed by the channel supervisor | production/EXECUTION_MAP.json, P-stage gates, and build/tools/stage_runner.mjs |
| Domain behavior and reusable strategy adapters | Engine | build/config/domain_strategies.json |
| Audience, editorial identity, narration voice, format, standards, brand | Channel | build/intelligence/channel_profile.json, build/config/narration_profile.json, and the channel's production/profile files |
| Script, evidence ledger, media plan, candidate/review evidence, episode audio/media, jobs, reservations, renders, delivery files | Channel/episode | Channel-local scripts, research, assets, production, build, and videos paths |
| Provider adapters, execution map, schemas, gates, release evidence | Engine | Engine release synchronized into the channel |
| Credentials | Engine/account environment; never copied into a channel repository | Engine environment resolver and channel_project.json read-through policy |

Runtime evidence is channel-local. Among the paths classified as runtime are the pipeline pointer, P-stage receipts/checkpoints, episode cursor, stage journal/status, intake, inbox, jobs, reservations, completions, provider cooldowns, and job logs. The channel runtime policy controls Git ignore/index treatment; do not manually copy, clear, or reclassify it. Historical S01-S30 evidence remains readable through explicit adapters but cannot complete a P stage.

## Create and inspect a channel

Use npm.cmd run channel:init -- --channel <slug> --name "<Channel Name>" --domain <registered-strategy> from the engine checkout. The initializer creates or resolves the channel worktree and writes neutral bootstrap content; review and commit channel-owned identity before a real episode. The selected domain must be registered in build/config/domain_strategies.json. A channel name, topic, voice, audience, and branding are user-owned choices.

Use npm.cmd run channel:status to inspect registry entries, branch/HEAD, cleanliness, engine divergence, pending engine updates, and last episode/journal status. From the channel checkout, npm.cmd run channel:doctor checks required channel configuration; fix reported input/config issues before production.

## Engine sync and channel continuity

Engine releases are content-hash-bound. The release train applies a tested engine revision through channel:sync; channel-owned identity and runtime state remain channel-local. The sync operation reports conflicts instead of silently resolving them. Dirty channel-owned inputs can block sync. Inspect the candidate diff and status before adoption.

When protected engine files changed, channel adoption uses the current release evidence and the authorized gate-adoption route. Gate re-approval needs the correct active delegation capability; a normal sync or resume is not that capability. See AGENTS.md and docs/CHANNEL_LAUNCH_PLAYBOOK.md before any release/adoption action.
