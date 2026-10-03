import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {DELIVERY_FILES, atomicJson, binding, readJson, sha256File, validateFinalization} from "./lib/delivery_integrity.mjs";
import {purgeP13RunMedia} from "./lib/episode_media_retention.mjs";

const retentionReceiptPath = episode => `build/retention/receipts/${episode}.json`;

export function writeRetentionReceipt({root = process.cwd(), episode, verification, completion, retention = {retainFinalVideo: true}, purgeReceipt = null, runId = completion?.assemblyRunId} = {}) {
  const ep = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(ep) || verification?.episode !== ep || completion?.episode !== ep) throw new TypeError("retention receipt requires current episode verification and completion");
  if (retention?.retainFinalVideo === false) throw new Error("final video retention is mandatory");
  if (completion.final?.path !== `videos/${ep}/${ep}_FINAL.mp4`) throw new Error("retention receipt must retain the canonical delivered final MP4");
  const finalFile = path.resolve(root, completion.final.path), base = path.resolve(root);
  if (!finalFile.startsWith(`${base}${path.sep}`) || !fs.existsSync(finalFile) || sha256File(root, completion.final.path) !== completion.final.sha256) throw new Error("delivered final MP4 is missing or changed before retention receipt");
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
  const ep=String(episode||"").toUpperCase();
  if(!/^EP\d{3}$/.test(ep)||verification?.episode!==ep||completion?.episode!==ep||completion?.status!=="production-delivery-complete"||!runId)throw new TypeError("P13 retention requires current P12 verification/completion and run identity");
  const persisted=readJson(root,DELIVERY_FILES.complete);
  if(persisted.episode!==ep||persisted.status!==completion.status||persisted.final?.sha256!==completion.final?.sha256||persisted.deliveryVerification?.sha256!==completion.deliveryVerification?.sha256)throw new Error("P13 completion changed before purge");
  const mediaPurge=purgeP13RunMedia({root,episode:ep,runId,paths});
  const receipt=writeRetentionReceipt({root,episode:ep,verification,completion,runId,purgeReceipt:mediaPurge});
  return {mediaPurge,retentionReceipt:receipt};
}

export function finalizeEpisode({verification, retention = {retainFinalVideo: true}, root = process.cwd()} = {}) {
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
