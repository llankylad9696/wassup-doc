Implemented W29-VIS without editing `package.json`, lockfiles, W24-owned files, or Git state.

Installed and recorded in [INSTALL.json](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/build/runtime/tools/INSTALL.json):

- Real-ESRGAN ncnn-vulkan `0.2.5.0-20220424`, BSD-3-Clause. Binary SHA-256: `07e49f...7b1a0c`; x4plus model SHA-256: `713ee7...cdbcddf`.
- Depth Anything V2 Small ONNX, Apache-2.0, SHA-256: `afb6a5...a1df10c`.
- `onnxruntime==1.30.0` in existing `build/runtime/venv-cv`, MIT, wheel SHA-256: `3bdd17...ae05be4`.

Implemented:

- AI upscaling and provenance in [media_enhance.mjs](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/build/tools/lib/media_enhance.mjs); geometry evaluates derivatives and preserves original identity.
- Film restoration in [film_restore.mjs](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/lib/film_restore.mjs), keep-only-if-better metrics.
- Depth maps in [depth_map.mjs](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/lib/depth_map.mjs).
- Deterministic 33³ LUTs and FFmpeg grading in [look_grade.mjs](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/lib/look_grade.mjs).
- Contract: [PARALLAX_CONTRACT.md](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/docs/PARALLAX_CONTRACT.md).

W24 integration patch:

```js
const mediaEnhancements = await applyConfiguredMediaEnhancements({ root, mediaRows, policy, reviewLedger, stillFocusByFile });
```

Tests pass: W29 suite, media-toolchain, disk-budget, render-bridge, local-vision, W23 CV, syntax and diff checks. Real measurements: upscale `20,794ms`; depth `1,319ms` at 128×72 16-bit; restoration `219ms`, correctly rejected as not better.

Architecture regressions remain blocked by pre-existing `commons-agency: executable adapter has no registry entry`. The requested official Depth Anything repo contains `.pth`, not ONNX; the manifest explicitly records the ONNX-community export limitation.