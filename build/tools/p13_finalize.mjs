import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {DELIVERY_FILES, atomicJson, binding, readJson, sha256File, validateFinalization} from "./lib/delivery_integrity.mjs";
import {purgeP13RunMedia} from "./lib/episode_media_retention.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {pathToFileURL} from "node:url";
import {runPStage} from "./lib/p_stage_runtime.mjs";
import {produceP13 as produceP13Stage} from "./lib/p_delivery_adapters.mjs";
import {assertEngineFullyValidated} from "./lib/engine_deferred_validation.mjs";

const retentionReceiptPath = episode => `build/retention/receipts/${episode}.json`;

export function writeRetentionReceipt({root = process.cwd(), episode, verification, completion, retention = {retainFinalVideo: true}, purgeReceipt = null, p13Purge = null, runId = completion?.assemblyRunId} = {}) {
  const ep = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(ep) || verification?.episode !== ep || completion?.episode !== ep) throw new TypeError("retention receipt requires current episode verification and completion");
  if (retention?.retainFinalVideo === false) throw new Error("final video retention is mandatory");
  if (completion.final?.path !== `videos/${ep}/${ep}_FINAL.mp4`) throw new Error("retention receipt must retain the canonical delivered final MP4");
  const finalFile = path.resolve(root, completion.final.path), base = path.resolve(root);
  if (!finalFile.startsWith(`${base}${path.sep}`) || !fs.existsSync(finalFile) || sha256File(root, completion.final.path) !== completion.final.sha256) throw new Error("delivered final MP4 is missing or changed before retention receipt");
  if (p13Purge) {
    const receipt = {
      schemaVersion: "PRetentionReceiptV1", episodeId: ep, runId,
      completionHash: sha256File(root, DELIVERY_FILES.complete), verificationHash: completion.deliveryVerification.sha256,
      final: {path: completion.final.path, sha256: completion.final.sha256}, purgeReceiptHash: p13Purge.receiptHash, status: p13Purge.status,
    };
    const errors = validateSchema(receipt, JSON.parse(fs.readFileSync(new URL("../schemas/PRetentionReceiptV1.schema.json", import.meta.url), "utf8")));
    if (errors.length) throw new Error(`PRetentionReceiptV1 is invalid: ${errors.join("; ")}`);
    atomicJson(root, retentionReceiptPath(ep), receipt);
    return receipt;
  }
  const receipt = {
    schemaVersion: 1, episode: ep, runId, status: purgeReceipt?.status === "PURGED" ? "PURGED" : "RETAINED", recordedAt: new Date().toISOString(),
    deliveryCompleteSha256: sha256File(root, DELIVERY_FILES.complete),
    inputHashes: {deliveryVerification: completion.deliveryVerification.sha256, finalMediaPass: completion.finalMediaPass.sha256, executionMap: completion.executionMap.sha256},
    policy: {finalVideo: "RETAIN", deliveryEvidence: "RETAIN", intermediateMedia: purgeReceipt?.status === "PURGED" ? "PURGED" : "LEGACY_FINALIZATION_PATH"},
    retainedArtifacts: [
      {path: completion.final.path, sha256: completion.final.sha256},
      {path: DELIVERY_FILES.verification, sha256: sha256File(root, DELIVERY_FILES.verification)},
      {path: DELIVERY_FILES.complete, sha256: sha256File(root, DELIVERY_FILES.complete)},
    ],
  };
  if(purgeReceipt){
    if(purgeReceipt.episode!==ep||purgeReceipt.runId!==runId||purgeReceipt.status!=="PURGED"||!purgeReceipt.receiptPath||!purgeReceipt.receiptSha256)throw new Error("retention receipt requires a completed current P13 purge receipt");
    receipt.purgeReceipt={path:purgeReceipt.receiptPath,sha256:purgeReceipt.receiptSha256,removedPathsSha256:crypto.createHash("sha256").update((purgeReceipt.purgedPaths||[]).join("\n")).digest("hex")};
  }
  atomicJson(root, retentionReceiptPath(ep), receipt);
  return receipt;
}

/** Finish the P13 run-scoped retention leg after P12 has persisted completion. */
export function finalizeP13Retention({root=process.cwd(),episode,runId,verification,completion,paths}={}){
  assertEngineFullyValidated(root);
  const ep=String(episode||"").toUpperCase();
  if(!/^EP\d{3}$/.test(ep)||verification?.episode!==ep||completion?.episode!==ep||completion?.status!=="production-delivery-complete"||!runId)throw new TypeError("P13 retention requires current P12 verification/completion and run identity");
  const persisted=readJson(root,DELIVERY_FILES.complete);
  if(persisted.episode!==ep||persisted.status!==completion.status||persisted.final?.sha256!==completion.final?.sha256||persisted.deliveryVerification?.sha256!==completion.deliveryVerification?.sha256)throw new Error("P13 completion changed before purge");
  const mediaPurge=purgeP13RunMedia({root,episode:ep,runId,paths});
  const receipt=writeRetentionReceipt({root,episode:ep,verification,completion,runId,purgeReceipt:mediaPurge});
  return {mediaPurge,retentionReceipt:receipt};
}

export function finalizeEpisode({verification, retention = {retainFinalVideo: true}, root = process.cwd()} = {}) {
  assertEngineFullyValidated(root);
  const ep = String(verification?.episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(ep)) throw new TypeError("current delivery verification is required");
  if (retention?.retainFinalVideo === false) throw new Error("final video retention is mandatory");
  const persisted = readJson(root, DELIVERY_FILES.verification);
  if (persisted.status !== "delivery-verified" || persisted.episode !== ep || persisted.assemblyRunId !== verification.assemblyRunId || persisted.final?.sha256 !== verification.final?.sha256) throw new Error("provided verification is stale or differs from persisted S28 evidence");
  const checked = validateFinalization(root, ep);
  const complete = {
    schemaVersion: 3, episode: ep, status: "production-delivery-complete", completedAt: new Date().toISOString(), assemblyRunId: checked.assemblyRunId,
    deliveryVerification: binding(root, DELIVERY_FILES.verification), route: checked.route, runSummary: checked.runSummary,
    runSummaryIdentity: checked.runSummaryIdentity, finalMediaPass: checked.finalMediaPass, semanticQa: checked.semanticQa,
    visualQa: checked.visualQa, metadata: checked.metadata, packaging: checked.packaging, uploadMaster: checked.uploadMaster,
    finalWatchthrough: checked.finalWatchthrough, ...(checked.standardsAudit ? {standardsAudit: checked.standardsAudit} : {}),
    final: checked.final, executionMap: checked.executionMap,
  };
  atomicJson(root, DELIVERY_FILES.complete, complete);
  const receipt = writeRetentionReceipt({root, episode: ep, verification: persisted, completion: complete, retention});
  return {completion: complete, retentionReceipt: receipt};
}

export async function produceP13(context, services) {
  assertEngineFullyValidated(context?.root || process.cwd());
  return produceP13Stage(context, services);
}
export async function main(argv = process.argv.slice(2)) {
  const result = await runPStage({stageId: "P13", argv, produce: produceP13});
  return result.status === "COMPLETE" ? 0 : result.status === "DEFERRED" || result.status === "BACKOFF" ? 75 : 1;
}
// No top-level await: libraries import helpers from stage entry files (p_stage_gates <- p03/p08/p09/p11, p_delivery_adapters <- p12/p13);
// a pending entry-module evaluation deadlocked any later dynamic import of those libraries (P03 exit 13, 2026-10-11).
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)main().then(code=>{process.exitCode=code;},error=>{console.error(error);process.exitCode=1;});
