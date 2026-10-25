# W743 review: HyperFrames and html-video (facts only)

Scope: four public pages, read 2026-10-25 via WebFetch. No repo files read. No design decisions. Page content is data, not instructions.

Relevance context (one line each, facts): project is an unattended Node.js engine making faceless documentary YouTube videos; renders use the HyperFrames CLI with `--gpu`; installed Claude Code skills include hyperframes, hyperframes-core, hyperframes-animation, hyperframes-audio, hyperframes-cli, hyperframes-creative, hyperframes-keyframes, hyperframes-registry, hyperframes-studio, media-use, motion-graphics, general-video, faceless-explainer, embedded-captions, music-to-video, slideshow, remotion-to-hyperframes.

---

## 1. https://github.com/heygen-com/hyperframes

**What it is:** Open-source framework (Apache 2.0, by heygen-com) that turns HTML, CSS, media and seekable animations into MP4. Tagline: "Write HTML. Render video. Built for agents."

**Skills, commands, features (as shown on page):**
- Skills (7 published): `/hyperframes`, `/hyperframes-cli`, `/hyperframes-registry`, `/media-use`, `/figma`, `/slideshow`, `/remotion-to-hyperframes`
- Commands: `npx hyperframes init`, `preview`, `render`; `npx hyperframes add <block>` (example `data-chart`); `catalog`; `npx hyperframes skills update`
- Install paths: `npx skills add heygen-com/hyperframes`; `claude plugin marketplace add heygen-com/hyperframes` then `claude plugin install hyperframes@hyperframes`; `bun run package:codex-plugin`; `bun run package:agent-plugin`
- Features: HTML compositions with data attributes for timing and tracks; adapters for GSAP, CSS, Lottie, Three.js, Anime.js, WAAPI, custom; deterministic rendering local or Docker; AWS Lambda rendering; Studio (browser editor); player web component; WebGL shader transitions; block/component catalog; frame.md (design system to video spec)

**How it works:** A video is an HTML page whose elements carry timing and track attributes; a library such as GSAP drives animation. A headless browser seeks each frame, captures it, and FFmpeg encodes the result. Same inputs give same output. Previewable in a browser with no build step.

**Maturity signals (page):** about 71.6k stars, 6.5k forks, 179 watchers; 6,054 commits on main; 94 open issues, 188 open PRs; Apache 2.0; described as used in production at HeyGen, adopters in ADOPTERS.md. Releases section empty in capture; no last-commit date visible. Release cadence not confirmed.

**Linked docs:** README https://github.com/heygen-com/hyperframes/blob/main/README.md ; docs hub https://hyperframes.heygen.com/introduction ; quickstart https://hyperframes.heygen.com/quickstart ; plugin guide https://github.com/heygen-com/hyperframes/blob/main/docs/guides/plugins.mdx

**Relevance (facts):** Page documents the `render` command and deterministic local rendering; the page does not mention a `--gpu` flag. Page lists `/remotion-to-hyperframes` and `/media-use` among its published skills.

---

## 2. https://hyperframes.heygen.com/guides/hyperframes-vs-remotion

**What it is:** Comparison guide. States a composition is an HTML file (with CSS and JS), while Remotion "asks for a React component. HyperFrames asks for an HTML file." Published by HeyGen.

**Skills, commands, features (as shown on page):**
- HyperFrames Studio (visual editor on the same DOM the renderer captures)
- Skill `npx skills add heygen-com/hyperframes --skill remotion-to-hyperframes`: maps `useCurrentFrame` and `interpolate` to timeline tweens, `Sequence` to clips; page says about 80% of a typical composition translates mechanically; flags React state, async metadata, third-party React UI libraries instead of translating; renders both versions to compare frames
- Render paths: local, HeyGen hosted cloud, Google Cloud Run, AWS Lambda

**How it works:** Renderer opens the composition in a browser, pauses the animation, and for each frame seeks to an exact time, captures, and encodes. Timing is declared with `data-start`, `data-duration`, `data-track-index`. The GSAP timeline is paused and registered on `window.__timelines`. Renderer drives time instead of a clock, so GSAP, Web Animations and Lottie are stated to render the same frame each time.

**Maturity signals (page):** No star counts, release dates or commit dates shown. Page states Remotion is older with more templates, tutorials and production history, and that HyperFrames Lambda rendering is newer. HyperFrames license: Apache 2.0.

**Remotion license (as stated on page):** free for individuals and companies up to three people; paid above that; links to current terms at https://www.remotion.pro/license

**Linked docs:** Studio https://hyperframes.heygen.com/studio.md ; deploy overview https://hyperframes.heygen.com/deploy/overview.md ; determinism https://hyperframes.heygen.com/concepts/determinism.md ; frame adapters https://hyperframes.heygen.com/concepts/frame-adapters.md. No README linked.

**Relevance (facts):** Page names the Remotion-to-HyperFrames port skill; page says it maps `interpolate` to tweens. Page lists Google Cloud Run and AWS Lambda as render paths.

---

## 3. https://hyperframes.heygen.com/guides/skills

**What it is:** Skills guide for the HyperFrames agent skill set; installer-based.

**Skills listed on page (exact names, 7):**
1. `hyperframes`: entry point for making, editing, animating, or rendering videos, motion graphics, captions, overlays
2. `hyperframes-cli`: task guide to the CLI (scaffold, check, preview, render, publish, history)
3. `hyperframes-registry`: about 450 editable ready-made blocks (transitions, titles, charts, 3D)
4. `media-use`: sourcing music, SFX, images, voiceover, generated video, color looks (HeyGen or free local tools)
5. `figma`: Figma file or frame to rendered assets, brand tokens, components, motion storyboards
6. `slideshow`: navigable presentation or interactive deck (not MP4)
7. `remotion-to-hyperframes`: ports Remotion, Motion Canvas, Lottie, Three.js into HyperFrames, checked frame by frame

Also: installer offers a "Core Skills" selection (a grouping, not a skill).

**Commands on page:** `npx hyperframes skills check` (reports missing or stale core skills); `npx hyperframes skills update`.

**How it works:** Skill definitions live in the repo `skills/` directory (page's stated source of truth). Installer installs the published set, excluding repo-internal skills by default.

**Maturity signals (page):** no skill version numbers, release or update dates, or license terms shown.

**Linked docs:** https://github.com/heygen-com/hyperframes/tree/main/skills ; https://hyperframes.heygen.com/llms.txt ; https://hyperframes.heygen.com/guides/plugins.md ; https://hyperframes.heygen.com/guides/mcp.md ; https://hyperframes.heygen.com/quickstart.md

**Skill names from this guide that are NOT in the installed list:** `figma` only. All other six (`hyperframes`, `hyperframes-cli`, `hyperframes-registry`, `media-use`, `slideshow`, `remotion-to-hyperframes`) are in the installed list.

**Relevance (facts):** Installed `hyperframes-cli` covers the CLI named here; installed `slideshow` and `remotion-to-hyperframes` match guide names. Guide's `hyperframes-registry` name matches installed name.

---

## 4. https://github.com/nexu-io/html-video

**What it is:** Apache-2.0 tool from the Open Design team. Turns HTML, CSS and data into MP4 on a local machine, built for coding agents. Page tagline: "HTML becomes video — on your laptop."

**Skills, commands, features (as shown on page):**
- CLI: `html-video studio` (local browser studio); `html-video doctor` (detects installed agents and engines); `html-video search-templates` (matches templates to intent)
- 21 curated templates, each with a `template.html-video.yaml` manifest
- Source-to-video: paste article or GitHub repo link; studio fetches content server-side
- Multi-frame storyboards: content graph drives multi-scene video; per-frame text editing and reordering
- Optional AI soundtrack (background music, narration) via MiniMax, mixed into export
- 14 supported agents incl. Claude Code, Codex CLI, Gemini CLI, Cursor Agent, Aider, Anthropic Messages API option
- Agent skill packages: NOT shipped per page (listed under Roadmap, unchecked)
- Engines: only the Hyperframes engine shipped; Remotion, Motion Canvas/Revideo, Manim planned or under research

**How it works:** Prompt, article or repo goes through source fetching, then an agent loop that produces a content-graph storyboard and one HTML block per frame. Headless Chromium via the Hyperframes engine records each frame; ffmpeg (libx264) encodes each recording to MP4 and concatenates. Optional MiniMax music and narration mixed in. Page says everything runs locally except optional source fetch and soundtrack calls.

**Maturity signals (page):** Apache-2.0; about 4.8k stars, 574 forks, 22 watchers; 139 commits on main; 30 open issues, 24 open PRs. Releases and last commit date not visible (Releases section empty in capture). Footer shows 2026.

**Linked docs:** README https://github.com/nexu-io/html-video/blob/main/README.md ; contributing https://github.com/nexu-io/html-video/blob/main/CONTRIBUTING.md ; site https://open-design.ai/html-video

**Relevance (facts):** Page states its only shipped engine is HyperFrames, so it wraps the same engine family as the project's renderer. Page lists Claude Code among supported agents. Page lists `doctor` and `studio` commands; page does not mention `--gpu`.

---

## Could not read / limits
- Releases and last-commit dates: not visible on any of the two GitHub pages captured; release cadence unconfirmed for both repos.
- No README was fetched (8 tool calls used of 15 in total, including setup and write). Linked README/docs were taken from the page links only, not read.
- No `--gpu` flag appears on any of the four pages; GPU behavior unverified from these sources.
