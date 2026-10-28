#!/usr/bin/env node
// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — callout source image grading is carried by data-color-grading.
import assert from "node:assert/strict";
import { PARAMS_SCHEMA, TREATMENT_ID, render, validateParams } from "../treatments/callout.mjs";

const look = {
  palette: { signal: "#31D6C4", ink: "#071A33", paper: "#E8F6FF", muted: "#8AA6BF" },
  typography: { display: "Source Serif 4", body: "Inter" },
  canvas: { width: 1920, height: 1080, fps: 25 },
};
const beat = { id: "evidence-beat-7", durationSec: 3.2, startSec: 4, endSec: 7.2, narrationText: "The label makes the distinction visible." };
const canvas = { width: 1920, height: 1080, fps: 25 };
const media = { file: "assets/history/reviewed-label.png", sha256: "a".repeat(64) };
const base = { variant: "highlight", target: { x: 0.36, y: 0.31, w: 0.24, h: 0.11 }, label: "Ingredient line" };

assert.equal(TREATMENT_ID, "callout");
assert.deepEqual(PARAMS_SCHEMA.required, ["variant", "target"]);
assert.equal(validateParams({ variant: "highlight" }).valid, false, "missing target must fail");
assert.equal(validateParams({ ...base, target: { x: -0.1, y: 0.2, w: 0.2, h: 0.2 } }).valid, false, "out-of-range target must fail");
assert.equal(validateParams({ ...base, label: "x".repeat(61) }).valid, false, "too-long label must fail");
assert.equal(validateParams({ ...base, sequence: [{ target: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, label: "First" }] }).valid, true);

function timelineTimes(timeline) {
  const starts = [...timeline.matchAll(/t0\+([0-9]+(?:\.[0-9]+)?)/g)].map((match) => Number(match[1]));
  const durations = [...timeline.matchAll(/duration:([0-9]+(?:\.[0-9]+)?)/g)].map((match) => Number(match[1]));
  return { starts, durations };
}

for (const variant of ["highlight", "underline", "circle", "arrow", "dim-surround"]) {
  const params = { ...base, variant, sequence: [{ target: { x: 0.68, y: 0.52, w: 0.16, h: 0.13 }, label: "Second detail" }] };
  const output = render({ params, look, media, beat, canvas });
  assert.match(output.html, /^<div class="tr-callout"/);
  assert.match(output.html, /data-treatment="callout"/);
  assert.match(output.html, /data-role="callout-target"/);
  assert.match(output.html, /data-role="(?:leader|shape)" class="(?:callout-leader|callout-arrow)"/, `${variant}: label must connect to its target`);
  assert.match(output.html, /data-role="label" class="callout-label"/, `${variant}: connected label must remain visible`);
  const connectors = [...output.html.matchAll(/class="callout-(?:leader|arrow)"[^>]+x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"/g)];
  assert.equal(connectors.length, 2, `${variant}: every sequence target has a connector`);
  const targets = [base.target, params.sequence[0].target].map(target => ({ x: target.x * canvas.width, y: target.y * canvas.height, w: target.w * canvas.width, h: target.h * canvas.height }));
  for (const [index, connector] of connectors.entries()) {
    const x = Number(connector[3]), y = Number(connector[4]), target = targets[index];
    const touchesEdge = ((Math.abs(x - target.x) < .02 || Math.abs(x - target.x - target.w) < .02) && y >= target.y - .02 && y <= target.y + target.h + .02)
      || ((Math.abs(y - target.y) < .02 || Math.abs(y - target.y - target.h) < .02) && x >= target.x - .02 && x <= target.x + target.w + .02);
    const insideEdgeZone = x >= target.x && x <= target.x + target.w && y >= target.y && y <= target.y + target.h
      && Math.min(x - target.x, target.x + target.w - x, y - target.y, target.y + target.h - y) <= 40;
    assert.ok(variant === "arrow" ? insideEdgeZone : touchesEdge,
      `${variant}: connector ${index} ends at the subject bbox edge zone`);
  }
  assert.match(output.html, /transform="translate\([\d.]+ [\d.]+\)"/, `${variant}: label is positioned beside its target`);
  assert.match(output.css, /#31D6C4/);
  assert.match(output.css, /Source Serif 4/);
  assert.deepEqual(output.assets, [{ role: "background", file: media.file, sha256: media.sha256 }]);
  assert.deepEqual(output.qa.expectElements, ["callout-target"]);
  assert.deepEqual(output.qa.expectText, ["Ingredient line"]);
  assert.doesNotThrow(() => new Function("tl", "t0", "document", output.timeline));
  assert.ok(!output.timeline.includes("Math.random") && !output.timeline.includes("Date.now"));
  assert.match(output.timeline, /callout-leader|callout-arrow/, `${variant}: connector must be animated with the annotation`);
  const times = timelineTimes(output.timeline);
  assert.ok(times.starts.every((value) => value >= 0 && value <= beat.durationSec), `${variant}: starts stay in beat`);
  assert.ok(times.durations.every((value) => value > 0 && value <= beat.durationSec), `${variant}: durations stay in beat`);
  // The first camera tween starts at t0 (without a `t0+...` suffix), so the
  // independent literal checks above avoid pairing unrelated source fragments.
  // The renderer clamps every start and duration to the beat window.
  assert.ok(Math.max(...times.starts, 0) <= beat.durationSec, `${variant}: scheduled start exceeds beat`);
  assert.deepEqual(render({ params, look, media, beat, canvas }), output, `${variant}: output must be deterministic`);
}

const noMedia = render({ params: base, look, media: null, beat, canvas });
assert.equal(noMedia.assets.length, 0, "a missing media reference must not invent an asset");
assert.match(noMedia.html, /media-fallback/);
console.log("test_treatment_callout: PASS (validation, five variants, deterministic output, look usage, timeline bounds)");
