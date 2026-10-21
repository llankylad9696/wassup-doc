import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {classifyShots, detectCuts, shotStats, shotTypeMix, sampleShotFrames, SHOT_LABELS, SHOT_SECTIONS} from "./lib/shot_measure.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const videoIds = ["fixture-success", "fixture-error", "fixture-cache"];
const cutList = [10_000, 20_000, 29_000, 30_000, 40_000, 120_000, 160_000];

const parsedCuts = detectCuts({
  refPath: "fake.mp4",
  runFfmpeg: args => {
    assert.ok(args.some(arg => arg === "select='gt(scene,0.30)',metadata=print"), "detectCuts uses the configured scene threshold");
    return {status: 0, stderr: "frame:1 pts_time:1.250000\nframe:2 pts_time:4.000000\nframe:3 pts_time:1.250000\n"};
  },
});
assert.deepEqual(parsedCuts, [1250, 4000], "pts_time values parse to unique sorted cut milliseconds");

const stats = shotStats({cutsMs: cutList, durationMs: 200_000});
assert.deepEqual(stats.sections.hook_0_30s, {cuts: 3, cutsPerMinute: 6, shotLenMs: {p25: 7_000, p50: 9_500, p75: 10_000}},
  "hook section uses the transcript-metric boundary and clipped shot-length distribution");
assert.deepEqual(stats.sections.build_30_120s, {cuts: 2, cutsPerMinute: 1.3, shotLenMs: {p25: 27_500, p50: 45_000, p75: 62_500}},
  "build section ends at one hundred and twenty seconds");
assert.deepEqual(stats.sections.body, {cuts: 1, cutsPerMinute: 3, shotLenMs: {p25: 20_000, p50: 20_000, p75: 20_000}},
  "body section uses the floored final-minute start");
assert.deepEqual(stats.sections.final_60s, {cuts: 1, cutsPerMinute: 1, shotLenMs: {p25: 25_000, p50: 30_000, p75: 35_000}},
  "final section covers the last sixty seconds");
assert.deepEqual(stats.wholeVideo, {shots: 8, medianShotMs: 10_000}, "whole-video stats include first and last shot lengths");

const tempDir = makeTestTempDir("w692-shot-measure");
try {
  const benchmarkScript = path.join(tempDir, "build", "tools", "competitor_benchmark.mjs");
  fs.mkdirSync(path.dirname(benchmarkScript), {recursive: true});
  fs.copyFileSync(path.join(projectRoot, "build", "tools", "competitor_benchmark.mjs"), benchmarkScript);
  fs.symlinkSync(path.join(projectRoot, "build", "tools", "lib"), path.join(tempDir, "build", "tools", "lib"), process.platform === "win32" ? "junction" : "dir");
  const {runCli} = await import(pathToFileURL(benchmarkScript).href);
  const sampledDir = path.join(tempDir, "sampled");
  const frameCalls = [];
  const frames = sampleShotFrames({
    refPath: "fake.mp4", cutsMs: [10_000], durationMs: 20_000, outDir: sampledDir, maxFrames: 2,
    runFfmpeg: args => {
      frameCalls.push(args);
      fs.writeFileSync(args.at(-1), Buffer.from("jpeg"));
      return {status: 0, stderr: ""};
    },
  });
  assert.deepEqual(frames.map(frame => frame.timeMs), [5000, 15_000], "sampleShotFrames selects shot midpoints across the video");
  assert.ok(frameCalls.every(args => args.includes("scale=320:-1")), "sample frames are scaled to 320 pixels wide");

  const batchSizes = [];
  const manyFrames = Array.from({length: 25}, (_, index) => ({index, base64: "anBlZw=="}));
  const labels = await classifyShots({
    frames: manyFrames,
    callModel: async ({media}) => {
      batchSizes.push(media.length);
      const indexes = media.map(item => Number(item.label.match(/\d+/u)[0]));
      return {text: JSON.stringify({labels: indexes.map((index, position) => ({index, label: position === 0 && index === 0 ? "unsupported" : "archival-film"}))})};
    },
  });
  assert.deepEqual(batchSizes, [12, 12, 1], "classifyShots sends batches of twelve images");
  assert.deepEqual(labels[0], {index: 0, label: "other"}, "unknown model labels normalize to other");
  assert.equal(labels.length, 25, "classification returns one label for every frame");
  assert.ok(labels.every(row => SHOT_LABELS.includes(row.label)), "classification only returns the fixed label set");

  // A retryable provider failure (free-tier 503 load shedding) waits its retryAfterMs and retries without using up the
  // malformed-reply attempts; a non-retryable failure still stops after SHOT_CLASSIFY_ATTEMPTS.
  const waits = [];
  let transientCalls = 0;
  const recovered = await classifyShots({
    frames: manyFrames.slice(0, 2),
    sleep: async ms => { waits.push(ms); },
    callModel: async ({media}) => {
      transientCalls++;
      if (transientCalls <= 3) throw Object.assign(new Error("benchmark-shot-classify provider-unavailable: 503"), {retryable: true, retryAfterMs: 60_000});
      const indexes = media.map(item => Number(item.label.match(/\d+/u)[0]));
      return {text: JSON.stringify({labels: indexes.map(index => ({index, label: "archival-film"}))})};
    },
  });
  assert.equal(recovered.length, 2, "classification recovers after transient provider failures");
  assert.deepEqual(waits, [60_000, 60_000, 60_000], "each transient failure waits the provider's retryAfterMs");
  let permanentCalls = 0;
  await assert.rejects(classifyShots({frames: manyFrames.slice(0, 1), sleep: async () => { throw new Error("must not wait"); },
    callModel: async () => { permanentCalls++; throw new Error("benchmark-shot-classify authorization-required"); }}), /authorization-required/u);
  assert.equal(permanentCalls, 3, "a non-retryable failure stops after the malformed-reply attempts");

  const mix = shotTypeMix(labels.slice(0, 2), ["hook_0_30s", "hook_0_30s"]);
  assert.equal(mix.hook_0_30s.other, 0.5, "shot type mix reports per-section label shares");
  assert.equal(mix.overall["archival-film"], 0.5, "shot type mix reports overall label shares");
  assert.equal(mix.body.other, null, "empty sections have null shares");

  const refusalSet = path.join(tempDir, "refusal-set.json");
  fs.writeFileSync(refusalSet, JSON.stringify({videos: [{id: "unused"}]}));
  assert.throws(() => runCli(["--cuts", "--set", refusalSet, "--out", path.join(tempDir, "refusal-out")]), error => {
    assert.equal(error.exitCode, 2);
    assert.match(error.message, /YouTube's Terms of Service/u);
    return true;
  }, "--cuts without explicit permission refuses with exit code two");
  const refusalProcess = spawnSync(process.execPath, [
    path.join(projectRoot, "build", "tools", "competitor_benchmark.mjs"), "--cuts", "--set", refusalSet, "--out", path.join(tempDir, "refusal-cli-out"),
  ], {encoding: "utf8", windowsHide: true});
  assert.equal(refusalProcess.status, 2, "CLI refusal exits with code two");
  assert.match(refusalProcess.stderr, /YouTube's Terms of Service/u, "CLI refusal names YouTube's terms");

  const writeBenchmarkFixture = (ids, cachedShots = new Map()) => {
    const channelDir = path.join(tempDir, `channel-${ids[0]}`);
    const benchmarkDir = path.join(channelDir, "benchmark");
    fs.mkdirSync(benchmarkDir, {recursive: true});
    const setPath = path.join(benchmarkDir, "competitor_set.json");
    fs.writeFileSync(setPath, JSON.stringify({videos: ids.map(id => ({id, title: `Title ${id}`, views: 10, dur: 200}))}));
    fs.writeFileSync(path.join(channelDir, "visual_measurements.json"), JSON.stringify({aggregate: Object.fromEntries(SHOT_SECTIONS.map(section => [
      section, {cutsPerMinute: {p25: 1, median: 2, p75: 3, n: 9}},
    ]))}));
    for (const id of ids) {
      const rawDir = path.join(benchmarkDir, "raw", id);
      fs.mkdirSync(rawDir, {recursive: true});
      fs.writeFileSync(path.join(rawDir, `${id}.info.json`), JSON.stringify({title: `Title ${id}`, view_count: 10, duration: 200, chapters: []}));
      fs.writeFileSync(path.join(rawDir, `${id}.en.vtt`), "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHello there.\n");
      if (cachedShots.has(id)) fs.writeFileSync(path.join(rawDir, "shots.json"), JSON.stringify(cachedShots.get(id)));
    }
    return {channelDir, benchmarkDir, setPath};
  };
  const artifactFor = index => ({
    cutsMs: [10_000, 30_000, 100_000, 150_000],
    stats: {
      sections: Object.fromEntries(SHOT_SECTIONS.map(section => [section, {
        cuts: index, cutsPerMinute: index, shotLenMs: {p25: 10_000, p50: 20_000 + index, p75: 30_000},
      }])),
      wholeVideo: {shots: 5, medianShotMs: 20_000 + index},
    },
    labels: [{index: 0, label: "archival-film"}],
    mix: {
      ...Object.fromEntries(SHOT_SECTIONS.map(section => [section, Object.fromEntries(SHOT_LABELS.map(label => [label, label === "archival-film" ? 1 : 0]))])),
      overall: Object.fromEntries(SHOT_LABELS.map(label => [label, label === "archival-film" ? 1 : 0])),
    },
    measuredAt: "2026-10-20T00:00:00.000Z",
    refSha256: "a".repeat(64),
  });

  const success = writeBenchmarkFixture([videoIds[0]]);
  let downloadCalls = 0;
  const successResult = await runCli(["--set", success.setPath, "--out", success.benchmarkDir, "--cuts", "--i-have-permission", "--episode", "EP900"], {
    now: () => new Date("2026-10-20T00:00:00.000Z"),
    ytDlpRunner: args => {
      downloadCalls++;
      assert.ok(args.includes("bv*[height<=360]"), "reference download is video-only and limited to 360p");
      assert.ok(args.includes("--remux-video") && args.includes("mp4"), "reference is materialized as MP4");
      const output = args[args.indexOf("--output") + 1];
      fs.mkdirSync(path.dirname(output), {recursive: true});
      fs.writeFileSync(output, Buffer.from("fake reference"));
    },
    runFfmpeg: args => {
      if (args.some(arg => arg.includes("metadata=print"))) return {status: 0, stderr: cutList.map(value => `pts_time:${value / 1000}`).join("\n")};
      fs.writeFileSync(args.at(-1), Buffer.from("jpeg"));
      return {status: 0, stderr: ""};
    },
    callModel: async ({media}) => ({text: JSON.stringify({labels: media.map(item => ({index: Number(item.label.match(/\d+/u)[0]), label: "map"}))})}),
  });
  assert.equal(downloadCalls, 1, "one reference is downloaded when no shot cache exists");
  assert.equal(successResult.permissionAttestedBy, "user (DECISIONS 2026-10-20)", "benchmark records the permission attestation");
  assert.equal(successResult.cutCadence.hook_0_30s.source, "W49-VISCOMP", "fewer than five videos keep inherited cut cadence");
  assert.ok(fs.existsSync(path.join(success.benchmarkDir, "raw", videoIds[0], "shots.json")), "shot measurement cache is written");
  const successRef = path.join(tempDir, "build", "runtime", "evidence", "W692", "ref", `${videoIds[0]}.mp4`);
  const successFrames = path.join(tempDir, "build", "runtime", "evidence", "W692", "frames", videoIds[0]);
  assert.ok(!fs.existsSync(successRef) && !fs.existsSync(successFrames), "temporary media cleanup after success");

  const failure = writeBenchmarkFixture([videoIds[1]]);
  await assert.rejects(runCli(["--set", failure.setPath, "--out", failure.benchmarkDir, "--cuts", "--i-have-permission", "--episode", "EP900"], {
    ytDlpRunner: args => {
      const output = args[args.indexOf("--output") + 1];
      fs.mkdirSync(path.dirname(output), {recursive: true});
      fs.writeFileSync(output, Buffer.from("fake reference"));
    },
    runFfmpeg: args => {
      if (args.some(arg => arg.includes("metadata=print"))) return {status: 0, stderr: "pts_time:10.000000"};
      fs.writeFileSync(args.at(-1), Buffer.from("jpeg"));
      return {status: 0, stderr: ""};
    },
    callModel: async () => { throw new Error("classifier fixture failure"); },
  }), /classifier fixture failure/u, "classifier errors propagate");
  const failureRef = path.join(tempDir, "build", "runtime", "evidence", "W692", "ref", `${videoIds[1]}.mp4`);
  const failureFrames = path.join(tempDir, "build", "runtime", "evidence", "W692", "frames", videoIds[1]);
  assert.ok(!fs.existsSync(failureRef) && !fs.existsSync(failureFrames), "temporary media cleanup after classifier failure");

  const cacheRows = ["cached-one", "cached-two", "cached-three", "cached-four", "cached-five"].map((id, index) => [id, artifactFor(index + 1)]);
  const cache = writeBenchmarkFixture(cacheRows.map(([id]) => id), new Map(cacheRows));
  let cacheDownloadCalls = 0;
  const cacheResult = await runCli(["--set", cache.setPath, "--out", cache.benchmarkDir, "--cuts", "--i-have-permission", "--episode", "EP900"], {
    ytDlpRunner: () => { cacheDownloadCalls++; throw new Error("cached shots unexpectedly downloaded"); },
    runFfmpeg: () => { throw new Error("cached shots unexpectedly ran ffmpeg"); },
    callModel: async () => { throw new Error("cached shots unexpectedly called the model"); },
  });
  assert.equal(cacheDownloadCalls, 0, "shot cache reuse makes no reference download");
  assert.equal(cacheResult.cutCadence.hook_0_30s.source, "W692-measured", "five cached measured videos enable measured cut cadence");
  assert.equal(cacheResult.cutCadence.hook_0_30s.n, 5, "measured cadence counts all five videos");
  assert.equal(cacheResult.shotLenMs.hook_0_30s.n, 5, "shot-length bands include five measured video medians");
  assert.equal(cacheResult.shotTypeMix.overall["archival-film"].n, 5, "shot-type bands include per-video shares");
} finally {
  removeTempDirSafe(tempDir);
}

console.log("W692 shot measurement tests passed");
