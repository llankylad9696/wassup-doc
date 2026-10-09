import assert from "node:assert/strict";
import {createArtifactManifest} from "./lib/artifact_manifest.mjs";
import {computeRunId, createRunConfig} from "./lib/stage_input_fingerprint.mjs";
import {computeWorkUnitKey} from "./lib/work_unit_key.mjs";

const HASH_A = `sha256:${"a".repeat(64)}`;
const HASH_B = `sha256:${"b".repeat(64)}`;
const HASH_C = `sha256:${"c".repeat(64)}`;
const runInput = {
  episodeId: "fixture-episode",
  channelId: "fixture-channel",
  engineCommit: "0123456789abcdef0123456789abcdef01234567",
  adoptedEngineTreeHash: "d".repeat(64),
  profileHash: HASH_A,
  policyHash: HASH_B,
  capabilitySnapshotHash: HASH_C,
  deliveryProfileHash: HASH_A,
  providerContractHashes: {"fixture-provider": HASH_B},
  inputHashes: {"fixture/input.json": HASH_C},
  reasoningEffort: "medium",
};
const runId = computeRunId(runInput);
assert.equal(createRunConfig(runInput).runId, runId);

const parent = createArtifactManifest({
  runId, artifactType: "source-record", producerVersion: "fixture-v1", contentHash: HASH_A,
  payloadSchema: {name: "SourceRecord", version: "V1"}, sourceRefs: [], metadata: {},
});
const child = createArtifactManifest({
  runId, artifactType: "derived-record", producerVersion: "fixture-v1", contentHash: HASH_B,
  payloadSchema: {name: "DerivedRecord", version: "V1"}, sourceRefs: [parent.contentHash], metadata: {},
});
const duplicate = createArtifactManifest({
  runId, artifactType: "source-record", producerVersion: "fixture-v1", contentHash: HASH_A,
  payloadSchema: {name: "SourceRecord", version: "V1"}, sourceRefs: [], metadata: {},
});
const byHash = new Map([parent, child, duplicate].map(manifest => [manifest.contentHash, manifest]));
const assertDag = (manifests, workUnitInput, expectedRunId) => {
  const sources = new Set(manifests.map(manifest => manifest.contentHash));
  for (const manifest of manifests) {
    assert.equal(manifest.runId, expectedRunId, "every manifest must use the current run");
    for (const sourceHash of manifest.sourceRefs) assert.ok(sources.has(sourceHash), `source ${sourceHash} must resolve`);
  }
  assert.equal(workUnitInput.runId, expectedRunId, "work unit and artifacts must share a run");
};
assertDag([parent, child, duplicate], {runId}, runId);
assert.equal(parent.artifactId, duplicate.artifactId, "duplicate content has one artifact identity");
assert.deepEqual(child.sourceRefs, [HASH_A]);

const workUnit = {runId, stageId: "S06", unitType: "script", unitId: "fixture-script", producerVersion: "fixture-v1", inputHashes: {"source/source.json": HASH_A}};
const attemptOne = computeWorkUnitKey(workUnit);
const attemptTwo = computeWorkUnitKey(workUnit);
assert.equal(attemptOne, attemptTwo, "retries reuse the logical work-unit key");
assert.throws(() => assertDag([parent, createArtifactManifest({
  runId, artifactType: "orphan", producerVersion: "fixture-v1", contentHash: HASH_C,
  payloadSchema: {name: "Orphan", version: "V1"}, sourceRefs: [`sha256:${"d".repeat(64)}`], metadata: {},
})], {runId}, runId), /must resolve/);
assert.throws(() => assertDag([parent, child], {...workUnit, runId: `run-v1-${"9".repeat(64)}`}, runId), /share a run/);
assert.throws(() => assertDag([parent, {...child, runId: `run-v1-${"9".repeat(64)}`}], {runId}, runId), /current run/);

console.log("Artifact DAG tests passed");
