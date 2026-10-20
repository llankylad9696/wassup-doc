import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import sharp from "sharp";
import {resolveHyperframesBinaries} from "./lib/hyperframes_binaries.mjs";
import {cleanupFeedRefs, competitorFeedRefs, composeFeedGrid, judgeFeedGrid, rankThumbnailCandidates} from "./lib/thumbnail_feed_test.mjs";

const root = process.cwd();
const sandbox = path.join(root, "build", "runtime", `w700c-${crypto.randomUUID()}`);
fs.mkdirSync(sandbox, {recursive: true});

function makeJpeg(file, color) {
  const {ffmpegPath} = resolveHyperframesBinaries();
  const result = spawnSync(ffmpegPath, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `color=c=${color}:s=640x360:d=1`, "-frames:v", "1", "-q:v", "2", "-y", file], {
    cwd: root, shell: false, windowsHide: true, encoding: "utf8", timeout: 120000,
  });
  assert.equal(result.status, 0, `fixture ffmpeg failed: ${result.stderr || result.error?.message || "unknown error"}`);
  const bytes = fs.readFileSync(file);
  assert.ok(bytes.length > 1000, "fixture JPEG must be large enough for the feed reference gate");
  return bytes;
}

function fixtureResponse(bytes) {
  return {status: 200, headers: {get: name => name.toLowerCase() === "content-type" ? "image/jpeg; charset=binary" : null}, arrayBuffer: async () => bytes};
}

function sortedFixtureIds(patternsDoc, competitorSet) {
  const rows = [];
  for (const pattern of patternsDoc.patterns) for (const row of pattern.sourceVideos || []) rows.push({id: row.videoId, score: Number(row.outlierScore) || 0});
  for (const row of competitorSet.videos || []) rows.push({id: row.id || row.videoId, score: Number(row.outlierScore) || 0});
  const merged = new Map();
  for (const row of rows) merged.set(row.id, Math.max(merged.get(row.id) ?? -Infinity, row.score));
  return [...merged].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).map(([id]) => id);
}

async function main() {
  const patternsDoc = JSON.parse(fs.readFileSync(path.join(root, "research", "channels", "engineering-megaprojects", "packaging_patterns.json"), "utf8"));
  const competitorSet = JSON.parse(fs.readFileSync(path.join(root, "research", "channels", "engineering-megaprojects", "benchmark", "competitor_set.json"), "utf8"));
  assert.ok(Array.isArray(patternsDoc.patterns) && patternsDoc.patterns.some(row => Array.isArray(row.sourceVideos)));
  assert.ok(Array.isArray(competitorSet.videos) && competitorSet.videos.some(row => row.id && row.title && row.ch));

  const feedDir = path.join(sandbox, "feed-refs");
  const candidateIds = sortedFixtureIds(patternsDoc, competitorSet);
  assert.ok(candidateIds.length >= 6);
  const failedId = candidateIds[0];
  const blue = makeJpeg(path.join(sandbox, "competitor.jpg"), "blue");
  let failedFetches = 0;
  const feed = await competitorFeedRefs({patternsDoc, competitorSet, dir: feedDir, max: 8, fetchImpl: async url => {
    assert.match(url, /^https:\/\/i\.ytimg\.com\/vi\/[A-Za-z0-9_-]{11}\/mqdefault\.jpg$/);
    const videoId = new URL(url).pathname.split("/")[2];
    if (videoId === failedId) { failedFetches += 1; return {status: 404, headers: {get: () => "text/html"}, arrayBuffer: async () => Buffer.alloc(0)}; }
    return fixtureResponse(blue);
  }});
  assert.equal(feed.ok, true);
  assert.equal(feed.refs.length, 8);
  assert.equal(failedFetches, 1);
  assert.ok(feed.skipped.some(row => row.videoId === failedId && row.reason === "http-404"));

  const red = makeJpeg(path.join(sandbox, "candidate-x.jpg"), "red");
  const candidatePath = path.join(sandbox, "candidate-x.jpg");
  assert.ok(red.length > 1000);
  const gridDir = path.join(sandbox, "grids");
  fs.mkdirSync(gridDir, {recursive: true});
  for (const layout of ["search", "home"]) {
    const gridPath = path.join(gridDir, `${layout}.png`);
    const composed = await composeFeedGrid({tiles: [
      {imagePath: candidatePath, title: "A long candidate headline about an engineering marvel", channel: "Candidate Channel"},
      ...feed.refs.slice(0, 5).map(row => ({imagePath: row.path, title: row.title, channel: row.channel})),
    ], layout, out: gridPath});
    const metadata = await sharp(gridPath).metadata();
    assert.equal(metadata.format, "png");
    assert.equal(composed.width, 390);
    assert.equal(composed.tileBoxes.length, 6);
    assert.equal(composed.tileBoxes[0].width, layout === "search" ? 168 : 358);
    assert.equal(composed.tileBoxes[0].height, layout === "search" ? 94 : 201);
    fs.rmSync(gridPath, {force: true});
  }

  const observedPositions = [];
  const fakeJudge = async ({gridPath, tileCount, tileBoxes}) => {
    const {data, info} = await sharp(gridPath).removeAlpha().raw().toBuffer({resolveWithObject: true});
    let candidateTile = null;
    for (const box of tileBoxes) {
      const x = Math.floor(box.x + box.width / 2), y = Math.floor(box.y + box.height / 2);
      const offset = (y * info.width + x) * info.channels;
      const [r, g, b] = data.subarray(offset, offset + 3);
      if (r > 170 && g < 100 && b < 100) candidateTile = box.number;
    }
    assert.ok(candidateTile, "fake judge finds candidate X by its red tile pixels");
    observedPositions.push(candidateTile);
    const order = [candidateTile, ...Array.from({length: tileCount}, (_, index) => index + 1).filter(number => number !== candidateTile)];
    return {order, reason: "The red candidate image is visually prominent.", receipts: [{provider: "fixture", model: "fake-pixel-judge", requestId: `fixture-${observedPositions.length}`, responseHash: "a".repeat(64), judgedAt: new Date(0).toISOString()}]};
  };
  const rankArgs = {root, candidates: [{candidateId: "X", concept: "red hero", path: candidatePath, title: "The Red Engineering Breakthrough"}], competitorRefs: feed.refs, judge: fakeJudge, seed: "W700c-seed", niche: "engineering megaprojects", workDir: gridDir};
  const baseline = await rankThumbnailCandidates(rankArgs);
  const baselinePositions = [...observedPositions];
  observedPositions.length = 0;
  const external = await rankThumbnailCandidates({...rankArgs, externalScores: {X: {source: "vidIQ", score: 50, fetchedAt: "2026-10-20T00:00:00.000Z"}}});
  assert.deepEqual(observedPositions, baselinePositions, "candidate positions repeat for a fixed seed");
  assert.equal(baseline.ok, true);
  assert.equal(baseline.ranking[0].candidateId, "X");
  assert.equal(baseline.ranking[0].score, 100);
  assert.equal(baseline.ranking[0].clickShare, 1);
  assert.equal(baseline.ranking[0].external, "none");
  assert.equal(external.ranking[0].finalScore, 90, "external score contributes exactly 0.2 of the final score");
  assert.equal(external.ranking[0].external.score, 50);
  assert.ok(baseline.evidence.gridHashes.length >= 4);
  assert.ok(baseline.evidence.receipts.length >= 4);
  assert.equal(fs.readdirSync(gridDir).some(file => file.endsWith(".png")), false, "ranked grids are deleted after judging");

  const tooFew = await rankThumbnailCandidates({candidates: rankArgs.candidates, competitorRefs: feed.refs.slice(0, 4), judge: async () => { throw new Error("should not judge with too few refs"); }});
  assert.deepEqual(tooFew, {ok: false, reason: "competitor references unavailable: 4"});

  const validationGrid = path.join(gridDir, "validation.png");
  await composeFeedGrid({tiles: Array.from({length: 6}, (_, index) => ({imagePath: index === 0 ? candidatePath : feed.refs[index - 1].path, title: `Tile ${index + 1}`, channel: "Channel"})), layout: "search", out: validationGrid});
  let invalidCalls = 0;
  await assert.rejects(judgeFeedGrid({root, gridPath: validationGrid, tileCount: 6, niche: "engineering", judgeClient: async () => {
    invalidCalls += 1;
    return {text: JSON.stringify({order: [1, 1, 2, 3, 4, 5], reason: "invalid duplicate"}), requestId: `invalid-${invalidCalls}`};
  }}), error => error.code === "QA_BLOCK" && error.receipts.length === 2);
  assert.equal(invalidCalls, 2, "invalid output is retried exactly once");
  // Real transport: a non-JSON answer throws claude-malformed-json; the retry must change the prompt (bridge ids hash it).
  const prompts = [];
  const retried = await judgeFeedGrid({root, gridPath: validationGrid, tileCount: 6, niche: "engineering", judgeClient: async request => {
    prompts.push(request.userText);
    if (prompts.length === 1) throw Object.assign(new Error("not json"), {code: "claude-malformed-json"});
    return {text: JSON.stringify({order: [2, 1, 3, 4, 5, 6], reason: "clear subject"}), requestId: "ok-2"};
  }});
  assert.deepEqual(retried.order, [2, 1, 3, 4, 5, 6]);
  assert.equal(retried.receipts.length, 2);
  assert.notEqual(prompts[0], prompts[1], "the retry prompt differs so the bridge issues a new request");

  await assert.rejects(judgeFeedGrid({root, gridPath: validationGrid, tileCount: 6, niche: "engineering", judgeClient: async () => {
    throw Object.assign(new Error("unavailable"), {code: "claude-auth-required"});
  }}), error => error.code === "AUTH_UNAVAILABLE" && error.action === "DEFER");
  fs.rmSync(validationGrid, {force: true});

  const cleanup = cleanupFeedRefs(feedDir);
  assert.equal(cleanup.removed, feed.refs.length);
  assert.equal(cleanup.directoryRemoved, true);
  assert.equal(fs.existsSync(feedDir), false, "feed-reference cleanup removes its owned files and empty directory");

  console.log("PASS W700c mobile thumbnail feed ranking, judge validation, external weighting, and cleanup");
}

try {
  await main();
} finally {
  fs.rmSync(sandbox, {recursive: true, force: true});
}
