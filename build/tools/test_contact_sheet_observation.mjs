import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildContactSheetObservation } from "./lib/contact_sheet_observation.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "wassup-contact-sheet-"));
try {
const file = (name, bytes) => { const target = path.join(root, name); fs.writeFileSync(target, bytes); return target; };
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const image = Buffer.from("image-artifact");
const video = Buffer.from("video-strip");
const audio = Buffer.from("audio-waveform");
file("image-a.jpg", image); file("video-a.jpg", video); file("audio-a.png", audio);
const common = { rootDir: root, batchHash: "a".repeat(64), columns: 2, maxTilesPerPage: 2, tileWidth: 100, tileHeight: 60, gap: 5, padding: 3, labelHeight: 10 };
const artifacts = [
  { id: "img-a", allocationId: "b2", mediaType: "image", artifactPath: "image-a.jpg", artifactSha256: hash(image) },
  { id: "vid-a", allocationId: "b1", mediaType: "video", artifactPath: "video-a.jpg", artifactSha256: hash(video) },
  { id: "aud-a", allocationId: "b3", mediaType: "audio", artifactPath: "audio-a.png", artifactSha256: hash(audio) },
  { id: "img-alias", allocationId: "b4", mediaType: "image", artifactPath: "image-a.jpg", artifactSha256: hash(image) },
];
const first = buildContactSheetObservation({ ...common, artifacts });
const second = buildContactSheetObservation({ ...common, artifacts: [...artifacts].reverse() });
assert.deepEqual(first, second, "same artifacts in another input order must be byte-stable");
assert.equal(first.uniqueArtifactCount, 3, "duplicate bytes must share one triage tile");
assert.deepEqual(first.pages.map(page => page.mediaType), ["image", "video", "audio"], "media types stay separated");
for (const page of first.pages) for (const tile of page.tiles) {
  assert(tile.x >= 0 && tile.y >= 0 && tile.x + tile.width <= page.width && tile.y + tile.height <= page.height, "tile must remain in page bounds");
}
assert.throws(() => buildContactSheetObservation({ ...common, artifacts: [{ ...artifacts[0], artifactPath: "missing.jpg" }] }), /missing/);
assert.throws(() => buildContactSheetObservation({ ...common, artifacts: [{ ...artifacts[0], artifactSha256: "b".repeat(64) }] }), /hash mismatch/);
assert.throws(() => buildContactSheetObservation({ ...common, artifacts: [{ ...artifacts[0], artifactPath: "..\\outside.jpg" }] }), /escapes/);
assert.equal(first.selectionAllowed, false);
assert.equal(first.finalVerdictRequired, true);
console.log("test_contact_sheet_observation: PASS");
} finally {
  fs.rmSync(root, {recursive: true, force: true, maxRetries: 3, retryDelay: 25});
}
