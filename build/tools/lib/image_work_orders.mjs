import path from "node:path";
import {assertTransparentRaster, transparentManifestFields} from "./image_artifacts.mjs";
import {completeWorkOrder, ensureWorkOrders, makeWorkOrder} from "./work_orders.mjs";

export const TRANSPARENT_IMAGE_WORK_ORDER_TYPE = "GENERATE_TRANSPARENT_IMAGE";
export const TRANSPARENT_IMAGE_WORK_ORDER_CONTRACT = Object.freeze({
  validation: "transparent-image-artifact-v1",
  artifactType: "transparent-image",
  artifactRequired: true,
  alphaRequired: true,
  decodedAlphaRequired: true,
  preserveAlpha: true,
  manifestRequired: true,
});

export function makeTransparentImageWorkOrder({root = process.cwd(), episode, stage = "S17", jobId = null, packetFile, artifactFile, inputHashes = {}, dependencies = [], attemptPolicy = {maxAttempts: 1}, illustration = null} = {}) {
  if (!String(packetFile || "").trim() || !String(artifactFile || "").trim()) throw new Error("transparent image work order requires packetFile and artifactFile");
  if (illustration && (illustration.visualLabel !== "illustration" || illustration.illustrativeOnly !== true || illustration.claimsRealPhoto !== false || !String(illustration.treatmentId || "").startsWith("catalog:") || !String(illustration.catalogItemId || "").trim()))
    throw new Error("generated illustration work order requires an explicit illustration label, no-photo claim, and qualified catalog treatment");
  return makeWorkOrder({
    root,
    episode,
    stage,
    type: TRANSPARENT_IMAGE_WORK_ORDER_TYPE,
    inputs: {jobId, packetFile: String(packetFile), artifactFile: String(artifactFile), ...(illustration ? {illustration} : {})},
    inputHashes,
    dependencies,
    allowedCapabilities: ["image-generation", "transparent-alpha"],
    completionContract: {...TRANSPARENT_IMAGE_WORK_ORDER_CONTRACT, artifactFile: String(artifactFile), ...(illustration ? {illustration} : {})},
    attemptPolicy,
  });
}

export function transparentImageWorkOrderPlan({root = process.cwd(), episode, stage = "S17", jobId = null, requests = []} = {}) {
  return requests.map(request => makeTransparentImageWorkOrder({root, episode, stage, jobId, ...request}));
}

export function syncTransparentImageWorkOrders({root = process.cwd(), episode, stage = "S17", jobId, requests = []} = {}) {
  return ensureWorkOrders({root, episode, jobId, orders: transparentImageWorkOrderPlan({root, episode, stage, jobId, requests})});
}

export async function completeTransparentImageWorkOrder({root = process.cwd(), episode, jobId, id, owner, artifactFile, evidence = [], result = {}, contract} = {}) {
  if (!String(artifactFile || "").trim()) throw new Error("transparent image completion requires artifactFile");
  const rootPath = path.resolve(root), resolved = path.resolve(rootPath, artifactFile);
  if (resolved !== rootPath && !resolved.startsWith(`${rootPath}${path.sep}`)) throw new Error("transparent image artifact escapes the work-order root");
  const alpha = await assertTransparentRaster(resolved, contract);
  return completeWorkOrder({
    root,
    episode,
    jobId,
    id,
    owner,
    result: {...result, ok: true, ...transparentManifestFields(alpha, contract || {})},
    evidence,
  });
}
