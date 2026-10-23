#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildInsights, mergeInsights } from "./lib/audience_insights.mjs";
import { runAudienceInsightsCli } from "./audience_insights.mjs";
import { analyzeCommentBatch } from "./lib/comments_learn.mjs";

const now = "2026-10-20T10:00:00.000Z";
const rows = Array.from({ length: 45 }, (_, index) => ({
  text: `What changed in stage ${index}?`,
  likes: index,
  video_id: `video_${String(index).padStart(6, "0")}`,
}));
rows.push(
  { text: "One correction: the year was not 1964.", likes: 19, video_id: "correct001" },
  { text: `Actually, that's not true. ${"supporting detail ".repeat(24)}`, likes: 12, video_id: "correct002" },
  { text: "This sounds like a robotic voice.", likes: 13, video_id: "complnt001" },
  { text: "Please make a video about bridge failures.", likes: 17, video_id: "request001" },
);

function testBuildInsights() {
  const insights = buildInsights({ rows, source: "competitor", channelSlug: "engineering-megaprojects", now });
  const again = buildInsights({ rows, source: "competitor", channelSlug: "engineering-megaprojects", now });
  assert.deepEqual(insights, again, "identical input and time produce deterministic insights");
  assert.match(insights.inputSha256, /^[a-f0-9]{64}$/);
  assert.equal(insights.commentCount, rows.length);
  assert.equal(insights.videoCount, rows.length);
  assert.equal(insights.questions.length, 40, "questions are capped at forty");
  assert.deepEqual(insights.questions.map(row => row.likes), Array.from({ length: 40 }, (_, index) => 44 - index));
  assert.ok(insights.questions.every(row => row.text.length <= 300 && row.videoId));

  const analyzed = analyzeCommentBatch(rows);
  assert.deepEqual(insights.corrections.map(row => row.text), [rows.at(-4).text, rows.at(-3).text.trim()]);
  assert.ok(insights.corrections[1].text.length > 300, "all correction text is retained");
  assert.equal(insights.complaints["ai-voice"].count, analyzed.complaints["ai-voice"].count);
  assert.equal(insights.complaints["ai-voice"].likes, analyzed.complaints["ai-voice"].likeTotal);
  assert.deepEqual(insights.complaints["ai-voice"].examples.map(row => row.text), analyzed.complaints["ai-voice"].examples.map(row => row.text));
  assert.deepEqual(insights.topicRequests, [{ label: "bridge failures", count: 1, likes: 17 }]);

  const own = buildInsights({ rows: [], source: "own", channelSlug: "engineering-megaprojects", now });
  const merged = mergeInsights([insights, own]);
  assert.deepEqual(merged.map(row => row.source), ["own", "competitor"], "merged insights list own-channel items first and retain source labels");
  assert.equal(merged[1].inputSha256, insights.inputSha256);
}

async function testInjectedCollectorAndRawCache() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w694c-audience-insights-"));
  try {
    const outputPath = path.join(tempRoot, "comments", "insights.json");
    let collectorCalls = 0;
    const collector = async options => {
      collectorCalls += 1;
      assert.equal(options.apiKey, "fixture-key");
      assert.equal(options.maxVideos, 7);
      assert.equal(options.maxComments, 9);
      return { comments: rows.slice(0, 3) };
    };
    const argv = [
      "--channel-slug", "example-channel", "--channel-url", "@example",
      "--max-videos", "7", "--max-comments", "9", "--source", "own", "--out", outputPath,
    ];
    const first = await runAudienceInsightsCli({ argv, root: tempRoot, env: { YOUTUBE_DATA_API_KEY: "fixture-key" }, collector, now, printSummary: false });
    assert.equal(first.rawCacheReused, false);
    assert.equal(collectorCalls, 1);
    assert.ok(fs.existsSync(path.join(tempRoot, "comments", "comments_raw.jsonl")));

    // The raw cache ages against the file's real mtime, so the second run is two days after the wall clock, not a fixed date.
    const second = await runAudienceInsightsCli({ argv, root: tempRoot, env: {}, collector, now: new Date(Date.now() + 2 * 86400000).toISOString(), printSummary: false });
    assert.equal(second.rawCacheReused, true, "raw rows younger than seven days are reused");
    assert.equal(collectorCalls, 1, "fresh raw cache skips the injected collector");
    assert.equal(second.insights.commentCount, 3);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

testBuildInsights();
await testInjectedCollectorAndRawCache();
console.log("test_w694c_audience_insights: all assertions passed");
