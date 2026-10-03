import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chooseOverlayTreatment, detectLetterboxCrop, detectPersistentOverlays, enhanceArchivalVideo } from "./lib/media_enhance.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const width = 160, height = 90;
const frames = [];
for (let index = 0; index < 4; index++) {
  const frame = new Uint8Array(width * height).fill(92);
  for (let y = 0; y < 9; y++) for (let x = 0; x < width; x++) frame[y * width + x] = 0;
  for (let y = 81; y < height; y++) for (let x = 0; x < width; x++) frame[y * width + x] = 0;
  for (let y = 12; y < 23; y++) for (let x = 3; x < 25; x++) frame[y * width + x] = 240;
  frame[(45 + index) * width + 115] = 125;
  frames.push(frame);
}
const crop = detectLetterboxCrop(frames, width, height);
assert.equal(crop.detected, true);
assert.equal(crop.crop.y, 9);
const overlays = detectPersistentOverlays(frames, width, height);
assert.ok(overlays.some(row => row.type === "corner-logo" && row.corner === "top-left"));
const logo = overlays.find(row => row.corner === "top-left");
assert.equal(chooseOverlayTreatment(logo, { crop }).action, "blur");

const root = makeTestTempDir("archival-restore-test-");
try {
  const source = path.join(root, "source.mp4");
  fs.writeFileSync(source, "synthetic archival source");
  const calls = [];
  const runner = (command, args) => {
    calls.push({ command, args });
    if (command === "fake-ffprobe") return {
      status: 0,
      stdout: JSON.stringify({ format: { duration: "3.0" }, streams: [{ codec_type: "video", width: 160, height: 90, field_order: "tt" }] }),
    };
    const output = args.at(-1);
    fs.writeFileSync(output, "synthetic restored video bytes");
    return { status: 0, stderr: "" };
  };
  const result = enhanceArchivalVideo({
    sourceFile: source, root, outputFile: path.join(root, "restored.mp4"),
    ffmpegPath: "fake-ffmpeg", ffprobePath: "fake-ffprobe", runner, sampledFrames: frames,
    provider: "internet-archive", sourceUrl: "https://archive.org/details/example",
    originalRights: { license: "public-domain" },
  });
  assert.equal(result.status, "restored");
  assert.equal(result.provenance.steps.find(step => step.id === "deinterlace").status, "applied");
  assert.equal(result.provenance.steps.find(step => step.id === "letterbox-crop").status, "applied");
  assert.ok(result.provenance.filters.some(filter => filter.startsWith("delogo=")));
  assert.equal(result.provenance.steps.find(step => step.id === "realesrgan-upscale").status, "unavailable");
  assert.ok(result.provenance.originalSha256);
  assert.ok(result.provenance.derivativeSha256);
  assert.ok(fs.existsSync(path.join(root, result.renderFile)));
  assert.ok(calls.some(call => call.args.join(" ").includes("bwdif=mode=send_frame")));
} finally { removeTempDirSafe(root); }

console.log("test_media_enhance_archival: synthetic detection and provenance assertions passed");
