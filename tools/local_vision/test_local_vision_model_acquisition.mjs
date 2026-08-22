#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {acquireModelArtifact, sha256File} from "./model_acquisition.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "local-vision-acquire-"));
const modelRoot = path.join(root, "local-vision", "models");
const destination = path.join(modelRoot, "siglip", "weights.bin");
const body = Buffer.from("checksum-bound-model-fixture-v1\n", "utf8");
const digest = crypto.createHash("sha256").update(body).digest("hex");
const storage = {storageMode: "preferred", drive: {available: true}, capabilities: {heavyweightModels: {available: true}}, paths: {models: modelRoot}};
let calls = [];
try {
  const result = await acquireModelArtifact({url: "https://example.test/model.bin", destination, sha256: digest, storage, fetchImpl: async (_url, request) => {
    calls.push(request.headers?.Range || null);
    const start = request.headers?.Range ? Number(request.headers.Range.match(/=(\d+)-/)[1]) : 0;
    const slice = body.subarray(start);
    return {ok: true, status: start ? 206 : 200, body: (async function* () { yield slice; })()};
  }});
  assert.equal(result.ok, true);
  assert.equal(result.status, "downloaded");
  assert.equal(sha256File(destination), digest);
  assert.equal(calls[0], null);
  const cached = await acquireModelArtifact({url: "https://example.test/model.bin", destination, sha256: digest, storage, fetchImpl: async () => { throw new Error("cache should avoid network"); }});
  assert.equal(cached.status, "cached");
  const denied = await acquireModelArtifact({url: "https://example.test/model.bin", destination: path.join(root, "fallback.bin"), sha256: digest, storage});
  assert.equal(denied.error.classification, "LOCAL_MODEL_DESTINATION_OUTSIDE_ROOT");
  const noDrive = await acquireModelArtifact({url: "https://example.test/model.bin", destination: path.join(modelRoot, "no-drive.bin"), sha256: digest, storage: {...storage, storageMode: "fallback"}});
  assert.equal(noDrive.error.classification, "LOCAL_MODEL_STORAGE_UNAVAILABLE");
  console.log("test_local_vision_model_acquisition: PASS (D-only guard, checksum, cache reuse, bounded artifact path)");
} finally {
  fs.rmSync(root, {recursive: true, force: true});
}
