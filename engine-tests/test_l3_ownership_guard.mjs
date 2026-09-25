import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  BINDING_CODE,
  OWNERSHIP_CODE,
  authorizeWrites,
  detectOwnershipOverlaps,
  validateArtifactBinding,
  validateExactHeadBinding
} from "../engine/guards/index.mjs";
import { STAGE_REGISTRY } from "../engine/registry/stage_registry.mjs";

const index = detectOwnershipOverlaps();
assert.equal(index.valid, true);
assert.deepEqual(index.overlaps, []);

const allowed = authorizeWrites({
  stageId: "S03",
  requestedPaths: ["engine\\stages\\S03\\preflight/result.json"]
});
assert.equal(allowed.decision, "allow");
assert.equal(allowed.code, OWNERSHIP_CODE.WRITE_SCOPE_VALID);

const outside = authorizeWrites({
  stageId: "S03",
  requestedPaths: ["engine/stages/S04/intake/result.json"]
});
assert.equal(outside.decision, "reject");
assert.equal(outside.code, OWNERSHIP_CODE.WRITE_OUTSIDE_OWNER_SCOPE);

const traversal = authorizeWrites({ stageId: "S03", requestedPaths: ["engine/stages/S03/preflight/../x"] });
assert.equal(traversal.decision, "reject");
assert.equal(traversal.code, OWNERSHIP_CODE.WRITE_OUTSIDE_OWNER_SCOPE);

const overlapRegistry = [
  { ...STAGE_REGISTRY[0], pathOwnership: { mode: "exclusive", ownedPaths: ["engine/stages/S01"] } },
  { ...STAGE_REGISTRY[1], pathOwnership: { mode: "exclusive", ownedPaths: ["engine/stages/S01/nested"] } },
  ...STAGE_REGISTRY.slice(2)
];
const overlap = detectOwnershipOverlaps(overlapRegistry);
assert.equal(overlap.valid, false);
assert.equal(overlap.code, OWNERSHIP_CODE.OVERLAP_DETECTED);

const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "engine-l3-ownership-"));
try {
  const artifactPath = "evidence/report.json";
  const artifactBytes = Buffer.from('{"status":"complete"}\n', "utf8");
  fs.mkdirSync(path.dirname(path.join(fixtureRoot, artifactPath)), { recursive: true });
  fs.writeFileSync(path.join(fixtureRoot, artifactPath), artifactBytes);
  const fixtureHead = "a".repeat(40);
  const artifact = validateArtifactBinding({
    artifactPath,
    expectedSha256: crypto.createHash("sha256").update(artifactBytes).digest("hex"),
    expectedHead: fixtureHead,
    actualHead: fixtureHead,
    rootDir: fixtureRoot
  });
  assert.equal(artifact.valid, true);
  assert.equal(artifact.code, BINDING_CODE.VALID);

  const missing = validateArtifactBinding({
    artifactPath: "evidence/missing.json",
    expectedSha256: "0".repeat(64),
    expectedHead: fixtureHead,
    actualHead: fixtureHead,
    rootDir: fixtureRoot
  });
  assert.equal(missing.valid, false);

  const mismatch = validateExactHeadBinding({ expectedHead: fixtureHead, actualHead: "0".repeat(40) });
  assert.equal(mismatch.valid, false);
  assert.equal(mismatch.code, BINDING_CODE.HEAD_MISMATCH);
} finally {
  fs.rmSync(fixtureRoot, { recursive: true, force: true });
}

console.log(JSON.stringify({ status: "passed", ownership: "fail-closed", artifactBinding: "temp-fixture-exact-head-and-sha256" }));
