import assert from "node:assert/strict";
import {collectChannelEvidence, ChannelEvidenceError, validateChannelEvidence} from "./lib/channel_evidence_collector.mjs";
import {validate as validateJsonSchema} from "./lib/schema_check.mjs";
import fs from "node:fs";

const schema = JSON.parse(fs.readFileSync("build/schemas/ChannelEvidenceV1.schema.json", "utf8"));
const at = "2026-09-30T12:00:00.000Z";
const sources = [
  {sourceRefId: "public-1", kind: "public-page", uri: "https://example.test/competitor/channel", title: "Competitor page", publisher: "Fixture Publisher", accessedAt: at},
  {sourceRefId: "outlier-1", kind: "transcript", uri: "urn:channel-note:outlier", title: "Outlier transcript notes", publisher: "Editorial notes", accessedAt: at},
];
const signal = {polarity: "positive", treatmentFamily: "chapter-opener", treatmentIds: ["still-motion"], fallbackTreatmentIds: ["callout"], trigger: {event: "chapter_open", requiredFields: ["chapter-boundary"]}, requiredDataKinds: ["chapter-boundary"], supportScore: 0.75, observedCount: 1, minDurationMs: 800, medianSpacingMs: null, cooldownGroup: "chapter"};
const observations = [
  {observationId: "outlier-obs", sourceType: "outlier", sourceRefIds: ["outlier-1"], observationType: "pacing", statement: "The outlier opens each chapter with a concise visual cue.", confidence: 0.8, signal},
  {observationId: "competitor-obs", sourceType: "competitor", sourceRefIds: ["public-1"], observationType: "composition", statement: "The competitor page documents a consistent chapter opening treatment.", confidence: 0.8, signal},
];
const input = () => ({channelId: "channel-fixture", sources, observations, policy: {collectedAt: at}});
const collected = collectChannelEvidence(input());
assert.deepEqual(validateJsonSchema(collected, schema), []);
assert.equal(validateChannelEvidence(collected).ok, true);
assert.equal(collected.mediaPolicy.competitorMediaImported, false);
assert.equal(collected.sourceRefs.find(row => row.sourceRefId === "public-1").uri, "https://example.test/competitor/channel");
assert.deepEqual(collected.observations.map(row => row.observationId), ["competitor-obs", "outlier-obs"]);
assert.deepEqual(collectChannelEvidence(input()), collected);

for (const mutate of [
  value => { value.sources[0].kind = "screen-recording"; },
  value => { value.observations[0].observationType = "video-download"; },
  value => { value.sources[0].uri = "C:\\captures\\clip.mp4"; },
  value => { value.observations[0].mediaUrl = "https://cdn.example.test/clip.mp4"; },
  value => { value.observations[0].signal.assetSha256 = "a".repeat(64); },
  value => { value.observations[0].statement += " https://cdn.example.test/assets/clip.mp4"; },
]) {
  const invalid = input();
  invalid.sources = structuredClone(sources);
  invalid.observations = structuredClone(observations);
  mutate(invalid);
  assert.throws(() => collectChannelEvidence(invalid), error => error instanceof ChannelEvidenceError && error.code === "UNSUPPORTED_EVIDENCE");
}
console.log("test_competitor_evidence_collector: PASS");
