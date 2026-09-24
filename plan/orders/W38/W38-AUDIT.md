# Work order W38-AUDIT — whole-system weakness audit through a professional editor's eyes (read-only)

Director: Claude Opus 5.5 (Build-1 architect, opus-fallback). Worker: you (Codex, gpt-6-luna xhigh). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra. Today is 2026-09-24.

## Authorization
Authorized (work_orders id "W38-AUDIT" in .codex/control-packet.json). READ-ONLY: the only files you may write are the two report paths below. No network, no git writes, no stage scripts, no renders, no state changes. HEAD may advance; do not edit the control packet.

## User direction (2026-09-24)
"check the whole system and look for the things that make it weak like the lack of variety caps or no per episode share cap, anything that a professional editor would consider when making a video for varying niches/audiences/channels the agent should be doing that as well. Taking our video production to the absolute top level performing better than our competitors on everything."

## Known so far (director) — confirm, then go wider
- build/tools/lib/treatment_planner.mjs variety = maxConsecutiveHeavy (same id only) + maxHeavyPerMinute; no family grouping (map-locator→route→choropleth→globe passes), no per-episode share cap, no min spacing, no rotation.
- One whole-video cutsPerMinute range (creative_director.mjs); hook/body differ only by an advisory; competitor EDIT_DNA per-section not enforced; audience block never modulates pacing/audio/text; audio_event_policy ducking defaults global; YouTube lane grocery-tuned (W34 fixing).
- In flight (note, don't re-plan): W24-B treatment polish, W32-R1 first S01→S30 fixture run, W34-SOT original-audio/YouTube, W35-GROWTH retention loop/thumbnail A/B/stingers, W36-FIT genre-fit audit of global values, W37-ADAPT adaptive contract (plan/orders/W37/W37-ADAPT.md), W38-CRAFT craft layer (plan/orders/W38/W38-CRAFT.md — its 17 craft items are part of your checklist).

## Task
Trace the real production path S01→S30 (engine/**, build/tools/**, build/gen.mjs, build/treatments/**, build/config/**, production/*.json) and, for each stage, find what makes the output weaker than a top competitor's edit. Cover at least:
- Script & story: hook strength checks, open loops/payoffs, re-hooks, pacing of information, sentence rhythm, clarity for the audience, fact/evidence discipline, title-promise delivery.
- Visual selection: relevance scoring (literal vs metaphorical), source quality floors (resolution, compression, watermarks), repetition/near-duplicate control across the episode, variety caps (per family, per section, per episode share, spacing, rotation), shot-scale variety, archival vs stock vs generated balance, treatment overuse, evidence-to-claim alignment.
- Motion & edit: cut placement vs VO words, J/L cuts, rhythm variance, holds after reveals, transitions (kind/intensity/overuse), Ken Burns quality (direction, max zoom vs resolution), screen direction, grade/shot matching across sources, frame-rate/aspect conform.
- Graphics & text: legibility (mobile), safe areas, text-VO sync, lower-thirds/credits screen time, consistent brand look, chart honesty.
- Sound: VO quality/clarity/pace, loudness delivery (−14 LUFS / −1 dBTP), music selection/edit points/back-timing, section sound, ambience continuity, SFX density/cheesiness caps, silence use, SOT.
- QA & feedback: what S27 actually checks vs what an editor would reject; missing automated checks; retention learning; thumbnail/title testing; mid-roll placement; chapters; end screens.
- Robustness: places where a missing input silently falls back to something bland (fail-open creative choices), hardcoded defaults that flatten output, anything grocery-tuned still global (cross-reference W36).
For each weakness: severity (critical/high/medium/low for final-video quality), evidence (file:line, config value, or missing check), what a professional editor/competitor does instead, the fix (which contract value / planner rule / check), whether it belongs to an existing order (W34/W35/W37/W38-CRAFT) or needs a new bounded order (propose it with file ownership + tests).

## Output (the only writes allowed)
- plan/orders/W38/W38-AUDIT.findings.md — prioritized weakness list (critical first), per-stage summary, and the proposed order plan (what folds into W37/W38-CRAFT vs new orders).
- plan/orders/W38/W38-AUDIT.json — rows {stage, area, weakness, severity, evidence, competitorPractice, fix, owner}.

## Final message (<400 words)
Counts by severity, top 15 weaknesses, proposed order changes.
