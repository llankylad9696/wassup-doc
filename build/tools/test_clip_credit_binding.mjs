import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildStoryboardClipUseDecisions, collectStoryboardClipUse } from "./lib/clip_credit_binding.mjs";
import {validateSourceCreditPlacement,sourceCreditCollisionErrors,renderedSourceCreditCoverageErrors} from "./lib/source_credit_layout.mjs";
import {resolveDomainStrategy} from "./lib/domain_strategy.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const engineRoot=process.cwd();
const defaultCreditStyle=resolveDomainStrategy(engineRoot,{channelProfile:{domain_strategy:"generic"}}).sourcing.sourceCreditOverlay;
assert.equal(defaultCreditStyle.position,"bottom-left");
assert.equal(defaultCreditStyle.fontPxAt1080p,19);
assert.equal(defaultCreditStyle.opacity,0.63);
assert.equal(defaultCreditStyle.background,"none");
const channelCreditStyle=resolveDomainStrategy(engineRoot,{channelProfile:{domain_strategy:"generic",sourceCreditOverlay:{fontPxAt1080p:20,opacity:0.61}}}).sourcing.sourceCreditOverlay;
assert.equal(channelCreditStyle.fontPxAt1080p,20,"channel config may set the credit label style");
assert.equal(channelCreditStyle.opacity,0.61);
assert.throws(()=>resolveDomainStrategy(engineRoot,{channelProfile:{domain_strategy:"generic",sourceCreditOverlay:{position:"top-left"}}}),/lower-left/,
  "the per-channel config cannot weaken the fixed lower-left credit rule");
const root = makeTestTempDir("clip-credit-binding-");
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
    { file: `assets/credited_excerpts/${fixtureEpisode}/excerpt.mp4`, sourceUrl: "https://example.org/excerpt", sourceTitle: "Licensed demonstration", sourceChannel: "Maker Channel", sourceStartSec: 14, sourceEndSec: 18, sourceLengthSec: 240, rightsBasis: "creator-permission", rightsEvidence: "Written permission for this four-second excerpt.", creditText: "CREDIT: Maker Channel", fileSha256: sha(excerpt) },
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
  assert.equal(storyboard.beats[0].media.creditOverlay.position, "bottom-left");
  assert.equal(storyboard.beats[0].media.muted, true, "third-party source audio is always stripped");
  assert.equal(decisions[0].sourceAudioRetained, false);
  assert.match(decisions[0].credit.text, /^CREDIT: /);
  assert.equal(storyboard.beats[0].media.creditOverlay.visible, true);
  assert.equal(collectStoryboardClipUse({ storyboard }).records.length, 2);
  assert.match(decisions[0].fourFactors.purpose, /witness names the date/);
  assert.equal(decisions[0].source.url, "https://youtube.com/watch?v=public");

  const renderedVideo={id:"media-hearing",creditFor:"media-hearing",creditRequired:true,start:2,dur:4,muted:true,sourceAudioPolicy:"stripped"};
  const renderedCredit={id:"media-hearing_credit",creditFor:"media-hearing",sourceCredit:true,layoutRole:"source-credit",creditPosition:"bottom-left",start:2,dur:4,text:"CREDIT: Civic Channel",l:192,t:887,w:180,h:29};
  assert.deepEqual(validateSourceCreditPlacement(renderedCredit),[],"measured lower-left source label sits above captions within title-safe bounds");
  assert.deepEqual(renderedSourceCreditCoverageErrors([renderedVideo],[renderedCredit]),[],"render QA binds the full-duration credit and stripped-audio marker to its excerpt");
  assert.ok(renderedSourceCreditCoverageErrors([renderedVideo],[]).some(error=>/full-duration lower-left CREDIT/.test(error)),"render QA fails when an excerpt loses its label");
  assert.ok(renderedSourceCreditCoverageErrors([{...renderedVideo,muted:false}], [renderedCredit]).some(error=>/source audio is not stripped/.test(error)),"render QA fails when source audio is not muted from the output mix");
  assert.ok(validateSourceCreditPlacement({...renderedCredit,t:910}).some(error=>/caption quiet zone/.test(error)),"credit placement fails when it enters the subtitle-safe caption zone");
  assert.equal(sourceCreditCollisionErrors([renderedCredit,{id:"data-callout",sourceCredit:false,start:3,dur:2,l:190,t:890,w:200,h:60}]).length,1,"render QA detects lower-left source-credit/callout collisions");
  const renderer=fs.readFileSync(new URL("../gen.mjs",import.meta.url),"utf8");
  assert.match(renderer,/data-layout-role="source-credit"/);
  assert.match(renderer,/data-credit-audio-policy="stripped"/);

  const missingOverlay = structuredClone(storyboard);
  delete missingOverlay.beats[0].media.creditOverlay;
  assert.throws(() => collectStoryboardClipUse({ storyboard: missingOverlay }), /persistent lower-left credit overlay is missing/);

  const residual = structuredClone(storyboard);
  residual.clipUseDecisions = [];
  residual.beats[0].media.clipUseAssessment.flags = { contentIdMusicResidual: true };
  assert.throws(() => buildStoryboardClipUseDecisions({ root, storyboard: residual }), /content-id-music-residual/);
  console.log("clip credit binding fixture tests passed");
} finally {
  removeTempDirSafe(root);
}
