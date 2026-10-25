# Pinned HyperFrames CLI inventory

- Version: 0.8.67 (local pinned package)
- Inspected: 2026-10-25
- Source: `node_modules/hyperframes/bin/hyperframes.mjs --help`

## Commands

- `init` — Scaffold a new composition project
- `add` — Install a block or component from the registry
- `capture` — Capture a website for video production
- `catalog` — Browse and install blocks and components
- `preview` — Start the studio for previewing compositions
- `present` — Open a slideshow deck in presenter mode (with audience sync)
- `publish` — Upload a project to a stable URL (private by default)
- `render` — Render a composition to MP4 or WebM
- `lint` — Validate a composition for common mistakes
- `check` — Run lint, runtime validation, and layout inspection as one gate
- `validate` — Runtime-validate a composition in headless Chrome (JS errors, missing assets, contrast)
- `beats` — Detect beats in the music track and write beats/<audio>.json
- `inspect` — Inspect rendered visual layout across the timeline
- `keyframes` — Inspect keyframes and render onion-shot diagnostics
- `snapshot` — Capture key frames as PNG screenshots for visual verification
- `media-treatment` — Discover, apply, or clear deterministic media treatments on one media element
- `normalize-audio` — Match one authored audio clip's loudness to another using integrated LUFS
- `grade-compare` — Render candidate color grades onto a reference frame as one labeled comparison PNG
- `compare` — Render composition variants into one labeled comparison sheet
- `info` — Print project metadata
- `compositions` — List all compositions in a project
- `timeline` — Print the project's tracks and clips
- `docs` — View inline documentation in the terminal
- `benchmark` — Render with preset fps/quality/worker configs and compare speed and file size
- `browser` — Manage the Chrome browser used for rendering
- `doctor` — Check system dependencies and environment
- `upgrade` — Check for updates and show upgrade instructions
- `cloud` — Render compositions on HeyGen's cloud (no local Chrome/ffmpeg)
- `lambda` — Deploy and drive distributed renders on AWS Lambda
- `cloudrun` — Deploy and drive distributed renders on Google Cloud Run
- `skills` — Install HyperFrames and GSAP skills for AI coding tools
- `transcribe` — Transcribe audio/video to word-level timestamps, or import an existing transcript
- `tts` — Generate speech audio from text using a local AI model (Kokoro-82M)
- `remove-background` — Remove background from a video or image to produce transparent media
- `auth` — Sign in to HeyGen and manage credentials
- `feedback` — Submit anonymous feedback about your experience
- `telemetry` — Manage anonymous usage telemetry

For per-command flags, the pinned executable accepts `hyperframes <command> --help`; exact installed-version options are authoritative. The current official CLI reference is [packages/cli](https://hyperframes.heygen.com/packages/cli). npm dist-tag latest was 0.8.198 on 2026-10-25. Current docs describe the latest train; command and flag differences across 0.8.67 and 0.8.198 need the per-command help comparison before upgrades.
