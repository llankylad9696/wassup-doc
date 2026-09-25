import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildStoryboardClipUseDecisions, collectStoryboardClipUse } from "./lib/clip_credit_binding.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "clip-credit-binding-"));
const fixtureEpisode = ["EP", "999"].join("");
const put = (relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value); return file; };
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
try {
  const video = put("assets/history/public-hearing.mp4", "fixture video bytes");
  const excerpt = put(`assets/credited_excerpts/${fixtureEpisode}/excerpt.mp4`, "fixture excerpt bytes");
  const manifest = { schemaVersion: 2, assets: [
    { name: "public_hearing", file: "assets/history/public-hearing.mp4", source: "youtube", sourceUrl: "https://youtube.com/watch?v=public", title: "Public hearing", creator: "Civic Channel", sourceStartSec: 30, sourceEndSec: 38, actualMedia: { duration: 90, streams: [{ codec_type: "audio" }] }, rightsBasis: "transformative-commentary-use", rightsEvidence: "Source page and reviewed channel identity recorded.", attribution: "Source: @CivicChannel", clipUseAssessment: {
      commentaryPurpose: "Compare this witness statement with the dated public order.", narrationQuote: "The witness names the date of the public order.", natureKind: "factual", natureNote: "The source is a factual public hearing statement.", amountAssessment: "Eight seconds quote the date only, not the speech's heart.", heartOfWorkUsed: false, marketEffect: "The excerpt does not act as a substitute for the complete hearing.", substitutesForSource: false,
    } },
  ] };
  put("assets/history/history_manifest.json", JSON.stringify(manifest));
  put("assets/credited_excerpts/manifest.json", JSON.stringify({ schemaVersion: 1, assets: [
    { file: `assets/credited_excerpts/${fixtureEpisode}/excerpt.mp4`, sourceUrl: "https://example.org/excerpt", sourceTitle: "Licensed demonstration", sourceChannel: "Maker Channel", sourceStartSec: 14, sourceEndSec: 18, sourceLengthSec: 240, rightsBasis: "creator-permission", rightsEvidence: "Written permission for this four-second excerpt.", creditText: "Source: @MakerChannel", fileSha256: sha(excerpt) },
  ] }));
  const assessment = manifest.assets[0].clipUseAssessment;
  const storyboard = {
    episode: fixtureEpisode, durationSec: 12,
    beats: [
      { id: "hearing-beat", timelineStartSec: 0, timelineEndSec: 8, media: { file: "assets/history/public-hearing.mp4", fileSha256: sha(video), mediaType: "video", timelineStartSec: 0, timelineEndSec: 8, clipIn: 30, clipOut: 38, sourceLengthSec: 90, source: "history", audioRights: "excluded", clipUseAssessment: assessment } },
      { id: "excerpt-beat", timelineStartSec: 8, timelineEndSec: 12, media: { file: `assets/credited_excerpts/${fixtureEpisode}/excerpt.mp4`, fileSha256: sha(excerpt), mediaType: "video", timelineStartSec: 8, timelineEndSec: 12, clipIn: 14, clipOut: 18, sourceLengthSec: 240, source: "credited-excerpt", rightsBasis: "creator-permission", rightsEvidence: "Written permission for this four-second excerpt." } },
    ],
    audioAllocations: [],
  };
  const decisions = buildStoryboardClipUseDecisions({ root, storyboard, scriptBeats: [{ id: "hearing-beat", narration: assessment.narrationQuote }] });
  storyboard.clipUseDecisions = decisions;
  assert.equal(decisions.length, 2);
  assert.equal(decisions[0].decision, "use-muted");
  assert.equal(decisions[1].decision, "use");
  assert.equal(storyboard.beats[1].media.creditOverlay.requiredForEntireClip, true);
  assert.equal(storyboard.beats[0].media.creditOverlay.visible, true);
  assert.equal(collectStoryboardClipUse({ storyboard }).records.length, 2);
  assert.match(decisions[0].fourFactors.purpose, /witness names the date/);
  assert.equal(decisions[0].source.url, "https://youtube.com/watch?v=public");

  const missingOverlay = structuredClone(storyboard);
  delete missingOverlay.beats[0].media.creditOverlay;
  assert.throws(() => collectStoryboardClipUse({ storyboard: missingOverlay }), /on-screen credit overlay is missing/);

  const residual = structuredClone(storyboard);
  residual.clipUseDecisions = [];
  residual.beats[0].media.clipUseAssessment.flags = { contentIdMusicResidual: true };
  assert.throws(() => buildStoryboardClipUseDecisions({ root, storyboard: residual }), /content-id-music-residual/);
  console.log("clip credit binding fixture tests passed");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
