#!/usr/bin/env node
import assert from "node:assert/strict";
import { validateOverlayDensityReadability } from "./lib/overlay_policy.mjs";
import { readFileSync } from "node:fs";
import {buildP10RenderedReviewIntent} from "./lib/rendered_beat_timing.mjs";

const wordAlignment = { words: [
  { wordId: "w-000001", text: "Ada", startMs: 0, endMs: 700 },
  { wordId: "w-000002", text: "Lovelace", startMs: 700, endMs: 1500 },
  { wordId: "w-000003", text: "worked", startMs: 1500, endMs: 2100 },
  { wordId: "w-000004", text: "here", startMs: 2100, endMs: 2800 },
] };
const title = { kind: "lower-third", entityId: "entity-ada", startWordId: "w-000001", endWordId: "w-000002", wordStartMs: 0, wordEndMs: 1500, cooldownGroup: "identity" };
assert.equal(validateOverlayDensityReadability([title], { wordAlignment }).valid, true, "entity-bound lower-third with enough aligned words passes");
assert.equal(validateOverlayDensityReadability([{ ...title, entityId: undefined }], { wordAlignment }).valid, false, "missing entity identity fails");
assert.equal(validateOverlayDensityReadability([{ ...title, wordEndMs: 700, endWordId: "w-000001" }], { wordAlignment }).valid, false, "unreadable dwell duration fails");
assert.equal(validateOverlayDensityReadability([{ ...title, wordEndMs: 1400 }], { wordAlignment }).valid, false, "stale alignment interval fails");

const pile = [0, 1, 2].map(index => ({ kind: "label", wordStartMs: 0, wordEndMs: 1200, cooldownGroup: `label-${index}` }));
assert.equal(validateOverlayDensityReadability(pile, { wordAlignment, maxSimultaneous: 2 }).valid, false, "excess simultaneous overlays fail density cap");
const spaced = [
  { kind: "arrow", wordStartMs: 0, wordEndMs: 800, cooldownGroup: "annotation" },
  { kind: "arrow", wordStartMs: 2000, wordEndMs: 2800, cooldownGroup: "annotation" },
];
assert.equal(validateOverlayDensityReadability(spaced, { wordAlignment, cooldownMs: 3000 }).valid, false, "cooldown violation fails");
assert.equal(validateOverlayDensityReadability([{ kind: "tracked-tag", sourceMediaHash: "a".repeat(64), wordStartMs: 0, wordEndMs: 800, trackingResult: null }], { wordAlignment }).valid, false, "tracked tags require a valid tracking result");
const trackingResult = JSON.parse(readFileSync(new URL("../fixtures/tracking/TrackingResultV1.valid.json", import.meta.url), "utf8"));
const trackedOverlay = { kind: "tracked-tag", selectedCandidateId: "candidate-1", sourceMediaHash: trackingResult.sourceMediaHash, trackerVersion: trackingResult.trackerVersion, trackingResult, confidence: trackingResult.confidence, coverage: trackingResult.coverage, transformMapping: trackingResult.transformMapping, wordStartMs: 0, wordEndMs: 800 };
assert.equal(validateOverlayDensityReadability([trackedOverlay], { wordAlignment }).valid, true, "fully bound tracked overlay passes");
assert.equal(validateOverlayDensityReadability([{ ...trackedOverlay, trackerVersion: "stale" }], { wordAlignment }).valid, false, "tracker version mismatch fails closed");
const clearanceIntent=buildP10RenderedReviewIntent({node:{nodeId:"label-node",kind:"visual",wordStartMs:0,wordEndMs:1500,treatmentParameters:{label:"Ada"}},alignment:wordAlignment,
  rhythmPolicy:{captionSafeArea:{x:0.1,y:0.78,width:0.8,height:0.12}},deliveryProfile:{video:{width:1920,height:1080}},overlay:{kind:"label",evidenceRefs:["protected-region:caption-safe-area"]}});
assert.equal(clearanceIntent.protectedRegions[0].kind,"caption","rendered overlay intent carries the approved caption safe area into clearance measurement");
assert.ok(clearanceIntent.protectedRegionRefs.includes("protected-region:caption-safe-area"),"clearance intent retains P07 protected-region evidence refs");
console.log("test_overlay_density_readability: PASS (tracking precondition, density, cooldown, identity, aligned readability)");
