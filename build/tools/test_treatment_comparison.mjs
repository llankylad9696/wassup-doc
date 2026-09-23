import assert from "node:assert/strict";
import { render, validateParams, PARAMS_SCHEMA, TREATMENT_ID } from "../treatments/comparison.mjs";

const look = {
  palette: { ink: "#101827", paper: "#F7F4EC", signal: "#F6B73C", muted: "#9AA5B5", safe: "#49C38A", danger: "#DA6262" },
  typography: { display: "Space Grotesk", body: "DM Sans" },
  canvas: { width: 1920, height: 1080, fps: 25, aspect: "16:9" },
};

const baseItems = [
  { label: "North Star", media: { file: "assets/north.jpg", sha256: "a".repeat(64) }, facts: ["First observed in 1925", "Visible in the survey record"] },
  { label: "South Star", media: { file: "assets/south.jpg", sha256: "b".repeat(64) }, facts: ["Measured in the same study", "A separate reference sample"] },
  { label: "Control Sample", media: { file: "assets/control.jpg" }, facts: ["Held constant for comparison"] },
  { label: "Archive Scan", media: { file: "assets/archive.jpg" }, facts: ["Primary document image"] },
];

function params(variant, items = baseItems) {
  return { variant, items, highlightIndex: 1, currentIndex: 1 };
}

function maxTimelineEnd(source) {
  const values = [...source.matchAll(/t0 \+ ([0-9]+(?:\.[0-9]+)?)/g)].map((match) => Number(match[1]));
  const durations = [...source.matchAll(/duration:([0-9]+(?:\.[0-9]+)?)/g)].map((match) => Number(match[1]));
  return Math.max(0, ...values.map((value, index) => value + (durations[index] || 0)));
}

assert.equal(TREATMENT_ID, "comparison");
assert.equal(PARAMS_SCHEMA.properties.variant.enum.length, 4);
assert.equal(validateParams(params("split", baseItems.slice(0, 2))).valid, true);
assert.equal(validateParams(params("grid", baseItems)).valid, true);
assert.equal(validateParams(params("before-after", baseItems.slice(0, 2))).valid, true);
assert.equal(validateParams(params("ranked-strip", baseItems)).valid, true);

assert.equal(validateParams(params("split", baseItems.slice(0, 3))).valid, false);
assert.equal(validateParams(params("before-after", baseItems.slice(0, 1))).valid, false);
assert.equal(validateParams(params("grid", baseItems.slice(0, 1))).valid, false);
assert.equal(validateParams(params("grid", [...baseItems, ...baseItems, ...baseItems, baseItems[0]])).valid, false);
assert.equal(validateParams({ variant: "grid", items: [{ label: "x", media: "a.jpg", facts: ["x".repeat(73)] }, { label: "y", media: "b.jpg" }] }).valid, false);
assert.equal(validateParams({ variant: "nope", items: baseItems }).valid, false);

for (const variant of ["split", "grid", "before-after", "ranked-strip"]) {
  const chosen = variant === "split" || variant === "before-after" ? baseItems.slice(0, 2) : baseItems;
  const treatmentParams = params(variant, chosen);
  for (const canvas of [{ width: 1920, height: 1080, fps: 25 }, { width: 1080, height: 1920, fps: 25 }]) {
    const input = { params: treatmentParams, look, beat: { id: `beat-${variant}`, durationSec: 4.2 }, canvas };
    const first = render(input);
    const second = render(input);
    assert.deepEqual(first, second, `${variant} must be deterministic`);
    assert.match(first.html, /^<div class="tr-comparison"/);
    assert.match(first.html, /data-treatment="comparison"/);
    assert.match(first.css, /\.tr-comparison\[data-beat=/);
    assert.doesNotThrow(() => new Function("tl", "t0", first.timeline));
    assert.ok(maxTimelineEnd(first.timeline) <= 4.2 + 1e-6, `${variant} timeline exceeds beat duration`);
    const files = new Set(chosen.map((item) => (typeof item.media === "string" ? item.media : item.media.file)));
    assert.deepEqual(new Set(first.assets.map((asset) => asset.file)), files);
    for (const item of chosen) {
      assert.ok(first.qa.expectText.includes(item.label));
      for (const fact of item.facts || []) assert.ok(first.qa.expectText.includes(fact));
    }
  }
}

console.log("comparison treatment tests: all cases passed");
