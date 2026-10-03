import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {storeGateEvidence,resolveGateEvidence,verifyGateEvidenceBytes,verifyManifestGateEvidence} from "./lib/gate_evidence.mjs";
import {inspectGateIntegrity} from "./lib/gate_integrity.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("gate-evidence-");
try {
  const bigEvidence = {schemaVersion: 2, status: "passed", report: "x".repeat(1024 * 1024)};
  const hash = storeGateEvidence(root, bigEvidence);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.deepEqual(resolveGateEvidence(root, hash), bigEvidence);
  const manifest = {delegatedApprovals: [{validationEvidenceHash: hash}]};
  assert.equal(verifyManifestGateEvidence(root, manifest), true);
  assert.throws(() => verifyManifestGateEvidence(root, {delegatedApprovals: [{validationEvidenceHash: "0".repeat(64)}]}), /missing or unreadable/);
  fs.writeFileSync(path.join(root, "build/gate_evidence", `${hash}.json`), "tampered\n");
  assert.throws(() => verifyGateEvidenceBytes(root, hash), /hash mismatch/);
  assert.throws(() => verifyManifestGateEvidence(root, {delegatedApprovals: [{validationEvidence: bigEvidence}]}), /embeds validationEvidence/);

  const inspectRoot = path.join(root, "inspect");
  fs.mkdirSync(path.join(inspectRoot, "build"), {recursive: true});
  fs.writeFileSync(path.join(inspectRoot, "build/production_mode.json"), "{}\n");
  const inspectHash = storeGateEvidence(inspectRoot, {status: "passed"});
  fs.writeFileSync(path.join(inspectRoot, "build/gate_manifest.json"), JSON.stringify({files: {}, delegatedApprovals: [{validationEvidenceHash: inspectHash}]}));
  const goodInspection = inspectGateIntegrity(inspectRoot);
  assert.notEqual(goodInspection.reason, "gate validation evidence hash mismatch", "gate inspection accepts and resolves a valid evidence hash");
  fs.writeFileSync(path.join(inspectRoot, "build/gate_evidence", `${inspectHash}.json`), "tampered\n");
  const badInspection = inspectGateIntegrity(inspectRoot);
  assert.equal(badInspection.ok, false, "gate inspection fails closed on evidence tampering");
  assert.match(badInspection.reason, /hash mismatch/);

  const migrationRoot = path.join(root, "migration");
  fs.mkdirSync(path.join(migrationRoot, "build"), {recursive: true});
  const migrationEvidence = {schemaVersion: 2, status: "passed", report: "y".repeat(1024)};
  const sourceManifest = {schemaVersion: 2, delegatedApprovals: [{commit: "a".repeat(40), validationEvidence: migrationEvidence}]};
  const manifestPath = path.join(migrationRoot, "build/gate_manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify(sourceManifest));
  const tool = path.resolve("build/tools/migrate_gate_evidence.mjs");
  const run = (...args) => spawnSync(process.execPath, [tool, "--root", migrationRoot, ...args], {cwd: process.cwd(), encoding: "utf8", windowsHide: true, shell: false});
  const dry = run("--dry-run");
  assert.equal(dry.status, 0, dry.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(manifestPath, "utf8")), sourceManifest, "dry-run leaves the manifest untouched");
  const applied = run("--apply");
  assert.equal(applied.status, 0, applied.stderr);
  const migrated = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(migrated.delegatedApprovals[0].validationEvidence, undefined);
  assert.deepEqual(resolveGateEvidence(migrationRoot, migrated.delegatedApprovals[0].validationEvidenceHash), migrationEvidence);
  assert.equal(verifyManifestGateEvidence(migrationRoot, migrated), true);
  const manifestAfterFirstRun = fs.readFileSync(manifestPath, "utf8");
  const repeated = run("--apply");
  assert.equal(repeated.status, 0, repeated.stderr);
  assert.equal(fs.readFileSync(manifestPath, "utf8"), manifestAfterFirstRun, "repeating migration is idempotent");

  // --delegation migrates build_delegation.json approvals[] (missed by the first W221 migration; adopt
  // then refused "build delegation approval 0 embeds ... evidence reference").
  const delegationPath = path.join(migrationRoot, "build/runtime/build_delegation.json");
  fs.mkdirSync(path.dirname(delegationPath), {recursive: true});
  const legacyEvidence = {schemaVersion: 1, status: "passed"};
  fs.writeFileSync(delegationPath, JSON.stringify({schemaVersion: 2, approvals: [{commit: "b".repeat(40), validationEvidence: legacyEvidence}]}));
  const delegationApplied = run("--delegation", "--apply");
  assert.equal(delegationApplied.status, 0, delegationApplied.stderr);
  const migratedDelegation = JSON.parse(fs.readFileSync(delegationPath, "utf8"));
  assert.equal(migratedDelegation.approvals[0].validationEvidence, undefined);
  assert.deepEqual(resolveGateEvidence(migrationRoot, migratedDelegation.approvals[0].validationEvidenceHash), legacyEvidence, "historical schema-1 evidence is preserved, not re-validated");
} finally { removeTempDirSafe(root); }
console.log("gate evidence content-addressing and migration passed");
