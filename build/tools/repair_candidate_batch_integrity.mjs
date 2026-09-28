#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {candidateBatchPoolBinding,computeBatchHash,immutableBatchPayload} from "./lib/batch_hash.mjs";
import {flagValue,readJson} from "./lib/files.mjs";
import {planBindingValid} from "./lib/plan_binding.mjs";
import {restoreS14CandidateFieldsFromPreimage,reverseKnownS14Annotations,writeCandidateBatchAtomic,writeJsonAtomic} from "./lib/candidate_batch_integrity.mjs";

export const REPAIR_VERSION = 1;

function changedPayloadPaths(before, after) {
  const changes = [];
  const walk = (left, right, prefix = "$") => {
    if (JSON.stringify(left) === JSON.stringify(right)) return;
    if (left && right && typeof left === "object" && typeof right === "object" && !Array.isArray(left) && !Array.isArray(right)) {
      for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) walk(left[key], right[key], `${prefix}.${key}`);
    } else if (Array.isArray(left) && Array.isArray(right)) {
      for (let index = 0; index < Math.max(left.length, right.length); index += 1) walk(left[index], right[index], `${prefix}[${index}]`);
    } else changes.push(prefix);
  };
  walk(before, after);
  return changes;
}

function isReversibleLegacyS14CandidatePath(value) {
  return /^\$\.items\.[^.]+\.candidates\[\d+\]\..+$/.test(value);
}

export function repairCandidateBatch({root, expectedBatchHash, s12PreimageFile = "", now = new Date().toISOString()} = {}) {
  const projectRoot = path.resolve(root || process.cwd());
  if (!/^[a-f0-9]{64}$/.test(String(expectedBatchHash || ""))) throw new Error("--expected-batch-hash must be a lowercase SHA-256");
  const reviewDir = path.join(projectRoot, "assets", "history", "_review");
  const candidatesFile = path.join(reviewDir, "candidates.json");
  const shortlistFile = path.join(reviewDir, "shortlist.json");
  const planFile = path.join(projectRoot, "build", "media_plan.json");
  const sheet = readJson(candidatesFile);
  const shortlist = readJson(shortlistFile);
  if (candidateBatchPoolBinding(sheet)) throw new Error("version 1 repair is limited to the legacy candidate flow");
  if (sheet.batchHash !== expectedBatchHash) throw new Error("candidate batch does not carry the expected sealed S12 hash");
  if (shortlist.batchHash !== expectedBatchHash || !shortlist.items || typeof shortlist.items !== "object")
    throw new Error("shortlist does not bind the expected sealed S12 batch");
  if (!planBindingValid(sheet, planFile)) throw new Error("candidate batch plan binding is stale; refusing S14 recovery");

  const beforeHash = computeBatchHash(sheet);
  const reversed = reverseKnownS14Annotations(structuredClone(sheet));
  let restoredSheet = reversed.sheet;
  let afterHash = computeBatchHash(restoredSheet);
  let fieldLevelHashDifferences = null;
  let nonS14MutationPaths = [];
  if (s12PreimageFile) {
    const preimage = readJson(path.resolve(projectRoot, s12PreimageFile));
    if (preimage.batchHash !== expectedBatchHash || computeBatchHash(preimage) !== expectedBatchHash)
      throw new Error("supplied S12 preimage does not validate against its stored batchHash");
    fieldLevelHashDifferences = changedPayloadPaths(immutableBatchPayload(preimage), immutableBatchPayload(sheet));
    nonS14MutationPaths = fieldLevelHashDifferences.filter(value => !isReversibleLegacyS14CandidatePath(value));
    if (!nonS14MutationPaths.length) {
      restoredSheet = restoreS14CandidateFieldsFromPreimage(preimage, reversed.sheet);
      afterHash = computeBatchHash(restoredSheet);
    }
  }
  const report = {
    schemaVersion: REPAIR_VERSION,
    kind: "s14-candidate-batch-integrity-repair",
    status: afterHash === expectedBatchHash ? "repaired" : "refused-unreproducible-batch",
    expectedBatchHash,
    beforeBatchHash: beforeHash,
    afterBatchHash: afterHash,
    reversalRule: reversed.reversalRule,
    clearedInvalidSkipCount: reversed.changed.length,
    clearedInvalidSkipCandidatesPreview: reversed.changed.slice(0, 20).map(row => ({item: row.item, candidateId: row.candidateId})),
    omittedInvalidSkipCandidateCount: Math.max(0, reversed.changed.length - 20),
    fieldLevelHashDifferences: fieldLevelHashDifferences ?? (afterHash === expectedBatchHash ? [] : null),
    nonS14MutationPaths,
    fieldLevelDifferenceStatus: afterHash === expectedBatchHash ? (s12PreimageFile ? "reversed" : "none") : s12PreimageFile ? "reported" : "unavailable-without-valid-s12-preimage",
    failure: afterHash === expectedBatchHash ? null : s12PreimageFile
      ? nonS14MutationPaths.length
        ? "The immutable differences include fields outside the legacy S14 candidate progress restore; no file was written."
        : "The deterministic S14 reversal does not reproduce the sealed S12 hash; no file was written."
      : "No valid S12 preimage is preserved; the batch digest cannot identify unknown hashed-field values.",
  };
  if (afterHash !== expectedBatchHash) return {ok: false, report};

  const runId = crypto.randomUUID();
  writeCandidateBatchAtomic(candidatesFile, restoredSheet, {root: projectRoot, expectedBatchHash});
  const afterPersist = computeBatchHash(readJson(candidatesFile));
  if (afterPersist !== expectedBatchHash) throw new Error("atomic candidate restore failed its post-write batch hash check");
  const receipt = {
    ...report,
    status: "repaired",
    runId,
    afterBatchHash: afterPersist,
    receiptVersion: REPAIR_VERSION,
    completedAt: now,
  };
  const receiptFile = path.join(projectRoot, "build", "runtime", `candidate_batch_integrity_repair_v${REPAIR_VERSION}_${runId}.json`);
  writeJsonAtomic(receiptFile, receipt, {root: projectRoot});
  return {ok: true, report: receipt, receiptFile};
}

const directInvocation = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (directInvocation) {
  try {
    const result = repairCandidateBatch({
      root: flagValue(process.argv.slice(2), "--root", process.cwd()),
      expectedBatchHash: flagValue(process.argv.slice(2), "--expected-batch-hash"),
      s12PreimageFile: flagValue(process.argv.slice(2), "--s12-preimage"),
    });
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 2;
    else console.log(`receipt: ${result.receiptFile}`);
  } catch (error) {
    console.error(JSON.stringify({status: "refused", error: error.message || String(error)}, null, 2));
    process.exitCode = 2;
  }
}
