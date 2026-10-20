import assert from "node:assert/strict";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {buildDeliveryRightsPacket, validateDeliveryRightsPacket} from "./lib/youtube_packaging.mjs";
import {buildStudioSheet} from "./lib/studio_upload_sheet.mjs";

const episode = assertFixtureEpisode("EP" + 9 + "98", "create W698e P12 rights fixture");
const finalSha256 = "a".repeat(64);

function studioPackage(rightsPacket) {
  const title = "A fixture title";
  const chapter = {timestamp: "00:00", title: "Opening", startSec: 0};
  return {
    episodeId: episode,
    artifacts: {
      creditsMarkdown: {path: `videos/${episode}/delivery/credits.md`},
      captionsSrt: {path: `videos/${episode}/${episode}.srt`, sha256: "b".repeat(64)},
      captionsVtt: {path: `videos/${episode}/${episode}.vtt`, sha256: "c".repeat(64)},
    },
    verifiedArtifacts: {
      final: {path: `videos/${episode}/${episode}_FINAL.mp4`, sha256: finalSha256},
      thumbnailsList: [1, 2, 3].map(index => ({variantId: `Variant ${index}`, path: `videos/${episode}/thumb-${index}.jpg`, sha256: String(index).repeat(64)})),
      youtubeMetadata: {value: {titleVariants: [title], description: "Fixture description.\n\nChapters\n00:00 Opening", tags: ["fixture"], categoryId: "27", language: "en-GB"}},
      platformComplianceReceipt: {value: {madeForKids: false, containsSyntheticMedia: false}},
      chapters: {value: {chapters: [chapter]}},
      endScreen: {value: {window: {startSec: 10, endSec: 30}, reservedSlots: []}},
      cards: {value: {recommended: []}},
      pinnedCommentDraft: {value: "Which detail stood out to you?"},
      captionsSrt: {path: `videos/${episode}/${episode}.srt`, sha256: "b".repeat(64)},
      captionsVtt: {path: `videos/${episode}/${episode}.vtt`, sha256: "c".repeat(64)},
      rightsJson: {value: rightsPacket},
    },
  };
}

const reviewed = buildDeliveryRightsPacket({
  episode,
  finalSha256,
  clipRecords: [{id: "archive-photo-17", mediaType: "image", rightsBasis: "fair-use-assessed", rightsEvidence: "Transformative excerpt assessment recorded.",
    source: {title: "Archive photograph", owner: "City Archive", url: "https://archive.example/items/17"}}],
  sfxManifest: {cues: [{id: "factory-room-tone", kind: "ambience", title: "Factory room tone", rightsBasis: "cc-by", sourceUrl: "https://audio.example/room-tone", rightsStatus: "review-required", rightsReason: "Confirm the source page terms."}]},
  dataItems: [{id: "river-gauge-1902", title: "River gauge data", attribution: "Hydrology Office", license: "public-domain", url: "https://data.example/gauge/1902",
    status: "review-required", reason: "Confirm the data page's reuse statement."}],
});
assert.equal(reviewed.assets.find(row => row.id === "archive-photo-17").status, "human-review-required");
assert.equal(reviewed.assets.find(row => row.id === "factory-room-tone").class, "ambience");
assert.equal(reviewed.assets.find(row => row.id === "river-gauge-1902").class, "data");
assert.equal(validateDeliveryRightsPacket(reviewed), reviewed, "review states with a basis, reason, and source URL are allowed");

for (const row of [
  {id: "unknown-rights-state", status: "unknown", rightsBasis: "cc-by", sourceUrl: "https://source.example/unknown"},
  {id: "missing-rights-state", rightsBasis: "cc-by", sourceUrl: "https://source.example/missing"},
  {id: "unknown-rights-basis", status: "recorded", rightsBasis: "unknown", rightsEvidence: "A rights page was captured.", sourceUrl: "https://source.example/unknown-basis"},
  {id: "missing-rights-basis", status: "recorded", rightsEvidence: "A rights page was captured.", sourceUrl: "https://source.example/no-basis"},
  {id: "invalid-review-url", status: "review-required", rightsBasis: "cc-by", reason: "Confirm source terms.", sourceUrl: "not-a-source-url"},
]) {
  assert.throws(() => validateDeliveryRightsPacket({assets: [row]}), error => error.code === "RIGHTS_REJECT" && error.message.includes(row.id));
}

const reviewSheet = buildStudioSheet({episode, packageDoc: studioPackage(reviewed)});
const rightsSection = reviewSheet.split("## Rights to confirm before upload\n")[1].split("\n\n## Checklist")[0];
for (const value of ["Archive photograph", "City Archive", "fair-use-assessed", "Fair use requires human review", "https://archive.example/items/17",
  "Factory room tone", "Confirm the source page terms.", "https://audio.example/room-tone", "River gauge data", "public-domain", "Hydrology Office",
  "Confirm the data page's reuse statement.", "https://data.example/gauge/1902"]) assert.ok(rightsSection.includes(value), `rights section includes ${value}`);
for (const item of ["Archive photograph", "Factory room tone", "River gauge data"]) assert.ok(reviewSheet.includes(`- [ ] Confirm rights for ${item}`));

const recorded = buildDeliveryRightsPacket({
  episode,
  finalSha256,
  clipRecords: [{id: "recorded-photo", rightsBasis: "public-domain", rightsEvidence: "Rights record captured.", source: {title: "Recorded photograph", url: "https://archive.example/items/recorded"}}],
  musicManifest: {cues: [{id: "recorded-score", title: "Recorded score", license: "generated-user-authorized", sourceUrl: "https://audio.example/score"}]},
  dataItems: [{id: "recorded-gauge", title: "Recorded gauge values", license: "public-domain", attribution: "Hydrology Office", url: "https://data.example/gauge/recorded"}],
});
validateDeliveryRightsPacket(recorded);
// Real P09 music cues carry a generation receipt (music_candidate_manifest rights) and no source URL.
const generated = buildDeliveryRightsPacket({episode, finalSha256, musicManifest: {cues: [{id: "score-1", title: "Generated score",
  rights: {basis: "generated", provider: "ai33", model: "music-v2", generatedAt: "2026-10-20T00:00:00Z", requestId: "task-123"}}]}});
assert.equal(generated.assets[0].status, "recorded");
validateDeliveryRightsPacket(generated);
assert.throws(() => validateDeliveryRightsPacket({assets: [{...generated.assets[0], requestId: null}]}), error => error.code === "RIGHTS_REJECT");
assert.ok(recorded.assets.every(row => row.status === "recorded"));
const recordedSheet = buildStudioSheet({episode, packageDoc: studioPackage(recorded)});
const recordedRightsSection = recordedSheet.split("## Rights to confirm before upload\n")[1].split("\n\n## Checklist")[0];
assert.equal(recordedRightsSection, "None");

console.log("p12-rights-complete-or-listed: unknown or missing rights fail naming the item; review-required items appear before upload; recorded rights show None");
