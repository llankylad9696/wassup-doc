import {DELIVERY_FILES, atomicJson, binding, readJson, validateDeliveryInputs} from "./lib/delivery_integrity.mjs";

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
    checked = validateDeliveryInputs(root, ep);
  }
  const current = {final: {path: checked.media.final, sha256: checked.media.finalSha256}};
  const verification = {
    schemaVersion: 3, episode: ep, status: "delivery-verified", verifiedAt: new Date().toISOString(),
    assemblyRunId: checked.routed.identity.assemblyRunId,
    route: binding(root, DELIVERY_FILES.route), runSummary: binding(root, DELIVERY_FILES.summary),
    runSummaryIdentity: binding(root, DELIVERY_FILES.identity), finalMediaPass: binding(root, DELIVERY_FILES.media),
    semanticQa: {...binding(root, DELIVERY_FILES.semantic), reviewSheet: binding(root, checked.semantic.sheetFile)},
    visualQa: binding(root, DELIVERY_FILES.visual), metadata: binding(root, DELIVERY_FILES.metadata),
    packaging: checked.packaging, uploadMaster: binding(root, checked.uploadMaster.path),
    finalWatchthrough: {pass: binding(root, "build/final_watchthrough_pass.json"), reviewSheet: binding(root, checked.watchthrough.sheetRelative), review: binding(root, "build/final_watchthrough_review.json")},
    ...(checked.standardsAudit ? {standardsAudit: checked.standardsAudit} : {}),
    final: current.final, executionMap: binding(root, DELIVERY_FILES.map),
  };
  atomicJson(root, DELIVERY_FILES.verification, verification);
  return verification;
}
