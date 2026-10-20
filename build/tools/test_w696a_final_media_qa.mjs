import test, {after} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {requireFinalMediaQaPass, runFinalMediaQa} from "./lib/final_media_qa.mjs";

const root = makeTestTempDir("w696a-final-media-qa-");
const file = path.join(root, "assembled.mp4");
fs.writeFileSync(file, "assembled fixture bytes");
after(() => removeTempDirSafe(root));

const narrationText = "The river reached the old bridge.";
const captionsSrt = "1\n00:00:00,000 --> 00:00:00,500\nThe river reached\n\n2\n00:00:00,500 --> 00:00:01,000\nthe old bridge.\n";
const profile = {quality: {maximumBlackRunSeconds: 0.05, maximumFreezeRunSeconds: 0.5, freezeDetectionThresholdDb: -50, freezeDetectionMinimumSeconds: 1}, video: {frameRate: 30}};
const checkIds = ["loudness.integrated", "loudness.truePeak", "picture.black", "picture.freeze", "audio.silence", "photosensitivity.flashes", "sync.streamDurations", "captions.textAccuracy"];

function flashFrames({flashing = false} = {}) {
  const values = flashing ? [20, 250, 20, 250, 20, 250, 20, 250, 20] : [20, 25, 30];
  return `[Parsed_metadata_0] frame analysis\n${values.map((value, index) => `frame:${index} pts_time:${(index / 10).toFixed(3)} lavfi.signalstats.YAVG=${value}`).join("\n")}`;
}

function recordedSpawn({failId = null, extraFailures = []} = {}) {
  const calls = [];
  const shouldFail = id => id === failId || extraFailures.includes(id);
  const spawn = (binary, args, options) => {
    calls.push({binary, args, options});
    if (binary === "ffprobe-fixture") {
      const bad = shouldFail("sync.streamDurations");
      return {status: 0, stderr: "", stdout: JSON.stringify({streams: [
        {codec_type: "video", duration: bad ? "1.2" : "1.0"},
        {codec_type: "audio", duration: bad ? "0.75" : "1.0"},
      ]})};
    }
    if (args.includes("ebur128=peak=true:framelog=verbose")) {
      const lufs = shouldFail("loudness.integrated") ? -10 : -14;
      const peak = shouldFail("loudness.truePeak") ? -0.5 : -1.2;
      return {status: 0, stderr: `I: ${lufs.toFixed(1)} LUFS\nPeak: ${peak.toFixed(1)} dBFS`};
    }
    if (args.some(value => typeof value === "string" && value.includes("blackdetect="))) {
      const rows = [];
      if (shouldFail("picture.black")) rows.push("black_start:0 black_duration:0.200");
      if (shouldFail("picture.freeze")) rows.push("freeze_start:0 freeze_duration:1.200");
      return {status: 0, stderr: rows.join("\n")};
    }
    if (args.some(value => typeof value === "string" && value.startsWith("silencedetect="))) {
      return {status: 0, stderr: shouldFail("audio.silence") ? "silence_start:0\nsilence_duration:2.600" : ""};
    }
    if (args.some(value => typeof value === "string" && value.includes("signalstats"))) {
      return {status: 0, stderr: flashFrames({flashing: shouldFail("photosensitivity.flashes")})};
    }
    throw new Error(`unexpected fixture invocation: ${args.join(" ")}`);
  };
  return {spawn, calls};
}

function run({failId = null, extraFailures = [], srt = captionsSrt} = {}) {
  const {spawn, calls} = recordedSpawn({failId, extraFailures});
  const report = runFinalMediaQa({file, durationSeconds: 1, profile, ffmpegPath: "ffmpeg-fixture", ffprobePath: "ffprobe-fixture", spawn,
    captionsSrt: srt, narrationText});
  return {report, calls};
}

test("W696a FINAL MEDIA QA PASS", () => {
  const {report, calls} = run();
  assert.equal(report.status, "PASS");
  assert.deepEqual(report.checks.map(row => row.id), checkIds);
  assert(report.checks.every(row => row.status === "PASS"));
  assert.equal(report.checks.find(row => row.id === "captions.textAccuracy").actual.ratio, 1);
  assert.equal(report.sha256.length, 64);
  assert(calls.some(row => row.binary === "ffprobe-fixture"));
  assert(calls.some(row => row.args.some(value => typeof value === "string" && value.includes("signalstats"))));
});

test("each final media check fails closed on its recorded defect fixture", () => {
  for (const id of checkIds) {
    const fixture = id === "captions.textAccuracy" ? {srt: captionsSrt.replace("reached", "breached")} : {failId: id};
    const {report} = run(fixture);
    assert.equal(report.status, "FAIL", `${id} should fail the full report`);
    assert.equal(report.checks.find(row => row.id === id).status, "FAIL", `${id} should fail its check`);
  }
});

test("SRT cue numbers and timecodes are excluded from caption text accuracy", () => {
  const {report} = run();
  const captionCheck = report.checks.find(row => row.id === "captions.textAccuracy");
  assert.equal(captionCheck.actual.ratio, 1);
  assert.deepEqual(captionCheck.actual.differingSpans, []);
});

test("QA_BLOCK text identifies every failed check id", () => {
  const {report} = run({failId: "loudness.integrated", extraFailures: ["picture.black"]});
  let error;
  assert.throws(() => requireFinalMediaQaPass(report, (code, message) => { throw Object.assign(new Error(message), {code}); }), value => { error = value; return value.code === "QA_BLOCK"; });
  assert.equal(error.code, "QA_BLOCK");
  assert.match(error.message, /loudness\.integrated/);
  assert.match(error.message, /picture\.black/);
});
