import assert from "node:assert/strict";
import fs from "node:fs";
import {canonicalizeForHash, computeRunId, createRunConfig, sha256Hex} from "./lib/stage_input_fingerprint.mjs";
import {validate} from "./lib/schema_check.mjs";

const HASH_A = `sha256:${"a".repeat(64)}`;
const HASH_B = `sha256:${"b".repeat(64)}`;
const HASH_C = `sha256:${"c".repeat(64)}`;
const input = {
  episodeId: "fixture-episode",
  channelId: "fixture-channel",
  engineCommit: "0123456789abcdef0123456789abcdef01234567",
  adoptedEngineTreeHash: "d".repeat(64),
  profileHash: HASH_A,
  policyHash: HASH_B,
  capabilitySnapshotHash: HASH_C,
  deliveryProfileHash: HASH_A,
  providerContractHashes: {"provider.beta": HASH_B, "provider.alpha": HASH_A},
  inputHashes: {"script/narration.txt": HASH_C, "build/profile.json": HASH_A},
  reasoningEffort: "medium",
};
const schema = JSON.parse(fs.readFileSync(new URL("../schemas/RunConfigV1.schema.json", import.meta.url), "utf8"));

const config = createRunConfig(input);
assert.equal(config.schemaVersion, "RunConfigV1");
assert.match(config.runId, /^run-v1-[0-9a-f]{64}$/);
assert.equal(config.runId, computeRunId(input));
assert.deepEqual(validate(config, schema), []);
assert.deepEqual(Object.keys(config).sort(), [
  "adoptedEngineTreeHash", "capabilitySnapshotHash", "channelId", "deliveryProfileHash", "engineCommit", "episodeId", "inputHashes",
  "policyHash", "profileHash", "providerContractHashes", "reasoningEffort", "runId", "schemaVersion",
].sort());

const reordered = {
  ...input,
  providerContractHashes: {"provider.alpha": HASH_A, "provider.beta": HASH_B},
  inputHashes: {"build/profile.json": HASH_A, "script/narration.txt": HASH_C},
};
assert.equal(createRunConfig(reordered).runId, config.runId, "map insertion order must not affect run identity");
assert.notEqual(createRunConfig({...input, profileHash: HASH_C}).runId, config.runId);
assert.notEqual(createRunConfig({...input, providerContractHashes: {...input.providerContractHashes, "provider.alpha": HASH_C}}).runId, config.runId);
assert.notEqual(createRunConfig({...input, inputHashes: {...input.inputHashes, "script/narration.txt": HASH_B}}).runId, config.runId);
assert.equal(createRunConfig({...input, reasoningEffort: "medium"}).reasoningEffort, "medium");
assert.equal(createRunConfig({...input, reasoningEffort: "high"}).reasoningEffort, "high");
assert.throws(() => createRunConfig({...input, reasoningEffort: "xhigh"}), /reasoningEffort/);
assert.throws(() => createRunConfig({...input, reasoningEffort: "max"}), /reasoningEffort/);

assert.equal(canonicalizeForHash({z: 1, a: [true, "x"]}), '{"a":[true,"x"],"z":1}');
assert.equal(sha256Hex("abc"), "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
assert.equal(sha256Hex(new Uint8Array([0, 1, 255])), "sha256:26a66b061e8f48f39927c312f25293959729eee95978e2892d49d3512a5cc092");
for (const unsupported of [undefined, Number.NaN, Number.POSITIVE_INFINITY, () => {}, 1n])
  assert.throws(() => canonicalizeForHash(unsupported));

console.log("RunConfigV1 tests passed");
