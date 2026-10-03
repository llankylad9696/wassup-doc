import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {buildTemporalFramePacket, TEMPORAL_FRAME_PACKET_CONTRACT} from "./lib/temporal_frame_packet.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = process.cwd();
const scratchRoot = makeTestTempDir("temporal-frame-packet-test-");
const priorFfprobePath = process.env.FFPROBE_PATH;
try {
  const missing = buildTemporalFramePacket({videoPath: path.join(scratchRoot, "missing.mp4"), tempRoot: scratchRoot});
  assert.equal(missing.ok, false);
  assert.equal(missing.errorClass, "temporal-source-missing");

  const fixture = path.join(root, "assets", "fixtures", "corpus", "a-glass-filling-with.mp4");
  process.env.FFPROBE_PATH = path.join(scratchRoot, "definitely-missing-ffprobe");
  const packet = buildTemporalFramePacket({videoPath: fixture, tempRoot: scratchRoot, maxFrames: 8});
  assert.equal(packet.ok, true, packet.error || "temporal packet extraction failed");
  assert.equal(packet.contract, TEMPORAL_FRAME_PACKET_CONTRACT);
  assert.equal(packet.frameCount, 8);
  assert.equal(packet.frames.length, 8);
  assert.deepEqual(packet.frames.map(frame => frame.frameIndex), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(packet.frames.map(frame => frame.timestampSec), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert(packet.frames.every(frame => /^[a-f0-9]{64}$/.test(frame.frameHash)));
  assert(packet.frames.every(frame => frame.mimeType === "image/jpeg" && frame.base64.length > 100));
  assert.deepEqual(fs.readdirSync(scratchRoot), [], "temporary extracted frames must be removed");
  console.log("temporal frame packet: PASS");
} finally {
  if (priorFfprobePath == null) delete process.env.FFPROBE_PATH;
  else process.env.FFPROBE_PATH = priorFfprobePath;
  removeTempDirSafe(scratchRoot);
}
