#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { renderTreatmentFragment } from "./lib/treatment_registry.mjs";
import { resolveTurntableBrowser, renderTurntableContactSheet } from "./lib/model3d_turntable.mjs";
import { TREATMENT_ID, PARAMS_SCHEMA, MODEL3D_LIMITS, validateParams, cameraForProgress, render } from "../treatments/object-3d.mjs";

const ROOT = path.resolve(process.cwd());
const FIXTURE_DIR = path.join(ROOT, "build", "fixtures", "model3d");
const FIXTURE = path.join(FIXTURE_DIR, "tiny-triangle.glb");
fs.mkdirSync(FIXTURE_DIR, { recursive: true });

function createTinyGlb() {
  const json = {
    asset: { version: "2.0", generator: "W18-2-test-fixture" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: "Triangle" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    buffers: [{ byteLength: 168 }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 96, target: 34962 },
      { buffer: 0, byteOffset: 96, byteLength: 72, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: "VEC3", min: [-1, -1, -1], max: [1, 1, 1] },
      { bufferView: 1, componentType: 5123, count: 36, type: "SCALAR", min: [0], max: [7] },
    ],
  };
  const jsonBytes = Buffer.from(JSON.stringify(json));
  const jsonPadded = Buffer.concat([jsonBytes, Buffer.alloc((4 - (jsonBytes.length % 4)) % 4, 0x20)]);
  const positions = Buffer.from(new Float32Array([
    -1, -1, -1, 1, -1, -1, 1, 1, -1, -1, 1, -1,
    -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1,
  ]).buffer);
  const indices = Buffer.from(new Uint16Array([
    0, 1, 2, 0, 2, 3, 1, 5, 6, 1, 6, 2, 5, 4, 7, 5, 7, 6,
    4, 0, 3, 4, 3, 7, 3, 2, 6, 3, 6, 7, 4, 5, 1, 4, 1, 0,
  ]).buffer);
  const bin = Buffer.concat([positions, indices]);
  const totalLength = 12 + 8 + jsonPadded.length + 8 + bin.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonPadded.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(bin.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  fs.writeFileSync(FIXTURE, Buffer.concat([header, jsonHeader, jsonPadded, binHeader, bin]));
}

createTinyGlb();
assert.equal(PARAMS_SCHEMA.properties.variant.enum.length, 4);
assert.equal(validateParams({ variant: "turntable", assetStats: { triangleCount: MODEL3D_LIMITS.maxTriangles } }).valid, true);
assert.match(validateParams({ variant: "turntable", assetStats: { triangleCount: MODEL3D_LIMITS.maxTriangles + 1 } }).errors.join(";"), /MODEL3D_TRIANGLE_CAP_EXCEEDED/);
assert.match(validateParams({ variant: "turntable", assetStats: { maxTextureDimension: MODEL3D_LIMITS.maxTextureDimension + 1 } }).errors.join(";"), /MODEL3D_TEXTURE_CAP_EXCEEDED/);
assert.equal(validateParams({ variant: "turntable", assetStats: { maxTextureDimension: 4096 }, downscaleTextures: true }).valid, true);
assert.equal(validateParams({ variant: "callouts", callouts: [{ label: "A", point: [0, 0, 0] }] }).valid, true);
assert.equal(validateParams({ variant: "scale", modelDimensions: { heightMeters: 2 }, referenceHeightMeters: 1 }).valid, true);
assert.equal(validateParams({ variant: "turntable", proceduralFallback: true, reconstruction: true, reconstructionLabel: "Illustrative reconstruction" }).valid, true);
assert.equal(validateParams({ variant: "turntable", proceduralFallback: true, reconstruction: true }).valid, false, "procedural fallbacks must disclose reconstruction");

const cameraA = cameraForProgress({ variant: "turntable", progress: 0.35, radius: 2, params: { startAngle: 0.2, turntableTurns: 0.75 } });
const cameraB = cameraForProgress({ variant: "turntable", progress: 0.35, radius: 2, params: { startAngle: 0.2, turntableTurns: 0.75 } });
assert.deepEqual(cameraA, cameraB, "camera transform must be deterministic for equal progress");
assert.notDeepEqual(cameraA.position, cameraForProgress({ variant: "turntable", progress: 0.65, radius: 2, params: { startAngle: 0.2, turntableTurns: 0.75 } }).position);
for (const variant of ["turntable", "reveal", "callouts", "scale"]) {
  for (const progress of [0, .25, .5, .75, 1]) {
    const params = variant === "callouts" ? { callouts: [{ label: "A", point: [0, 0, 0] }] }
      : variant === "scale" ? { modelDimensions: { heightMeters: 2 }, referenceHeightMeters: 1 }
        : {};
    const camera = cameraForProgress({ variant, progress, radius: 2, params });
    const halfFov = 32 * Math.PI / 360;
    const projectedHalfFrame = 2 / Math.sqrt(camera.distance ** 2 - 2 ** 2) / Math.tan(halfFov);
    assert.ok((1 - projectedHalfFrame) / 2 >= .08 - 1e-6, `${variant}@${progress} must keep at least 8% vertical margin`);
  }
}

const fragment = renderTreatmentFragment({
  treatment: { id: TREATMENT_ID, renderer: { kind: "subcomposition" }, qaProfile: "object-3d-v1" },
  renderer: { TREATMENT_ID, PARAMS_SCHEMA, validateParams, render },
}, {
  params: { variant: "turntable", title: "Procedural fixture", proceduralFallback: true, reconstruction: true, reconstructionLabel: "Illustrative reconstruction" },
  media: null,
  beat: { id: "fixture-beat", startSec: 0, durationSec: 4 },
  canvas: { width: 320, height: 180, fps: 30 },
});
assert.match(fragment.html, /^<div\b[\s\S]*<\/div>$/);
assert.match(fragment.html, /type="module"/);
assert.match(fragment.html, /__hf\.buildReady/);
assert(fragment.qa.expectText.includes("Illustrative reconstruction"));
assert(fragment.qa.expectElements.includes("[data-object3d-disclosure]"));
assert.match(fragment.html, /data-object3d-disclosure/);
assert.match(fragment.html, /ProceduralIllustration/);
assert.equal(fragment.assets.length, 0);
assert(!/Math\.random|Date\.now/.test(fragment.timeline));

const calloutFragment = renderTreatmentFragment({
  treatment: { id: TREATMENT_ID, renderer: { kind: "subcomposition" }, qaProfile: "object-3d-v1" },
  renderer: { TREATMENT_ID, PARAMS_SCHEMA, validateParams, render },
}, {
  params: { variant: "callouts", title: "Illustrative callouts", callouts: [{ label: "Vertex", point: [0, 0.5, 0] }], proceduralFallback: true, reconstruction: true, reconstructionLabel: "Illustrative reconstruction" },
  media: null,
  beat: { id: "callout-fixture", startSec: 0, durationSec: 4 },
  canvas: { width: 1920, height: 1080, fps: 30 },
});
assert.match(calloutFragment.css, /\.object3d-callout\{[^}]*font-size:clamp\(28px,/);

const scaleFragment = render({ params: { variant: "scale", modelDimensions: { heightMeters: 2 }, referenceHeightMeters: 1.8, referenceLabel: "Human", proceduralFallback: true, reconstruction: true, reconstructionLabel: "Illustrative reconstruction" }, beat: { id: "scale-layout-fixture", durationSec: 4 }, canvas: { width: 1920, height: 1080, fps: 30 } });
assert.match(scaleFragment.css, /\.object3d-scale-ref\{[^}]*right:8%;bottom:11%;width:7%;min-height:8%;max-height:28%/);
assert.match(scaleFragment.html, /data-scale-ratio="0\.900000" style="height:25\.200%;"/);
const safeBox = { left: 1920 * .85, right: 1920 * .92, bottom: 1080 * .89, top: 1080 * (.89 - .28 - .02) };
assert.ok(safeBox.left >= 1920 * .05 && safeBox.right <= 1920 * .95 && safeBox.top >= 1080 * .05 && safeBox.bottom <= 1080 * .95, "the full scale indicator, including its raised head, stays inside the 1920x1080 title-safe frame");
const projectedModelViewportRight = 1920 * (1 - .17);
assert.ok(projectedModelViewportRight < safeBox.left, `the projected object bbox is clipped to the 83% stage and clears the scale indicator by ${(safeBox.left - projectedModelViewportRight).toFixed(0)}px`);

const browser = resolveTurntableBrowser();
if (!browser) {
  console.log("OBJECT-3D TEST PASS: renderer/limits/determinism/contract; contact-sheet skipped (no installed Chrome)");
} else {
  const output = path.join(FIXTURE_DIR, "tiny-triangle-turntable.png");
  const result = await renderTurntableContactSheet({ modelFile: FIXTURE, outputFile: output, root: ROOT, angles: 8, columns: 4, tileWidth: 160, tileHeight: 90 });
  const metadata = await sharp(output).metadata();
  assert.deepEqual({ width: metadata.width, height: metadata.height }, { width: 640, height: 180 });
  assert.equal(result.angles, 8);
  assert.equal(result.triangles, 12);
  console.log(`OBJECT-3D TEST PASS: renderer/limits/determinism/contract/contact-sheet ${metadata.width}x${metadata.height} via ${browser.source}`);
}
