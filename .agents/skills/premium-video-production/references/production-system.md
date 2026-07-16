# Premium Video Production System

## Project Skeleton

Use this structure for repeatable high-end video work:

```text
project/
  source/
    video/
    audio/
    script/
  research/
    CLAUDE_RESEARCH_BRIEF.md
    SHORTS_VALIDATION.md
    COMPETITOR_PATTERNS.md
    TITLE_THUMBNAIL_ANGLES.md
    CHANNEL_POSITIONING.md
  production/
    CHANNEL_PROFILE.md
    BRAND_SYSTEM.md
    AUDIENCE_STYLE.md
    SHORTS_STRATEGY.md
    ASSET_CLASSIFICATION.json
    DESIGN.md
    STORYBOARD.md
    HANDOFF.md
    SCENES.json
    TIMING.json
    NEXT_STEP.md
  hyperframes/
    index.html
    compositions/
    assets/
  remotion/
    src/
    public/
  dist/
    master/
    shorts/
    stills/
    contact-sheets/
    validation/
```

## Research Checklist

Before major architecture decisions, check:
- Hyperframes docs: pipeline, prompting, catalog, data attributes, HTML-in-Canvas, remove-background, timeline editing, performance, examples.
- Hyperframes GitHub examples and launch-video repos for production structure and mixed techniques.
- Remotion docs: templates, transitions, overlays, animated captions, building a timeline, Video/media APIs, resources, packages.
- Remotion examples/templates relevant to the deliverable: overlay, 3D, TikTok captions, Skia, audiogram, render server, timeline/editor.
- Claude research files if present, especially vidIQ and NexLev outputs for channel demand, outliers, search intent, competitor formats, and shorts angles.

## Channel Profile Schema

Every channel should have `production/CHANNEL_PROFILE.md` with:
- Channel name and URL
- Language and region
- Niche and sub-niche
- Audience age, sophistication, pain points, desire state, and objections
- Viewer intent: search, browse, entertainment, trust-building, tutorial, news, or purchase
- Brand voice: calm, urgent, expert, warm, comedic, luxury, investigative, minimalist, etc.
- Visual identity: colors, typography, logo, recurring motifs, thumbnail style
- Pacing: slow, medium, fast, high-density, cinematic, direct-response
- Authority signals: citations, credentials, proof, demonstrations, testimonials, data
- Content rules: claims to avoid, disclaimers, safety/compliance needs
- Shorts funnel role: discovery, education, curiosity, rebuttal, checklist, story, or conversion
- Examples of on-brand and off-brand videos

## Asset Classification Schema

Every drop-in batch should create `production/ASSET_CLASSIFICATION.json` before editing:

```json
{
  "assets": [
    {
      "source_path": "source/video/example.mp4",
      "detected_format": "long_form_master",
      "confidence": 0.92,
      "evidence": [
        "duration 18m42s",
        "script has 7 chapters",
        "channel publishes long educational explainers"
      ],
      "deliverables": ["youtube_long_form", "3_shorts"],
      "workflow": {
        "hyperframes": ["chapter opens", "diagrams", "caption emphasis", "cutout moments"],
        "remotion": ["scene graph", "master orchestration", "short variants", "review stills"],
        "ffmpeg": ["audio QC", "final encode", "black frame check"]
      }
    }
  ]
}
```

Classification rules:
- `long_form_master`: use chaptered storytelling, transcript-timed motion beats, diagrams, calmer pacing, contact sheet review, and full technical audit.
- `short_form_single`: use one hook, one payoff, vertical-first design, fast caption emphasis, strong first frame, and retention validation.
- `clip_pack_source`: first identify multiple short candidates, then build shorts from validated segments.
- `ad_or_promo`: use offer, proof, objection, CTA, and platform-specific aspect ratio.
- `unknown`: inspect transcript and ask only if the evidence remains ambiguous.

## Claude Research Brief Schema

Ask Claude to save research as files, not just chat:

```text
research/
  CLAUDE_RESEARCH_BRIEF.md
  SHORTS_VALIDATION.md
  COMPETITOR_PATTERNS.md
  TITLE_THUMBNAIL_ANGLES.md
  CHANNEL_POSITIONING.md
```

`CLAUDE_RESEARCH_BRIEF.md` should include:
- data sources used: vidIQ, NexLev, YouTube Studio, YouTube search, competitor channels
- target viewer and intent
- top competitor patterns
- outlier videos and why they likely worked
- winning title/thumbnail patterns
- keywords and topic clusters
- risks, saturation, and what to avoid
- production style recommendations

`SHORTS_VALIDATION.md` should include:
- 3-10 proposed shorts
- hook line
- source timestamp or script section
- target viewer emotion/curiosity
- funnel role
- supporting vidIQ/NexLev evidence
- confidence score and reason
- title/on-screen text candidates

## Automated Drop-In Workflow

When the user drops in a HeyGen talking-head video, script, and optional MP3:

1. Create a clean job folder.
2. Copy or reference source media under `source/`.
3. Detect channel from prompt, metadata, source folder, or supplied profile.
4. Load or create channel profile and brand system.
5. Classify each dropped asset as long-form, short-form, clip source, promo, or unknown.
6. Use MP3/WAV for transcription if available; otherwise extract audio from video.
7. Align transcript to script and mark chapters, scenes, and short candidates when relevant.
8. Ingest Claude research files if present.
9. Build scene graph and storyboard per asset classification.
10. Generate Hyperframes motion scenes and Remotion orchestration as appropriate.
11. Render the detected deliverables: master, shorts, ads, promos, or clip pack.
12. Validate technical specs, readability, captions, audio, blank frames, long-form pacing, and shorts crop when shorts exist.
13. Clean temporary files while preserving source, production artifacts, final renders, contact sheets, and validation report.
14. Deliver final paths plus a short audit summary.

## Creative Checklist

For long-form educational talking-head videos:
- Use a cold open with one clear visual promise.
- Break content into chapters and sub-beats.
- Add a new visual state every 8-20 seconds, depending on pace.
- Reserve red, alarms, and hard motion for true warnings.
- Use cutouts to create "doctor plus diagram" authority moments.
- Use full-screen explainer scenes when the concept is spatial or causal.
- Use captions as emphasis, not as visual clutter.
- Add subtle sound design to transitions and warning moments.

For senior health audiences:
- Use large text, high contrast, limited simultaneous elements, and calm motion.
- Avoid tiny labels, fast karaoke captions, overactive backgrounds, and persistent HUD clutter.
- Prefer diagrams that explain one idea at a time.
- Keep medical disclaimers and emergency warnings visually distinct.

## Hyperframes Opportunity Map

Use Hyperframes for:
- GSAP timeline scenes
- caption catalog effects
- shader transitions
- CSS transitions
- HTML-in-Canvas/WebGL/Three.js set pieces
- flowcharts and data visuals
- transparent cutout composites
- timeline-editable HTML scenes
- promptable scene generation and iteration

Avoid underusing Hyperframes as only a validator. If Hyperframes is in the workflow, at least some final video pixels should come from Hyperframes unless there is a clear reason.

## Remotion Opportunity Map

Use Remotion for:
- typed scene data
- batch rendering masters and shorts
- React component reuse
- interactive review/player tooling
- timeline/editor products
- package effects such as transitions, noise, shapes, SFX, Three, Skia, Rive, captions
- scalable render servers or Lambda-style workflows

Avoid reducing Remotion to only still-rendered title cards when the project benefits from timeline-level transitions or data-driven variants.

## Final Gate

Before final delivery, produce or verify:
- master render
- requested shorts or cutdowns
- contact sheet
- stills at chapter boundaries and warning moments
- validation report
- ffprobe specs
- loudness/headroom report
- black-frame check
- handoff notes with exact output paths
- cleanup report listing preserved and removed file categories

## NEXT_STEP.md Template

Keep this file current so the user never has to remember the workflow:

```md
# Next Step

Current phase: <intake | research | classification | storyboard | build | preview | render | validation | delivery>

Completed:
- <artifact or output>

Recommended next action:
<one clear action>

Owner:
<User | Claude | Codex | Hyperframes plugin | Remotion plugin | external tool>

Exact prompt or action:
<copyable prompt, app action, or command>

Blocked by:
<none or specific blocker>
```
