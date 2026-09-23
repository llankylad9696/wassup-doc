# 2.5D parallax contract (W29-VIS)

This is the renderer-facing contract for the optional `lib/depth_map.mjs` output. It does not
change treatment selection or the locked media path. The reviewed still remains the factual
source; `depthFile` and `suggestionFile` are cache-class derivatives bound to its SHA-256.

## Inputs and outputs

`createDepthMap()` writes:

```json
{
  "kind": "depth-map",
  "sourceFile": "assets/.../still.jpg",
  "sourceSha256": "sha256 of reviewed original",
  "depthFile": "build/runtime/media-cache/depth/<identity>.png",
  "depthSha256": "sha256 of 16-bit PNG",
  "renderResolution": {"width": 1920, "height": 1080},
  "bitDepth": 16,
  "model": {"id": "depth-anything-v2-small", "sha256": "...", "license": "Apache-2.0"},
  "splitSuggestion": {
    "depthThreshold": 0.55,
    "closerIsHigher": true,
    "subject": {"rule": "depth >= depthThreshold", "combineWithStillFocus": true},
    "background": {"rule": "depth < depthThreshold"},
    "stillFocus": {"focus": {"x": 0.2, "y": 0.1, "w": 0.6, "h": 0.8}, "weight": 0.35}
  },
  "edgeInpainting": {"method": "content-aware-inpaint-after-mask-dilation", "marginPx": 12}
}
```

`stillFocus.focus` is normalized `[0,1]` saliency from the existing still-focus analysis. It is a
suggestion, not an authority to alter evidence. A renderer may combine the depth mask and the
saliency ROI as `subject = depthMask * (1 - focusWeight) + dilatedFocus * focusWeight`, then
threshold the result. The renderer must preserve the original still's crop/framing contract.

## Recommended camera move

Use a 2.5D camera with a conservative ±2.5% image-plane translation over the shot and a maximum
depth separation of 0.035 normalized camera units. A safe default is a slow 1.02x push plus a
left-to-right camera translation of 0.018 frame widths, easing in/out over the full still duration.
Do not use parallax on text-bearing evidence, labels, screenshots or documents.

## Occlusion and edges

Dilate the subject mask by 8–12 render pixels, inpaint newly exposed background behind the subject
before compositing, and feather the final edge by 1–2 pixels. Content-aware inpainting is preferred;
edge-clamped mirrored pixels are the deterministic fallback. Never hallucinate a factual label,
document glyph, package side or source record. If the mask is uncertain, render the still flat.

## Integration

W24-owned render/treatment files should consume a registered derivative row rather than replacing
the reviewed path. The one-line seam patch is:

```js
const mediaEnhancements = await applyConfiguredMediaEnhancements({ root, mediaRows, policy, reviewLedger, stillFocusByFile });
```

Pass its returned `mediaEnhancements.rows` into the existing render-input/materialization binding.
Each row must retain `sourceFile`, `sourceSha256`, `file`, `derivativeOf`, `provenance`,
`disclosureFlags`, and `retention`. For the review stage, call the same library before the review
preview is authored and review the derivative with `derivativeOf` bound to the original.
