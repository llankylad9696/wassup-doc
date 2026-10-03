import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bindTreatmentPrecompute, TreatmentPrecomputeError } from "./lib/render_input_producer.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("treatment-binding-");
const testEpisode = `EP${"9".repeat(2)}0`;
const write = (relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value); return relative; };
const sha = relative => crypto.createHash("sha256").update(fs.readFileSync(path.join(root, relative))).digest("hex");
const cache = (relative, value) => { write(relative, JSON.stringify(value)); return { cacheFile: path.join(root, relative), cacheKey: "k".repeat(64), ...value }; };

const image = write("assets/still.jpg", "fixture-still");
const focus = bindTreatmentPrecompute({
  allocationId: "still-1", file: image, treatmentId: "still-motion", treatmentParams: {},
  treatmentLadder: [{ treatmentId: "still-motion", status: "selected", params: {}, reason: "still" }],
}, { root, episode: testEpisode, adapters: { stillFocus: () => cache(`build/runtime/media-cache/treatments/${testEpisode}/still-focus/focus.json`, { ok: true, focus: { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }, imageSha256: sha(image) }) } });
assert.equal(focus.selected, "still-motion");
assert.deepEqual(focus.row.treatmentParams.focus, { x: 0.1, y: 0.2, w: 0.5, h: 0.4 });
assert.equal(focus.row.treatmentLadder[0].status, "selected");

const video = write("assets/action.mp4", "fixture-video");
const trackingFallback = bindTreatmentPrecompute({
  allocationId: "track-1", file: video, treatmentId: "tracked-annotation", treatmentParams: {},
  treatmentLadder: [
    { treatmentId: "tracked-annotation", status: "selected", params: {}, reason: "tracked" },
    { treatmentId: "still-motion", status: "ineligible", params: {}, reason: "fallback" },
  ],
  reviewGrounding: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, timelineStartSec: 0, timelineEndSec: 2,
}, { root, episode: testEpisode, adapters: {
  subjectTracking: () => { throw Object.assign(new Error("lost"), { code: "TRACK_LOST" }); },
  stillFocus: () => cache(`build/runtime/media-cache/treatments/${testEpisode}/still-focus/fallback.json`, { ok: true, focus: { x: 0, y: 0, w: 1, h: 1 }, imageSha256: sha(video) }),
} });
assert.equal(trackingFallback.selected, "still-motion");
assert.match(trackingFallback.row.treatmentLadder.find(row => row.treatmentId === "tracked-annotation").reason, /TRACK_LOST/);
assert.equal(trackingFallback.row.treatmentRationale, "fallback", "fallback promotion must carry the selected rung rationale");

const geo = bindTreatmentPrecompute({
  allocationId: "geo-1", file: image, treatmentId: "map-route", treatmentParams: { geodataBinding: { bundleFile: "missing.pmtiles", sha256: "a".repeat(64) } },
  treatmentLadder: [
    { treatmentId: "map-route", status: "selected", params: { geodataBinding: { bundleFile: "missing.pmtiles", sha256: "a".repeat(64) } }, reason: "map" },
    { treatmentId: "still-motion", status: "ineligible", params: {}, reason: "fallback" },
  ],
}, { root, episode: testEpisode, adapters: { stillFocus: () => cache(`build/runtime/media-cache/treatments/${testEpisode}/still-focus/geo-fallback.json`, { ok: true, focus: { x: 0, y: 0, w: 1, h: 1 }, imageSha256: sha(image) }) } });
assert.equal(geo.selected, "still-motion");
assert.match(geo.row.treatmentLadder.find(row => row.treatmentId === "map-route").reason, /GEODATA_BUNDLE_MISSING/);

const model = write("assets/object.glb", "fixture-model");
const contact = write("assets/object-contact.png", "fixture-contact");
const attestation = write("assets/object-review.json", JSON.stringify({ status: "passed", modelSha256: sha(model), contactSheetSha256: sha(contact) }));
const objectBound = bindTreatmentPrecompute({
  allocationId: "object-1", file: image, treatmentId: "object-3d", treatmentParams: { modelFile: model, modelSha256: sha(model), contactSheetFile: contact, contactSheetSha256: sha(contact), reviewAttestationFile: attestation },
  treatmentLadder: [{ treatmentId: "object-3d", status: "selected", params: {}, reason: "model" }],
}, { root, episode: testEpisode });
assert.equal(objectBound.selected, "object-3d");
assert.equal(objectBound.row.treatmentParams.modelSha256, sha(model));

assert.throws(() => bindTreatmentPrecompute({
  allocationId: "bad-3d", file: image, treatmentId: "object-3d", treatmentParams: { modelFile: model, modelSha256: sha(model), contactSheetFile: contact, contactSheetSha256: sha(contact), reviewAttestationFile: "missing.json" },
  treatmentLadder: [{ treatmentId: "object-3d", status: "selected", params: {}, reason: "model" }],
}, { root, episode: testEpisode }), error => error instanceof TreatmentPrecomputeError && error.code === "TREATMENT_LADDER_EXHAUSTED");

removeTempDirSafe(root);
console.log("test_treatment_precompute: PASS (focus, tracking fallback, geodata fallback, 3D attestation)");
