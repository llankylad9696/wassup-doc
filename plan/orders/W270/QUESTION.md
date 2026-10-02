# Decision request: the new stage plan for the video engine (Astra, flagship design)

You are designing the final stage plan for an unattended YouTube documentary engine (any channel, any niche). The current
system is described FACTUALLY in the attached SYSTEM_INVENTORY.md (30 stages S01-S30, providers, contracts, timing sources,
voice-over, capability inventory). The attached target_architecture.md holds the sourcing-first direction already approved,
and W258 shows that S09 planned zero 3D for a megaprojects channel whose profile asks for 3D cutaways.

## The user's requirements (all hard)
1. Script first. Voice-over and its word/phoneme alignment come IMMEDIATELY after the script: they are the pacing source of
   truth for every later stage. Nothing that depends on timing runs before alignment.
2. Sourcing first: fetch candidates for ALL asset kinds (video, stills, documents/archival, maps, 3D models such as Poly
   Haven, charts/data, music, SFX, HyperFrames/motion options), check them (rights, technical quality, relevance), and build a
   REAL inventory BEFORE the storyboard. The storyboard/beat allocation is then made from real inventory (deciding footage vs
   still+motion vs 3D vs HyperFrames vs generated per beat). Only then gap fill / widen for beats that are thin.
3. Context-aware requirements, never keyword matching: "workers" in a dam script means 1930s construction workers, not office
   workers. Requirements carry entity, era, place, action, and negative context.
4. Provider-specific queries: no long strings sent to all providers. Each provider gets a query built for its documented
   search behaviour, strengths and media types (per its current docs), short and intentional; multiple short variants beat
   one long string. Routing decides which providers suit which requirement (archives for 1930s photos, 3D catalogs for
   models, stock video for modern b-roll).
5. Every stage knows exactly what each provider/model returns (formats, fields, MIME, sizes, rights fields) and exactly what
   it must output. Typed schemas at every boundary, validated; a mismatch is a typed, handled error with a defined recovery,
   never a guess, never a silent fallback, no escape hatches. Models only choose among IDs/options the code gives them.
6. Maximum concurrency: an artifact-level DAG; anything that can run at the same time does (e.g. music/SFX planning in
   parallel with sourcing; per-chapter streaming). Remove every wall-clock waster (re-searches on resume, idle waits,
   whole-stage failure on one item, full-run re-validation).
7. Resume never redoes finished work: every unit is checkpointed and content-addressed; a crash or restart continues.
8. Reliable episode to episode, channel to channel: channel capabilities (3D, maps, HyperFrames...) come from the channel
   profile and are reachable by every planning step; no fixed provider lists.
9. Never remove providers; routing may reorder.
10. Routing of models: Opus only orchestrates/writes scripts; Astra (flagship) makes complex decisions; Luna does no decisions.

## Constraints
- We must restart Episode 1 (Hoover Dam) at the stage after voice-over (script, voice-over, S01-S08 outputs are kept) and
  finish it before 2026-10-07 18:00 UTC with limited Opus quota. So: prefer reshaping and hardening existing code over
  rewrites; say which existing stage code is reused, moved, merged, split or replaced.
- Free tiers only; no paid spend.

## What to return (markdown, plain language, specific)
A. The new phase/stage list in execution order. For each stage: id, name, purpose, exact inputs (which artifacts from which
   stage), exact outputs (artifact + schema name + key fields), model or provider used (if any) and what it may decide,
   concurrency (what it runs alongside, its unit of streaming), checkpoint/resume unit, failure handling (typed errors and
   recovery), and the mapping from current S01-S30 (reused / moved / merged / split / new / removed-as-stage).
B. The requirement model: fields of a context-aware visual requirement and how it is derived from script + alignment.
C. The provider query strategy: a per-provider query builder contract (inputs, output, length limits, filters), the routing
   matrix of requirement type to provider set, and how query variants and widening work.
D. The provider contract layer: how each provider's response is normalised into one candidate schema; how unknown or missing
   fields are handled; live-probe tests per provider.
E. Inventory and allocation: how candidates are checked (rights, technical, relevance via vision model), how the real
   inventory is summarised for the storyboard, how beats get real allocations, how gaps trigger targeted widening.
F. The concurrency DAG (text diagram) and expected wall-clock for a 25-minute episode vs the current flow.
G. Enforcement: which rules become code checks/tests (schema validation at boundaries, no-keyword-matching, Kind gates...).
H. The implementation plan: ordered lane-sized work units (each 1-3 h for a lane), dependencies, which run in parallel,
   and the qualification run before restarting Episode 1.
I. Risks and what you would cut if time runs short before 2026-10-07.
