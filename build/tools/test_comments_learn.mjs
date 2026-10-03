#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import { analyzeCommentBatch, buildYtDlpCommentArgs, collectChannelComments, fetchVideoCommentPayloadYtDlp, normalizeCommentRows } from "./lib/comments_learn.mjs";
import { appendCommentLearningProfile, learnRetention } from "./lib/retention_feedback.mjs";
import { checkRetention } from "./lib/retention_check.mjs";

const videoId = "vid001";
const fixtureRows = [
  { text: "Please make a video about the Panama Canal expansion.", likes: 12, video_id: videoId, author: "Viewer One", author_url: "https://youtube.com/@viewer" },
  { text: "This AI voice is hard to listen to.", likes: 8, video_id: videoId },
  { text: "The maps were great and this was easy to understand.", likes: 6, video_id: videoId },
  { text: "Why did engineers choose that route?", likes: 4, video_id: videoId },
  { text: "Actually, the turbine was installed in 1973, not 1968.", likes: 3, video_id: videoId },
  { text: "I didn't need this fascinating story telling three times.", likes: 2, video_id: videoId },
  { text: "Could you make another video about the Panama Canal expansion?", likes: 1, video_id: "vid002" },
];

const cleanRows = normalizeCommentRows(fixtureRows);
assert.deepEqual(Object.keys(cleanRows[0]).sort(), ["likes", "text", "video_id"]);
assert.equal(cleanRows.length, 7);
assert.equal(normalizeCommentRows(Array.from({ length: 600 }, (_, index) => ({ text: `row ${index}`, video_id: videoId })), { maxComments: 1000 }).length, 600,
  "channel aggregation may exceed the per-video 500-comment cap");

const analysis = analyzeCommentBatch(cleanRows);
assert.equal(analysis.topicRequests[0].topic, "the Panama Canal expansion");
assert.equal(analysis.topicRequests[0].count, 2);
assert.equal(analysis.complaints["ai-voice"].count, 1);
assert.equal(analysis.praise.visuals.count, 1);
assert.equal(analysis.praise["clear-explanation"].count, 1);
assert.equal(analysis.complaints.repetition.count, 1);
assert.equal(analysis.questions.count, 2);
assert.equal(analysis.factualCorrections.count, 1);
assert(analysis.advisories.some(row => row.category === "topic-request" && row.pattern === "the-panama-canal-expansion"));
assert(analysis.advisories.some(row => row.id === "youtube-comments:complaint:ai-voice") === false,
  "single comments remain evidence in analysis but do not become a learned advisory");

const ytArgs = buildYtDlpCommentArgs(videoId, 500);
assert(ytArgs.includes("--ignore-config") && ytArgs.includes("--skip-download") && ytArgs.includes("--write-comments"));
assert(ytArgs.includes("youtube:max_comments=500;comment_sort=top"));
assert(!ytArgs.some(value => /cookie|login|password|username/i.test(value)));
const ytFixture = fetchVideoCommentPayloadYtDlp(videoId, {
  root: process.cwd(),
  env: { YT_DLP_PATH: process.execPath },
  spawnSyncImpl: (_binary, args, options) => {
    assert.equal(options.encoding, "utf8", "yt-dlp JSON is decoded as UTF-8");
    assert(args.includes("--ignore-config"));
    return { status: 0, stdout: JSON.stringify({ id: videoId, title: "Fixture café", comments: [{ text: "café", like_count: 7, author: "must not persist" }] }), stderr: "" };
  },
});
assert.equal(ytFixture.title, "Fixture café");
assert.deepEqual(ytFixture.comments, [{ text: "café", likes: 7, video_id: videoId }]);

const requested = [];
const fetchImpl = async url => {
  requested.push(new URL(url));
  const endpoint = new URL(url).pathname.split("/").at(-1);
  const body = endpoint === "channels"
    ? { items: [{ contentDetails: { relatedPlaylists: { uploads: "uploads-fixture" } } }] }
    : endpoint === "playlistItems"
      ? { items: [{ contentDetails: { videoId } }] }
      : { items: [{ snippet: { topLevelComment: { snippet: { textDisplay: "A public fixture comment.", likeCount: 5, authorDisplayName: "Must be dropped", authorChannelUrl: "https://youtube.com/@must-drop" } } } }] };
  return { ok: true, status: 200, json: async () => body };
};
const batch = await collectChannelComments({ channelUrl: "@fixture-channel", maxVideos: 2, maxComments: 1, apiKey: "fixture-key-never-sent-to-network", fetchImpl, sleep: async () => {} });
assert.equal(batch.provider, "youtube-data-api");
assert.equal(batch.comments.length, 1);
assert.deepEqual(Object.keys(batch.comments[0]).sort(), ["likes", "text", "video_id"]);
assert.equal(requested.find(url => url.pathname.endsWith("commentThreads")).searchParams.get("order"), "relevance",
  "Data API relevance order is the documented top-comment order");
assert(requested.every(url => url.hostname === "www.googleapis.com"));

const oldProfile = {
  schemaVersion: 1,
  channel: "fixture-channel",
  retentionAdvisories: [{ feature: "kind:setup", message: "Retention guidance stays." }],
  commentAdvisories: [{ id: "youtube-comments:praise:story", source: "youtube-comments", rankScore: 1, message: "Prior comment guidance stays." }],
  advisories: [],
};
const learning = {
  provider: "youtube-data-api",
  commentCount: analysis.commentCount,
  videoCount: analysis.videoCount,
  videoIds: analysis.videoIds,
  corpusSha256: analysis.corpusSha256,
  categoryCounts: { complaints: { "ai-voice": 1 } },
  advisories: [{ id: "youtube-comments:complaint:ai-voice", category: "complaint", pattern: "ai-voice", rankScore: 1, message: "Review voice delivery." }],
};
const merged = appendCommentLearningProfile({ channel: "fixture-channel", existingProfile: oldProfile, learning, updatedAt: "2026-09-25T00:00:00.000Z" });
assert.equal(merged.commentAdvisories.length, 2);
assert.equal(merged.retentionAdvisories[0].message, "Retention guidance stays.");
assert.equal(merged.advisories.length, 3);

const policy = JSON.parse(fs.readFileSync("build/config/retention_policy.json", "utf8"));
const fixtureEpisode = `EP${"9".repeat(2)}0`;
const transcript = {
  artifactType: "NarrationAlignmentV1",
  schemaVersion: "1.0.0",
  audio: { sha256: "a".repeat(64), durationMs: 10000, sampleRateHz: 48000 },
  words: [{ wordId: "w-000001", text: "Hello", startMs: 0, endMs: 400, confidence: 0.99 }],
  chapters: [],
  provenance: {
    source: "S05", retained: true,
    sourceArtifactPath: `videos/${fixtureEpisode}/build/transcript/audio.json`,
    sourceArtifactHash: "b".repeat(64), adapter: "narration-alignment-v1", adapterVersion: "1.0.0",
    engineCommit: "c".repeat(40), inputFingerprint: "d".repeat(64),
  },
};
const retained = learnRetention({
  retentionExport: { schemaVersion: 1, channel: "fixture-channel", videoId: "retention-video", durationSec: 10, points: [{ timeSec: 0, retentionPct: 100 }, { timeSec: 10, retentionPct: 80 }] },
  transcript,
  storyboard: { beats: [{ id: "setup", kind: "setup", startSec: 0, endSec: 10, narration: "Hello viewers." }] },
  channel: "fixture-channel", existingProfile: merged, policy,
});
assert(retained.profile.advisories.some(row => row.id === "youtube-comments:complaint:ai-voice"),
  "W35 retention updates preserve comment advisories for retention_check");
assert.equal(retained.profile.commentLearning.corpusSha256, analysis.corpusSha256);
const learnedReport = checkRetention({ text: "Why does this structure matter? We will explain the mechanism and show the answer.", learnedProfile: retained.profile, expectedChannel: "fixture-channel", adaptiveContract: { values: { sections: { body: { voice: { wordsPerMinute: [130, 155] } } } } } });
assert(learnedReport.learnedAdvisories.some(row => row.message === "Review voice delivery."),
  "W35 retention_check surfaces comment guidance as advisory text");

console.log(`test_comments_learn: PASS rows=${analysis.commentCount} topicRequests=${analysis.topicRequests.length} mergedAdvisories=${merged.advisories.length}`);
