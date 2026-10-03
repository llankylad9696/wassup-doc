import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { classify, keyNames } from "./probe_gemini_keys.mjs";
import { geminiCapabilityBlockedBuckets } from "./lib/llm_client.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

assert.deepEqual(keyNames({ GEMINI_API_KEY: "a", GEMINI_API_KEY_2: "b", GEMINI_API_KEY_10: "c", GEMINI_API_KEY_3: "PENDING" }), ["GEMINI_API_KEY", "GEMINI_API_KEY_2", "GEMINI_API_KEY_10"], "probe discovers every non-PENDING numbered key in numeric order");
assert.equal(classify(401, "API key invalid"), "credential-invalid");
assert.equal(classify(429, "quota exceeded"), "rate-limited");
assert.equal(classify(408, "probe timeout after 12000ms"), "transport-timeout");

const root = makeTestTempDir("gemini-key-probe-");
const file = path.join(root, "build", "runtime", "maintenance", "gemini_key_capabilities.json");
fs.mkdirSync(path.dirname(file), { recursive: true });
const now = Date.parse("2026-08-18T00:00:00.000Z");
fs.writeFileSync(file, JSON.stringify({ checkedAt: new Date(now).toISOString(), keys: [
  { bucketId: "bucket:111111111111111111111111", metadataClass: "credential-invalid", attempts: [] },
  { bucketId: "bucket:222222222222222222222222", metadataClass: "unknown", attempts: [{ class: "transport-timeout" }] },
  { bucketId: "bucket:333333333333333333333333", metadataClass: "unknown", attempts: [{ class: "quota-exhausted" }] },
] }));
assert.deepEqual([...geminiCapabilityBlockedBuckets(root, now + 1000)], ["bucket:111111111111111111111111"], "only permanent credential failures quarantine a key; transient and model quota rows remain eligible");
assert.deepEqual([...geminiCapabilityBlockedBuckets(root, now + 8 * 24 * 60 * 60 * 1000)], [], "stale capability evidence never quarantines a key");
removeTempDirSafe(root);
console.log("test_gemini_key_probe: PASS");
