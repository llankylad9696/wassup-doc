Completed W25-TRK.

Root causes fixed:
- Causal EMA introduced tracking lag.
- Output decoding advanced incorrectly across source/composition FPS.
- No raw-box diagnostics or scale-collapse loss detection.
- Legacy W23 fixture decoded all-black under `yuv420p`.
- No robust re-acquisition path.

Fixes include full source-frame decoding, source-pixel diagnostics with normalized output, 640px internal downscale, centred Savitzky–Golay smoothing, appearance/jump/scale loss detection, multiscale template/color re-acquisition, short-gap interpolation, and versioned cache invalidation.

Benchmark results:

- Before: CSRT 0.061 IoU; template fallback 0.011.
- After textured CSRT: 0.785 IoU.
- After flat-color: 0.870 IoU.
- Smoothed IoU: 0.785 vs raw 0.781; mean smoothing displacement 8.79 px.
- Occlusion: 6 frames correctly marked lost; re-acquired within 5 frames.
- Runtime: 96.913 ms per 1080p frame; 90/90 source frames decoded.

Tests passed:

- `test_subject_tracking.mjs`
- `test_w23_cv.mjs`
- Python and Node syntax checks
- `git diff --check`

Artifacts:

- [track_subject.py](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/build/tools/track_subject.py)
- [subject_tracking.mjs](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/build/tools/lib/subject_tracking.mjs)
- [W25-TRK.benchmark.json](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/plan/orders/W25/W25-TRK.benchmark.json)

Limitations: CPU-only CSRT remains vulnerable to severe long occlusions, tiny subjects, and extreme motion; losses exceeding the existing 20% rule still fail typed `TRACK_LOST`. No git commit was created per work-order constraints.