#!/usr/bin/env node
import assert from "node:assert/strict";
import { mapVideoNormalizedBbox, render, validateParams } from "../treatments/tracked-annotation.mjs";
import { hoistTreatmentTimedMedia } from "./lib/treatment_registry.mjs";

const source = { x: .1, y: .2, w: .25, h: .3 };
const contained = mapVideoNormalizedBbox({
  bbox: source,
  videoWidth: 640,
  videoHeight: 480,
  containerWidth: 1920,
  containerHeight: 1080,
  objectFit: "contain",
});
assert.deepEqual(contained, { x: 384, y: 216, w: 360, h: 324 }, "contain mapping must include horizontal letterbox offset");
const covered = mapVideoNormalizedBbox({
  bbox: source,
  videoWidth: 640,
  videoHeight: 480,
  containerWidth: 1920,
  containerHeight: 1080,
  objectFit: "cover",
});
assert.deepEqual(covered, { x: 192, y: 108, w: 480, h: 432 }, "cover mapping must include vertical crop offset");

const keyframes = [
  { t: 0, x: .1, y: .2, w: .25, h: .3, confidence: .9 },
  { t: 1, x: .3, y: .2, w: .25, h: .3, confidence: .9 },
];
const trackingResult = {
  schemaVersion: "1.0.0", algorithm: "fixture-track-v1", trackerVersion: "fixture-track-v1/fixture", cacheKey: "a".repeat(64),
  keyframes, sourceMediaHash: "b".repeat(64), transformMapping: { sourceToRender: { cropX: 0, cropY: 0, cropW: 1, cropH: 1 }, timeScale: 1, timeOffsetSec: 0 },
  confidence: .9, coverage: 1, lostFraction: 0,
};
const media = { file: "fixture.mp4", sha256: trackingResult.sourceMediaHash };
const transformMapping = trackingResult.transformMapping;
assert.equal(validateParams({ trackingResult, transformMapping, label: "Tracked", style: "ring" }).valid, true);
assert.equal(validateParams({ trackingResult, transformMapping: { ...transformMapping, timeScale: 2 }, label: "Tracked", style: "ring" }).valid, false, "render transform mismatch fails closed");
for (const style of ["ring", "bracket", "label-follow", "spotlight"]) {
  const fragment = render({
    params: { trackingResult, transformMapping, label: "Tracked", style },
    media,
    beat: { id: `tracked-${style}`, startSec: 0, durationSec: 2 },
    canvas: { width: 1920, height: 1080, fps: 25 },
  });
  assert.match(fragment.timeline, /mapVideoNormalizedBbox/);
  assert.match(fragment.timeline, /__hf\.buildReady/);
  assert.match(fragment.timeline, /dataset\.trackedBox/);
  assert.doesNotMatch(fragment.timeline, /tl\.(?:to|set)\(target,\{[^}]*[xy]:/, "target geometry must not collide with SVG transforms");
  assert.match(fragment.css, /object-fit:contain/);
  if (style === "spotlight") {
    assert.match(fragment.html, /fill="white"/);
    assert.match(fragment.html, /data-role="tracked-hole"[^>]+fill="black"/);
    assert.match(fragment.html, /feGaussianBlur stdDeviation="18"/, "spotlight edge stays soft around the tracked subject");
    assert.match(fragment.html, /data-role="tracked-spotlight"[^>]+fill-opacity="\.72"/, "outside dimming is strong from the opening sample");
  }
}

const rendered = render({
  params: { trackingResult, transformMapping, label: "Tracked", style: "ring" },
  media,
  beat: { id: "tracked-hoist", startSec: 6, durationSec: 2 },
  canvas: { width: 1920, height: 1080, fps: 25 },
});
const lifted = hoistTreatmentTimedMedia("tracked-annotation", rendered, { startSec: 6, durationSec: 2, trackIndex: 80 });
assert.doesNotMatch(lifted.fragment.html, /<video\b/);
assert.match(lifted.mediaHtml, /data-start="6\.0000"/);
assert.match(lifted.mediaHtml, /data-track-index="80"/);
assert.match(lifted.fragment.timeline, /document\.getElementById\("tracked-media-tracked-hoist"\)/);
assert.doesNotMatch(lifted.fragment.timeline, /video\.pause|video\.currentTime/);

console.log("test_treatment_tracked_annotation: PASS (contain/cover mapping, direct SVG geometry, framework-owned media hoist, readiness, spotlight mask)");
