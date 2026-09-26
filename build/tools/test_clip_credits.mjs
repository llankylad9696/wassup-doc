import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClipUseDecision } from "./lib/clip_use_decision.mjs";
import { buildDisputePacket, buildSourcesCreditsSection, formatClipCreditLine, writeDisputePacket } from "./lib/clip_credits.mjs";

const base = { id: "clip-credits-1", sourceUrl: "https://example.org/source", sourceTitle: "Civic hearing", sourceOwner: "City Council", sourceStartSec: 15, sourceEndSec: 23, sourceLengthSec: 300, usedStartSec: 40, usedEndSec: 48, rightsBasis: "licensed", rightsEvidence: "Written license covers this excerpt.", creditText: "Source: City Council", mediaType: "video" };
const licensed = createClipUseDecision(base);
assert.equal(formatClipCreditLine(licensed), "Source: City Council");
const licensedSection = buildSourcesCreditsSection([licensed]);
assert.match(licensedSection, /Sources & credits/);
assert.match(licensedSection, /00:00:40\.000–00:00:48\.000 in this video/);
assert.match(licensedSection, /“Civic hearing” by City Council/);
assert.match(licensedSection, /https:\/\/example\.org\/source/);
assert.match(licensedSection, /source 00:00:15\.000–00:00:23\.000/);
assert.doesNotMatch(licensedSection, /Used for commentary and news reporting \(fair use\)/);

const fair = createClipUseDecision({ ...base, id: "clip-credits-2", rightsBasis: "fair-use-assessed", rightsEvidence: null, narrationQuote: "The chair dates the order.", fourFactors: {
  purpose: "The narration analyzes this exact chair statement against the record.", natureKind: "factual", nature: "This is a factual government meeting statement.", amount: "Eight seconds quote a date, not the source's heart.", heartOfWorkUsed: false, marketEffect: "This excerpt cannot substitute for the complete meeting.", substitutesForSource: false,
} });
const fairSection = buildSourcesCreditsSection([fair]);
assert.match(fairSection, /Used for commentary and news reporting \(fair use\)/);
const fixtureEpisode = ["EP", "999"].join("");
const packet = buildDisputePacket({ episode: fixtureEpisode, records: [fair] });
assert.equal(packet.json.clips.length, 1);
assert.equal(packet.json.clips[0].source.inSec, 15);
assert.equal(packet.json.clips[0].source.outSec, 23);
assert.equal(packet.json.clips[0].ourTimestamps.start, 40);
assert.equal(packet.json.clips[0].creditShown, "Source: City Council");
assert.equal(packet.json.clips[0].attributionIsPermission, false);
assert.match(packet.markdown, /Market effect:/);
assert.match(packet.markdown, /does not grant permission/);

const root = fs.mkdtempSync(path.join(os.tmpdir(), "clip-dispute-packet-"));
try {
  const rename = fs.renameSync;
  let attempts = 0;
  fs.renameSync = (...args) => {
    attempts += 1;
    if (attempts === 1) throw Object.assign(new Error("transient Windows lock"), {code: "EPERM"});
    return rename(...args);
  };
  let written;
  try { written = writeDisputePacket({ root, episode: fixtureEpisode, records: [licensed, fair] }); }
  finally { fs.renameSync = rename; }
  assert.equal(attempts, 3, "dispute packet publication retries a transient rename lock through the shared helper");
  const jsonFile = path.join(written.directory, "dispute_packet.json"), mdFile = path.join(written.directory, "dispute_packet.md");
  assert.deepEqual(JSON.parse(fs.readFileSync(jsonFile, "utf8")).clips.map(row => row.id), [licensed.id, fair.id]);
  assert.match(fs.readFileSync(mdFile, "utf8"), /Source interval: 00:00:15\.000–00:00:23\.000/);
  assert.throws(() => writeDisputePacket({ root, episode: `../${fixtureEpisode}`, records: [] }), /valid episode id/);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log("clip credits and dispute packet fixture tests passed");
