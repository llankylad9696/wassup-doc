# Depth-map and parallax boundary

`build/tools/lib/depth_map.mjs` implements a local Depth Anything V2 Small ONNX helper. It writes a 16-bit normalized relative inverse-depth PNG and a JSON suggestion bound to the source image hash, model hash, render dimensions, depth hash, optional still-focus data, and cache-retention class. `createDepthMap()` requires an existing source image and model, positive dimensions, and output paths contained inside the repository root; it reports missing inputs, invalid dimensions, out-of-root outputs, and inference failures with typed `DepthMapError` codes.

The split is explicitly suggestion-only. It does not establish factual meaning, rights, or treatment eligibility and does not authorize creating a foreground layer. `build/config/image_treatment_policy.json` requires a verified `foregroundFile` for the `parallax-2.5d` treatment. Keep source identity, rights, and review attached to the original media and any derived foreground/background assets.

The helper is exercised by `build/tools/test_w29_vis.mjs`. The execution map has no production stage that invokes `createDepthMap()` directly; do not describe this utility or its test as a complete production parallax route. Runtime dependency and model availability must be established before a caller uses it.

Current sources: `build/tools/lib/depth_map.mjs`, `build/config/image_treatment_policy.json`, and `build/tools/test_w29_vis.mjs`. The earlier W29 design text is preserved at `archive/docs/2026-09-27/PARALLAX_CONTRACT.md`.
