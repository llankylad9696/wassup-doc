---
name: premium-video-production
description: Premium video production workflow for talking-head, educational, health, documentary, social, product, or motion-graphics videos. Use when Codex is asked to create, improve, edit, audit, render, or plan a high-production-value video using Hyperframes, Remotion, FFmpeg, captions, motion graphics, cutouts, templates, shorts, or a reusable video system across projects.
---

# Premium Video Production

## Operating Standard

Treat every substantial video request as a production system, not a one-off overlay pass. Build from research, audience analysis, storyboard, timed transcript, modular scenes, render validation, and delivery variants.

For current documentation, browse official sources before architecture decisions when the user asks for latest, maximum capability, templates, catalogs, integrations, or best practices. Prioritize Hyperframes official docs/catalog/repo and Remotion official docs/templates/repo.

## Default Tool Split

When a Hyperframes or Remotion plugin/app/tool is available in the current session, prefer that native plugin/app/tool for preview, render, template, timeline, catalog, or review workflows before falling back to raw CLI commands. If no callable plugin tools are exposed, use the installed skills and local CLI/project files.

Use Hyperframes first for authored motion graphics:
- HTML/CSS/GSAP scene composition
- chapter slates and editorial cards
- caption effects and word emphasis
- shader/CSS transitions
- HTML-in-Canvas and WebGL/Three.js visuals
- transparent subject cutouts and diagrams behind video
- data-attribute timing, sub-compositions, and timeline-editable clips

Use Remotion for system orchestration:
- React/data-driven scene graphs
- master/shorts variants from one source dataset
- timeline/review/player apps
- reusable React components and templates
- programmatic stills, previews, render automation, and scalable rendering
- integrations that already live in React or need Remotion packages

Use FFmpeg for delivery:
- extraction, muxing, codecs, loudness, subtitles when appropriate, black-frame checks, and final QC.

If forced to choose one for a motion-rich talking-head transformation, choose Hyperframes. If forced to choose one for a React-heavy product, web app, or scalable rendering system, choose Remotion. Prefer hybrid for premium long-form educational or documentary work.

## Intake Contract

For an automated channel video job, expect these inputs:
- one or more talking-head videos from HeyGen or another generator
- one or more scripts, or pasted scripts
- optional MP3/WAV audio track for faster transcription or cleaner alignment
- channel profile, or enough channel signals to infer one
- optional Claude research brief from vidIQ, NexLev, YouTube Studio, competitor analysis, or manual research

If a channel profile is missing, infer a temporary one from the script, niche, language, audience, competitor references, and source style, then write the assumptions to `production/CHANNEL_PROFILE.md`.

Use MP3/WAV for transcription when available because it is smaller and faster to process than full video. Still inspect the video for visual timing, framing, jump-cut opportunities, and cutout suitability.

## Asset Classification

Before editing, classify every dropped talking-head asset. Do not assume it is a short or long-form video from the filename alone.

Classify each asset as one of:
- `long_form_master`: usually 6+ minutes, chaptered, educational, documentary, tutorial, authority-led, or story-led.
- `short_form_single`: usually 15-90 seconds, one hook, one idea, vertical-first, retention-first.
- `clip_pack_source`: a longer source intended to generate multiple shorts.
- `ad_or_promo`: short persuasion asset with CTA and offer logic.
- `unknown`: needs script/transcript/media inspection before choosing.

Use these signals:
- duration
- script length and structure
- number of ideas or chapters
- whether there is a CTA to full video
- channel publishing pattern
- aspect ratio and speaker framing
- user-provided filenames and folder context
- Claude/vidIQ/NexLev research files
- platform target: YouTube long-form, Shorts, Reels, TikTok, ads, website, course, or internal training

After classification, write `production/ASSET_CLASSIFICATION.json` with:
- source path
- detected format
- confidence
- evidence
- recommended deliverables
- recommended Hyperframes/Remotion workflow

Long-form masters should receive chapter structure, richer scene systems, diagrams, pacing variation, validated audio, and optional shorts extracted from the same source. Shorts should receive hook-first structure, vertical composition, faster caption emphasis, tighter scene density, and separate funnel validation.

## Channel Adaptation

Never assume the German senior health visual system unless the channel profile says so. Adapt every production decision to:
- channel language and region
- niche and viewer intent
- audience age, literacy, trust level, and pacing tolerance
- brand colors, typography, logo use, intro/outro style, and recurring segments
- platform mix and aspect ratios
- whether the channel is authority-led, faceless, entertainment, documentary, tutorial, news, product, or story-driven
- shorts strategy: search funnel, curiosity funnel, controversy/rebuttal funnel, checklist funnel, or emotional story funnel

For each channel, create or update:
- `production/CHANNEL_PROFILE.md`
- `production/BRAND_SYSTEM.md`
- `production/AUDIENCE_STYLE.md`
- `production/SHORTS_STRATEGY.md`

## Claude/Codex Split

Use Claude sparingly for judgment-heavy strategy and external creator research, especially when the user's existing Claude workflow already has vidIQ, NexLev, or channel research callers.

Claude should produce file artifacts, not vague chat summaries:
- `research/CLAUDE_RESEARCH_BRIEF.md`
- `research/SHORTS_VALIDATION.md`
- `research/COMPETITOR_PATTERNS.md`
- `research/TITLE_THUMBNAIL_ANGLES.md`
- `research/CHANNEL_POSITIONING.md`

Codex should consume those files and perform the production-heavy work:
- source media inspection
- transcription/alignment
- Hyperframes/Remotion architecture
- rendering
- validation
- cleanup
- final delivery notes

If Claude research is missing, Codex may continue with web/MCP research when available, but must mark the research source and confidence level.

## No Placeholder Gate

Do not proceed to production, HeyGen instructions, Hyperframes build, Remotion build, render, or final delivery when scripts, source manifests, host prompts, scene graphs, or research files contain unresolved placeholders such as `[PLACEHOLDER]`, `[Host to fill]`, `[insert]`, `TBD`, `TODO`, `<...>`, or generic item slots.

When placeholders are found:
- stop the production phase
- write `production/NEXT_STEP.md` with owner `Claude` or `User` depending on who has the needed external access
- list the files and placeholder types found
- request a sourced, placeholder-free package before production continues

For product/list videos, require product names, replacements, evidence/source notes, and confidence before video generation.

## Next-Step Protocol

At the end of every meaningful phase, tell the user exactly one recommended next step. Keep it practical and low-friction.

Also write or update `production/NEXT_STEP.md` with:
- current phase
- completed outputs
- recommended next action
- who should do it: user, Claude, Codex, Hyperframes plugin, Remotion plugin, or external tool
- exact prompt, button, app action, or command if known
- blockers, if any

For plugin/app workflows, prefer direct actions such as:
- "Open the Hyperframes plugin and preview the generated composition."
- "Open the Remotion plugin and review the chapter boundary stills."
- "Run Codex with this prompt: ..."
- "Run Claude with this prompt: ..."

Do not end a production turn with vague options. Pick the next step unless user approval is truly required.

## Required Workflow

1. Analyze audience and source
   - Identify age, language, pacing tolerance, accessibility needs, tone, trust requirements, and platform.
   - Inspect source media, duration, resolution, audio quality, speaker framing, and reusable moments.
   - Load or infer channel profile and brand system.
   - Classify each dropped asset as long-form, short-form, clip source, promo, or unknown before building.

2. Create production artifacts
   - `DESIGN.md`: visual system, typography, color logic, accessibility rules, motion language.
   - `STORYBOARD.md`: chapter-by-chapter visual beats, diagrams, callouts, transitions, and SFX.
   - `SCENES.json` or equivalent: machine-readable scene graph.
   - `TIMING.json` or transcript data: word/phrase timing and chapter boundaries.
   - `HANDOFF.md`: render commands, dependencies, validation status, known limitations.
   - `CHANNEL_PROFILE.md`, `BRAND_SYSTEM.md`, `AUDIENCE_STYLE.md`, and `SHORTS_STRATEGY.md`.
   - `ASSET_CLASSIFICATION.json`: detected format and workflow choice for each source asset.
   - `NEXT_STEP.md`: current status and exact recommended next action.

3. Build transcript-timed visuals
   - Use transcription or existing script alignment for exact phrase timing.
   - Trigger captions, highlights, callouts, diagrams, and transitions from transcript timing.
   - Avoid always-on panels unless the format specifically needs them.

4. Use real scene variety
   - Mix talking-head, cutout, full-screen explainer, diagram, checklist, decision tree, warning, recap, and close scenes.
   - Spend the motion budget on meaningful moments, not constant decoration.
   - For senior or medical audiences, prioritize large type, calm contrast, clear hierarchy, and slow enough reading time.

5. Maximize Hyperframes where appropriate
   - Use catalog blocks for captions, transitions, HTML-in-Canvas, VFX text, data visuals, and flow diagrams.
   - Use GSAP timelines that can be seeked deterministically.
   - Use data attributes for timing, layering, media offsets, and reusable variables.
   - Use remove-background only on selected high-value segments when full-video processing is too slow.
   - Run lint/inspect/preview and inspect snapshots before final render.

6. Maximize Remotion where appropriate
   - Use TransitionSeries, overlays, reusable data components, and package effects.
   - Generate master and shorts from the same source scene graph when possible.
   - Use still renders at boundaries and high-risk frames.
   - Consider Remotion Player, timeline/editor templates, or render server patterns for repeatable workflows.

7. Validate before calling it finished
   - Inspect representative stills/contact sheets.
   - Check for text overflow, clipping, blank frames, wrong crop, and unreadable captions.
   - Verify final MP4 specs with ffprobe: resolution, fps, SAR, video codec, audio codec, and sample rate.
   - Check loudness/headroom and black frames.
   - Render shorts separately and validate their crop/caption placement.
   - Validate shorts against Claude/vidIQ/NexLev research when provided.

## Quality Bar

Do not call a result premium or TV-ready unless it has:
- source-specific audience analysis
- transcript-timed scene decisions
- modular scenes, not one monolithic overlay
- motion graphics beyond static cards
- at least one meaningful diagram or visual explanation per major concept
- scene transitions with purpose
- accessibility-friendly captions and readable type
- sound mix and headroom validation
- exported master plus requested variants
- documented commands and validation evidence
- placeholder-free scripts, metadata, manifests, host prompts, and production instructions

## Reference

For a deeper checklist and reusable project structure, read `references/production-system.md` when planning a new video system, auditing whether a project used Hyperframes/Remotion fully, or creating a reusable template for future projects.
