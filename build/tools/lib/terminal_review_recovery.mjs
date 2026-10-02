// Narrow recovery authority for a failed terminal S15 conversion.  The first implementation of
// the terminal bridge wrote its converted subset before discovering that another attested gap had
// incomplete provider coverage.  This helper recognizes only that exact, reversible shape; it is
// not a generic stale-artifact bypass and cannot be used to manufacture a terminal miss.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {TREATMENT_LADDER_STATUS, TREATMENT_LADDER_VISUAL_CLASS} from "./treatment_ladder_vocabulary.mjs";
import {readJson as readStreamJson} from "./files.mjs";

const readJson = readStreamJson;

const sortedUnique = (values) => [...new Set((Array.isArray(values) ? values : []).map(value => String(value || "")).filter(Boolean))].sort();
const objectSha256 = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const compact = value => String(value ?? "").replace(/\s+/g, " ").trim();

/** Only contextual, non-proof, non-action beats may receive an illustrative generated still. */
export function illustrativeResidualEligibility({visualRole, evidenceBearing, actionRequirement} = {}) {
  if (String(visualRole || "").trim().toLowerCase() !== "narrative-broll")
    return {eligible: false, reason: "generated imagery is reserved for narrative-broll beats"};
  if (evidenceBearing === true)
    return {eligible: false, reason: "evidence-bearing beats require real sourced proof"};
  if (actionRequirement?.mode === "required")
    return {eligible: false, reason: "action-proof beats require reviewed temporal media"};
  return {eligible: true, reason: "contextual illustrative treatment"};
}

/** Resolve one already-validated review result to its first successful configured treatment rung. */
export function reviewedTreatmentRung({visualRole, selectionPresent, selectionValid, reviewResult, mediaType, stillTreatmentId, directDesigned, terminalRung} = {}) {
  if (directDesigned === true || String(visualRole || "").trim().toLowerCase() === "designed") return "designed-registry";
  if (["designed-registry", "generated-illustrative-last"].includes(terminalRung)) return terminalRung;
  if (selectionPresent !== true || selectionValid !== true || !reviewResult) return null;
  if (reviewResult.passesFloor === true) return "bounded-widening";
  if (String(visualRole || "").trim().toLowerCase() !== "narrative-broll" || reviewResult.passesTolerance !== true) return null;
  if (["image", "document"].includes(String(mediaType || "").toLowerCase()) && stillTreatmentId === "still-motion") return "still-motion";
  return "narrative-broll";
}

/** Build a registry-only terminal directly from the S06 storyboard and its sourced fact rows. */
export function createDesignedSceneTerminal({sourceItem = {}, scriptBeat = {}, sourceFacts = []} = {}) {
  if (!compact(sourceItem.beatId) || !compact(sourceItem.allocationId) || !compact(sourceItem.scriptBeatId))
    throw new Error("designed scene requires exact beat, allocation, and S06 script-beat identities");
  const visualIntent = compact(scriptBeat.visualIntent || sourceItem.visualIntent || sourceItem.intendedUse);
  if (!visualIntent) throw new Error(`designed scene ${sourceItem.beatId} requires authored S06 visual intent`);
  const facts = Array.isArray(sourceFacts) ? sourceFacts : [];
  const factLines = facts.map(source => compact(source?.claimText || source?.claim)).filter(Boolean).slice(0, 3);
  const narration = compact(scriptBeat.narration);
  if (!factLines.length && !narration) throw new Error(`designed scene ${sourceItem.beatId} has no S06 fact or narration to ground the treatment`);
  const mustShow = [`S06 visual intent: ${visualIntent}`, ...(factLines.length
    ? factLines.map(line => `Sourced episode fact: ${line}`)
    : [`Use only the authored S06 narration: ${narration}`])];
  return {
    ...sourceItem,
    name: `${sourceItem.beatId}_designed`,
    rung: 1,
    tier: "designed-scene",
    outcome: "designed-selected",
    productionClass: "designed-takeover",
    visualRole: "designed",
    mediaType: "image",
    assetClass: "designed-html",
    treatmentId: "designed-scene",
    treatmentParams: {},
    rightsPolicyId: "project-designed",
    qaProfileId: "designed-scene-v1",
    fallbackLadder: ["designed-scene"],
    searchPasses: [],
    queries: [],
    expectedProviders: [],
    providersAttempted: [],
    excludedTierRationales: {},
    evidenceBearing: false,
    evidenceSources: facts,
    visualIntent,
    designNote: `S06-directed registered design. Use the authored visual intent and only these linked facts: ${factLines.join(" | ") || narration}. Do not invent labels, quotations, measurements, or source artifacts.`,
    treatmentRationale: "Direct storyboard role: route to the registered designed-scene treatment without footage review.",
    treatmentPlanner: {treatmentId: "designed-scene", intent: visualIntent, evidenceRows: facts, sourceBindings: facts.map(source => compact(source?.id || source?.sourceId)).filter(Boolean)},
    mustShow,
    mustAvoid: [...new Set([...(Array.isArray(sourceItem.mustAvoid) ? sourceItem.mustAvoid : []), "invented labels, quotations, measurements, or source details", "an archival-looking fabricated document or screenshot"])],
  };
}

export function sealTreatmentLadderReceipt(receipt = {}) {
  const body = {...receipt};
  delete body.receiptSha256;
  return {...body, receiptSha256: objectSha256(body)};
}

export function validateTreatmentLadderReceipt({
  receipt, episode, batchHash, gapSha256, planSha256, planContentSha256,
  resultingBatchHash, resultingGapSha256, resultingPlanSha256, resultingPlanContentSha256, attestationSha256,
} = {}) {
  if (!receipt || receipt.schemaVersion !== 1 || receipt.kind !== "s15-treatment-ladder" ||
      String(receipt.episode || "").toUpperCase() !== String(episode || "").toUpperCase() ||
      receipt.batchHash !== batchHash || receipt.gapSha256 !== gapSha256 || receipt.planSha256 !== planSha256 ||
      !Array.isArray(receipt.outcomes)) return false;
  if (resultingBatchHash !== undefined && receipt.resultingBatchHash !== resultingBatchHash) return false;
  if (resultingGapSha256 !== undefined && receipt.resultingGapSha256 !== resultingGapSha256) return false;
  if (resultingPlanSha256 !== undefined && receipt.resultingPlanSha256 !== resultingPlanSha256) return false;
  if (planContentSha256 !== undefined && receipt.planContentSha256 !== planContentSha256) return false;
  if (resultingPlanContentSha256 !== undefined && receipt.resultingPlanContentSha256 !== resultingPlanContentSha256) return false;
  if (attestationSha256 !== undefined && receipt.attestationSha256 !== attestationSha256) return false;
  const allowedRungs = ["bounded-widening", "narrative-broll", "still-motion", "designed-registry", "generated-illustrative-last"];
  if (JSON.stringify(receipt.rungs) !== JSON.stringify(allowedRungs)) return false;
  const unique = new Set(receipt.outcomes.map(row => String(row?.allocationId || "")).filter(Boolean));
  if (unique.size !== receipt.outcomes.length || receipt.outcomes.some(row => {
    if (!row.allocationId || !row.beatId || !row.name || !["evidence", "narrative-broll", "designed"].includes(row.role) ||
        !Array.isArray(row.rungs) || !row.rungs.length ||
        ![TREATMENT_LADDER_STATUS.RESOLVED, TREATMENT_LADDER_STATUS.PROVISIONAL, TREATMENT_LADDER_STATUS.QUEUED_FOR_REVIEW,
          TREATMENT_LADDER_STATUS.QUEUED_FOR_TERMINAL_REVIEW, TREATMENT_LADDER_STATUS.BLOCKED_BY_ROLE_FLOOR].includes(row.status)) return true;
    const rungNames = row.rungs.map(rung => String(rung?.name || ""));
    const rungPositions = rungNames.map(name => allowedRungs.indexOf(name));
    if (JSON.stringify(rungNames) !== JSON.stringify(receipt.rungs) ||
        rungNames.some((name, index) => !name || rungPositions[index] < 0 || (index > 0 && rungPositions[index] <= rungPositions[index - 1])) ||
        new Set(rungNames).size !== rungNames.length) return true;
    const selected = row.rungs.filter(rung => rung.status === "selected");
    if ([TREATMENT_LADDER_STATUS.RESOLVED, TREATMENT_LADDER_STATUS.PROVISIONAL].includes(row.status)) {
      if (selected.length !== 1 || row.selectedRung !== selected[0].name) return true;
      if (["narrative-broll", "still-motion", "generated-illustrative-last"].includes(row.selectedRung) && row.role !== "narrative-broll") return true;
      if (row.selectedRung === "bounded-widening" && row.role === "designed") return true;
      return false;
    }
    if (row.status === TREATMENT_LADDER_STATUS.QUEUED_FOR_REVIEW) {
      const pending = row.pendingReviewPairs;
      const queueRungName = row.role === "narrative-broll" ? "narrative-broll" : "bounded-widening";
      const queueRung = row.rungs.filter(rung => rung.name === queueRungName && rung.status === "queued-for-review");
      return !["narrative-broll", "evidence"].includes(row.role) || row.visualClass !== TREATMENT_LADDER_VISUAL_CLASS.QUEUED_FOR_REVIEW ||
        selected.length !== 0 || Boolean(row.selectedRung) || !Array.isArray(pending) || pending.length === 0 ||
        queueRung.length !== 1 || !row.identity?.rungEvidence || !["topic-pool-review-queue", "s15-review-queue"].includes(row.identity.rungEvidence.kind);
    }
    if (row.status === TREATMENT_LADDER_STATUS.QUEUED_FOR_TERMINAL_REVIEW) {
      const terminalRungs = row.rungs.filter(rung => rung.name === "generated-illustrative-last" && rung.status === "awaiting-terminal-proof");
      return row.role !== "narrative-broll" || row.visualClass !== TREATMENT_LADDER_VISUAL_CLASS.QUEUED_FOR_TERMINAL_REVIEW || selected.length !== 0 ||
        Boolean(row.selectedRung) || terminalRungs.length !== 1;
    }
    if (row.status === TREATMENT_LADDER_STATUS.BLOCKED_BY_ROLE_FLOOR)
      return row.visualClass !== TREATMENT_LADDER_VISUAL_CLASS.BLOCKED || selected.length !== 0 || Boolean(row.selectedRung);
    return true;
  })) return false;
  const body = {...receipt};
  delete body.receiptSha256;
  return receipt.receiptSha256 === objectSha256(body);
}

/**
 * Validate the supervisor-issued terminal-review scope without deciding whether a beat is
 * actually generatable.  The latter remains the canonical resolver's responsibility.  A
 * selective scope is valid only when it names a non-empty subset and explicitly lists every
 * residual that must remain unresolved; this prevents an attestation from silently omitting
 * hard gaps to manufacture an apparently complete terminal proof.
 */
export function validateTerminalReviewAttestation({attestation, currentNames = [], episode, batchHash, gapSha256} = {}) {
  const current = sortedUnique(currentNames);
  const attested = sortedUnique(attestation?.gaps?.map(row => row?.name));
  const preserved = sortedUnique(attestation?.preservedGapNames);
  const scope = attestation?.scope === "selective-terminal" ? "selective-terminal" : "complete-terminal";
  const proof = attestation?.proof || {};
  const same = (left, right) => JSON.stringify(sortedUnique(left)) === JSON.stringify(sortedUnique(right));
  const subset = attested.length > 0 && attested.every(name => current.includes(name));
  const exactComplete = scope === "complete-terminal" && same(attested, current) && preserved.length === 0;
  const exactSelective = scope === "selective-terminal" && subset && preserved.length > 0 &&
    same([...attested, ...preserved], current) &&
    new Set(attested).size + new Set(preserved).size === current.length &&
    proof.selectiveTerminal === true;
  const exhaustion = proof.exhaustion || {};
  const legacyWideningExhausted = Number(proof.cycleCount) >= Math.max(1, Number(proof.maxEpisodeWideningCycles || 1));
  const wideningBudgetExhausted = exhaustion.reason === "episode-widening-budget-exhausted" &&
    Number(exhaustion.cycleCount) >= Math.max(1, Number(exhaustion.maxEpisodeWideningCycles || proof.maxEpisodeWideningCycles || 1));
  const lowYieldExhausted = exhaustion.reason === "consecutive-low-yield" &&
    Number(exhaustion.noYieldCycles) >= Math.max(1, Number(exhaustion.maxNoYieldCycles || 1));
  const coverageProof = proof.coverageRecovery || {};
  // The supervisor's first exhausted one-shot coverage records may predate the durable
  // completedAt closure stamp. runTerminalReviewQualityRecovery seals proof.generatedAt only
  // after it has made the exhausted terminal decision, so that timestamp is the canonical
  // completion fallback for the exact batch/gap-bound proof.
  const coverageCompletedAt = coverageProof.completedAt || proof.generatedAt || attestation?.generatedAt;
  const coverageBudgetExhausted = exhaustion.reason === "provider-coverage-budget-exhausted" &&
    Number.isInteger(Number(coverageProof.attempts)) && Number(coverageProof.attempts) > 0 &&
    Number(coverageProof.attempts) >= Math.max(1, Number(coverageProof.maxAttempts || 1)) &&
    Boolean(Date.parse(coverageCompletedAt || "")) &&
    Array.isArray(coverageProof.gaps) && coverageProof.gaps.length > 0 && Array.isArray(exhaustion.gaps) &&
    same(coverageProof.gaps, exhaustion.gaps) &&
    coverageProof.gaps.every(name => current.includes(String(name)));
  const exhausted = proof.exhausted === true &&
    (legacyWideningExhausted || wideningBudgetExhausted || lowYieldExhausted || coverageBudgetExhausted);
  const valid = attestation?.schemaVersion === 1 &&
    attestation.kind === "terminal-review-quality" &&
    String(attestation.episode || "").toUpperCase() === String(episode || "").toUpperCase() &&
    attestation.batchHash === batchHash &&
    attestation.gapSha256 === gapSha256 &&
    exhausted &&
    (exactComplete || exactSelective);
  return {valid, scope, attestedNames: attested, preservedNames: preserved};
}

function file(root, value) {
  const candidate = String(value || "");
  return path.isAbsolute(candidate) ? candidate : path.join(root, candidate);
}

/**
 * Return the names that were partially converted by the legacy terminal bridge, or null when the
 * current state is not the exact known corruption shape.  Every check is deterministic and
 * episode/batch-bound so a normal terminal failure never enters this repair route.
 */
export function terminalPartialRecoveryEligibility({root, episode, job, expectedBatchHash = null} = {}) {
  const meta = job?.state?.qualityGapRecovery;
  if (!meta || meta.terminalMissRecovery?.status !== "failed" || !Array.isArray(meta.gaps) || !meta.gaps.length) return null;
  const gapFile = file(root, meta.gapFile || "assets/history/_review/shortlist_gaps.json");
  const candidatesFile = path.join(root, "assets", "history", "_review", "candidates.json");
  const planFile = path.join(root, "build", "media_plan.json");
  const missesFile = path.join(root, "assets", "history", "_review", "misses.json");
  if (![gapFile, candidatesFile, planFile, missesFile].every((entry) => fs.existsSync(entry))) return null;
  try {
    const gapsDoc = readJson(gapFile);
    const candidates = readJson(candidatesFile);
    const plan = readJson(planFile);
    const misses = readJson(missesFile);
    const expected = String(expectedBatchHash || meta.batchHash || "");
    if (!expected || String(meta.batchHash || "") !== expected || String(candidates.episode || "").toUpperCase() !== String(episode || "").toUpperCase()) return null;
    if (String(gapsDoc.episode || "").toUpperCase() !== String(episode || "").toUpperCase()) return null;
    if (String(candidates.batchHash || "") === expected) return null; // already repaired or never partially converted
    const currentNames = new Set((gapsDoc.gaps || []).filter((gap) => gap?.source === "review-quality").map((gap) => gap.name));
    const expectedNames = meta.gaps.map((gap) => gap?.name).filter(Boolean);
    const convertedNames = expectedNames.filter((name) => !currentNames.has(name));
    if (!convertedNames.length || convertedNames.length >= expectedNames.length) return null;
    const planByName = new Map((plan.items || []).map((item) => [item.name, item]));
    for (const name of convertedNames) {
      const item = planByName.get(name);
      const generated = planByName.get(`${name}_generated`);
      const record = candidates.items?.[name];
      const miss = misses.items?.[name];
      if (!item || item.outcome !== "documented-miss" || !record || record.outcome !== "documented-miss" || !generated ||
        generated.outcome !== "generated-selected" || generated.tier !== "generated-last" || generated.beatId !== item.beatId ||
        !miss || miss.status !== "verified-miss" || !miss.generationEligibility) return null;
    }
    return {gapFile, candidatesFile, planFile, missesFile, convertedNames, expectedNames, expectedBatchHash: expected, expectedGapSha256: meta.gapSha256 || null};
  } catch {
    return null;
  }
}
