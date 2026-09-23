#!/usr/bin/env node
// Slice D+E deterministic bridge test. Fully in-memory, deliberately not episode-shaped.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { produceRenderInput, RenderInputProducerError } from "./lib/render_input_producer.mjs";
import { projectLegacyData, serializeLegacyDataModule } from "./lib/legacy_data_serializer.mjs";
import { TimestampResolutionError, verifyResolvedItemTimestamps } from "./lib/timestamp_resolver.mjs";

const digest = (value) => crypto.createHash("sha256").update(value).digest("hex");
const row = (category, renderShape, renderRequired = true, extra = {}) => ({ category, renderShape, renderRequired, inEditorialScenes: category === "CREATIVE_AUTHORED", ...extra });
const fields = {
  itemGroup: row("DETERMINISTIC_DERIVATION", "text"), displayRank: row("DETERMINISTIC_DERIVATION", "number"),
  n: row("DETERMINISTIC_DERIVATION", "number"), cue: row("EXISTING_UPSTREAM", "text"), announce: row("DETERMINISTIC_DERIVATION", "number"), end: row("DETERMINISTIC_DERIVATION", "number"),
  name: row("EXISTING_UPSTREAM", "text"), img: row("DETERMINISTIC_DERIVATION", "path"), hold: row("CREATIVE_AUTHORED", "number", true, { source: "locked storyboard editorialScenes[] item decision" }),
  needsPlate: row("CREATIVE_AUTHORED", "boolean", true, { source: "locked storyboard editorialScenes[] item decision", editorialRequired: true }), stock: row("LEGACY_COMPATIBILITY_ONLY", "list", false, { emitFixed: [] }),
};
const slot = { required: true, copy: [], placement: ["start", "end"] };
const policy = { copyMinChars: 2, chapterIdPattern: "^ch[0-9]+_[a-z]+$" };
const contract = {
  contract: { schemaVersion: 1, exports: { DURATION: row("EXISTING_UPSTREAM", "number"), LOCKED_MEDIA_PATHS: row("EXISTING_UPSTREAM", "list"), SPECIAL: { slots: { recapWindow: slot } } } },
  top: { DURATION: row("EXISTING_UPSTREAM", "number"), LOCKED_MEDIA_PATHS: row("EXISTING_UPSTREAM", "list") },
  groups: { items: fields, chapters: { id: row("CREATIVE_AUTHORED", "text"), membership: row("CREATIVE_AUTHORED", "list"), start: row("DETERMINISTIC_DERIVATION", "number"), end: row("DETERMINISTIC_DERIVATION", "number") }, recap: { img: row("DETERMINISTIC_DERIVATION", "path"), name: row("DETERMINISTIC_DERIVATION", "text"), t: row("DETERMINISTIC_DERIVATION", "number") } },
  slots: { recapWindow: slot },
};
const sources = Object.fromEntries(["legacyDataContract", "storyboardFinal", "storyboardCompiled", "transcript", "scriptPackage", "mediaSelections", "mediaGeometry"].map((kind) => [kind, { file: `fixture/${kind}.json`, sha256: digest(kind) }]));
const input = (needsPlate = false, { finalSection = false } = {}) => ({
  episode: "EP742", contract, policy, sources,
  storyboardFinal: { durationSec: 120, editorialScenes: [
    { kind: "global", slot: "recapWindow", copy: {}, placement: { start: 80, end: 100 } },
    { kind: "chapter", id: "ch0_open", memberItemNumbers: [] }, { kind: "chapter", id: "ch1_items", memberItemNumbers: [3, 2] },
    { kind: "item", itemNumber: 3, copy: { hold: 3, needsPlate } }, { kind: "item", itemNumber: 2, copy: { hold: 3.5, needsPlate: !needsPlate } },
  ] },
  storyboardCompiled: { mediaRows: [
    { file: "assets/history/three.jpg", allocationId: "opaque_three-primary", treatmentId: "still-motion", treatmentParams: { motionTreatment: "slow-push" }, assetClass: "image", rightsPolicyId: "reviewed-media", qaProfileId: "still-motion-v1", treatmentRationale: "fixture still treatment" },
    { file: "assets/history/two.jpg", allocationId: "opaque_two-primary", treatmentId: "evidence-card", treatmentParams: {}, assetClass: "evidence", rightsPolicyId: "project-designed-sourced-claim", qaProfileId: "evidence-card-v1", treatmentRationale: "fixture evidence treatment" },
  ] },
  scriptBeats: [
    { id: "opaque_three", role: "item", itemGroup: "ranked", displayRank: 3 }, { id: "opaque_two", role: "item", itemGroup: "ranked", displayRank: 2 },
    ...(!finalSection ? [{ id: "recap_boundary", role: "recap" }] : []),
  ],
  entities: [
    { section: "opaque_three", subject: "Three", cue: "number three", startSec: 10 }, { section: "opaque_two", subject: "Two", cue: "number two", startSec: 50 },
    ...(!finalSection ? [{ section: "recap_boundary", subject: "Recap", cue: "recap", startSec: 80 }] : []),
  ],
  mediaSelections: { assets: [{ beatId: "opaque_three", file: "assets/history/three.jpg" }, { beatId: "opaque_two", file: "assets/history/two.jpg" }] },
  transcriptWords: [{ text: "number", norm: "number", start: 12, end: 12.2 }, { text: "three", norm: "three", start: 12.2, end: 12.4 }, { text: "number", norm: "number", start: 55, end: 55.2 }, { text: "two", norm: "two", start: 55.2, end: 55.4 }], corpus: "",
});

const doc = produceRenderInput(input(true));
assert.deepEqual(doc.items.map((item) => item.n), [3, 2], "ITEMS.n must come from explicit itemGroup/displayRank, not opaque ids");
assert.deepEqual(doc.items.map((item) => item.displayRank), [3, 2], "displayRank remains the semantic display value");
assert.deepEqual(doc.items.map((item) => item.needsPlate), [true, false], "authored needsPlate booleans must survive producer unchanged");
assert.deepEqual(doc.items.map((item) => item.hold), [3, 3.5], "authored hold values must survive producer unchanged");
assert.deepEqual(doc.items.map((item) => item.announce), [12, 55], "authoritative transcript word timing must resolve before serialization");
assert.deepEqual(doc.items.map((item) => item.end), [55, 80], "the last ranked item must end at the next canonical non-item section boundary, never episode duration");
assert.deepEqual(doc.treatments.map((row) => row.treatmentId), ["still-motion", "evidence-card"], "typed treatments must survive compiled S22 rows into render input");
assert.deepEqual(doc.treatments[0].treatmentParams, { motionTreatment: "slow-push" }, "treatmentParams must remain immutable data through the bridge");
const trueFinalSection = produceRenderInput(input(true, { finalSection: true }));
assert.equal(trueFinalSection.items.at(-1).end, 120, "only a final structural section may seed its final item end from DURATION");
assert.deepEqual(doc.lockedMediaPaths, ["assets/history/three.jpg", "assets/history/two.jpg"], "compiled mediaRows ordering is authoritative");
const bytes = serializeLegacyDataModule({ doc, contract, policy });
assert.equal(bytes, serializeLegacyDataModule({ doc: produceRenderInput(input(true)), contract, policy }), "same material render input must serialize to byte-identical data.mjs");
const serialized = await import(`data:text/javascript,${encodeURIComponent(bytes)}`);
const timestampVerified = verifyResolvedItemTimestamps({ items: serialized.ITEMS, words: input(true).transcriptWords });
assert.deepEqual(timestampVerified.map((item) => item.announce), doc.items.map((item) => item.announce), "post-serialization timestamp verifier agrees with producer-owned cue timing");
assert.equal(bytes, serializeLegacyDataModule({ doc, contract, policy }), "the actual verifier path leaves serialized data.mjs bytes unchanged");
const timingMismatch = serialized.ITEMS.map((item) => ({ ...item })); timingMismatch[0].announce += 0.01;
assert.throws(() => verifyResolvedItemTimestamps({ items: timingMismatch, words: input(true).transcriptWords }), TimestampResolutionError, "post-serialization timestamp verifier must reject a timing mismatch");
const projected = projectLegacyData({ doc, contract, policy });
assert.deepEqual(Object.keys(projected), ["DURATION", "LOCKED_MEDIA_PATHS", "ITEMS", "RECAP", "SPECIAL", "CHAPTERS"], "serializer emits exactly six legacy exports");
assert.deepEqual(projected.ITEMS.map((item) => item.needsPlate), [true, false], "needsPlate must survive render_input -> data.mjs unchanged");
assert.deepEqual(projected.ITEMS.map((item) => item.hold), [3, 3.5], "hold must survive render_input -> data.mjs unchanged");
assert.deepEqual(projected.CHAPTERS.map(({ start, end }) => ({ start, end })), doc.chapters.map(({ start, end }) => ({ start, end })), "serializer must preserve every CHAPTERS start/end unchanged");
assert.deepEqual(projected.RECAP.map(({ t }) => t), doc.recap.map(({ t }) => t), "serializer must preserve every RECAP.t unchanged");
assert.deepEqual(projected.SPECIAL.recapWindow, { ...doc.special.recapWindow.copy, ...doc.special.recapWindow.placement }, "serializer must preserve SPECIAL placement start/end unchanged");
const timingChanged = structuredClone(doc);
timingChanged.chapters[0].end += 1; timingChanged.chapters[1].start += 1;
assert.notEqual(bytes, serializeLegacyDataModule({ doc: timingChanged, contract, policy }), "material chapter timing mutation must change serialized data");
const changed = produceRenderInput(input(false));
assert.notEqual(bytes, serializeLegacyDataModule({ doc: changed, contract, policy }), "material needsPlate mutation must change data.mjs bytes");
const missing = input(true); delete missing.storyboardFinal.editorialScenes[3].copy.needsPlate;
assert.throws(() => produceRenderInput(missing), RenderInputProducerError, "missing authored needsPlate must fail rather than default");
for (const [label, mutate] of [
  ["hold", value => delete value.storyboardFinal.editorialScenes[3].copy.hold],
  ["global recap window", value => delete value.storyboardFinal.editorialScenes[0]],
  ["chapter membership", value => delete value.storyboardFinal.editorialScenes[2].memberItemNumbers],
]) {
  const invalid = input(true); mutate(invalid);
  assert.throws(() => produceRenderInput(invalid), RenderInputProducerError, `missing authored ${label} must fail closed`);
}
console.log("test_render_bridge: PASS (D/E producer + serializer)");
