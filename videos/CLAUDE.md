# videos/ — render output

Episode-scoped and disposable. Everything under `videos/<EP>/` except `<EP>_FINAL.mp4` is rebuilt by the
pipeline; `chapters/` is gitignored (it contains symlinks and ~600 MB of renders).

## Rendering

- **Every render invocation must pass `--gpu`.** This machine splits work: NVIDIA MX570A rasterizes the
  browser/WebGL, Intel Iris Xe encodes via Quick Sync. Wrappers must pass it through — don't call the bare
  CLI and lose it.
- Render through `npm run render:ch` / `run:episode`, never `npx hyperframes render` directly. Direct
  render and concat are refused by `requireHandoffOrDeclare`, deliberately.

## On a render failure — no blind retries

Stop, read the log, and classify before doing anything:
- missing dependency (headless Chrome shared libs),
- path error,
- OOM.

Then propose a permanent fix, get approval, and retry. Re-running the same command hoping for a different
result is the failure mode this rule exists to prevent.

## Chapter renders are evidence

`render_provenance.json` binds each `render.mp4` to its input fingerprint and output sha256, and
`chapterFingerprint` hashes every referenced asset — so changing any asset correctly forces a re-render.
Never hand-edit a render, a provenance file, or a fingerprint. If a frame is wrong, fix the source and
re-render.

Do not treat a pre-existing `<EP>_FINAL.mp4` as completion evidence. Only a fresh wrapper-produced final
with a matching hash counts.
