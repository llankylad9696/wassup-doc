# HyperFrames CLI command and option inventory

Inspection date: 2026-10-25. Pinned CLI was executed from `node_modules/hyperframes` (0.8.67). Latest CLI was fetched from the npm registry in this worktree from the `latest` dist-tag (0.8.198), then the temporary package was removed. This command inventory is generated from each executableâ€™s `--help`; command flags below are the exposed long-option names. Run that versionâ€™s help for accepted values, aliases and semantics.

## Version delta

Root commands present only in 0.8.67: none.
Root commands present only in 0.8.198: `open`, `catch-up`, `audio`, `history`, `clean`, `models`.
Added latest commands are project `open`, `catch-up`, `audio`, `history`, tooling `clean`, and AI `models`; no root command was removed from the pinned command set.

## Commands and flags

### `add`

- 0.8.67: Install a block or component from the registry; USAGE hyperframes add [OPTIONS] <NAME>; flags: --clipboard, --dir, --force, --json, --no-clipboard, --vars
- 0.8.198: Install a block or component from the registry; USAGE hyperframes add [OPTIONS] <NAME>; flags: --clipboard, --dir, --force, --json, --no-clipboard, --vars

### `audio` â€” latest only

- 0.8.198: Measure where sounds land: onsets, hits, loudness, silence, in film time; USAGE hyperframes audio [OPTIONS] [FILES]; flags: --at, --band, --dir, --element, --full, --hop-ms, --json, --only, --onset-method, --onset-ratio, --place-at, --provider, --quality, --range, --read, --silence-db, --skip-file-seconds, --tail-db, --threshold, --transcript

### `auth`

- 0.8.67: Sign in to HeyGen and manage credentials; USAGE hyperframes auth login|status|logout|refresh; flags: --api-key, --help
- 0.8.198: Sign in to HeyGen and manage credentials; USAGE hyperframes auth login|status|logout|refresh; flags: --api-key, --help

### `beats`

- 0.8.67: Detect beats in the music track and write beats/<audio>.json; USAGE hyperframes beats [OPTIONS] [DIR]; flags: --json
- 0.8.198: Detect beats in the music track and write beats/<audio>.json; USAGE hyperframes beats [OPTIONS] [DIR]; flags: --json

### `benchmark`

- 0.8.67: Render with preset fps/quality/worker configs and compare speed and file size; USAGE hyperframes benchmark [OPTIONS] [DIR]; flags: --json, --runs
- 0.8.198: Render with preset fps/quality/worker configs and compare speed and file size; USAGE hyperframes benchmark [OPTIONS] [DIR]; flags: --json, --runs

### `browser`

- 0.8.67: Manage the Chrome browser used for rendering; USAGE hyperframes browser [OPTIONS] [SUBCOMMAND]; flags: --force
- 0.8.198: Manage the Chrome browser used for rendering; USAGE hyperframes browser [OPTIONS] [SUBCOMMAND]; flags: --force

### `capture`

- 0.8.67: Capture a website for video production; USAGE hyperframes capture [OPTIONS] [URL]; flags: --capture-budget, --index, --json, --list, --max-screenshots, --output, --skip-assets, --skip-vision, --timeout, --video, --video-url
- 0.8.198: Capture a website for video production; USAGE hyperframes capture [OPTIONS] [URL]; flags: --capture-budget, --index, --json, --list, --max-screenshots, --output, --skip-assets, --skip-vision, --timeout, --video, --video-url

### `catalog`

- 0.8.67: Browse and install blocks and components; USAGE hyperframes catalog [OPTIONS] ; flags: --human-friendly, --json, --on-device, --query, --tag, --type, --yes
- 0.8.198: Browse and install blocks and components; USAGE hyperframes catalog [OPTIONS] [WORDS]; flags: --human-friendly, --json, --on-device, --query, --tag, --type, --yes

### `catch-up` â€” latest only

- 0.8.198: See what was done in the desktop app since you last looked; USAGE hyperframes catch-up [OPTIONS] [DIR]; flags: --json

### `check`

- 0.8.67: Run lint, runtime validation, and layout inspection as one gate; USAGE hyperframes check [OPTIONS] [DIR]; flags: --at, --at-transitions, --browser-gpu, --caption-zone, --collapse-static, --contrast, --frame-check, --json, --layout, --max-issues, --max-transition-samples, --no-browser-gpu, --no-collapse-static, --no-contrast, --proxy, --samples, --snapshots, --strict, --timeout, --tolerance
- 0.8.198: Run lint, runtime validation, and layout inspection as one gate; USAGE hyperframes check [OPTIONS] [DIR]; flags: --at, --at-transitions, --browser-gpu, --caption-zone, --collapse-static, --components, --contrast, --frame-check, --json, --layout, --max-issues, --max-transition-samples, --no-browser-gpu, --no-collapse-static, --no-contrast, --prepare-media, --proxy, --range, --samples, --snapshots, --strict, --timeout, --tolerance

### `clean` â€” latest only

- 0.8.198: Find and remove what HyperFrames left on disk; USAGE hyperframes clean [OPTIONS] [DIR]; flags: --dry-run, --json, --snapshots

### `cloud`

- 0.8.67: Render compositions on HeyGen's cloud (no local Chrome/ffmpeg); USAGE hyperframes cloud render|list|get|delete; flags: --help
- 0.8.198: Render compositions on HeyGen's cloud (no local Chrome/ffmpeg); USAGE hyperframes cloud render|list|get|delete; flags: --help

### `cloudrun`

- 0.8.67: Deploy and drive distributed renders on Google Cloud Run; USAGE hyperframes cloudrun [OPTIONS] [SUBCOMMAND] [TARGET] [EXTRA]; flags: --batch, --chunk-size, --codec, --cpu, --dry-run, --format, --fps, --height, --image, --json, --max-concurrent, --max-instances, --max-parallel-chunks, --memory, --output-key, --output-resolution, --project, --quality, --region, --render-id, --repo, --site-id, --strict-variables, --target-chunk-frames, --timeout, --variables, --variables-file, --wait, --wait-interval-ms, --width
- 0.8.198: Deploy and drive distributed renders on Google Cloud Run; USAGE hyperframes cloudrun [OPTIONS] [SUBCOMMAND] [TARGET] [EXTRA]; flags: --batch, --chunk-size, --codec, --cpu, --dry-run, --format, --fps, --height, --image, --json, --max-concurrent, --max-instances, --max-parallel-chunks, --memory, --output-key, --output-resolution, --project, --quality, --region, --render-id, --repo, --site-id, --strict-variables, --target-chunk-frames, --timeout, --variables, --variables-file, --wait, --wait-interval-ms, --width

### `compare`

- 0.8.67: Render composition variants into one labeled comparison sheet; USAGE hyperframes compare [OPTIONS] [PATH]; flags: --at, --cols, --json, --labels, --out, --timeout
- 0.8.198: Render composition variants into one labeled comparison sheet; USAGE hyperframes compare [OPTIONS] [PATH]; flags: --at, --cols, --json, --labels, --out, --timeout

### `compositions`

- 0.8.67: List all compositions in a project; USAGE hyperframes compositions [OPTIONS] [DIR]; flags: --json
- 0.8.198: List all compositions in a project; USAGE hyperframes compositions [OPTIONS] [DIR]; flags: --json

### `docs`

- 0.8.67: View inline documentation in the terminal; USAGE hyperframes docs [OPTIONS] [TOPIC]; flags: (no options listed)
- 0.8.198: View inline documentation in the terminal; USAGE hyperframes docs [OPTIONS] [TOPIC]; flags: (no options listed)

### `doctor`

- 0.8.67: Check system dependencies and environment; USAGE hyperframes doctor [OPTIONS] ; flags: --json
- 0.8.198: Check system dependencies and environment; USAGE hyperframes doctor [OPTIONS] ; flags: --json

### `feedback`

- 0.8.67: Submit anonymous feedback about your experience; USAGE hyperframes feedback [OPTIONS] ; flags: --comment, --dir, --file-issue, --rating, --search-miss, --tier, --wanted, --yes
- 0.8.198: Submit anonymous feedback about your experience; USAGE hyperframes feedback [OPTIONS] ; flags: --comment, --dir, --file-issue, --rating, --search-miss, --source, --tier, --wanted, --yes

### `grade-compare`

- 0.8.67: Render candidate color grades onto a reference frame as one labeled comparison PNG; USAGE hyperframes grade-compare [OPTIONS] --for=<for>; flags: --baseline, --for, --grades, --json, --luts, --no-baseline, --out, --project, --timeout
- 0.8.198: Render candidate color grades onto a reference frame as one labeled comparison PNG; USAGE hyperframes grade-compare [OPTIONS] --for=<for>; flags: --baseline, --for, --grades, --json, --luts, --no-baseline, --out, --project, --timeout

### `history` â€” latest only

- 0.8.198: List, undo and restore the project's recorded changes; USAGE hyperframes history [OPTIONS] show|undo|restore|peek|pin|begin|end; flags: --dir, --help, --json, --limit, --since, --who

### `info`

- 0.8.67: Print project metadata; USAGE hyperframes info [OPTIONS] [DIR]; flags: --json
- 0.8.198: Print project metadata; USAGE hyperframes info [OPTIONS] [DIR]; flags: --json

### `init`

- 0.8.67: Scaffold a new composition project; USAGE hyperframes init [OPTIONS] [NAME]; flags: --agent, --audio, --example, --language, --model, --non-interactive, --resolution, --skill, --skip-skills, --skip-transcribe, --tailwind, --template, --video, --video-legacy
- 0.8.198: Scaffold a new composition project; USAGE hyperframes init [OPTIONS] [NAME]; flags: --agent, --audio, --example, --keep-original, --language, --model, --non-interactive, --resolution, --skill, --skip-skills, --skip-transcribe, --tailwind, --template, --video, --video-legacy

### `inspect`

- 0.8.67: Inspect rendered visual layout across the timeline; USAGE hyperframes inspect [OPTIONS] [DIR]; flags: --at, --at-transitions, --collapse-static, --json, --max-issues, --max-transition-samples, --no-collapse-static, --samples, --strict, --timeout, --tolerance
- 0.8.198: Inspect rendered visual layout across the timeline; USAGE hyperframes inspect [OPTIONS] [DIR]; flags: --at, --at-transitions, --collapse-static, --json, --max-issues, --max-transition-samples, --no-collapse-static, --samples, --strict, --timeout, --tolerance

### `keyframes`

- 0.8.67: Inspect keyframes and render onion-shot diagnostics; USAGE hyperframes keyframes [OPTIONS] [TARGET]; flags: --angle, --fit, --from, --ghost, --json, --layout, --no-fit, --runtime, --samples, --selector, --shot, --to
- 0.8.198: Inspect keyframes and render onion-shot diagnostics; USAGE hyperframes keyframes [OPTIONS] [TARGET]; flags: --angle, --fit, --from, --ghost, --json, --layout, --no-fit, --runtime, --samples, --selector, --shot, --to

### `lambda`

- 0.8.67: Deploy and drive distributed renders on AWS Lambda; USAGE hyperframes lambda [OPTIONS] [SUBCOMMAND] [TARGET] [EXTRA]; flags: --batch, --chrome-source, --chunk-size, --codec, --concurrency, --dry-run, --execution-name, --format, --fps, --height, --json, --max-concurrent, --max-parallel-chunks, --memory, --output-key, --output-resolution, --profile, --quality, --region, --site-id, --skip-build, --stack-name, --strict-variables, --target-chunk-frames, --variables, --variables-file, --wait, --wait-interval-ms, --width
- 0.8.198: Deploy and drive distributed renders on AWS Lambda; USAGE hyperframes lambda [OPTIONS] [SUBCOMMAND] [TARGET] [EXTRA]; flags: --batch, --chrome-source, --chunk-size, --codec, --concurrency, --dry-run, --execution-name, --format, --fps, --height, --json, --max-concurrent, --max-parallel-chunks, --memory, --output-key, --output-resolution, --profile, --quality, --region, --site-id, --skip-build, --stack-name, --strict-variables, --target-chunk-frames, --variables, --variables-file, --video-arch, --wait, --wait-interval-ms, --width

### `lint`

- 0.8.67: Validate a composition for common mistakes; USAGE hyperframes lint [OPTIONS] [DIR]; flags: --json, --verbose
- 0.8.198: Validate a composition for common mistakes; USAGE hyperframes lint [OPTIONS] [DIR]; flags: --json, --verbose

### `media-treatment`

- 0.8.67: Discover, apply, or clear deterministic media treatments on one media element; USAGE hyperframes media-treatment [OPTIONS] ; flags: --all, --analyze, --apply, --capabilities, --capability, --clear, --dry-run, --file, --grading, --json, --project, --selector, --selector-index
- 0.8.198: Discover, apply, or clear deterministic media treatments on media elements; USAGE hyperframes media-treatment [OPTIONS] ; flags: --all, --analyze, --apply, --capabilities, --capability, --clear, --dry-run, --file, --grading, --json, --project, --selector, --selector-index

### `models` â€” latest only

- 0.8.198: List or download on-device models (models list, models install parakeet); USAGE hyperframes models [OPTIONS] <ACTION> [NAME]; flags: --json

### `normalize-audio`

- 0.8.67: Match one authored audio clip's loudness to another using integrated LUFS; USAGE hyperframes normalize-audio [OPTIONS] [DIR] --reference=<reference> --target=<target>; flags: --json, --reference, --target, --tolerance, --write
- 0.8.198: Match one authored audio clip's loudness to another using integrated LUFS; USAGE hyperframes normalize-audio [OPTIONS] [DIR] --target=<target>; flags: --json, --lufs, --reference, --target, --tolerance, --write

### `open` â€” latest only

- 0.8.198: Open a project in the HyperFrames desktop app; USAGE hyperframes open [OPTIONS] [DIR]; flags: --json

### `present`

- 0.8.67: Open a slideshow deck in presenter mode (with audience sync); USAGE hyperframes present [OPTIONS] [DIR]; flags: --browser-path, --no-open, --open, --port, --remote-debugging-port, --user-data-dir
- 0.8.198: Open a slideshow deck in presenter mode (with audience sync); USAGE hyperframes present [OPTIONS] [DIR]; flags: --browser-path, --no-open, --open, --port, --remote-debugging-port, --user-data-dir

### `preview`

- 0.8.67: Start the studio for previewing compositions; USAGE hyperframes preview [OPTIONS] [DIR]; flags: --background, --browser-gpu, --browser-no-gpu, --browser-path, --context, --context-detail, --context-fields, --disable-gpu, --force-new, --foreground, --json, --kill-all, --lint-verbose, --list, --no-browser-gpu, --no-open, --no-proxy, --open, --port, --proxy, --remote-debugging-port, --selection, --status, --stop, --user-data-dir
- 0.8.198: Start the studio for previewing compositions; USAGE hyperframes preview [OPTIONS] [DIR]; flags: --background, --browser-gpu, --browser-no-gpu, --browser-path, --context, --context-detail, --context-fields, --disable-gpu, --force-new, --foreground, --json, --kill-all, --lint-verbose, --list, --no-browser-gpu, --no-open, --no-proxy, --open, --port, --proxy, --remote-debugging-port, --selection, --status, --stop, --user-data-dir

### `publish`

- 0.8.67: Upload a project to a stable URL (private by default); USAGE hyperframes publish [OPTIONS] [DIR]; flags: --lint-verbose, --no-proxy, --proxy, --public, --space, --update, --yes
- 0.8.198: Upload a project to a stable URL (private by default); USAGE hyperframes publish [OPTIONS] [DIR]; flags: --lint-verbose, --no-proxy, --proxy, --public, --space, --update, --yes

### `remove-background`

- 0.8.67: Remove background from a video or image to produce transparent media; USAGE hyperframes remove-background [OPTIONS] [INPUT]; flags: --background-output, --device, --info, --json, --output, --quality
- 0.8.198: Remove background from a video or image to produce transparent media; USAGE hyperframes remove-background [OPTIONS] [INPUT]; flags: --background-output, --device, --info, --json, --output, --quality

### `render`

- 0.8.67: Render a composition to MP4 or WebM; USAGE hyperframes render [OPTIONS] [DIR]; flags: --batch, --batch-concurrency, --batch-fail-fast, --best-effort, --browser-gpu, --browser-timeout, --composition, --crf, --debug, --docker, --experimental-fast-capture, --format, --fps, --frames-cache-dir, --gif-loop, --gpu, --hdr, --hls-segment-seconds, --json, --keep-segments, --lint-verbose, --low-memory-mode, --max-concurrent-renders, --no-best-effort, --no-browser-gpu, --no-low-memory-mode, --no-page-side-compositing, --output, --page-side-compositing, --player-ready-timeout, --protocol-timeout, --quality, --quiet, --resolution, --resume, --sdr, --skill, --strict, --strict-all, --strict-variables, --variables, --variables-file, --video-bitrate, --video-frame-format, --vp9-cpu-used, --workers
- 0.8.198: Render a composition to MP4 or WebM; USAGE hyperframes render [OPTIONS] [DIR]; flags: --batch, --batch-concurrency, --batch-fail-fast, --best-effort, --browser-gpu, --browser-timeout, --composition, --crf, --debug, --docker, --experimental-fast-capture, --format, --fps, --frames-cache-dir, --gif-loop, --gpu, --hdr, --hls-segment-seconds, --json, --keep-segments, --lint-verbose, --low-memory-mode, --max-concurrent-renders, --no-best-effort, --no-browser-gpu, --no-low-memory-mode, --no-page-side-compositing, --output, --page-motion-blur, --page-side-compositing, --player-ready-timeout, --protocol-timeout, --quality, --quiet, --resolution, --resume, --sdr, --skill, --strict, --strict-all, --strict-variables, --variables, --variables-file, --video-bitrate, --video-frame-format, --vp9-cpu-used, --workers

### `skills`

- 0.8.67: Install HyperFrames and GSAP skills for AI coding tools; USAGE hyperframes skills check|update; flags: --help
- 0.8.198: Install HyperFrames and GSAP skills for AI coding tools; USAGE hyperframes skills check|update; flags: --help

### `snapshot`

- 0.8.67: Capture key frames as PNG screenshots for visual verification; USAGE hyperframes snapshot [OPTIONS] [DIR]; flags: --against, --angle, --at, --browser-gpu, --describe, --end, --frames, --no-browser-gpu, --no-end, --output, --proxy, --timeout, --zoom, --zoom-scale
- 0.8.198: Capture key frames as PNG screenshots for visual verification; USAGE hyperframes snapshot [OPTIONS] [DIR]; flags: --against, --angle, --at, --browser-gpu, --composition, --describe, --end, --frames, --json, --keep, --no-browser-gpu, --no-end, --output, --proxy, --range, --review, --timeout, --zoom, --zoom-scale

### `telemetry`

- 0.8.67: Manage anonymous usage telemetry; USAGE hyperframes telemetry [OPTIONS] [SUBCOMMAND]; flags: (no options listed)
- 0.8.198: Manage anonymous usage telemetry; USAGE hyperframes telemetry [OPTIONS] [SUBCOMMAND]; flags: (no options listed)

### `timeline`

- 0.8.67: Print the project's tracks and clips; USAGE hyperframes timeline [OPTIONS] [DIR] move|trim|split|delete|set|duplicate|ids|apply|undo; flags: --help, --json
- 0.8.198: Print the project's tracks and clips; USAGE hyperframes timeline [OPTIONS] [DIR] move|trim|split|delete|set|duplicate|ids|apply|undo; flags: --at, --boundary, --component, --generation, --help, --json, --offset, --range

### `transcribe`

- 0.8.67: Transcribe audio/video to word-level timestamps, or import an existing transcript; USAGE hyperframes transcribe [OPTIONS] <INPUT>; flags: --dir, --engine, --json, --language, --model, --optional, --output, --preserve-cues, --timeout, --to
- 0.8.198: Transcribe audio/video to word-level timestamps, or import an existing transcript; USAGE hyperframes transcribe [OPTIONS] <INPUT>; flags: --dir, --engine, --json, --language, --model, --no-runtime-install, --optional, --output, --preserve-cues, --runtime-install, --timeout, --to

### `tts`

- 0.8.67: Generate speech audio from text using a local AI model (Kokoro-82M); USAGE hyperframes tts [OPTIONS] [INPUT]; flags: --json, --lang, --list, --output, --speed, --text-file, --voice
- 0.8.198: Generate speech audio from text using a local AI model (Kokoro-82M); USAGE hyperframes tts [OPTIONS] [INPUT]; flags: --json, --lang, --list, --output, --speed, --text-file, --voice

### `upgrade`

- 0.8.67: Check for updates and show upgrade instructions; USAGE hyperframes upgrade [OPTIONS] ; flags: --check, --json, --project, --yes
- 0.8.198: Check for updates and show upgrade instructions; USAGE hyperframes upgrade [OPTIONS] ; flags: --check, --json, --project, --yes

### `validate`

- 0.8.67: Runtime-validate a composition in headless Chrome (JS errors, missing assets, contrast); USAGE hyperframes validate [OPTIONS] [DIR]; flags: --contrast, --json, --no-contrast, --timeout
- 0.8.198: Runtime-validate a composition in headless Chrome (JS errors, missing assets, contrast); USAGE hyperframes validate [OPTIONS] [DIR]; flags: --contrast, --json, --no-contrast, --timeout

## Help invocation coverage

Commands with incomplete help output (often nested commands or startup dependency errors):
- Pinned: none
- Latest: none

