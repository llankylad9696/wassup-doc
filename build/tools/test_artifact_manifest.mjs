import assert from "node:assert/strict";
import {artifactIdFor, createArtifactManifest, validateArtifactManifest} from "./lib/artifact_manifest.mjs";

const HASH_A = `sha256:${"a".repeat(64)}`;
const HASH_B = `sha256:${"b".repeat(64)}`;
const RUN_ID = `run-v1-${"1".repeat(64)}`;
const input = {
  runId: RUN_ID,
  artifactType: "script-package",
  producerVersion: "script-package-v2",
  contentHash: HASH_A,
  payloadSchema: {name: "ScriptPackage", version: "V2"},
  sourceRefs: [HASH_B, HASH_A, HASH_B],
  metadata: {fixture: true},
};

const manifest = createArtifactManifest(input);
assert.deepEqual(Object.keys(manifest).sort(), [
  "artifactId", "artifactType", "contentHash", "metadata", "payloadSchema", "producerVersion",
  "runId", "schemaVersion", "sourceRefs",
].sort());
assert.equal(manifest.schemaVersion, "ArtifactManifestV1");
assert.equal(manifest.artifactId, artifactIdFor(HASH_A));
assert.deepEqual(manifest.sourceRefs, [HASH_A, HASH_B]);
assert.deepEqual(validateArtifactManifest(manifest), {ok: true, value: manifest});
assert.equal(createArtifactManifest({...input, sourceRefs: [HASH_A, HASH_B]}).artifactId, manifest.artifactId);
assert.throws(() => artifactIdFor("sha256:invalid"), /contentHash/);
assert.throws(() => createArtifactManifest({...input, sourceRefs: ["not-a-hash"]}), /schema validation/);
assert.equal(validateArtifactManifest({...manifest, artifactId: `artifact-v1-${"c".repeat(64)}`}).ok, false);
assert.equal(validateArtifactManifest({...manifest, unexpected: true}).ok, false);

console.log("ArtifactManifestV1 tests passed");
