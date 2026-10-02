# Work order W205-RENDER-PAY-ONCE: pay HyperFrames startup once per episode render, not once per chapter

Worker: gpt-6-luna. Work ONLY in `.worktrees/W205` (fresh at current HEAD). ORDER = W205. No provider calls. Never write the live channel.

## User (2026-10-01, verbatim)
"as for headless chrome render issue from last time lets pay the price once for now"
Earlier, the user said footage stays in HyperFrames (no ffmpeg compositing shortcut) and to pay the browser startup cost once.

## Facts
- `build/tools/render_chapter.mjs <chaptersDir> --all` loops over chapters. Each chapter spawns its own `hyperframes render` through `lib/hyperframes_render_wrapper.mjs` and `lib/hyperframes_binaries.mjs`, so every chapter pays the full browser and producer startup.
- Unchanged chapters are already skipped via `lib/render_fingerprint.mjs` `chapterFingerprint`.
- W198 measured two 2-second fixture renders at about 147 s total. Running two renders concurrently hung, so concurrency stays at 1.
- Machine: i5-1334U, 16 GB RAM, MX570A (2 GB) for browser rasterisation, Iris Xe QSV for encoding. `--gpu` is mandatory on every render.

## Task
1. **Measure the split.** On the fixture chapter (`render_treatment_fixture.mjs` or similar), measure how much of one render is startup (browser launch, producer init, bundling) and how much is per frame.
2. **Implement a single session.** Render every chapter of an `--all` run in one render session that reuses one browser/producer, through the installed HyperFrames programmatic API or CLI. Inspect the pinned hyperframes package in node_modules for a multi-composition, batch or server mode, or a producer API that accepts a reusable browser. Keep:
   - identical per-chapter outputs, quality settings and `--gpu` encoding;
   - the fingerprint skip;
   - per-chapter verification;
   - the network isolation wrapper;
   - the existing failure behaviour: stop and classify on the first render error, with no blind retries.
3. **Fallback if reuse is impossible.** If the pinned HyperFrames cannot reuse a browser across compositions, report exactly why. As the fallback, concatenate the chapters into one composition render and split the output at the exact chapter boundaries, frame-accurate and lossless (stream copy at keyframes forced at the boundaries). Implement it only if quality is provably identical.
4. **Before/after.** Report fixture timings before and after for a 3-chapter fixture.

## Rules
- Focused tests: the render bridge, hyperframes binaries and render input tests, plus `node --check`.
- `--gpu` stays on every render; a static test must keep enforcing it.
- No commits.
- End with exactly `W205-READY-TO-SHIP: yes` or `W205-READY-TO-SHIP: no`.
