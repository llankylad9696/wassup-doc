#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {preshipIdentityDigests} from "./engine_release.mjs";
import {sha256} from "./protected_validation_evidence.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "release-identity-table-"));
const relative = "build/tools/test_sample.mjs", file = path.join(root, relative), tree = "a".repeat(64);
try {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, 'console.log("sample");\n');
  const inputHash = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const body = {schemaVersion: 1, engineTreeHash: tree,
    inputs: [{path: relative, sha256: inputHash}], externalInputs: [],
    results: [{test: relative, status: "passed", inputIdentity: {inputPaths: [relative]}}]};
  const receipt = {identityTable: {...body, sha256: sha256(body)}};
  assert.equal(preshipIdentityDigests(root, receipt, tree)?.get(relative), inputHash, "same bytes reuse the preship digest");
  assert.equal(preshipIdentityDigests(root, {}, tree), null,
    "W545 an untested release hash cannot borrow a preship validation receipt");
  fs.writeFileSync(file, 'console.log("changed");\n');
  assert.equal(preshipIdentityDigests(root, receipt, tree), null, "changed bytes invalidate the handoff");
  assert.equal(preshipIdentityDigests(root, receipt, "b".repeat(64)), null, "a different engine tree invalidates the handoff");
  assert.equal(preshipIdentityDigests(root, {identityTable: {...receipt.identityTable, sha256: "0".repeat(64)}}, tree), null, "a tampered table cannot be reused");
  console.log("test_engine_release_identity_table: PASS");
} finally {
  if (path.dirname(root) !== path.resolve(os.tmpdir())) throw new Error("test temp escaped os.tmpdir");
  fs.rmSync(root, {recursive: true, force: true});
}
