#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  analysisIdentity,
  analysisCacheFile,
  localFileAnalysis,
  runAnalysis,
} from "./lib/analysis_envelope.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("analysis-envelope-");
try {
  const input = path.join(root, "media.bin");
  fs.writeFileSync(input, "bytes-v1\n");
  const identity = analysisIdentity({input, root, capability: "candidate-ranking", operation: "local-byte-identity", provider: "local-deterministic", model: "byte-identity-v1", backend: "node-fs", contract: {reducer: 1}});
  const first = await runAnalysis({root, namespace: "test", identity, provenance: {provider: "local-deterministic"}, invoke: () => ({rankHint: 7}), timeoutMs: 1000});
  assert.equal(first.status, "ok");
  assert.equal(first.provenance.authoritative, false);
  assert.equal(first.provenance.evidenceAdmission, false);
  let invoked = 0;
  const hit = await runAnalysis({root, namespace: "test", identity, invoke: () => { invoked++; return {rankHint: 99}; }});
  assert.equal(hit.status, "cache-hit");
  assert.equal(hit.value.rankHint, 7);
  assert.equal(invoked, 0, "exact identity must reuse the cached result");

  const changed = analysisIdentity({inputHash: identity.input.hash, capability: "candidate-ranking", operation: "local-byte-identity", provider: "local-deterministic", model: "byte-identity-v2", backend: "node-fs", contract: {reducer: 1}});
  assert.notEqual(changed.hash, identity.hash, "model changes invalidate the cache identity");
  assert.notEqual(analysisCacheFile(root, "test", identity), analysisCacheFile(root, "test", changed));

  const timed = await runAnalysis({root, namespace: "timeout", identity: analysisIdentity({input: "timeout", root, capability: "test", operation: "timeout"}), timeoutMs: 5, invoke: () => new Promise(resolve => setTimeout(() => resolve("late"), 50)), fallback: () => ({rankHint: 0})});
  assert.equal(timed.status, "fallback");
  assert.equal(timed.error.classification, "ANALYSIS_TIMEOUT");
  assert.equal(timed.value.rankHint, 0);

  const local = localFileAnalysis({root, filePath: input});
  assert.equal(local.ok, true);
  assert.match(local.value.contentHash, /^[a-f0-9]{64}$/);
  assert.equal(local.provenance.evidenceAdmission, false);
  assert.equal(local.value.path, input);
  assert.equal(localFileAnalysis({root, filePath: path.join(root, "missing.bin")}).ok, false);
  console.log("analysis envelope tests: ok");
} finally {
  removeTempDirSafe(root);
}
