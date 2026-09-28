Implemented W23-CV without git writes or touching concurrent-owner files.

Files added/updated:

- `build/tools/track_subject.py` — CSRT → KCF → template fallback, deterministic backend/provenance.
- `build/tools/still_focus.py` — contrib spectral-residual saliency with numpy fallback.
- Node adapters now prefer the healthy isolated venv and record interpreter/OpenCV provenance.
- `build/tools/setup_cv_env.mjs` — idempotent setup/probe/status tool.
- `build/tools/test_w23_cv.mjs` — synthetic 1080p benchmark and fallback/determinism tests.
- `build/runtime/venv-cv/INSTALL.json`
- `plan/orders/W23/W23-CV.benchmark.json`

Environment: Python 3.14.6, OpenCV 5.0.0, NumPy 2.5.3; CSRT/KCF/saliency available. Wheel SHA-256 is recorded in `INSTALL.json`. The venv is already ignored by generated `build/runtime/venv-cv/.gitignore:2` (`*`).

Tests passed:

- `node build/tools/setup_cv_env.mjs`
- `node build/tools/test_subject_tracking.mjs`
- `node build/tools/test_still_motion.mjs`
- `node build/tools/test_w23_cv.mjs`
- Node syntax checks
- Python `py_compile`
- `git diff --check`

Benchmark: CSRT mean IoU 0.061 at 85.12 ms/frame; template fallback mean IoU 0.011 at 33.77 ms/frame. Contrib saliency and numpy fallback were both exercised deterministically. Long occlusion causes CSRT loss; this remains fail-closed.

Required patches outside my ownership:

```diff
 package.json
+ "cv:setup": "node build/tools/stage_runner.mjs cv-env-setup --next \"use isolated OpenCV contrib environment\" -- node build/tools/setup_cv_env.mjs",
+ "test:w23-cv": "node build/tools/stage_runner.mjs w23-cv-test --next \"review W23-CV benchmark evidence\" -- node build/tools/test_w23_cv.mjs"

 build/tools/lib/gate_integrity.mjs
+ "build/tools/setup_cv_env.mjs",
```

`package.json` is HARDCODED; setup tooling should be AUTO-tier.