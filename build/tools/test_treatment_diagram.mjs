import assert from "node:assert/strict";
import { PARAMS_SCHEMA, TREATMENT_ID, render, validateParams } from "../treatments/diagram.mjs";

const canvas = { width: 1920, height: 1080, fps: 30 };
const look = { palette: { background: "#101820", text: "#fff", accent: "#4dd0e1", secondary: "#ffb86b" }, typography: { display: "Arial", body: "Arial" }, canvas };
const beat = { id: "D-01", startSec: 4, endSec: 10, durationSec: 6, narrationText: "A sourced diagram" };
const withinDuration = (timeline, duration) => {
  const offsets = [...timeline.matchAll(/t0\s*\+\s*([0-9]+(?:\.[0-9]+)?)/g)].map((match) => Number(match[1]));
  assert.ok(offsets.every((offset) => offset >= 0 && offset <= duration), `timeline offset exceeds beat: ${timeline}`);
  const durationMatches = [...timeline.matchAll(/duration:([0-9]+(?:\.[0-9]+)?)/g)].map((match) => Number(match[1]));
  assert.ok(offsets.every((offset, index) => offset + (durationMatches[index] || 0) <= duration + 1e-6), `timeline tween exceeds beat: ${timeline}`);
};

assert.equal(TREATMENT_ID, "diagram");
assert.deepEqual(PARAMS_SCHEMA.properties.variant.enum, ["depth-scale", "scale-ladder", "size-compare", "timeline", "cross-section"]);
assert.equal(validateParams({ variant: "scale-ladder", items: [{ label: "A", value: 1 }] }).valid, true);
assert.equal(validateParams({ variant: "unknown", items: [] }).valid, false);
assert.equal(validateParams({ variant: "size-compare", items: [{ label: "A", size: 2, unit: "m" }] }).valid, true);
assert.equal(validateParams({ variant: "size-compare", items: [{ label: "A", size: 2, unit: "bananas" }] }).valid, false);

const fixtures = {
  "depth-scale": { variant: "depth-scale", title: "Depth", unit: "m", zones: [{ label: "Sunlit", depthStart: 0, depthEnd: 200 }, { label: "Twilight", depthStart: 200, depthEnd: 1000 }], markers: [{ label: "Marker", depth: 300, value: 42, unit: "m" }] },
  "scale-ladder": { variant: "scale-ladder", title: "Scale", scale: "linear", unit: "m", items: [{ label: "One", value: 1 }, { label: "Ten", value: 10 }] },
  "size-compare": { variant: "size-compare", title: "Relative size", baseUnit: "m", items: [{ label: "Small", size: 1, unit: "m" }, { label: "Large", size: 2, unit: "m" }], reference: { label: "Human", size: 1.8, unit: "m" } },
  "timeline": { variant: "timeline", title: "Events", events: [{ label: "First", year: -400 }, { label: "Second", year: 1200 }] },
  "cross-section": { variant:"cross-section",anchorId:"fixture-episode-dam-water-level",title:"Lake Mead level",damHeight:{value:726,unit:"ft",source:"USBR source record"},waterLevel:{value:600,unit:"ft",source:"NPS gauge record"} },
};

for (const [variant, params] of Object.entries(fixtures)) {
  const first = render({ params, look, beat, canvas });
  const second = render({ params, look, beat, canvas });
  assert.equal(first.html, second.html, `${variant} HTML must be deterministic`);
  assert.equal(first.css, second.css, `${variant} CSS must be deterministic`);
  assert.equal(first.timeline, second.timeline, `${variant} timeline must be deterministic`);
  assert.match(first.html, new RegExp(`class="tr-diagram"`));
  assert.match(first.html, new RegExp(`data-treatment="diagram"`));
  assert.ok(first.html.includes("<svg"), `${variant} must emit SVG`);
  assert.ok(first.qa.expectElements.length >= 2, `${variant} must declare QA elements`);
  withinDuration(first.timeline, beat.durationSec);
}

const size = render({ params: fixtures["size-compare"], look, beat, canvas });
const widths = [...size.html.matchAll(/data-diagram-item="[0-9]+"[^>]*data-width="([0-9.]+)"/g)].map((match) => Number(match[1]));
assert.ok(widths.length >= 3);
assert.ok(Math.abs(widths[1] / widths[0] - 2) < 1e-9, "size-compare width ratio must be exact");
assert.ok(Math.abs(widths[2] / widths[0] - 1.8) < 1e-9, "reference width ratio must be exact");

const depth = render({ params: fixtures["depth-scale"], look, beat, canvas });
assert.ok(depth.html.includes('data-depth="300"'));
assert.ok(depth.qa.expectText.includes("Marker"));
assert.match(depth.timeline, /\{y:0\},\{y:-24\.000/, "depth labels stay inside the title-safe area during the viewport pan");

const crossSection = render({params:fixtures["cross-section"],look,beat,canvas});
assert.match(crossSection.html,/data-anchor-id="fixture-episode-dam-water-level"/);
assert.match(crossSection.html,/Water level 600 ft \/ 182\.88 m/);
assert.match(crossSection.html,/Dam height 726 ft \/ 221\.28 m/);
assert.ok(validateParams({...fixtures["cross-section"],waterLevel:{...fixtures["cross-section"].waterLevel,value:800}}).errors.some(error=>/cannot exceed/.test(error)));

console.log("test_treatment_diagram: PASS (validation, variants, deterministic output, geometry, timeline bounds)");
