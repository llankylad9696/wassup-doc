import assert from "node:assert/strict";
import {validateOnScreenNumbers} from "./lib/onscreen_numbers.mjs";

const graph = {
  schemaVersion: "RenderGraphV2",
  episodeId: "EP001",
  nodes: [
    {
      nodeId: "node-chart-year",
      kind: "visual",
      beatId: "beat-chart",
      treatmentParameters: {
        title: "Construction record",
        values: [{label: "Built", value: 1931, unit: "year", sourceId: "archive-726-record"}],
        source: {sourceId: "source-726", url: "https://archive.example/record/726"},
        creditText: "CREDIT: Archive 2026",
        chapterIndex: 4,
      },
    },
    {
      nodeId: "node-title-year",
      kind: "visual",
      beatId: "beat-title",
      treatmentParameters: {title: "built in 1931"},
    },
    {
      nodeId: "node-unclaimed-number",
      kind: "visual",
      beatId: "beat-no-claim",
      treatmentParameters: {caption: "726 feet"},
    },
    {
      nodeId: "node-audio-number",
      kind: "music",
      beatId: "beat-no-claim",
      treatmentParameters: {title: "726 feet"},
    },
  ],
};

// W698d on-screen number claim tracing assertions.

const scriptPackage = {
  schemaVersion: "2.0.0",
  episodeId: "EP001",
  beats: [
    {beatId: "beat-chart", claimIds: ["claim-built-1931"]},
    {beatId: "beat-title", claimIds: ["claim-built-1931"]},
    {beatId: "beat-no-claim", claimIds: []},
  ],
  claims: [
    {claimId: "claim-built-1931", text: "The dam was built in 1931.", sourceRefIds: ["archive-726"]},
  ],
};

const packageResult = validateOnScreenNumbers({renderGraph: graph, claims: scriptPackage});
assert.equal(packageResult.ok, false);
assert.deepEqual(packageResult.findings, [
  {nodeId: "node-unclaimed-number", beatId: "beat-no-claim", text: "726 feet", number: "726"},
], "unclaimed visible numbers identify their node and text");

const structuredResult = validateOnScreenNumbers({
  renderGraph: {
    nodes: [{nodeId: "node-structured-claim", kind: "visual", beatId: "beat-stat", treatmentParameters: {value: 726, unit: "feet"}}],
  },
  claims: {
    beats: [{beatId: "beat-stat", claims: {stat: {value: 726, unit: "feet", label: "Height", sourceId: "source-726"}}}],
    claims: [],
  },
});
assert.deepEqual(structuredResult, {ok: true, findings: []}, "structured claim values support matching visible values");

const normalizedResult = validateOnScreenNumbers({
  renderGraph: {
    nodes: [{nodeId: "node-normalized", kind: "visual", beatId: "beat-normalized", treatmentParameters: {value: "1,200", caption: "12%"}}],
  },
  claims: [{claimId: "claim-normalized", text: "The measure was 1200 and reached 12 percent."}],
});
assert.deepEqual(normalizedResult, {ok: true, findings: []}, "separators are stripped and percent signs do not change the number");

console.log("W698d PASS: chart/title numbers match beat or episode claims; unclaimed visible numbers identify their node and text; provenance/index fields are ignored.");
