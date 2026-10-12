import {DELIVERY_FILES, atomicJson, binding, readJson, validateDeliveryInputs} from "./lib/delivery_integrity.mjs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {runPStage} from "./lib/p_stage_runtime.mjs";
import {produceP12 as produceP12Stage} from "./lib/p_delivery_adapters.mjs";
import {resolveMaxRounds, runP12TargetedRepairLoop} from "./lib/p12_targeted_repair.mjs";
import {createP12ProductionRepairSeams} from "./lib/p12_repair_production.mjs";

const episodeId = value => {
  const episode = String(value || "").toUpperCase();
  if (!/^EP\d{3}$/.test(episode)) throw new TypeError("episode must be a canonical EP### identity");
  return episode;
};

/** Re-run the current S28 gates and return the hash-bound delivery verification. */
export function verifyFinalMedia({root = process.cwd(), episode} = {}) {
  const ep = episodeId(episode), checked = validateDeliveryInputs(root, ep);
  return {episode: ep, assemblyRunId: checked.routed.identity.assemblyRunId, final: {path: checked.media.final, sha256: checked.media.finalSha256}, media: checked.media, checked};
}

export function verifyDelivery({root = process.cwd(), episode} = {}) {
  const ep = episodeId(episode);
  let checked = validateDeliveryInputs(root, ep);
  if (checked.standardsAudit) {
    const audit = readJson(root, checked.standardsAudit.path);
    audit.deliveryPackaging = {status: checked.packagingStandards.ok ? "PASS" : "FAIL", observed: checked.packagingStandards.observed,
      metrics: checked.packagingStandards.metrics, thumbnailConcepts: checked.packagingStandards.thumbnailConcepts,
      chapterCount: checked.packagingStandards.chapterCount, checkedAt: new Date().toISOString()};
    audit.inputHashes = {...(audit.inputHashes || {}), ...checked.standardsInputs};
    atomicJson(root, checked.standardsAudit.path, audit);
    if (checked.p12Package) {
      const packageDoc = readJson(root, checked.p12Package.path);
      packageDoc.artifacts.standards.sha256 = binding(root, checked.standardsAudit.path).sha256;
      atomicJson(root, checked.p12Package.path, packageDoc);
    }
    checked = validateDeliveryInputs(root, ep);
  }
  const current = {final: {path: checked.media.final, sha256: checked.media.finalSha256}};
  const verification = {
    schemaVersion: 3, episode: ep, status: "delivery-verified", verifiedAt: new Date().toISOString(),
    assemblyRunId: checked.routed.identity.assemblyRunId,
    route: binding(root, DELIVERY_FILES.route), runSummary: binding(root, DELIVERY_FILES.summary),
    runSummaryIdentity: binding(root, DELIVERY_FILES.identity), finalMediaPass: binding(root, DELIVERY_FILES.media),
    semanticQa: {...binding(root, checked.semantic.passFile || DELIVERY_FILES.semantic), reviewSheet: binding(root, checked.semantic.sheetFile)},
    visualQa: binding(root, checked.p12Package?.artifacts?.visualQa?.path || DELIVERY_FILES.visual), metadata: binding(root, DELIVERY_FILES.metadata),
    packaging: {...checked.packaging, ...(checked.p12Package ? {p12Package: checked.p12Package} : {})}, uploadMaster: binding(root, checked.uploadMaster.path),
    finalWatchthrough: {
      pass: binding(root, checked.p12Package?.artifacts?.finalWatchthrough?.path || "build/final_watchthrough_pass.json"),
      reviewSheet: binding(root, checked.p12Package?.artifacts?.finalWatchthroughReviewSheet?.path || checked.watchthrough?.sheetRelative),
      review: binding(root, checked.p12Package?.artifacts?.finalWatchthroughReview?.path || "build/final_watchthrough_review.json"),
    },
    ...(checked.standardsAudit ? {standardsAudit: checked.standardsAudit} : {}),
    final: current.final, executionMap: binding(root, DELIVERY_FILES.map),
  };
  atomicJson(root, DELIVERY_FILES.verification, verification);
  return verification;
}

export async function produceP12(context) {
  // W515: a failed watch-through is repaired at its own component. The production seams are built here (lazily: nothing is read, searched or written
  // until a defect is actually repaired) unless a caller already supplied its own.
  if (context.services?.p12 && !context.services.p12.targetedRepair) context.services.p12.targetedRepair = createP12ProductionRepairSeams({context});
  const repair = context.services?.p12?.targetedRepair || {};
  return runP12TargetedRepairLoop({context, attempt: () => produceP12Stage(context),
    maxRounds: resolveMaxRounds(context, repair),
    select: repair.select, apply: repair.apply, rerender: repair.rerender, revert: repair.revert, settle: repair.settle});
}
export async function main(argv = process.argv.slice(2)) {
  const result = await runPStage({stageId: "P12", argv, produce: produceP12});
  return result.status === "COMPLETE" ? 0 : result.status === "DEFERRED" || result.status === "BACKOFF" ? 75 : 1;
}
// No top-level await: libraries import helpers from stage entry files (p_stage_gates <- p03/p08/p09/p11, p_delivery_adapters <- p12/p13);
// a pending entry-module evaluation deadlocked any later dynamic import of those libraries (P03 exit 13, 2026-10-11).
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)main().then(code=>{process.exitCode=code;},error=>{console.error(error);process.exitCode=1;});
