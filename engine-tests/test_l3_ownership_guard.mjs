import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BINDING_CODE,
  OWNERSHIP_CODE,
  authorizeWrites,
  detectOwnershipOverlaps,
  validateArtifactBinding,
  validateExactHeadBinding
} from "../engine/guards/index.mjs";
import { STAGE_REGISTRY } from "../engine/registry/stage_registry.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const head = "a01d1801e12a9681d388d124cdacc1d9901a5525";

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

const l1Report = path.join(root, ".codex", "overhaul-prep", "W06_L1_CONTRACTS_REPORT_20260922.json");
const artifact = validateArtifactBinding({
  artifactPath: ".codex/overhaul-prep/W06_L1_CONTRACTS_REPORT_20260922.json",
  expectedSha256: "3b3d20d780b791b9baca00b3fdaadcae93c09c5db1e21177b2c6346bb94b0f0b",
  expectedHead: head,
  actualHead: head,
  rootDir: root
});
assert.equal(fs.existsSync(l1Report), true);
assert.equal(artifact.valid, true);
assert.equal(artifact.code, BINDING_CODE.VALID);

const mismatch = validateExactHeadBinding({ expectedHead: head, actualHead: "0".repeat(40) });
assert.equal(mismatch.valid, false);
assert.equal(mismatch.code, BINDING_CODE.HEAD_MISMATCH);

console.log(JSON.stringify({ status: "passed", ownership: "fail-closed", artifactBinding: "exact-head-and-sha256" }));

