# W743 review: five public GitHub repos (video-making agent tools)

Method: WebFetch of each repo page (plus a second page of the awesome list). Page content only; no READMEs, code, or linked docs fetched beyond the repo page. Figures are as shown on the pages on 2026-10-25. No last-commit date was visible for any of the five repos. Nothing was installed or run.

Reference for relevance: our engine = unattended Node.js faceless documentary YouTube pipeline (sourcing from public-domain/stock archives, Gemini media judging, storyboard, HyperFrames render, captions, thumbnails).

---

## 1. zhuyansen/awesome-claude-video-skills

**What it is.** A curated awesome-list of video-making skills, plugins and toolkits for Claude Code / Codex. Each entry is labeled SAFE, CAUTION or pending by agentskillshub.top (a site the page links to). It is a list, not a single tool.

**Skills / features listed (names; categories as on page).**
- Frameworks / Promo / Explainers / Shorts / Avatars / Stories / Motion graphics / Scripts / Music videos / Editing sections. About 150+ entries in total. Full list not on the page (the page itself is partly truncated; the "Editing" heading and its first entry were cut off in the fetch).
- Relevant to our topics (tags as on page):
  - **Documentary:** book-video-production-skill (fact-based vertical book videos); no skill tagged as documentary.
  - **B-roll:** erduo-broll-loop-engineering (SRT-driven B-roll, routes HyperFrames/Remotion, 152 shot cards); ljq-broll-video-generator (Codex skill, editable B-roll in Remotion); vidmuse-video-creator (generates images/videos and SRT-timed B-roll); gbro-collage-broll, eian-riso-broll, VOX-COLLAGE-BROLL (stylised collage B-roll); samin-reel-engine-plugin and vertical-video-editing-skill (real B-roll with A-roll edits); AutoMontage-Agent (meaning-matched images + subtitles + music).
  - **Editing:** claude-code-video-editing-skill, heditor, creator-style-kit, Editor-IA-Pro (Remotion), skill-video-plan-editor, oneshot-video, ravyn-reel-kit, video-gen (taylorzhou16).
  - **Stock footage:** none tagged. The fetch found no entry that describes stock footage sourcing.
  - **Storyboarding:** agent-storyboard, jtxvideo-skill (review-gated AI finance shorts), opus-js-animations, viral-video-remake-skill, video-script-builder (transcript to HyperFrames storyboard specs), viral-video-decomposer, qisi-video-remix, music-mv, auto-video-agent, xianxia-cinematic-video-director, minimax-h3-video-reverse-skill, video-shot-analysis-feishu.
  - **Captions:** claude-faceless-shorts-creator (word-timed captions), kinetic-editorial-skill (word-by-word captions), podcast-to-video, oneshot-video, avatar-mix, ravyn-reel-kit, AutoMontage-Agent, hbg-life-simulation.
  - **Thumbnails / covers:** motion-video-workflow, codex-video-pipeline, ravyn-reel-kit (no thumbnail-specific skill is named on the page).
- Notable linked project in the list: lemo-opuscar (see section 5).

**How it works.** Not a pipeline; the page describes an index. Each entry is a separate project with its own pipeline. Entries are sorted by type; the page links a live filterable site (agentskillshub.top, refreshed every 8 hours) and a RESULTS.md with test prompts. The page says 16 frameworks were tested end-to-end on 2026-10-11 with Claude Opus 5.5; these results were not verified.

**Maturity signals.** 894 stars, 96 forks, 7 watchers, 40 commits on main, 4 open issues, 1 open PR. License: a LICENSE file is linked but the type is not named on the page. Last commit date not visible. Internal inconsistency on page: About says "180 repos", header says "340 repos" (category counts sum to 340).

**Overlap with our engine.** Index only; no code to reuse. Entries that overlap our steps are the storyboard, B-roll and caption tools above. None is a documentary sourcing or Gemini-judging tool.

---

## 2. Vincentwei1021/video-shotcraft

**What it is.** "AI video skill for Claude Code & Codex" for making product videos with Remotion. Every frame is drawn by code from the user's own product screenshots and copy. Not a generative video tool.

**Skills / features.**
- SKILL.md (agent entry point and production rules)
- 124 shot recipe cards in 10 categories (references/shots/), with Remotion demos (examples: text-as-mask, exploded-view, card-stack). The About text says 152 cards and 209 previews; README says 124 cards / 150 shots (inconsistent on page).
- Sequences (full-video structures), Ink Press template, Motion Workbench (browser editor), JianYing (CapCut CN) draft export, optional Upload-Post social publishing, page-capture scripts, BGM beat analysis (Python/uv), 149 SFX and 5 BGM tracks.
- Folders agents/, shot-polish/, gallery/, publish/, jianying-export/ (contents not described).

**How it works.** Capture real product pages (puppeteer) → select shots from recipe cards → storyboard → animate in Remotion → sync cuts to beat and add sound → render and frame QA (ffmpeg/ffprobe) → deliver MP4 (1920x1080, 30 fps, H.264), Remotion source, Workbench, optional JianYing draft. Hosts: Claude Code and Codex. No AI model called directly is named on the page.

**Maturity signals.** About: 13.5k stars, 1.2k forks, 22 watching. 106 commits on main, 9 open issues, 3 open PRs. License: Apache-2.0 for code and docs; audio files carry own licenses; Remotion has a separate license (page says paid plan may apply for companies). Releases section empty. Last commit date not visible. JianYing export verified only on macOS; rendering tested on macOS, headless Linux needs extra flags.

**Overlap with our engine.** Low. Product-promo oriented (website/app screenshots as the source). Overlaps only with our HyperFrames/Remotion render and storyboard steps conceptually; does not source archival or stock media; no Gemini judging; no captions for documentary narration; no thumbnails.

---

## 3. calesthio/OpenMontage

**What it is.** "The first open-source, agentic video production system." No standalone app: the host AI coding assistant (Claude Code, Cursor, Copilot, Windsurf, Codex) is the orchestrator and reads YAML pipeline manifests plus Markdown skill files, then calls Python tools. Page: "There is no code orchestrator."

**Skills / features.**
- Skill directories: skills/pipelines/, skills/creative/, skills/core/, skills/meta/, .agents/skills/. Only skills/core/hyperframes.md is named on the page; 700+ skill files exist but are not listed.
- Pipelines: README table lists 11 (Animated Explainer, Animation, Avatar Spokesperson, Cinematic, Clip Factory, Documentary Montage, Hybrid, Localization & Dub, Podcast Repurpose, Screen Demo, Talking Head). About text says 12 and mentions a character-animation pipeline not in the table.
- Named subagents: none visible.
- Features: Backlot live storyboard board (approval gate, replay, library); reference-video analysis (YouTube, Shorts, Reels, TikTok, local clips); 7-dimension provider scoring; decision audit trail and checkpoints; budget modes observe/warn/cap ($0.50 per-action approval threshold, $10 default cap); slideshow risk scoring; style playbooks; 8 platform render profiles.
- Commands: make setup / demo / install-gpu / test-contracts / test; python -m backlot open; scripts/backlot_simulate_run.py.
- Config files for each host: AGENTS.md, CLAUDE.md, CODEX.md, CURSOR.md, COPILOT.md, .windsurfrules, PROJECT_CONTEXT.md, PROMPT_GALLERY.md.

**How it works.** Stage flow: research → proposal → script → scene_plan → assets → edit → compose, then pre-compose validation, render, post-render self-review; human approval gates at proposal, script, scene plan, assets and publish. Inputs: natural-language brief, reference video links or clips, user footage, optional API keys in .env, optional local GPU. Outputs: projects/<name>/renders/final.mp4, SRT/VTT subtitles, checkpoint JSON, decision log, cost snapshot. Models/APIs named across providers: video (Kling, Veo 3.1, Runway Gen-4, Seedance, WAN, LTX-Video and others), image (FLUX, Imagen, GPT Image 2, Nano Banana 2 and others), speech (ElevenLabs, Google TTS, OpenAI TTS, Piper local, Azure and others), music/SFX (Suno, ElevenLabs), stock/archives (Pexels, Pixabay, Unsplash, Archive.org, NASA, Wikimedia Commons), analysis (WhisperX, CLIP, BLIP-2, Real-ESRGAN, rembg), avatar (SadTalker, MuseTalk, Wav2Lip), rendering (Remotion, HyperFrames, FFmpeg). Showcase costs (about $1.33 and $4) are page claims, not verified. The README has an addressed block for "OpenClaw" agents; it was not acted on.

**Maturity signals.** 71.7k stars, 9.3k forks, 364 watching. 497 commits on main, 110 open issues, 299 open PRs. License: AGPL-3.0. Last commit/release date not visible; CI status not visible. A "#1 Repository of the Day on GitHub Trending" badge (date not shown). Some listed features (Ollama/LM Studio local LLM) marked "Coming soon".

**Overlap with our engine.** High conceptual overlap: it covers the same stages (research/sourcing, script, scene plan, assets, edit, render, captions via WhisperX/SRT, a Documentary Montage pipeline, stock/archive sources incl. Archive.org, NASA, Wikimedia Commons, and HyperFrames rendering). Differences: it is a general, agent-hosted orchestrator, not an unattended engine; judging is by the host assistant, not Gemini; thumbnails are not listed as a stage. Largest repo of the five and the only one with a documentary pipeline name.

---

## 4. GTKottman/mortiflix-oss

**What it is.** "A motion design studio on your own machine." Mortiflix runs staged motion-design production through Claude (Claude Code login or Anthropic API key); the user approves each stage at gates before the next runs.

**Skills / features.**
- CLI: mortiflix init, setup, demo, new, run, review, serve, keys, voice, record, publish, pipelines, config backend, blender.
- Claude Code plugin: /mortiflix with demo, new explainer, review, status, setup.
- mfx bridge for sessions; qc.mjs (format, black/frozen frames, loudness, frame sheet check).
- Backends: claude-code, anthropic-api, demo.
- Pipelines: explainer, social-short, logo-sting, song.
- Other: transition board, pinned review notes, TASTE.md (learned preferences), web studio at 127.0.0.1:4646, recording booth, music sheet, Nova FX particle engine (Blender, Linux only).
- Individual agent/skill names not listed on the page.

**How it works.** Pipelines are folders (pipeline.json, PIPELINE.md, skills). explainer: brief → script → style frames → transitions → animatic → music → final. social-short: brief → hook frames → transitions → final. logo-sting: directions → final. song: blueprint → final. The session stops at each gate for approval. Models/APIs: Claude via `claude -p` or Anthropic API (prompt caching, compaction); ElevenLabs (narration, SFX, music); Qwen3-TTS local via ComfyUI; a speech-to-text check on narration (provider not named); Upload-Post (optional publishing); Remotion (render); ffmpeg; Strudel, MIDI, Blender; browser-harness for asset downloads through the user's own Chrome. Outputs: style frames, animatics, final MP4s, MIDI packs, mastered tracks, cost reports.

**Maturity signals.** 656 stars, 28 forks, 7 watching, 29 commits on main. License AGPL-3.0. Tested mostly on Linux; macOS untested; Windows described as upcoming (page says "by October 20, 2026", which is before the page's own dates; not verifiable). Page reports Postiz publishing was removed after a security breach it dates to October 21, 2026 (page claim, unverified). Releases empty; last commit date not visible; contributors not visible.

**Overlap with our engine.** Low to medium. Overlaps: storyboard/style-frame gating, Remotion render, ffmpeg QC (format, frozen frames, loudness), ElevenLabs narration. Not documentary-oriented; no archive or stock sourcing; no Gemini judging; no captions stage on the page; no thumbnails. Windows support not yet present (our host is Windows).

---

## 5. lemomo-ai/lemo-opuscar

**What it is.** MIT-licensed toolbox (plugin `lemo-opuscar`) for Claude Code that makes short films entirely in code: 59 library film styles, each with a style prompt and demo film, plus a workflow to create custom styles. Published by Lemomo (LemoLab). The page says all demo films were made by Claude Opus 5.5 with no video generation and no stock footage, and that styles are tuned for Opus 5.5.

**Skills / features.**
- Plugin `lemo-opuscar`; skill/command `/lemo-opuscar:lemo-opuscar` (asks language, then task: library-style film, "Make a style your own", or a saved style).
- Storyboard preview (optional); saved styles in ~/lemo-my-styles/<name>/; 59 library styles in categories including Edit & Documentary, Evidence Films, Hand-drawn & Painting.
- Showcase: "OPUSCAR 98", a 6:31 film covering all 98 Best Picture winners.
- Guides: DIRECTOR.md, TECHNIQUE.md, MY-STYLES.md, styles/<style>/STYLE.md.

**How it works.** User names a style and topic → agent asks clarifying questions (own voice/music/material, storyboard first?) → reads DIRECTOR.md, TECHNIQUE.md and STYLE.md → produces the film in code (canvas/WebGL frame-by-frame, original scores from free sample libraries, TTS narration, audio mix) → default 1920x1080 at 24 fps. Custom styles: questions → summary review → one style frame (side-by-side with the original when editing a library style) → 15–30 s demo → save on approval. Models/APIs: Claude Opus 5.5 via Claude Code; speech: Kokoro (stated default), Microsoft Edge TTS, Doubao TTS, macOS say; Node 20+ and Python 3.11+ or uv. Input: text request + optional assets. Output: MP4 in a project folder, optional storyboard frames, optional saved style. Direct API calls, cost and token use not visible.

**Maturity signals.** 6.8k stars, 763 forks, 20 watching, 51 commits on main, 1 open issue, 5 open PRs. License: code/docs MIT; demo films and stills CC BY 4.0; some third-party assets keep their own licenses (some TTS voices excluded from CC BY 4.0 per page). Announcements dated 2026-10-16 and 2026-10-22 on page. No version, release notes or last-commit date visible; no contributor list. Quality claims limited to Opus 5.5.

**Overlap with our engine.** Low. Generative-code motion films, not sourced archive/stock documentary content; no Gemini judging, no captions stage, no thumbnails. Possible reference only for style-frame approval flow and Canvas/WebGL rendering; no HyperFrames or sourcing overlap. Its TTS list (Kokoro, Edge TTS) is a different voice stack from ours.

---

## Not read / limits
- Only the repo landing pages (plus one extra page of the awesome list) were fetched. No linked README or docs pages were fetched for any repo, so per-skill details for OpenMontage (700+ skill files), video-shotcraft (agents/ and shot-polish/ folders) and the awesome list's truncated "Editing" heading are not verified.
- The awesome list's Editing section heading and its first entry's name were cut off in the first fetch; the second fetch covered the rest. The entry named jtxvideo-skill is the first one in the second fetch's Editing list.
- No last-commit or release dates were visible for any repo; maturity is from star/commit/issue counts only.
- All page-reported numbers, costs, dates and test results are unverified.
