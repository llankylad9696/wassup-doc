#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {acquireModelArtifact, sha256File} from "../../tools/local_vision/model_acquisition.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("hardening-local-vision-acquire-");
const modelRoot = path.join(root, "local-vision", "models");
const destination = path.join(modelRoot, "fixture.bin");
const body = Buffer.from("hardening-model-fixture-v1\n", "utf8");
const digest = crypto.createHash("sha256").update(body).digest("hex");
const storage = {storageMode: "preferred", drive: {available: true}, capabilities: {heavyweightModels: {available: true}}, paths: {models: modelRoot}};
try {
  const result = await acquireModelArtifact({url: "https://example.test/model.bin", destination, sha256: digest, storage, fetchImpl: async () => ({ok: true, status: 200, body: (async function* () { yield body; })()})});
  assert.equal(result.ok, true);
  assert.equal(sha256File(destination), digest);
  const denied = await acquireModelArtifact({url: "https://example.test/model.bin", destination: path.join(root, "outside.bin"), sha256: digest, storage});
  assert.equal(denied.error.classification, "LOCAL_MODEL_DESTINATION_OUTSIDE_ROOT");
  console.log("test_local_vision_model_acquisition: PASS");
} finally {
  removeTempDirSafe(root);
}
