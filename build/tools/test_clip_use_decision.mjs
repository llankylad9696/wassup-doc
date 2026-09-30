import assert from "node:assert/strict";
import { createClipUseDecision, validateClipUseDecision } from "./lib/clip_use_decision.mjs";

const base = {
  id: "clip-valid-1",
  sourceUrl: "https://example.org/source/clip",
  sourceTitle: "Recorded public hearing",
  sourceOwner: "City Council",
  sourceStartSec: 12,
  sourceEndSec: 20,
  sourceLengthSec: 100,
  usedStartSec: 4,
  usedEndSec: 12,
  rightsBasis: "licensed",
  rightsEvidence: "License grant covers online editorial video and reuse.",
  creditText: "CREDIT: City Council",
  mediaType: "video",
};
const make = override => createClipUseDecision({ ...base, ...override });

assert.equal(make({}).decision, "use");
assert.equal(make({ sourceAudioRetained: true, audioRights: "excluded" }).decision, "use-muted");
assert.match(make({ sourceAudioRetained: true, audioRights: "excluded" }).reasons.join(";"), /source-audio-must-always-be-stripped/);
assert.equal(make({ mediaType: "audio", audioRights: "excluded" }).decision, "reject");
assert.equal(make({ mediaType: "audio" }).decision, "use", "licensed audio assets may serve the dedicated music/SFX soundtrack lanes");
assert.equal(make({ sourceOwner: "YouTube" }).decision, "reject", "platform name is not the source owner");

const fairFactors = {
  purpose: "Our narration analyzes this specific clerk statement against the signed order.",
  natureKind: "factual",
  nature: "This is a factual public hearing statement with little creative expression.",
  amount: "The selected eight seconds show only the relevant date, not the speech's heart.",
  heartOfWorkUsed: false,
  marketEffect: "A short analysis excerpt does not provide a substitute for the full hearing.",
  substitutesForSource: false,
};
const fairUse = make({
  rightsBasis: "fair-use-assessed",
  rightsEvidence: null,
  sourceAudioRetained: true,
  narrationQuote: "The clerk identifies the date the public order was signed.",
  fourFactors: fairFactors,
});
assert.equal(fairUse.decision, "use-muted", "source audio is stripped even when assessment permits the video");
const fairUseMuted = make({
  rightsBasis: "fair-use-assessed", rightsEvidence: null, sourceAudioRetained: true, audioRights: "excluded",
  narrationQuote: fairUse.narrationQuote, fourFactors: fairFactors,
});
assert.equal(fairUseMuted.decision, "use-muted", "video can still be used when its unlicensed source track is excluded");
assert.equal(make({ mediaType: "audio" }).sourceAudioRetained, true);
assert.equal(make({ sourceAudioRetained: true }).sourceAudioRetained, false);
assert.equal(make({}).credit.text, "CREDIT: City Council");
assert.equal(make({}).credit.position, "bottom-left");
for (const key of ["purpose", "nature", "amount", "marketEffect"]) assert.ok(fairUse.fourFactors[key].length > 15, `${key} factor is recorded`);
assert.match(fairUse.fourFactors.purpose, /The clerk identifies the date/);
assert.match(fairUse.fourFactors.amount, /8 seconds of a 100-second source/);
assert.match(fairUse.fourFactors.amount, /heart used: no/);
assert.match(fairUse.notice, /does not grant permission/);
assert.doesNotThrow(() => validateClipUseDecision(fairUse));

const rejected = [
  ["music-or-performance-is-the-point", { musicOrPerformanceIsPoint: true }],
  ["sports-entertainment-source", { sportsEntertainment: true }],
  ["film-entertainment-source", { filmEntertainment: true }],
  ["television-entertainment-source", { televisionEntertainment: true }],
  ["full-segment-used", { isFullSegment: true }],
  ["clip-is-looped", { looped: true }],
  ["source-thumbnail-or-hook-used", { sourceThumbnailOrHook: true }],
  ["content-id-music-residual", { contentIdMusicResidual: true }],
];
for (const [reason, flag] of rejected) {
  const record = make({ flags: flag });
  assert.equal(record.decision, "reject", reason);
  assert.ok(record.reasons.includes(reason), reason);
}
assert.equal(make({ privateIndividual: true }).decision, "reject");
assert.equal(make({ sourceStartSec: 0, sourceEndSec: 100, sourceLengthSec: 100 }).decision, "reject");
assert.equal(make({ rightsBasis: "fair-use-assessed", narrationQuote: fairUse.narrationQuote, fourFactors: { ...fairFactors, substitutesForSource: true } }).decision, "reject");

console.log("clip use decision fixture tests passed");
