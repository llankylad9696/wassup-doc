#!/usr/bin/env node
import assert from "node:assert/strict";
import { parseAudioDiagnostics, summarizeProbe } from "./lib/media_qa_metrics.mjs";
import { resolveMediaTool } from "./lib/media_tool_resolver.mjs";

const diagnostics = `
[silencedetect] silence_start: 4.2
[silencedetect] silence_end: 5.7 | silence_duration: 1.5
Integrated loudness:
  I:         -16.4 LUFS
Loudness range:
  LRA:         5.2 LU
True peak:
  Peak:       -1.1 dBFS
[volumedetect] max_volume: -1.2 dB
`;
const audio = parseAudioDiagnostics(diagnostics);
assert.equal(audio.integratedLufs, -16.4);
assert.equal(audio.loudnessRangeLu, 5.2);
assert.equal(audio.truePeakDbfs, -1.1);
assert.equal(audio.clippingRisk, false);
assert.equal(audio.longestDetectedSilenceSeconds, 1.5);
assert.equal(parseAudioDiagnostics("Peak: -0.01 dBFS").clippingRisk, true);

const probe = summarizeProbe({ format: { duration: "12.5", format_name: "mov,mp4", size: "1024" }, streams: [
  { codec_type: "video", codec_name: "h264", width: 1920, height: 1080, pix_fmt: "yuv420p", avg_frame_rate: "30/1" },
  { codec_type: "audio", codec_name: "aac", sample_rate: "48000", channels: 2, channel_layout: "stereo" },
] });
assert.equal(probe.durationSeconds, 12.5);
assert.equal(probe.audio.channels, 2);
assert.equal(probe.video.width, 1920);
assert.throws(() => summarizeProbe({ format: { duration: "0" }, streams: [] }), /video and audio|positive duration/);

const override = resolveMediaTool("ffmpeg", { FFMPEG_PATH: process.execPath });
assert.equal(override.path, process.execPath);
assert.equal(override.source, "FFMPEG_PATH");
assert.throws(() => resolveMediaTool("ffprobe", { FFPROBE_PATH: "/definitely/missing/tool" }), /existing file/);

console.log("MEDIA QA METRICS PASS");
