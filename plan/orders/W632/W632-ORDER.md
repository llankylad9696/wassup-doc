# W632 - Gold-standard audit A: media-mix intelligence and episode-to-episode / channel-to-channel generality

Authority: user 2026-10-17 (verbatim, DECISIONS row "Gold-standard audit of the whole agent"): "the current set up is setup in the way
that i thought was best, that goes for limits and targets and everything. I want you to take a look at everything as a top
professional in this field would and find all the places that need improvment for full working episode to episode work channel to
channel work reliably having the best mix always of what media is available inteligently ...". Director: Opus.
Kind: facts
Model: gpt-6-luna (user 2026-10-17: strictly instructed Luna lanes). Facts only: change NO repository file except this order's report.md;
make no recommendations or design decisions; every claim carries file:line or a measured number with the exact command used.
START FROM: HEAD after 2093712. Read build/tools/CLAUDE.md, plan/ONE_SHOT_BUILD/DECISIONS.md (rows 2026-10-17), handoff UPDATE
405-412, build/config/media_review_policy.json, treatment_fit_policy.json, treatment_categories.json, channel_profiles.json,
lib/treatment_ranking.mjs, lib/p07_mix_repair.mjs, p03_requirements.mjs, p07_base_allocation.mjs, p07_overlay_resolution.mjs.
HISTORY: (read, do not redo) 2026-10-17 the EP001 rehearsal reached P07 COMPLETE only after: F22 baseline real-media options, P03 capacity
cap, P07 mix-repair round (base + overlay step), pending shots in the cap denominator, 3D hero-when-available. Limits and targets
(designed <= 40%, real >= 55%, moving >= 30%, floors maps 6% / data 5% / annotation 10%, 8% per treatment) are the USER'S BASELINE:
do not change them; report facts only.

## Part A - facts (one table per item, file:line evidence)
1. Media-mix intelligence: for EP001 rehearsal state, per shot: offered options, chosen option, why the better real-media option (if
   any) lost. Count shots where a reviewed moving clip existed but a still or designed treatment was chosen; shots where the same
   source clip/still repeats within 60 s; treatments whose share is driven by P03 rule rows rather than editor choice.
2. Generality: grep for anything channel- or topic-specific in build/tools and build/config that is not resolved from the channel
   profile / domain strategy (literal place names, EP001, titanic, dam, Hoover, fixed ids). Each hit: file:line, why it would break a
   different channel (e.g. a cooking or history channel).
3. Episode-to-episode: what state carries over (channel media memory, novelty snapshot, provider qualification, caches) and what
   must reset; any path where EP002 would reuse EP001-bound state wrongly or re-pay work it could reuse.
4. Second-channel dry run: construct a minimal fixture channel profile for a different niche (use an existing approved profile if one
   exists, else a fixture in a scratch dir that is not committed) and run P00-P03 offline; list every failure.
## Part B - (director follow-up, not this lane) the director designs fixes from Part A.
## Part C - observed gaps: list each gap Part A found as a fact (what, where, measured effect); no proposals.
Acceptance: Part A tables complete with evidence; Part C list; report.md in this order directory; git diff shows only report.md.
