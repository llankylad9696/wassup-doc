# Channel launch playbook

This page describes a human-reviewed channel setup. The engine does not choose a channel identity, voice, topic, or publication decision. Executable behavior is in build/tools/channel_init.mjs, build/tools/channel_doctor.mjs, channel-status/sync tools, and the P00-P13 production map in production/EXECUTION_MAP.json.

## Create a channel

1. The user chooses the channel name, niche, audience, editorial voice, format, and narration voice. Keep those values in channel-owned profiles and files. The shared engine must not acquire a channel-specific branch for an ordinary profile choice.
2. Select a strategy already registered in build/config/domain_strategies.json. Review the strategy's source rules against the channel's real subject matter; an unknown explicit strategy fails closed.
3. From the engine checkout, run npm.cmd run channel:init -- --channel <slug> --name "<Channel Name>" --domain <strategy>. Review the new sibling worktree and bootstrap output. The initializer is not production authorization and does not supply the user's identity choices.
4. Fill and review the channel profile, approved narration voice, brand/design/format files, source/claims ledgers, and channel standards. Run npm.cmd run channel:doctor from the channel project and resolve its findings. Create or revise standards only through the versioned channel:standards route.
5. Check npm.cmd run channel:status from the engine checkout before syncing releases. The shared registry, not a hand-edited page, reports channel branch/engine divergence and current status.

## Release and adopt engine updates

Use the authorized release flow in AGENTS.md: engine changes are validated against a clean committed source tree, recorded under the tested engine-tree hash, and synchronized to the channel. The standard multi-step operator entry is bash plan/tools/ship_release.sh <slug> <EPxxx>; it runs preship checks and a live supervisor probe, releases or reuses exact evidence, synchronizes, adopts, and optionally restarts the watcher. Do not substitute an unreleased merge or manually edit a protected pin. Adoption of protected changes requires the exact capability named by the active delegation.

## Run an episode

Episode jobs enter the approved channel's production inbox and are owned by the persistent supervisor. Normal production starts from that channel checkout with npm.cmd run autopilot -- --watch. The supervisor selects P00-P13 only. P00 binds the job, approved profile, retained script/narration/transcript inputs, and run configuration; P01/P02 validate those retained inputs before P03 begins new downstream work. A legacy S-stage job requires explicit migration and cannot be silently adopted. Do not operate an episode by manually chaining package scripts. Before intake, verify the channel profile, approved voice, source/rights configuration, channel standards, available provider routes, and job manifest. State and recovery rules are in AGENTS.md and PRODUCTION_MASTER.md.

Publication is a separate user decision. P12 verifies local delivery evidence and P13 finalizes and purges transient episode media; they do not upload or publish to a platform.

## After delivery

Use only configured, available analytics/feedback tools for post-publication learning. Learned observations remain advisory unless a current policy and versioned channel-standard gate explicitly accepts a change. Keep factual corrections and rights issues bound to their source evidence. Never let channel-specific conclusions silently become universal engine rules.
