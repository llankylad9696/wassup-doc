import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {computeBatchHash} from "./lib/batch_hash.mjs";
import {readJson} from "./lib/files.mjs";
import {jsonChunks, writeJsonStreamSync} from "./lib/streaming_json.mjs";

// A string whose opening quote is the last byte of a 64 KiB read chunk was returned empty (provider_contracts.json
// "colorSpace" -> "" once an edit shifted it onto the boundary, 2026-10-12). Every placement around the boundary must round-trip.
{
  const boundaryDir = fs.mkdtempSync(path.join("build", ".tmp-streaming-json-boundary-"));
  try {
    for (let pad = 64 * 1024 - 12; pad <= 64 * 1024 + 4; pad++) {
      const value = {pad: "x".repeat(pad), key: "colorSpace", escaped: "a\"bé", list: [1.5, true, null]}, file = path.join(boundaryDir, "value.json");
      fs.writeFileSync(file, JSON.stringify(value));
      assert.deepEqual(readJson(file), value, `string at chunk offset ${pad} must round-trip`);
    }
  } finally { fs.rmSync(boundaryDir, {recursive: true, force: true}); }
}

const tempRoot = path.join(process.cwd(), ".tmp");
fs.mkdirSync(tempRoot, {recursive: true});
const directory = fs.mkdtempSync(path.join(tempRoot, "w228-streaming-json-"));
try {
  const file = path.join(directory, "roundtrip.json");
  const value = {unicode: String.fromCharCode(233).repeat(40_000), escaped: "plain", nested: [null, true, 2, {key: "value"}]};
  writeJsonStreamSync(file, value, {pretty: true});
  assert.equal(fs.readFileSync(file, "utf8"), `${JSON.stringify(value, null, 2)}\n`, "stream writer matches JSON.stringify byte-for-byte");
  assert.deepEqual(readJson(file), value, "stream reader round trips pretty JSON and UTF-8");
  fs.writeFileSync(file, `\uFEFF${JSON.stringify(value)}`);
  assert.deepEqual(readJson(file), value, "stream reader accepts a UTF-8 BOM");

  // The virtual batch models more than one GiB of JSON text without allocating that text as one
  // V8 string. Repeated source strings deliberately share one backing allocation in the fixture.
  const itemCount = 105_000;
  const title = "x".repeat(10_240);
  const candidate = {id: "candidate", title, provider: "fixture", providerId: "fixture", mediaType: "image"};
  const items = Object.create(null);
  for (let index = 0; index < itemCount; index += 1) {
    items[`item_${String(index).padStart(6, "0")}`] = {allocationId: `allocation_${index}`, candidates: [candidate]};
  }
  const sheet = {schemaVersion: 2, episode: "fixture", producerAgent: "fixture", producerRunId: "fixture", plan: "fixture", planSha256: "0".repeat(64), items};
  const serializedBytesLowerBound = itemCount * Buffer.byteLength(title);
  assert(serializedBytesLowerBound > 1024 ** 3, "fixture exceeds one GiB-equivalent serialized size");
  assert.match(computeBatchHash(sheet), /^[a-f0-9]{64}$/, "large candidate batch hashes without a batch-sized JSON string");
  let streamedBytes = 0;
  for (const chunk of jsonChunks(sheet)) streamedBytes += Buffer.byteLength(chunk);
  assert(streamedBytes > 1024 ** 3, "streamed JSON output exceeds one GiB");
  console.log(JSON.stringify({status: "passed", itemCount, serializedBytesLowerBound, streamedBytes}));
} finally {
  fs.rmSync(directory, {recursive: true, force: true});
}
