#!/usr/bin/env node
import assert from "node:assert/strict";
import { render, validateParams, TREATMENT_ID, PARAMS_SCHEMA } from "../treatments/stat-callout.mjs";

const look = {
  palette: { ink: "#071A33", paper: "#E8F6FF", signal: "#31D6C4", muted: "#8AA6BF", danger: "#FF6B6B", safe: "#70E1B5" },
  typography: { display: "Source Serif 4", body: "Inter" },
  textureOverlay: "dust-particles",
  canvas: { width: 1920, height: 1080, fps: 25 },
};
const canvas = { width: 1920, height: 1080, fps: 25 };
const beat = { id: "stat-beat", startSec: 4, endSec: 7, durationSec: 3, narrationText: "bound evidence" };
const linkedNumber = params => ({
  ...params,
  sourceEvidence: { sourceId: "source-stat-fixture", citation: "Published fixture source, row eleven", sha256: "a".repeat(64) },
  claimId: "claim-stat-fixture",
  durationSec: 3,
  easing: "power3.out",
  missingDataPolicy: "error",
});

assert.equal(TREATMENT_ID, "stat-callout");
assert.equal(PARAMS_SCHEMA.properties.variant.enum.length, 6);
assert.equal(validateParams(null).valid, false);
assert.equal(validateParams({ variant: "number" }).valid, false);
assert.equal(validateParams({ variant: "quote", text: "verbatim" }).valid, false);

const cases = [
  linkedNumber({ variant: "number", value: 300000, currency: "USD", locale: "en-US" }),
  linkedNumber({ variant: "number", value: 41, suffix: " of 48", locale: "en-US", useGrouping: false }),
  linkedNumber({ variant: "number", value: 221.4, unit: " m", secondaryValue: 726.38, secondaryUnit: "ft", locale: "en-US" }),
  { variant: "date", dateText: "OCT 2, 1925" },
  { variant: "quote", text: "The line opened on schedule.", attribution: "Richmond Times-Dispatch" },
  { variant: "lower-third", name: "Ada Lovelace", title: "Mathematician", entityId: "entity-ada", startWordId: "w-000001", endWordId: "w-000002", wordStartMs: 0, wordEndMs: 1500 },
  { variant: "lower-third", source: "Richmond Times-Dispatch", entityId: "entity-source", startWordId: "w-000001", endWordId: "w-000002", wordStartMs: 0, wordEndMs: 1500 },
  { variant: "countdown-rank", rank: 7, title: "The hidden tunnel" },
  { variant: "verdict", label: "AVOID", tone: "danger" },
];

for (const params of cases) {
  const first = render({ params, look, beat, canvas });
  const second = render({ params, look, beat, canvas });
  assert.deepEqual(second, first, `${params.variant} must be deterministic`);
  assert.match(first.html, new RegExp(`<div class="tr-${TREATMENT_ID} `));
  assert.match(first.html, /data-treatment="stat-callout"/);
  assert.equal(first.assets.length, 0);
  assert.ok(first.qa.expectText.length >= 1);
  assert.ok(first.timeline.length > 0);
  assert.ok(first.timeline.includes("tl."));
  assert.ok(!first.timeline.includes("Math.random"));
  assert.ok(!first.timeline.includes("Date.now"));
  new Function("tl", "t0", first.timeline);
  const offsets = [...first.timeline.matchAll(/t0\+([0-9]+(?:\.[0-9]+)?)/g)].map((match) => Number(match[1]));
  const durations = [...first.timeline.matchAll(/duration:([0-9]+(?:\.[0-9]+)?)/g)].map((match) => Number(match[1]));
  assert(offsets.every((offset) => offset <= beat.durationSec + 1e-9), `${params.variant} timeline offsets must stay inside beat`);
  assert(durations.every((duration) => duration <= beat.durationSec + 1e-9), `${params.variant} tween durations must stay inside beat`);
  assert(offsets.every((offset) => offset >= -1e-9), `${params.variant} timeline offsets must be non-negative`);
  for (const expected of first.qa.expectText) assert.match(first.html, new RegExp(expected.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `${params.variant} visible text must be parameter-derived`);
}

const number = render({ params: linkedNumber({ variant: "number", value: 300000, currency: "USD", locale: "en-US" }), look, beat, canvas });
assert.deepEqual(number.qa.expectText, ["$300,000.00"], "number final text must be Intl formatted");
assert.match(number.html, /data-final-text="\$300,000\.00"/);
assert.match(number.timeline, /trFinal="\$300,000\.00"/);

const dualUnit = render({params:linkedNumber({variant:"number",value:221.4,unit:" m",secondaryValue:726.38,secondaryUnit:"ft",locale:"en-US"}),look,beat,canvas});
assert.deepEqual(dualUnit.qa.expectText,["221.4 m (726.38 ft)","726.38 ft"]);
assert.match(dualUnit.html,/726\.38 ft/);
assert.equal(validateParams({variant:"number",value:12,secondaryUnit:"ft"}).valid,false,"paired unit output requires both the converted value and unit");

const media = render({ params: { variant: "verdict", label: "SAFE", tone: "safe" }, look, media: { file: "assets/reviewed/example.jpg", sha256: "a".repeat(64) }, beat, canvas });
assert.deepEqual(media.assets, [{ role: "background", file: "assets/reviewed/example.jpg", sha256: "a".repeat(64) }]);
assert.match(media.html, /tr-stat-callout__media/);
assert.match(media.css, /opacity:\.58/);
assert.equal(validateParams({ variant: "lower-third", name: "Ada Lovelace", title: "Mathematician" }).valid, false, "lower-thirds without entity/timing evidence fail closed");
const lowerThird = render({ params: cases.find(row => row.variant === "lower-third"), look, beat, canvas });
assert.match(lowerThird.html, /data-entity-id="entity-ada"/);
assert.match(lowerThird.html, /data-word-start-ms="0" data-word-end-ms="1500"/);

console.log("test_treatment_stat_callout: PASS");
