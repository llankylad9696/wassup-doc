#!/usr/bin/env node
// Provider-free hydration of one immutable restored-residual verdict sidecar.
// This command never imports an adapter and never opens transmission.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import {buildS15RestoredResidualExecutionBridgeFromSeal, persistAdmittedS15RestoredResidualVerdict} from "./lib/s15_restored_residual_execution_bridge.mjs";

const root = process.cwd();
const args = process.argv.slice(2);
const value = flag => {
  const index = args.indexOf(flag);
  return index >= 0 ? String(args[index + 1] || "").trim() : "";
};
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const required = (flag) => {
  const valueForFlag = value(flag);
  if (!valueForFlag) throw new Error(`missing ${flag}`);
  return valueForFlag;
};
const sidecarPath = required("--sidecar");
const sealPath = required("--execution-seal");
// --plan/--route-summary are retained as caller context, but are never used as
// execution authority. The immutable saved seal supplies the exact parent
// plan/route bytes and SHAs.
const currentPlanPath = required("--plan");
const currentRouteSummaryPath = required("--route-summary");
const unitSelector = required("--unit");
const parentSnapshotPath = required("--parent-snapshot");
const selectionsPath = value("--selections") || "assets/history/_review/selections.json";
const receiptPath = required("--receipt");
const explicitExpectedSelectionsSha = value("--expected-selections-sha256").toLowerCase();
const resolve = relative => path.resolve(root, relative.replaceAll("\\", "/"));
const read = relative => JSON.parse(fs.readFileSync(resolve(relative), "utf8"));
const sidecar = read(sidecarPath);
const seal = read(sealPath);
if (seal.kind !== "s15-restored-residual-execution-seal-v1" || seal.status !== "read-only-plan" || seal.stage !== "S15") throw new Error("execution seal is not an immutable S15 read-only seal");
if (!seal.executionIdentity || seal.frontierDigest !== seal.executionIdentity) throw new Error("execution seal identity is incomplete");
if (sidecar.executionIdentity !== seal.executionIdentity || sidecar.planIdentity !== seal.planIdentity) throw new Error("sidecar does not bind to the immutable execution seal");
const sealSha256 = sha(resolve(sealPath));
const declaredSealSha = sidecar.dispatchSummarySha256
  || sidecar.selection?.authoredBy?.routeProvenance?.dispatchSeal?.dispatchSummarySha256
  || sidecar.verdict?.selection?.authoredBy?.routeProvenance?.dispatchSeal?.dispatchSummarySha256;
if (declaredSealSha && declaredSealSha.toLowerCase() !== sealSha256) throw new Error("sidecar dispatch seal SHA differs from immutable execution seal");
const embeddedReviewInputSha256 = String(sidecar.reviewInputSha256 || sidecar.verdict?.reviewInputSha256 || "").trim().toLowerCase();
const explicitReviewInputSha256 = value("--review-input-sha256").toLowerCase();
if (embeddedReviewInputSha256 && explicitReviewInputSha256 && embeddedReviewInputSha256 !== explicitReviewInputSha256) throw new Error("sidecar reviewInputSha256 differs from explicit --review-input-sha256");
const reviewInputSha256 = embeddedReviewInputSha256 || explicitReviewInputSha256;
if (!/^[a-f0-9]{64}$/.test(reviewInputSha256)) throw new Error("missing or malformed reviewInputSha256; legacy sidecars require --review-input-sha256");
const selectionsFile = resolve(selectionsPath);
const expectedSelectionsSha = explicitExpectedSelectionsSha || (() => {
  if (!fs.existsSync(resolve(receiptPath))) throw new Error("missing --expected-selections-sha256");
  return sha(selectionsFile);
})();
if (!/^[a-f0-9]{64}$/.test(expectedSelectionsSha)) throw new Error("--expected-selections-sha256 is malformed");
const execution = buildS15RestoredResidualExecutionBridgeFromSeal({
  root,
  seal,
  sealSha256,
  unitSelector,
  candidatesPath: seal.candidateBatchPath || "assets/history/_review/candidates.json",
  selectionsPath,
});
if (execution.executionIdentity !== seal.executionIdentity) throw new Error("immutable execution seal identity does not match its sealed inputs");
const verdict = sidecar.verdict || sidecar;
const selection = sidecar.selection || verdict.selection;
const result = persistAdmittedS15RestoredResidualVerdict({
  root,
  execution,
  reviewVerdict: verdict,
  reviewSelection: selection,
  reviewInputSha256,
  sourceSidecarPath: sidecarPath,
  sourceSidecarSha256: sha(resolve(sidecarPath)),
  parentSnapshotPath,
  parentSnapshotSha256: sha(resolve(parentSnapshotPath)),
  planPath: sealPath,
  planSha256: sealSha256,
  selectionsPath,
  expectedSelectionsSHA: expectedSelectionsSha,
  receiptPath,
  requireExistingLedger: !embeddedReviewInputSha256,
});
console.log(JSON.stringify({status: result.status, idempotent: result.idempotent === true, providerCalls: 0, networkRequests: 0, transmissionOpened: false, receipt: result.receipt?.kind || null}, null, 2));
