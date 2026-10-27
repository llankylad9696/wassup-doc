# Render failure: proposal for your approval (2026-10-27)

Your standing rule (CLAUDE.md, HyperFrames render): on a render failure pause, classify, formulate a permanent fix, and get your
approval before applying it across the project. Render work is paused until you answer.

## What failed
The gated HyperFrames 0.8.206 update renders the current-release (0.8.200) treatment fixture as its baseline. On this machine it now
fails about half the time:

    [FrameCapture] Composition has zero duration.
    Runtime ready: false, __player: true, __hf.seek: true, GSAP timeline: true, data-duration: 121s
    failedStage: "Checking browser GPU"

Reproduced in the main checkout on an idle machine (2026-10-27): HyperFrames' own capture retry ran a fresh session and failed again;
the two captures took 49.7 s and 46.8 s.

## Classification
Not a missing dependency, not a path error, not OOM. It is a readiness timeout. HyperFrames waits at most `playerReadyTimeout` =
45,000 ms for the composition player to become ready (render-IJUKJILU.js: "Timeout in ms for the composition player to become
ready. Increase for complex compositions on slow hardware. Default: 45000 (45 s). Env: PRODUCER_PLAYER_READY_TIMEOUT_MS."). Our
treatment fixture is one 121 s composition with 56 treatment beats, embedded fonts and WebGL map/globe treatments; on the MX570A it
becomes ready in about 47-50 s, right at the limit, so it passes or fails by a second or two (auto-adopt attempts 3 and 5 passed,
4 and 6 failed). HyperFrames itself lists this exact message as a transient browser error. Checked and ruled out: sub-composition
timeline waits (the fixture has one host and it registers its timeline), leftover headless Chrome (none), concurrent load (attempt 6
and the repro ran idle).

## Proposed permanent fix (needs your yes)
Set HyperFrames' documented `PRODUCER_PLAYER_READY_TIMEOUT_MS` in the one render wrapper (build/tools/lib/hyperframes_render_wrapper.mjs),
so every engine render (fixtures, qualification, P11 chapters) gets the same budget:
- value: 180,000 ms (3.6x the measured ~50 s, so slower chapters with heavier media still fit); a stalled render is still caught by
  HyperFrames' separate capture-progress watchdog (0.8.204 #6413) and our render timeouts.
- recorded in build/config with its basis (measured readiness, this machine), covered by a test, and every render records its actual
  readiness time so the value is reviewed with data, not guessed.
Why it matters beyond the update: P11 renders whole chapters (2-3 min, real media) through the same wrapper, so the draft P04->P13 run
would likely hit the same 45 s limit.

Alternative if you prefer: split the treatment fixture into smaller compositions (more work, changes treatment qualification
identity; does not protect P11 chapters).

## What I reverted
At first I added a one-time automatic retry for this error (commit a86c3c33c). That is a blind retry your rule forbids, and HyperFrames
already retries internally, so I reverted it (309579b44).
