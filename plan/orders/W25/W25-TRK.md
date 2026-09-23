# Work order W25-TRK — subject tracking that actually holds the subject (benchmark IoU is 0.06)

Director: Claude Opus 5.5 (Build-1 architect, opus-fallback). Worker: you (via Codex). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra. Today is 2026-09-23.

## Authorization
Authorized and recorded active in .codex/control-packet.json (work_orders id "W25-TRK", exact_head 6f6dd4528703e31f98199af249c9d07cdd292b13). Continuity satisfied - proceed; HEAD may advance while you work (concurrent integration) — expected. Gate drift does not block you. Do NOT run `npm run resume`, cursor refresh, autopilot, npm stage scripts, real episode renders, or anything writing real episode/runtime state. No git writes (on "dubious ownership" use `git -c safe.directory="C:/Users/munya/Desktop/TQP hyper/Wassup Doc" ...` per command). No network, no installs (the contrib venv build/runtime/venv-cv already exists: OpenCV 5.0.0 with CSRT/KCF/saliency).
Concurrent lanes — do NOT edit: W24-A owns build/treatments/tracked-annotation.mjs (overlay geometry) and all render/treatment files; W23-SND2 owns audio files; W23-I owns run_generated_residuals.mjs, llm_review_media.mjs, geodata acquisition.

## Evidence
plan/orders/W23/W23-CV.benchmark.json: on a 1080p 3 s synthetic clip (moving square, occlusion t=1.1..1.7, scale change, lighting change) CSRT mean IoU 0.061 (IoU decays smoothly 1.0 -> 0 by frame 18, i.e. the output box lags/stays behind the moving subject), template fallback 0.011. The fixture render also showed tracked overlays off the subject. A smooth decay from frame 1 points to a systematic bug (heavy EMA smoothing, wrong frame stepping/fps resampling, coordinate normalization mismatch, re-initialisation each frame, or reading a different frame than the one tracked) — not just "CSRT is weak on flat colour".

## Task
1. Root-cause with instrumentation: per-frame raw tracker box vs ground truth vs smoothed output, confirm frame indexing (decode every frame at the composition fps without drift), coordinate units (pixels vs normalized, top-left vs centre), and smoothing lag. Fix the actual bug(s) in build/tools/track_subject.py / build/tools/lib/subject_tracking.mjs.
2. Make the synthetic benchmark realistic AND keep a hard case: a textured subject (noise/checker texture sprite, or a small CC0 image sprite generated in-test) moving over a textured background, plus the flat-colour case. Smoothing must be zero-lag (e.g. centred Savitzky–Golay / RTS smoothing over the precomputed track, or forward-backward EMA), since tracking is precomputed offline.
3. Robustness: detect loss (confidence/appearance-similarity drop, box jump, occlusion) -> mark keyframes lost; on re-appearance re-acquire by template/feature matching around the last known position and predicted motion; interpolate short gaps (<= 0.3 s) and fail typed (TRACK_LOST, existing > 20% rule) otherwise. Optional bidirectional pass (track forward and backward, merge by confidence) if it materially improves IoU.
4. Targets on the benchmark (write plan/orders/W25/W25-TRK.benchmark.json): textured subject mean IoU >= 0.75 over non-occluded frames with CSRT; flat-colour subject >= 0.6 (template/feature fallback allowed); occlusion correctly flagged lost then re-acquired within 5 frames of re-appearance; runtime per 1080p frame recorded (downscale internally if needed, output normalized to the source frame).
5. Tests: update/extend test_w23_cv.mjs and test_subject_tracking.mjs to assert the IoU targets (backend-aware: contrib present vs fallback-only), zero-lag smoothing, lost/re-acquire behaviour, determinism.
## Allowed writes
build/tools/track_subject.py, build/tools/lib/subject_tracking.mjs, build/tools/test_w23_cv.mjs, build/tools/test_subject_tracking.mjs, plan/orders/W25/W25-TRK.benchmark.json, new tests under build/tools/.

## Final message (<350 words)
Root cause(s), fixes, benchmark numbers before/after per case, runtime, tests + results, limitations.
