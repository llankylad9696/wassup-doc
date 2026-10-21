#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { renderTreatmentFragment } from "./lib/treatment_registry.mjs";
import { resolveTurntableBrowser, renderTurntableContactSheet } from "./lib/model3d_turntable.mjs";
import * as THREE from "three";
import { TREATMENT_ID, PARAMS_SCHEMA, MODEL3D_LIMITS, validateParams, cameraForProgress, computeScaleLayout, render } from "../treatments/object-3d.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const ROOT = path.resolve(process.cwd());
const TEST_ROOT = makeTestTempDir("object-3d-test-");
const FIXTURE_DIR = path.join(TEST_ROOT, "build", "fixtures", "model3d");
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

const scaleParams = { variant: "scale", modelDimensions: { heightMeters: 2 }, referenceHeightMeters: 1.75, referenceLabel: "Human", proceduralFallback: true, reconstruction: true, reconstructionLabel: "Illustrative reconstruction" };
const scaleFragment = render({ params: scaleParams, beat: { id: "scale-layout-fixture", durationSec: 4 }, canvas: { width: 1920, height: 1080, fps: 30 } });
assert.match(scaleFragment.html, /data-scale-ratio="1\.142857"/);
assert.match(scaleFragment.html, /Human · 1\.75 m/);
assert.match(scaleFragment.html, /Object · 2 m/);
assert.match(scaleFragment.css, /\.object3d-scale-labels\{[^}]*font-size:clamp\(28px,/);
assert.match(scaleFragment.css, /\.object3d-scale-bar-reference/);
assert.match(scaleFragment.css, /\.object3d-scale-bar-object/);
assert.match(scaleFragment.html, /new THREE\.Box3\(\)\.setFromObject\(modelRoot\)/, "scale clearance uses the camera-projected model bounds");
assert.match(scaleFragment.html, /updateCallouts\(\);\s*updateScaleIndicator\(\);/, "scale layout is recalculated on every render frame");
assert.ok(scaleFragment.qa.expectElements.includes("[data-scale-reference-bar]") && scaleFragment.qa.expectElements.includes("[data-scale-object-bar]"), "both proportional bars are required in visual QA");

const projectedScaleBoundsAt = (progress) => {
  const bounds = new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3(1, 2, 1));
  const radius = bounds.getBoundingSphere(new THREE.Sphere()).radius;
  const pose = cameraForProgress({ variant: "scale", progress, radius, params: scaleParams });
  const camera = new THREE.PerspectiveCamera(32, 1920 / 1080, 0.01, 1000);
  camera.position.set(pose.position.x, pose.position.y, pose.position.z);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  const modelRoot = new THREE.Group();
  modelRoot.rotation.y = pose.angle * 0.035;
  const model = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshBasicMaterial());
  modelRoot.add(model);
  modelRoot.updateMatrixWorld(true);
  const worldBox = new THREE.Box3().setFromObject(modelRoot);
  const points = [];
  for (const x of [worldBox.min.x, worldBox.max.x]) for (const y of [worldBox.min.y, worldBox.max.y]) for (const z of [worldBox.min.z, worldBox.max.z]) {
    const projected = new THREE.Vector3(x, y, z).project(camera);
    points.push({ x: (projected.x * .5 + .5) * 1920 * .83, y: (-projected.y * .5 + .5) * 1080 });
  }
  return { left: Math.min(...points.map((point) => point.x)), right: Math.max(...points.map((point) => point.x)), top: Math.min(...points.map((point) => point.y)), bottom: Math.max(...points.map((point) => point.y)) };
};
for (const progress of [.1, .5, .9]) {
  const projectedBounds = projectedScaleBoundsAt(progress);
  const layout = computeScaleLayout({ projectedBounds, width: 1920, height: 1080, widgetWidth: 300, labelHeight: 68, objectHeightMeters: 2, referenceHeightMeters: 1.75 });
  assert.ok(layout, `a safe scale layout exists at ${Math.round(progress * 100)}%`);
  assert.ok(layout.x >= 1920 * .05 && layout.x + layout.width <= 1920 * .95, `scale indicator stays inside horizontal title-safe bounds at ${Math.round(progress * 100)}%`);
  assert.ok(layout.top >= 1080 * .05 && layout.baselineY <= 1080 * .95, `scale indicator stays inside vertical title-safe bounds at ${Math.round(progress * 100)}%`);
  const horizontalGap = layout.x >= projectedBounds.right ? layout.x - projectedBounds.right : projectedBounds.left - (layout.x + layout.width);
  assert.ok(horizontalGap >= 48, `scale indicator clears projected object bbox by ${horizontalGap.toFixed(1)}px at ${Math.round(progress * 100)}%`);
  assert.ok(Math.abs(layout.objectBarHeight / layout.referenceBarHeight - (2 / 1.75)) < 1e-9, "bar heights preserve the real object to human height ratio");
  assert.equal(layout.baselineY, projectedBounds.bottom, "indicator bars share the projected object base baseline");
}

const browser = resolveTurntableBrowser();
if (!browser) {
  console.log("OBJECT-3D TEST PASS: renderer/limits/determinism/contract; contact-sheet skipped (no installed Chrome)");
} else {
  fs.mkdirSync(path.join(TEST_ROOT, "node_modules"), {recursive: true});
  fs.symlinkSync(path.join(ROOT, "node_modules", "three"), path.join(TEST_ROOT, "node_modules", "three"), process.platform === "win32" ? "junction" : "dir");
  const output = path.join(FIXTURE_DIR, "tiny-triangle-turntable.png");
  const previousCwd = process.cwd();
  process.chdir(TEST_ROOT);
  try {
    const result = await renderTurntableContactSheet({ modelFile: FIXTURE, outputFile: output, root: TEST_ROOT, angles: 8, columns: 4, tileWidth: 160, tileHeight: 90 });
    const metadata = await sharp(output).metadata();
    assert.deepEqual({ width: metadata.width, height: metadata.height }, { width: 640, height: 180 });
    assert.equal(result.angles, 8);
    assert.equal(result.triangles, 12);
    console.log(`OBJECT-3D TEST PASS: renderer/limits/determinism/contract/contact-sheet ${metadata.width}x${metadata.height} via ${browser.source}`);
  } finally { process.chdir(previousCwd); }
}
removeTempDirSafe(TEST_ROOT);
