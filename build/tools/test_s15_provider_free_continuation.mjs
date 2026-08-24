#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {s15ExactProviderFreeContinuationEligibility} from "./lib/autopilot_supervisor.mjs";

const batchHash = "bb48198d7fac97753a44bdd61dbb61d84e628385943b3272360e65d325e114bc";
const recoveryId = "S15R-EP002-bb48198d-8539db52-6ddc62bc";
const frontierDigest = "6ddc62bcc3ef8b6d1ff6014f8f3c5b8e6c9da273f55a0f9fa79a2af64beb6688";
const recoveryToken = "s15-recovery-provider-free-fixture";
const allocationId = "provider-free-fixture";
const candidateId = "library:provider-free-fixture";
const reviewContract = "s15-image-semantic-v1:fixture";
const artifactHash = "a".repeat(64);

function write(root, relative, value) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" || Buffer.isBuffer(value) ? value : `${JSON.stringify(value, null, 2)}\n`);
}
function sha(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function pairDigest() { return sha(JSON.stringify([`${allocationId}\u0000${candidateId}`])); }
function fixture({evidence = true, excluded = false, count = 0, mutateIdentity = false} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-provider-free-"));
  const summary = {
    schemaVersion: 1,
    kind: "s15-exact-dispatch-summary",
    status: "read-only-plan",
    episode: "EP002",
    stage: "S15",
    batchHash,
    recoveryId: mutateIdentity ? "foreign-recovery" : recoveryId,
    frontierDigest,
    counts: {unitsActuallyRequiringNewExternalInference: count},
    units: [{
      allocationIds: [allocationId], candidateId, reviewContract, artifactHash,
      capability: "image-semantic", modality: "image",
      evidenceSources: evidence ? ["selection-candidate-verdict"] : [],
      evidenceValidation: {admissible: evidence, temporalProvenanceAdmissible: true, errors: []},
      verifierExcluded: excluded,
    }],
  };
  const summaryText = `${JSON.stringify(summary, null, 2)}\n`;
  write(root, "build/runtime/maintenance/s15_exact_dispatch_summary.json", summaryText);
  const exclusion = excluded ? {
    schemaVersion: 1, episode: "EP002", batchHash,
    entries: [{schemaVersion: 1, allocationId, candidateId, artifactHash, reviewContract, status: "active", reason: "verifier-contract-failure"}],
  } : {schemaVersion: 1, episode: "EP002", batchHash, entries: []};
  write(root, "assets/history/_review/selections.json", {verifierExclusions: exclusion});
  const manifest = {
    schemaVersion: 1, kind: "s15-exact-recovery-continuation", status: "activated", episode: "EP002", stage: "S15",
    purpose: "candidate-review", batchHash, recoveryId, recoveryToken, frontierDigest,
    source: {selections: "assets/history/_review/selections.json"},
    queues: {ambiguousReview: [{allocationId, candidateIds: [candidateId]}], actionWindow: []},
    exactFrontier: {
      kind: "s15-exact-dispatch-summary-seal-v1",
      summaryPath: "build/runtime/maintenance/s15_exact_dispatch_summary.json",
      summarySha256: sha(summaryText), pairDigest: pairDigest(), pairCount: 1,
      allocationIds: [allocationId], capabilityCounts: {"image-semantic": 1},
    },
  };
  return {root, manifest};
}

{
  const {root, manifest} = fixture();
  const result = s15ExactProviderFreeContinuationEligibility({root, manifest});
  assert.equal(result.eligible, true, "fully evidenced exact continuation proceeds without transmission authority");
  assert.equal(result.counts.activeMissingUnits, 0, "provider-free gate has no active missing units");
  fs.rmSync(root, {recursive: true, force: true});
}
{
  const {root, manifest} = fixture({evidence: false, count: 1});
  const result = s15ExactProviderFreeContinuationEligibility({root, manifest});
  assert.equal(result.eligible, false, "an active exact unit remains transmission-deferred");
  assert.match(result.reason, /requires external inference|active or inadmissible/, "active exact unit has a typed provider-free rejection");
  fs.rmSync(root, {recursive: true, force: true});
}
{
  const {root, manifest} = fixture({evidence: false, excluded: true});
  const result = s15ExactProviderFreeContinuationEligibility({root, manifest});
  assert.equal(result.eligible, true, `a canonical exact-edge exclusion drains provider work without transmission: ${JSON.stringify(result)}`);
  assert.equal(result.counts.excludedUnits, 1, "canonical exclusion is counted in the drained scope");
  fs.rmSync(root, {recursive: true, force: true});
}
{
  const {root, manifest} = fixture({mutateIdentity: true});
  const result = s15ExactProviderFreeContinuationEligibility({root, manifest});
  assert.equal(result.eligible, false, "foreign summary identity fails closed");
  assert.match(result.reason, /identity|stale/, "foreign summary has a typed identity failure");
  fs.rmSync(root, {recursive: true, force: true});
}

console.log("test_s15_provider_free_continuation: PASS");
