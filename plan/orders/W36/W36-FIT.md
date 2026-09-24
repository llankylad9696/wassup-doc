# Work order W36-FIT — genre-fit audit (read-only report): every value tuned for Grocery Verdict that is still global

Director: Claude Opus 5.5 (Build-1 architect, opus-fallback). Worker: you (Codex, gpt-6-luna xhigh). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra. Today is 2026-09-24.

## Authorization
Authorized (work_orders id "W36-FIT" in .codex/control-packet.json). READ-ONLY audit: the only files you may write are the two report files below. No network, no git writes, no stage scripts, no state changes. HEAD may advance; do not edit the control packet.

## Why (user, 2026-09-24)
"if I have lanes like this that we haven't fixed yet to be global why is that? wasn't that the point of the read only lanes … making sure that nothing is grocery verdict only but applicable."
Root cause (director): W14-C audited source for grocery *vocabulary* (grocery/food/USDA/channel name). Values tuned for Grocery Verdict but written in neutral words — e.g. youtube_transformative_policy.json maximumSourceDurationSec 180, maximumClipSeconds 9, faceCheck 0.10, sourceAudioDefault muted — were never evaluated for fit to other genres, and the synthetic channels only exercised pure planning code offline.

## Task
Audit VALUE FIT, not vocabulary. Scope: build/config/**, production/*.json, build/channels/** (or wherever channel profiles live), engine/**, and numeric/enum constants in build/tools/** and build/gen.mjs that shape editorial, sourcing, pacing, sound, visuals, review thresholds, metadata or packaging.
For every genre-sensitive knob produce a row: file:line, knob, current value, where it's resolved (global constant / global config / channel profile / domain strategy / niche preset), whether a channel can override it today, why the value is grocery-tuned (evidence), and recommended values for each niche preset in build/config/domain_strategies.json (engineering-megaprojects, earth-ocean-science, ambient long-form, lost-local-history, military-engineering-history, grocery-label-investigation, plus a true-crime/investigative profile) with reasoning (cite research/ notes, competitor analyses in the repo, or the Channel Opportunity Brief facts in research/channel_opportunities_notes.md).
Classify: (A) universal — correct for every genre; (B) genre-sensitive and already per-channel; (C) genre-sensitive but GLOBAL — must move to the channel/niche layer; (D) grocery-only feature that should be generalized (describe the general form); (E) dead/obsolete.
Also list pipeline stages/lanes never exercised for a non-grocery channel (e.g. YouTube lane, entity/brand inventory, evidence rules, metadata/title formulas, thumbnail concepts, S15 recovery ladders) and what a portability test for each would assert.
Known in-flight — note but don't re-plan: W34-SOT is moving the YouTube policy + SOT to per-channel; W35-GROWTH touches retention/thumbnails/sfx; W24-B treatments; W32-R1 is the first non-grocery S01→S30 fixture run.

## Output (the only writes allowed)
- plan/orders/W36/W36-FIT.audit.md — prioritized findings (C and D first, ordered by impact on a new documentary channel's output), with a concrete fix plan grouped into bounded follow-up work orders (file ownership per order, tests to add).
- plan/orders/W36/W36-FIT.audit.json — machine-readable rows {file, line, knob, value, class, resolvedAt, overridable, perNicheRecommendation, evidence}.

## Final message (<350 words)
Counts by class, top 10 class-C/D findings, proposed follow-up orders.
