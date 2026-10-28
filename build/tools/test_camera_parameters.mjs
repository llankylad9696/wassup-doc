#!/usr/bin/env node
import assert from "node:assert/strict";
import { loadTreatmentRegistry } from "./lib/treatment_registry.mjs";
import { cameraForProgress, validateParams } from "../treatments/object-3d.mjs";
import { createCatalogAdoptedRenderer, validateCatalogAdoptedParams } from "../treatments/catalog_adopted.mjs";

const hash = "c".repeat(64);
for (const fov of [20, 32, 60]) {
  for (const margin of [0.08, 0.1, 0.25]) {
    const camera = cameraForProgress({ variant: "turntable", progress: 0.5, radius: 2, params: { cameraFovDegrees: fov, frameMarginFraction: margin } });
    assert.ok(camera.distance > 2);
    assert.ok(Object.values(camera.position).every(Number.isFinite));
    const projectedRadius = 2 / Math.sqrt(camera.distance ** 2 - 2 ** 2) / Math.tan((fov * Math.PI / 180) / 2);
    assert.ok((1 - projectedRadius) / 2 >= margin - 1e-8, `fov=${fov} margin=${margin} stays inside the requested frame margin`);
  }
}

for (const [label, input] of [
  ["zero radius", { radius: 0 }],
  ["negative radius", { radius: -1 }],
  ["infinite radius", { radius: Infinity }],
  ["invalid progress", { progress: 1.1 }],
  ["invalid angle", { params: { startAngle: Math.PI * 3 } }],
  ["invalid elevation", { params: { elevationDegrees: 90 } }],
  ["invalid FOV", { params: { cameraFovDegrees: 61 } }],
  ["invalid frame margin", { params: { frameMarginFraction: 0.07 } }],
]) {
  assert.throws(() => cameraForProgress({ variant: "turntable", ...input }), RangeError, `${label} is rejected`);
}
assert.equal(validateParams({ variant: "turntable", cameraFovDegrees: 19.9 }).valid, false);
assert.equal(validateParams({ variant: "turntable", frameMarginFraction: 0.251 }).valid, false);
assert.equal(validateParams({ variant: "turntable", startAngle: -Math.PI * 2 }).valid, true);
assert.equal(validateParams({ variant: "turntable", startAngle: Math.PI * 2 + 0.001 }).valid, false);

const registry = loadTreatmentRegistry(process.cwd());
const ids = ["camera-rig-depth-stack", "parallax-zoom", "parallax-unzoom", "push-in", "pull-back-reveal", "rack-focus", "camera-dolly-zoom"];
const depthIds = new Set(["camera-rig-depth-stack", "parallax-zoom", "parallax-unzoom", "rack-focus", "camera-dolly-zoom"]);
for (const id of ids) {
  const treatment = registry.treatments.find(row => row.id === id);
  assert.equal(treatment.renderer.module, "build/treatments/catalog_adopted.mjs#createCatalogAdoptedRenderer");
  assert.equal(treatment.paramsSchema.properties.cameraFovDegrees.minimum, 20);
  assert.equal(treatment.paramsSchema.properties.cameraFovDegrees.maximum, 60);
  assert.equal(treatment.paramsSchema.properties.frameMarginFraction.minimum, 0.08);
  const source = { sourceId: "SYNTH-W278-CAMERA", citation: "Synthetic source image for camera fixture.", sha256: hash };
  const params = {
    source, target: { x: 0.36, y: 0.28, w: 0.28, h: 0.38 }, label: "Synthetic source still", cameraFovDegrees: 32, frameMarginFraction: 0.1,
    ...(depthIds.has(id) ? {
      depthMap: { file: "fixture/depth.png", sha256: hash, maskConfidence: 0.96 },
      foregroundFile: "fixture/foreground.png", foregroundSha256: hash,
      reconstruction: true, reconstructionLabel: "Illustrative reconstruction",
    } : {}),
    ...(id === "rack-focus" ? { focusPlanes: [{ label: "Foreground", sourceId: source.sourceId }, { label: "Background", sourceId: source.sourceId }] } : {}),
    ...(id === "camera-dolly-zoom" ? { heroMoment: true } : {}),
  };
  const input = { media: { mediaType: "image", file: "fixture/source.png", sha256: hash }, beat: { durationSec: 5, heroMoment: id === "camera-dolly-zoom" } };
  assert.equal(validateCatalogAdoptedParams(id, params, input).valid, true, `${id} accepts its bounded default camera contract`);
  assert.equal(validateCatalogAdoptedParams(id, { ...params, cameraFovDegrees: 60.1 }, input).valid, false, `${id} rejects an out-of-range FOV`);
  assert.equal(validateCatalogAdoptedParams(id, { ...params, frameMarginFraction: 0.079 }, input).valid, false, `${id} rejects an out-of-range frame margin`);
  if (depthIds.has(id)) assert.equal(validateCatalogAdoptedParams(id, { ...params, reconstruction: true, reconstructionLabel: "Not the approved label" }, input).valid, false, `${id} rejects a mismatched reconstruction disclosure`);
  const renderer = createCatalogAdoptedRenderer(treatment);
  const baseline = renderer.render({ params, media: input.media, beat: input.beat });
  const adjusted = renderer.render({ params: { ...params, cameraFovDegrees: 20, frameMarginFraction: 0.08 }, media: input.media, beat: input.beat });
  assert.notEqual(adjusted.timeline, baseline.timeline, `${id} applies the declared camera parameters to its motion`);
  if (id === "rack-focus") {
    const blurTween = baseline.timeline.match(/'--hf-color-grading-blur':([\d.]+)/);
    assert.ok(blurTween, "rack-focus animates the documented HyperFrames grading variable");
    assert.ok(Number(blurTween[1]) > 0 && Number(blurTween[1]) <= 1, "rack-focus keeps the grading blur value inside the documented zero-to-one range");
    assert.match(baseline.timeline, /\.catalog-foreground',\{'--hf-color-grading-blur':0,/);
  }
  if (id === "camera-dolly-zoom") {
    const noSubjectBounds = { ...params };
    delete noSubjectBounds.target;
    assert.equal(validateCatalogAdoptedParams(id, noSubjectBounds, input).valid, false, "dolly zoom requires a source-bound subject bbox");
    assert.equal(validateCatalogAdoptedParams(id, { ...params, target: { x: 0.1, y: 0.1, w: 0.9, h: 0.2 } }, input).valid, false, "dolly zoom rejects a subject bbox that cannot fit its safe margin");
    const photoTweens = [...baseline.timeline.matchAll(/\.catalog-photo',\{scale:([\d.]+),x:([\d.-]+),y:([\d.-]+)\},\{scale:([\d.]+),x:([\d.-]+),y:([\d.-]+)/g)];
    assert.equal(photoTweens.length, 1, "dolly zoom emits one bounded photo camera path");
    const maxScale = (1 - 2 * params.frameMarginFraction) / Math.max(params.target.w, params.target.h);
    for (const tween of photoTweens) {
      for (const index of [1, 4]) assert.ok(Number(tween[index]) <= maxScale + 1e-6, "both path endpoints stay below the subject-bbox scale limit");
      assert.ok(Number.isFinite(Number(tween[2])) && Number.isFinite(Number(tween[3])) && Number.isFinite(Number(tween[5])) && Number.isFinite(Number(tween[6])), "camera path offsets remain finite");
      for (const [scaleIndex, xIndex, yIndex] of [[1, 2, 3], [4, 5, 6]]) {
        const scale = Number(tween[scaleIndex]);
        const left = 0.5 + (params.target.x - 0.5) * scale + Number(tween[xIndex]) / 1920;
        const top = 0.5 + (params.target.y - 0.5) * scale + Number(tween[yIndex]) / 1080;
        const right = left + params.target.w * scale;
        const bottom = top + params.target.h * scale;
        assert.ok(left >= params.frameMarginFraction - 1e-6 && top >= params.frameMarginFraction - 1e-6, "both path endpoints keep the subject inside the top and left safe margins");
        assert.ok(right <= 1 - params.frameMarginFraction + 1e-6 && bottom <= 1 - params.frameMarginFraction + 1e-6, "both path endpoints keep the subject inside the bottom and right safe margins");
      }
    }
  }
}

console.log("CAMERA PARAMETERS PASS: radius, progress, angle, FOV, margins, disclosure, and catalog camera render bounds verified");
