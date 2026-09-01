#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parseAudioDiagnostics, summarizeProbe } from "./lib/media_qa_metrics.mjs";
import { resolveMediaTool } from "./lib/media_tool_resolver.mjs";

const ROOT = process.cwd();
const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const run = (command, args, label) => {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: "utf8", windowsHide: true, shell: false, timeout: 120_000 });
  assert.equal(result.status, 0, label + " failed: " + (result.stderr || result.stdout || result.error?.message || result.status));
  return result;
};
const repositoryPath = value => {
  const absolute = path.resolve(ROOT, String(value || "").replaceAll("\\", "/"));
  assert.ok(absolute.startsWith(ROOT + path.sep), "media path escapes repository: " + value);
  return absolute;
};

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "assets", "history", "history_manifest.json"), "utf8"));
assert.equal(manifest.schemaVersion, 2);
assert.ok(Array.isArray(manifest.assets) && manifest.assets.length >= 20, "real-media corpus is unexpectedly small");
const videos = [];
const images = [];
for (const asset of manifest.assets) {
  const file = repositoryPath(asset.file);
  assert.ok(fs.existsSync(file), "manifest media is missing: " + asset.file);
  assert.match(asset.sourceUrl || "", /^https:\/\/(?:www\.)?pexels\.com\//);
  assert.equal(asset.license, "pexels-license");
  assert.match(asset.rightsEvidence || "", /pexels-license/i);
  assert.match(asset.fileSha256 || "", /^[a-f0-9]{64}$/);
  assert.equal(sha256(file), asset.fileSha256, "media content hash drifted: " + asset.file);
  if (asset.actualMedia?.kind === "video") videos.push({ asset, file });
  if (asset.actualMedia?.kind === "image") images.push({ asset, file });
}
assert.ok(videos.length >= 8, "qualification requires diverse real video inputs");
assert.ok(images.length >= 8, "qualification requires diverse real still inputs");

const ffmpeg = resolveMediaTool("ffmpeg").path;
const ffprobe = resolveMediaTool("ffprobe").path;
for (const { asset, file } of videos) {
  const result = run(ffprobe, ["-v", "error", "-show_entries", "format=duration:stream=codec_type,codec_name,width,height", "-of", "json", file], "ffprobe " + asset.name);
  const probe = JSON.parse(result.stdout);
  const stream = probe.streams?.find(row => row.codec_type === "video");
  assert.ok(stream && Number(stream.width) >= 640 && Number(stream.height) >= 360, "source video dimensions are unusable: " + asset.name);
  assert.ok(Number(probe.format?.duration) > 0, "source video has no positive duration: " + asset.name);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "build1-real-media-"));
try {
  const audio = path.join(ROOT, "assets", "sfx", "soft-whoosh.mp3");
  assert.ok(fs.existsSync(audio), "owned SFX fixture is missing");
  const render = output => run(ffmpeg, [
    "-y", "-v", "error", "-i", videos[0].file, "-loop", "1", "-t", "2", "-i", images[0].file, "-stream_loop", "-1", "-i", audio,
    "-filter_complex",
    "[0:v]trim=duration=2,setpts=PTS-STARTPTS,scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[v0];" +
      "[1:v]trim=duration=2,setpts=PTS-STARTPTS,scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[v1];" +
      "[v0][v1]concat=n=2:v=1:a=0[v];[2:a]atrim=duration=4,asetpts=PTS-STARTPTS,apad=pad_dur=4,volume=0.35[a]",
    "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
    "-c:a", "aac", "-ar", "48000", "-ac", "2", "-shortest", "-movflags", "+faststart", output,
  ], "real-media integration render");
  const first = path.join(tmp, "qualification-a.mp4");
  const second = path.join(tmp, "qualification-b.mp4");
  render(first);
  render(second);
  assert.ok(fs.statSync(first).size > 0 && fs.statSync(second).size > 0);
  const probeResult = run(ffprobe, ["-v", "error", "-show_streams", "-show_format", "-of", "json", first], "qualification ffprobe");
  const summary = summarizeProbe(JSON.parse(probeResult.stdout));
  assert.ok(summary.durationSeconds >= 3.9 && summary.durationSeconds <= 4.2);
  assert.deepEqual(
    { v: [summary.video.codec, summary.video.width, summary.video.height, summary.video.pixelFormat], a: [summary.audio.codec, summary.audio.sampleRate, summary.audio.channels] },
    { v: ["h264", 1280, 720, "yuv420p"], a: ["aac", 48000, 2] },
  );
  const repeatProbe = run(ffprobe, ["-v", "error", "-show_streams", "-show_format", "-of", "json", second], "repeat qualification ffprobe");
  const repeat = summarizeProbe(JSON.parse(repeatProbe.stdout));
  assert.deepEqual(
    { duration: repeat.durationSeconds, v: repeat.video, a: repeat.audio },
    { duration: summary.durationSeconds, v: summary.video, a: summary.audio },
    "repeat render changed its semantic media contract",
  );
  const diagnostics = run(ffmpeg, ["-v", "info", "-i", first, "-af", "silencedetect=noise=-50dB:d=1,ebur128=peak=true", "-f", "null", "-"], "audio diagnostics");
  const audioSummary = parseAudioDiagnostics(diagnostics.stderr);
  assert.ok(Number.isFinite(audioSummary.integratedLufs), "loudness was not measured");
  assert.ok(Number.isFinite(audioSummary.truePeakDbfs), "true peak was not measured");
  assert.equal(audioSummary.clippingRisk, false);
  assert.ok(audioSummary.longestDetectedSilenceSeconds < 2);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log("REAL MEDIA INTEGRATION QUALIFICATION PASS assets=" + manifest.assets.length + " videos=" + videos.length + " images=" + images.length);
