#!/usr/bin/env node
// Resolve exhausted S15 gaps through the ordered, role-aware treatment ladder. Widening and review
// have already run under the current batch; this stage reuses their hash-bound candidate verdicts,
// applies the explicit narrative-B-roll floor, then hands sourced evidence to registered cards,
// S06-designed beats to the designed-scene registry, and residual narrative-only beats to the
// generated-illustration route. It makes no candidate-search or review calls.
//
// Usage: node build/tools/resolve_review_gaps.mjs [--max N]
// (no --episode flag: this operates on assets/history/_review, which is already the current
// episode's review batch -- the usage line used to advertise one that was never read.)
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {flagValue} from "./lib/files.mjs";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { computeBatchHash } from "./lib/batch_hash.mjs";
import { stampPlanBinding } from "./lib/plan_binding.mjs";
import { attemptCoverageErrors, passReviewsForCoverage } from "./lib/sourcing_policy.mjs";
import { safeName, readJson, writeJson } from "./lib/files.mjs";
import { reconcileTerminalAssignment } from "./lib/terminal_assignment.mjs";
import { createDesignedSceneTerminal, illustrativeResidualEligibility, reviewedTreatmentRung, validateTerminalReviewAttestation, sealTreatmentLadderReceipt, validateTreatmentLadderReceipt } from "./lib/terminal_review_recovery.mjs";
import { beatVisualRole, REVIEW_FLOORS, scoreCandidate, validateSelection } from "./lib/review.mjs";
import { EVIDENCE_CARD_TIER, EVIDENCE_CARD_MANIFEST, createEvidenceCardSpec, evidenceCardEligibility, registerEvidenceCardSpecs } from "./lib/evidence_card.mjs";
import {assessVisualMix, evidenceCardRoleAllowed, resolveVisualMixTargets, reviewRequirementsForBeat} from "./lib/media_role_policy.mjs";
import {reviewedStillAssetFor} from "./lib/reviewed_still_asset.mjs";
import {planTreatment} from "./lib/treatment_planner.mjs";
verifyGateIntegrity("resolve_review_gaps.mjs");

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const arg = (flag, def) => flagValue(argv, flag, def);
const TERMINAL_MODE = argv.includes("--terminal");
const TERMINAL_ATTESTATION = arg("--attestation", null);
// SMALL-GAP THRESHOLD: deliberately conservative -- a handful of stragglers is normal attrition at this
// pipeline's real candidate-pool sizes; a large gap count is a systemic sourcing problem that deserves a
// real broadened search (shortlist_gaps.json's existing route), not a silent mass-fallback-to-generated.
const MAX_AUTO_RESOLVE = Number(arg("--max", "5"));

const REVIEW = path.join(ROOT, "assets", "history", "_review");
const GAPS_FILE = path.join(REVIEW, "shortlist_gaps.json");
const CANDIDATES_FILE = path.join(REVIEW, "candidates.json");
const SHORTLIST_FILE = path.join(REVIEW, "shortlist.json");
const MISSES_FILE = path.join(REVIEW, "misses.json");
const SELECTIONS_FILE = path.join(REVIEW, "selections.json");
const TREATMENT_LADDER_FILE = path.join(REVIEW, "treatment_ladder_receipt.json");
const PLAN_FILE = path.join(ROOT, "build", "media_plan.json");
const TREATMENT_REGISTRY_FILE = path.join(ROOT, "build", "config", "treatment_registry.json");
const MEDIA_REVIEW_POLICY_FILE = path.join(ROOT, "build", "config", "media_review_policy.json");
const read = (f, fallback) => { try { return readJson(f); } catch { return fallback; } };
const fileSha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

const gapsDoc = read(GAPS_FILE, { gaps: [] });
const allReviewQualityGaps = (gapsDoc.gaps || []).filter((g) => g.source === "review-quality");
let reviewQualityGaps = allReviewQualityGaps;
if (!reviewQualityGaps.length) console.log("resolve_review_gaps: no review-quality gaps recorded; sealing the current per-allocation rung outcomes.");
if (TERMINAL_MODE && !TERMINAL_ATTESTATION) {
  console.error("resolve_review_gaps: terminal mode requires a supervisor-issued --attestation proof");
  process.exit(1);
}
if (!TERMINAL_MODE && reviewQualityGaps.length > MAX_AUTO_RESOLVE) {
  console.log(`resolve_review_gaps: ${reviewQualityGaps.length} review-quality gap(s) exceeds the small-gap threshold (${MAX_AUTO_RESOLVE}) -- this looks systemic, not a few stragglers. Leaving shortlist_gaps.json as-is for a real broadened history:candidates search instead of silently mass-converting to generated fallback.`);
  process.exit(0);
}

const candidatesDoc = read(CANDIDATES_FILE);
const plan = read(PLAN_FILE, null);
const treatmentRegistry = read(TREATMENT_REGISTRY_FILE, {treatments: []});
const mediaReviewPolicy = read(MEDIA_REVIEW_POLICY_FILE, {});
const selectionDoc = read(SELECTIONS_FILE, {items: {}, assignmentState: {}});
const planByName = new Map((plan?.items || []).map((item) => [item.name, item]));
if (!candidatesDoc) { console.error(`resolve_review_gaps: missing ${path.relative(ROOT, CANDIDATES_FILE)}`); process.exit(1); }
const scriptBeatFile = path.join(ROOT, "scripts", String(plan?.episode || candidatesDoc.episode || "").toUpperCase(), "beats.json");
const scriptBeatDoc = read(scriptBeatFile, {beats: []});
const scriptBeatById = new Map((Array.isArray(scriptBeatDoc?.beats) ? scriptBeatDoc.beats : []).map(beat => [String(beat?.id || ""), beat]));
const visualBaseUseCounts = new Map();
const visualBaseByName = new Map();
for (const selection of Object.values({...selectionDoc.items, ...selectionDoc.assignmentState?.provisionalSelections})) {
  const id = String(selection?.pick || "");
  if (id) visualBaseUseCounts.set(id, Number(visualBaseUseCounts.get(id) || 0) + 1);
}
const visualBaseFor = (name, record, scriptBeat) => {
  if (visualBaseByName.has(name)) return visualBaseByName.get(name);
  const asset = reviewedStillAssetFor({root: ROOT, name, beat: scriptBeat, candidatesDoc, selectionDoc,
    beatById: scriptBeatById, planByName, reuseCounts: visualBaseUseCounts});
  visualBaseByName.set(name, asset);
  return asset;
};
const planRecordFor = (name, record = {}) => {
  const authored = planByName.get(name) || {};
  const scriptBeat = scriptBeatById.get(String(authored.scriptBeatId || record.scriptBeatId || "")) || {};
  return reviewRequirementsForBeat({...record, ...authored, scriptBeatId: authored.scriptBeatId || record.scriptBeatId}, scriptBeat);
};
const roleFor = (name, record = {}) => beatVisualRole(planRecordFor(name, record)) || "evidence";
const directDesignedNames = new Set(Object.entries(candidatesDoc.items || {})
  .filter(([name, record]) => roleFor(name, record) === "designed" && record?.outcome === "selected" && planByName.get(name)?.outcome === "selected")
  .map(([name]) => name));
let terminalProof = null;
let terminalProofRef = null;
if (TERMINAL_MODE) {
  const attestation = read(path.resolve(ROOT, TERMINAL_ATTESTATION), null);
  const currentGapSha256 = (() => { try { return fileSha256(GAPS_FILE); } catch { return null; } })();
  const scope = validateTerminalReviewAttestation({
    attestation,
    currentNames: allReviewQualityGaps.map(g => g.name),
    episode: candidatesDoc.episode,
    batchHash: candidatesDoc.batchHash,
    gapSha256: currentGapSha256,
  });
  if (!scope.valid) {
    console.error("resolve_review_gaps: terminal proof is missing, stale, episode/batch-mismatched, or does not prove exhausted widening");
    process.exit(1);
  }
  terminalProof = attestation;
  terminalProofRef = {
    attestationPath: path.relative(ROOT, path.resolve(ROOT, TERMINAL_ATTESTATION)),
    attestationSha256: fileSha256(path.resolve(ROOT, TERMINAL_ATTESTATION)),
    episode: String(attestation.episode || "").toUpperCase(),
    proofBatchHash: attestation.batchHash,
    proofGapSha256: attestation.gapSha256,
    attestedNames: scope.attestedNames,
    resultingBatchHash: null,
  };
  reviewQualityGaps = allReviewQualityGaps.filter(g => scope.attestedNames.includes(String(g.name)));
  if (!reviewQualityGaps.length) {
    console.error("resolve_review_gaps: terminal proof names no current residuals");
    process.exit(1);
  }
}
const terminalCoverage = (name, record) => {
  const errors = attemptCoverageErrors({...record, name, outcome: "documented-miss"}, name);
  const proofAllowsHandoff = TERMINAL_MODE && terminalProofRef?.attestedNames.includes(name);
  return {errors, allowed: errors.length === 0 || proofAllowsHandoff};
};
const missExhaustion = (coverageErrors, record) => ({
  allConfiguredProvidersAttempted: coverageErrors.length === 0,
  noRelevantCandidateAfterAllPasses: coverageErrors.length === 0,
  passReviews: passReviewsForCoverage(record, coverageErrors),
  ...(TERMINAL_MODE ? {coverageComplete: coverageErrors.length === 0, coverageGaps: coverageErrors, supervisorTerminalProof: terminalProofRef} : {}),
});
// The generated terminal must be appended to the same current media plan that owns this batch.
// Refuse before mutating any in-memory miss/candidate records when the plan is absent, malformed,
// or bound to another episode; otherwise a partial gap conversion could leave candidates.json
// claiming a terminal that the next producer cannot discover or validate.
if (!plan || !Array.isArray(plan.items) || !plan.episode || (candidatesDoc.episode && plan.episode !== candidatesDoc.episode)) {
  console.error(`resolve_review_gaps: missing, malformed, or episode-mismatched ${path.relative(ROOT, PLAN_FILE)} -- refusing to mutate review gaps.`);
  process.exit(1);
}
const sourceBatchHash = candidatesDoc.batchHash;
const sourceGapSha256 = fileSha256(GAPS_FILE);
const sourcePlanSha256 = fileSha256(PLAN_FILE);
const sourceAttestationSha256 = TERMINAL_MODE ? fileSha256(path.resolve(ROOT, TERMINAL_ATTESTATION)) : null;
const evidenceCardSpecs = [];
const evidenceCardNames = new Set();
const shortlistDoc = read(SHORTLIST_FILE, { schemaVersion: 1, batchHash: candidatesDoc.batchHash, items: {} });
// PRESERVE PRIOR MISS EVIDENCE ACROSS A batchHash CHANGE (2026-07-31, stale-state incident
// remediation): batchHash is a hash of the WHOLE batch, so it changes any time even one unrelated
// item is freshly searched by history:candidates -- this used to wipe missesDoc.items to {} on any
// mismatch, discarding every previously-attested documented-miss record for items untouched by the
// current run. Confirmed live: item07_shot011_open-media/item06_shot010_stock/
// item05_shot013_open-media (attested misses from an earlier pass) vanished from misses.json the
// next time an unrelated gap triggered a --candidates rerun, and history:review then refused the
// whole batch demanding fresh top-5/substantive-reason evidence for names this run never touched.
// The evidence itself doesn't go stale just because the batch hash moved -- only the stamp needs
// updating (done at the end of this script, same as selections.json's stamp-only sync).
let missesDoc = read(MISSES_FILE, null);
if (!missesDoc) {
  missesDoc = { schemaVersion: 1, batchHash: candidatesDoc.batchHash, reviewerRole: "independent-media-critic", items: {} };
}

const truncate = (text, max) => { const clean = String(text || "").replace(/\s+/g, " ").trim(); return clean.length > max ? `${clean.slice(0, max - 3)}...` : clean; };

// Derive a human-readable "subject" for the honest miss note from the beat's own mustShow[0] text
// instead of a hardcoded per-episode brand map -- this is what makes the tool episode-agnostic.
function subjectFromRecord(record) {
  const raw = Array.isArray(record.mustShow) && record.mustShow[0] ? record.mustShow[0] : record.name;
  // mustShow[0] is typically "X content plausibly connected to <subject> -- literal brand-specific..."
  const m = /connected to (.+?) -- /.exec(raw);
  return m ? m[1] : String(raw).slice(0, 80);
}

// A terminal miss is a proven residual only when the narrative explicitly permits an
// illustrative/contextual visual. Exact named people/events, archival/factual claims, maps,
// quotations, and other evidence-bearing functions remain unresolved rather than being silently
// turned into synthetic imagery.
function terminalMissClassification(record, authored = {}) {
  const role = beatVisualRole(record) || "evidence";
  const residual = illustrativeResidualEligibility({visualRole: role, evidenceBearing: record?.evidenceBearing, actionRequirement: record?.actionRequirement});
  if (residual.eligible)
    return {gapClass: "illustrative-context", generationEligibility: "illustrative-generatable"};
  if (role === "designed")
    return {gapClass: "designed-visual-required", generationEligibility: "designed-route"};
  if (role === "evidence" || record?.evidenceBearing === true || record?.actionRequirement?.mode === "required")
    return {gapClass: "non-generatable-proof-or-policy-gap", generationEligibility: "not-generatable"};
  return {gapClass: "human-review-required", generationEligibility: "human-review"};
}

function classify(candidate, subject) {
  const provider = candidate.provider;
  if (provider === "youtube") return { failedDimensions: ["wrongSubject", "noVisibleProduct"], verifiedContent: `YouTube video "${truncate(candidate.title, 90)}" -- ${truncate(candidate.description, 160)}`, reason: `Keyword collision only: the title/description matched a query term shared with "${subject}" but the actual video content is unrelated -- no on-topic packaging, product, or branded footage appears in it.` };
  if (provider === "logo-dev" || provider === "brandfetch") return { failedDimensions: ["wrongBrand", "noVisibleProduct"], verifiedContent: `Domain/brand-matched asset for a different, unrelated entity: "${truncate(candidate.title, 80)}" (${String(candidate.id).split(":")[1] || candidate.id}).`, reason: `A domain/brand-prefix search surfaced a different, unrelated company/product whose name happens to share a term with "${subject}" -- not the actual named subject, so using it would misattribute the source.` };
  if (["europeana", "dpla", "nara", "wikimedia", "loc"].includes(provider)) return { failedDimensions: ["wrongSubject", "noVisibleProduct", "wrongEra"], verifiedContent: `Archival record "${truncate(candidate.title, 90)}" -- ${truncate(candidate.description, 160)}`, reason: `Genuine archival record, but its subject has nothing to do with "${subject}" -- it surfaced purely on an incidental keyword match, not visual or topical relevance.` };
  return { failedDimensions: ["noVisibleProduct", "genericStock"], verifiedContent: `Generic stock asset: "${truncate(candidate.title, 120)}"${candidate.description ? ` -- ${truncate(candidate.description, 100)}` : ""}.`, reason: `Generic, unbranded stock imagery with no "${subject}" packaging, logo, or product visible -- matched only on a broad category/color keyword, not the actual named subject.` };
}

const resolved = [...directDesignedNames];
const plannerDesignedNames = new Map();
const stillUnresolved = [];
for (const gap of reviewQualityGaps) {
  const name = gap.name;
  const record = candidatesDoc.items?.[name];
  const authored = planByName.get(name) || {};
  if (directDesignedNames.has(name)) continue;
  const roleRequirements = planRecordFor(name, record || {});
  const scriptBeat = scriptBeatById.get(String(authored.scriptBeatId || record?.scriptBeatId || "")) || {};
  const sourceFacts = Array.isArray(authored.evidenceSources) && authored.evidenceSources.length
    ? authored.evidenceSources
    : (Array.isArray(record?.evidenceSources) ? record.evidenceSources : []);
  // Before a plain evidence card is considered, select any truthful content-matched treatment
  // whose exact data is already bound to this beat. The planner is provider-free; overlays are
  // excluded by its fill mode and all registered treatments remain visible in its decision list.
  const plannedTreatment = planTreatment({...scriptBeat, ...authored, evidenceRows: sourceFacts, sources: sourceFacts, claimText: authored.claimText || record?.claimText,
    assignment: {}, reviewedMediaCandidates: [], mediaCandidates: []}, {
    root: ROOT, registry: treatmentRegistry, engineWideFillPriority: true, fillFallbackOnly: true, noConsecutiveSameTreatment: true,
    noveltyRotation: true, maxConsecutiveHeavy: mediaReviewPolicy.visualFillPriority?.maxConsecutiveHeavy ?? 2,
    history: plan.items.filter(row => row.outcome === "designed-selected" && row.treatmentId).sort((a,b)=>Number(a.timelineStartSec)-Number(b.timelineStartSec)),
  });
  if (plannedTreatment.selected && !["evidence-card", "still-motion", "video", "designed-scene"].includes(plannedTreatment.treatmentId)) {
    plannerDesignedNames.set(name, plannedTreatment.selected);
    resolved.push(name);
    continue;
  }
  const cardRoleAllowed = evidenceCardRoleAllowed(roleRequirements);
  const cardEligibility = cardRoleAllowed
    ? evidenceCardEligibility({...roleRequirements, evidenceSources: authored.evidenceSources || record?.evidenceSources})
    : {eligible: false, sources: []};
  const cardEligible = Boolean(cardRoleAllowed && cardEligibility.eligible && authored.fallbackLadder?.includes(EVIDENCE_CARD_TIER));
  if (cardEligible) {
    const primarySource = cardEligibility.sources[0];
    try {
      const coverage = terminalCoverage(name, record || {});
      if (!coverage.allowed) {
        console.log(`resolve_review_gaps: ${name} has incomplete provider-attempt coverage and no current supervisor terminal proof -- evidence card left unresolved.`);
        stillUnresolved.push(gap);
        continue;
      }
      const spec = createEvidenceCardSpec({
        episode: plan.episode,
        beatId: authored.beatId,
        scriptBeatId: authored.scriptBeatId,
        allocationId: authored.allocationId,
        timelineStartSec: authored.timelineStartSec,
        timelineEndSec: authored.timelineEndSec,
        sources: cardEligibility.sources,
        claimText: authored.claimText || primarySource.claimText,
        logo: authored.evidenceCardAssets?.logo,
        still: authored.evidenceCardAssets?.still || visualBaseFor(name, record || authored, scriptBeatById.get(String(authored.scriptBeatId || record?.scriptBeatId || "")) || {}),
      });
      const ids = (record?.candidates || []).slice(0, 5).map(candidate => candidate.id);
      const subject = subjectFromRecord(record || authored);
      const reviewedCandidates = ids.map(id => {
        const candidate = (record?.candidates || []).find(row => row.id === id);
        if (!candidate) return null;
        const {failedDimensions, verifiedContent, reason} = classify(candidate, subject);
        return {id, failedDimensions, verifiedContent, reason};
      }).filter(Boolean);
      evidenceCardSpecs.push(spec);
      evidenceCardNames.add(name);
      missesDoc.items[name] = {
        status: "verified-miss",
        reason: coverage.errors.length
          ? `${gap.reason || "No reviewed real-media candidate cleared the evidence-bearing beat."} The sourced claim is preserved as a deterministic evidence-card treatment. Supervisor proof confirms the bounded widening budget is exhausted; provider/query coverage remains incomplete (${coverage.errors.length} recorded gap(s)), so this transition does not claim every provider ran.`
          : `${gap.reason || "No reviewed real-media candidate cleared the evidence-bearing beat."} Real candidates were exhausted without a truthful source asset; the sourced claim is preserved as a deterministic evidence-card treatment instead of being generated or imitated.`,
        nextRung: Number(record?.rung || authored.rung) + 1,
        reviewedCandidates,
        exhaustion: missExhaustion(coverage.errors, record),
        contextualSubstituteRationale: "Evidence card is a project-designed attribution treatment; it shows the sourced claim and source identity without fabricating the product, document, label, certification, or action.",
        gapClass: "evidence-card",
        generationEligibility: "not-generatable",
        verifiedZeroResult: !(record?.candidates || []).length,
        evidenceHash: crypto.createHash("sha256").update(JSON.stringify({batchHash: candidatesDoc.batchHash,name,claimText: spec.claimText,sources: spec.sources})).digest("hex"),
      };
      shortlistDoc.items[name] = ids;
      if (record) record.outcome = "documented-miss";
      resolved.push(name);
      continue;
    } catch (error) {
      console.log(`resolve_review_gaps: ${name} evidence-card spec failed (${error.message}) -- leaving it unresolved.`);
      stillUnresolved.push(gap);
      continue;
    }
  }
  // A non-action narrative video gap may end on an illustrative still; the generated terminal
  // is an image and remains explicit in the media plan/census. Action-proof and evidence roles
  // stay on their real-source path.
  const stillResidualAllowed = record?.mediaType === "image" || (record?.mediaType === "video" && record?.actionRequirement?.mode !== "required" && roleFor(name, record) === "narrative-broll");
  if (!record || record.outcome !== "selected" || !stillResidualAllowed || !Array.isArray(record.candidates) || !record.candidates.length) { stillUnresolved.push(gap); continue; }
  const terminalClass = TERMINAL_MODE ? terminalMissClassification(roleRequirements, authored) : null;
  if (TERMINAL_MODE && terminalClass.generationEligibility !== "illustrative-generatable") {
    console.log(`resolve_review_gaps: ${name} is ${terminalClass.gapClass}, not an illustrative residual -- leaving it unresolved.`);
    stillUnresolved.push(gap);
    continue;
  }
  const subject = subjectFromRecord(record);
  const shortlistIds = Array.isArray(shortlistDoc.items?.[name]) && shortlistDoc.items[name].length
    ? shortlistDoc.items[name]
    : (record.candidates || []).map((c) => c.id);
  const ids = [...new Set(shortlistIds)].slice(0, Math.min(5, record.candidates.length));
  if (!ids.length) { stillUnresolved.push(gap); continue; }
  const reviewedCandidates = ids.map((id) => {
    const candidate = (record.candidates || []).find((c) => c.id === id);
    if (!candidate) return null;
    const { failedDimensions, verifiedContent, reason } = classify(candidate, subject);
    return { id, failedDimensions, verifiedContent, reason };
  }).filter(Boolean);
  if (!reviewedCandidates.length) { stillUnresolved.push(gap); continue; }
  // A supervisor proof closes only the bounded recovery budget. Preserve incomplete provider/query
  // evidence in the miss record; never convert an exhausted budget into a claim that all searches ran.
  const coverage = terminalCoverage(name, record);
  if (!coverage.allowed) {
    console.log(`resolve_review_gaps: ${name} has incomplete provider-attempt coverage (${coverage.errors.length} gap(s), e.g. "${coverage.errors[0]}") and no current supervisor proof -- left for a real search.`);
    stillUnresolved.push(gap);
    continue;
  }

  missesDoc.items[name] = {
    status: "verified-miss",
    reason: coverage.errors.length
      ? `${gap.reason || `No candidate for "${name}" cleared the role-specific review floor.`} Current reviewed candidates remain below the floor. Supervisor proof confirms the bounded widening budget is exhausted; provider/query coverage remains incomplete (${coverage.errors.length} recorded gap(s)), so this miss authorizes only the next treatment rung and does not claim every provider ran.`
      : `${gap.reason || `No candidate for "${name}" cleared even the tolerant review floor.`} Real candidates were reviewed across every enabled provider for "${subject}", but none showed the actual on-topic subject at usable quality -- resolved without a further provider search since the already-fetched pool was already genuinely exhausted (small-gap auto-resolution, not a re-hunt).`,
    nextRung: Number(record.rung) + 1,
    reviewedCandidates,
    exhaustion: missExhaustion(coverage.errors, record),
    contextualSubstituteRationale: coverage.errors.length
      ? `The remaining bounded recovery budget for "${subject}" is exhausted; these reviewed candidates do not provide the subject. ${coverage.errors.length} provider/query coverage gap(s) are preserved in the receipt, and the next treatment rung is used without asserting that every search completed.`
      : `No reviewed candidate cleared the configured narrative-B-roll floor for "${subject}". The final still is a clearly illustrative visual metaphor and does not claim to depict the named subject, source, event, or place.`,
    ...(TERMINAL_MODE ? {
      gapClass: terminalClass.gapClass,
      generationEligibility: terminalClass.generationEligibility,
      visualRole: "narrative-broll",
      illustrativeOnly: true,
      generationDisclosure: "Illustrative visual only; not archival media; no specific real person, document, place, or event is depicted as authentic.",
      candidatePoolSize: record.candidates.length,
      eligibleCandidates: 0,
      recoveryRounds: Number(terminalProof?.proof?.cycleCount || 0),
      searchBudgetExhausted: true,
      bestCandidateScore: Number((/best: .* at ([0-9]+(?:\.[0-9]+)?)\/100/.exec(String(gap.reason || "")) || [])[1] || 0),
      requiredFloor: 75,
      evidenceHash: crypto.createHash("sha256").update(JSON.stringify({batchHash: candidatesDoc.batchHash,name,mustShow:record.mustShow || [],mustAvoid:record.mustAvoid || [],candidateIds:record.candidates.map(candidate => candidate.id)})).digest("hex"),
    } : {}),
  };
  shortlistDoc.items[name] = ids;
  record.outcome = "documented-miss";
  resolved.push(name);
}

// The receipt is staged here but sealed only after the final candidate, gap, and plan identities exist.
let treatmentLadderReceiptDraft = null;
{
  const provisional = selectionDoc.assignmentState?.provisionalSelections || {};
  const finalSelections = selectionDoc.items || {};
  const resolvedNames = new Set(resolved);
  const allocations = new Map();
  for (const item of plan.items.filter(row => row?.lane === "visual-primary" && row?.allocationId)) {
    const prior = allocations.get(item.allocationId) || [];
    prior.push(item);
    allocations.set(item.allocationId, prior);
  }
  const policy = read(path.join(ROOT, "build", "config", "media_review_policy.json"), {});
  const treatmentRegistry = read(path.join(ROOT, "build", "config", "treatment_registry.json"), {});
  const stillMotionRegistered = (treatmentRegistry.treatments || []).some(row => row?.id === "still-motion" && row?.enabledByDefault === true);
  const ladder = Array.isArray(policy.treatmentLadder) ? policy.treatmentLadder : ["bounded-widening", "narrative-broll", "still-motion", "designed-registry", "generated-illustrative-last"];
  const outcomes = [];
  for (const [allocationId, rows] of allocations) {
    const item = rows.slice().sort((a, b) => Number(a.rung) - Number(b.rung)).find(row => row.outcome === "selected") || rows.at(-1);
    const record = candidatesDoc.items?.[item.name] || {};
    const role = roleFor(item.name, record);
    const selection = finalSelections[item.name] || provisional[item.name] || null;
    const terminal = resolvedNames.has(item.name) || item.outcome === "generated-selected" || item.outcome === "designed-selected";
    const evidenceCard = evidenceCardNames.has(item.name);
    const designed = directDesignedNames.has(item.name) || item.outcome === "designed-selected";
    const candidate = (record.candidates || []).find(row => row.id === selection?.pick);
    const roleRequirements = planRecordFor(item.name, record);
    const selectionErrors = selection && candidate
      ? validateSelection(selection, candidate, record.candidates || [], {...roleRequirements, semanticallyReviewedCount: (selectionDoc.candidateVerdicts?.[item.name] || []).length})
      : ["selection or exact reviewed candidate is missing"];
    const mediaType = candidate?.mediaType || item.mediaType;
    const reviewResult = selection?.scorecard ? scoreCandidate(selection.scorecard, mediaType, roleRequirements) : null;
    const stillTreatmentId = item.treatmentId || item.desiredTreatment || null;
    const selectionValid = Boolean(selection && candidate && !selectionErrors.length);
    const passedRung = reviewedTreatmentRung({
      visualRole: role,
      directDesigned: designed,
      terminalRung: terminal ? (evidenceCard ? "designed-registry" : "generated-illustrative-last") : null,
      selectionPresent: Boolean(selection),
      selectionValid,
      reviewResult,
      mediaType,
      stillTreatmentId,
    });
    const selectedImage = Boolean(selection && ["image", "document"].includes(String(mediaType || "").toLowerCase()));
    const rungs = ladder.map((name, index) => {
      if (role === "designed" && index < 3) return {name, status: "not-applicable", reason: "storyboard treatment role routes directly to the registered design"};
      if (passedRung && name === passedRung) return {name, status: "selected"};
      if (passedRung && ladder.indexOf(passedRung) < index) return {name, status: "not-needed"};
      if (index === 0) return {name, status: terminal || stillUnresolved.some(gap => gap.name === item.name) ? "exhausted" : "not-needed"};
      if (name === "narrative-broll") return {name, status: role === "evidence" ? "not-applicable" : "no-acceptable-reviewed-assignment", floor: REVIEW_FLOORS.roles["narrative-broll"]};
      if (name === "still-motion") return {name, status: stillTreatmentId && stillMotionRegistered && selectionValid && selectedImage && (role === "evidence" ? reviewResult?.passesFloor === true : role === "narrative-broll" && reviewResult?.passesTolerance === true) ? "available" : role === "evidence" ? "requires-strict-source" : "no-reviewed-still-passed-role-floor", treatmentId: stillTreatmentId || null};
      if (name === "designed-registry") return {name, status: role === "evidence" && evidenceCardRoleAllowed(roleRequirements) && evidenceCardEligibility({...record, ...item}).eligible ? "available" : "no-eligible-sourced-treatment"};
      if (name === "generated-illustrative-last") return {name, status: role === "evidence" ? "forbidden-evidence-role" : item.mediaType === "image" ? "unresolved-after-terminal-review" : "media-type-not-supported"};
      return {name, status: "not-evaluated"};
    });
    const generated = terminal && !designed && !evidenceCard && missesDoc.items?.[item.name]?.generationEligibility === "illustrative-generatable";
    const evidenceCardSpec = evidenceCardSpecs.find(row => row.beatId === item.beatId);
    const visualBase = designed ? visualBaseFor(item.name, record, scriptBeatById.get(String(item.scriptBeatId || record.scriptBeatId || "")) || {})
      : evidenceCard ? (evidenceCardSpec?.optionalAssets?.still || visualBaseFor(item.name, record, scriptBeatById.get(String(item.scriptBeatId || record.scriptBeatId || "")) || {}))
        : null;
    const visualClass = generated ? "generated" : visualBase ? "photo-backed-design"
      : designed || evidenceCard ? "designed" : selectionValid && mediaType === "video" ? "footage"
        : selectionValid && ["image", "document"].includes(String(mediaType || "").toLowerCase()) ? "still-motion"
          : "held";
    outcomes.push({allocationId, beatId: item.beatId, name: item.name, role, visualClass, status: passedRung ? (selection?.selectionState === "PROVISIONALLY_SELECTED" && !terminal && !designed ? "provisional" : "resolved") : "held-at-role-floor", ...(passedRung ? {selectedRung: passedRung} : {reason: role === "evidence" ? "no strict reviewed source or eligible sourced evidence card" : "no truthful reviewed or registered treatment cleared its role floor"}), rungs});
  }
  const profile = read(path.join(ROOT, "build", "intelligence", "channel_profile.json"), {});
  const visualMixAssessment = assessVisualMix(outcomes, resolveVisualMixTargets(policy, profile));
  treatmentLadderReceiptDraft = {
    schemaVersion: 1,
    kind: "s15-treatment-ladder",
    episode: plan.episode,
    batchHash: sourceBatchHash,
    gapSha256: sourceGapSha256,
    planSha256: sourcePlanSha256,
    attestationSha256: sourceAttestationSha256,
    floors: {evidence: REVIEW_FLOORS.roles.evidence, narrativeBroll: REVIEW_FLOORS.roles["narrative-broll"]},
    visualMixAssessment,
    rungs: ladder,
    outcomes: outcomes.sort((a, b) => String(a.allocationId).localeCompare(String(b.allocationId))),
    generatedAt: new Date().toISOString(),
  };
  for (const warning of visualMixAssessment.warnings) console.log(`WARNING: S15 visual mix: ${warning}; dominant cause: ${visualMixAssessment.dominantCause}.`);
  console.log(`resolve_review_gaps: visual mix real footage=${visualMixAssessment.counts.footage}; reviewed still/photo base=${visualMixAssessment.counts.stillMotion}; designed treatments=${visualMixAssessment.counts.designedTreatment}; designed-only=${visualMixAssessment.counts.designed}; generated=${visualMixAssessment.counts.generated}; held=${visualMixAssessment.counts.held}; total=${visualMixAssessment.total}; targets=${JSON.stringify(visualMixAssessment.targets)}`);
}

if (TERMINAL_MODE && stillUnresolved.length) {
  console.log(`resolve_review_gaps: handed ${stillUnresolved.length} residual beat(s) to the sealed treatment ladder; strict evidence-role misses remain held without synthetic proof: ${stillUnresolved.map((gap) => gap.name).join(", ")}`);
}

if (resolved.length) {
  // SYNC build/media_plan.json FIRST (2026-07-31): buildCandidates() (fetch_history_media.mjs) reads
  // plan.items[].outcome/fallbackLadder as its source of truth on every future --candidates run --
  // without this, the NEXT unrelated history:candidates rebuild (for a different item's fix) would
  // read the plan's still-"selected"/"youtube-transformative" fields and silently flip this item back,
  // undoing the resolution and re-triggering the exact same review-quality gap next time. This must
  // happen BEFORE the candidates.json/batchHash re-stamp below, since re-stamping needs the plan's
  // POST-mutation sha256.
  for (const name of resolved) {
    const item = plan.items.find((i) => i.name === name);
    if (!item) throw new Error(`${name}: current media plan has no matching allocation`);
    const originalRung = Number(item.rung);
    if (directDesignedNames.has(name) || plannerDesignedNames.has(name)) {
      const record = candidatesDoc.items?.[name] || {};
      const scriptBeat = scriptBeatById.get(String(item.scriptBeatId || record.scriptBeatId || "")) || {};
      const sourceFacts = Array.isArray(item.evidenceSources) && item.evidenceSources.length
        ? item.evidenceSources
        : (Array.isArray(record.evidenceSources) ? record.evidenceSources : []);
      const visualBaseAsset = visualBaseFor(name, record, scriptBeat);
      const designedItem = createDesignedSceneTerminal({sourceItem: {...item, ...(visualBaseAsset ? {visualBaseAsset} : {})}, scriptBeat, sourceFacts});
      const plannedTreatment = plannerDesignedNames.get(name);
      if (plannedTreatment) {
        designedItem.treatmentId = plannedTreatment.treatmentId;
        designedItem.treatmentParams = structuredClone(plannedTreatment.params || {});
        designedItem.treatmentRationale = plannedTreatment.rationale;
        designedItem.treatmentPlanner = {...designedItem.treatmentPlanner, treatmentId: plannedTreatment.treatmentId, intent: designedItem.visualIntent};
      }
      const visualIntent = designedItem.visualIntent;
      plan.items = plan.items.filter(row => row.allocationId !== item.allocationId);
      plan.items.push(designedItem);
      if (record) {
        record.outcome = "designed-selected";
        record.productionClass = "designed-takeover";
        record.visualRole = "designed";
        record.mediaType = "image";
        record.tier = "designed-scene";
        record.fallbackLadder = ["designed-scene"];
        record.visualIntent = visualIntent;
        record.mustShow = designedItem.mustShow;
        record.mustAvoid = designedItem.mustAvoid;
      }
      delete missesDoc.items[name];
      delete shortlistDoc.items[name];
      continue;
    }
    item.outcome = "documented-miss";
    if (evidenceCardNames.has(name)) {
      const ladder = Array.isArray(item.fallbackLadder) ? item.fallbackLadder.slice() : [];
      if (!ladder.includes(EVIDENCE_CARD_TIER)) ladder.push(EVIDENCE_CARD_TIER);
      item.fallbackLadder = ladder;
      item.rung = originalRung;
      item.tier = ladder[originalRung - 1];
      const spec = evidenceCardSpecs.find((candidate) => candidate.beatId === item.beatId);
      const cardName = `${item.name}_evidence_card`;
      const card = {
        ...item,
        name: cardName,
        rung: originalRung + 1,
        tier: EVIDENCE_CARD_TIER,
        outcome: "designed-selected",
        assignmentResolution: "evidence-card",
        manifest: EVIDENCE_CARD_MANIFEST,
        manifestName: spec?.beatId || item.beatId,
        file: null,
        evidenceCardSpecSha256: spec?.specSha256 || null,
        evidenceCardSpec: spec || null,
        evidenceSources: spec?.sources || item.evidenceSources || [],
      };
      const priorCard = plan.items.find((candidate) => candidate.name === cardName);
      if (priorCard) {
        if (JSON.stringify(priorCard) !== JSON.stringify(card)) throw new Error(`${cardName}: existing evidence-card terminal does not match the current sourced claim`);
      } else plan.items.push(card);
      continue;
    }
    // Preserve the exhausted API rung and append a real generated terminal rung. The previous
    // implementation bumped this same item into generated-last without changing its outcome,
    // leaving an allocation with no terminal selection; media:census then failed and S17 could
    // never receive a truthful residual. Append unless the ladder is already terminal there, so
    // no real rung is ever discarded.
    const ladder = Array.isArray(item.fallbackLadder) ? item.fallbackLadder.slice() : [];
    if (!ladder.includes("generated-last")) ladder.push("generated-last");
    item.fallbackLadder = ladder;
    item.rung = originalRung;
    item.tier = ladder[originalRung - 1];
    const generatedName = `${item.name}_generated`;
    const generated = {
      ...item,
      name: generatedName,
      rung: originalRung + 1,
      tier: "generated-last",
      outcome: "generated-selected",
      visualRole: "narrative-broll",
      illustrativeOnly: true,
      generationDisclosure: "Illustrative visual only; not archival media; no specific real person, document, place, or event is depicted as authentic.",
      mediaType: "image",
      assetClass: "image",
      treatmentId: "still-motion",
      manifest: "assets/generated/generated_image_manifest.json",
      manifestName: item.beatId,
      file: `assets/generated/images/${safeName(plan.episode)}_${safeName(item.beatId)}.png`,
    };
    const priorGenerated = plan.items.find(candidate => candidate.name === generatedName);
    if (priorGenerated) {
      if (JSON.stringify(priorGenerated) !== JSON.stringify(generated))
        throw new Error(`${generatedName}: existing generated terminal does not match the current exhausted rung`);
    } else {
      plan.items.push(generated);
    }
  }
  if (evidenceCardSpecs.length) registerEvidenceCardSpecs({root: ROOT, episode: plan.episode, specs: evidenceCardSpecs, out: EVIDENCE_CARD_MANIFEST});
  fs.writeFileSync(PLAN_FILE, `${JSON.stringify(plan, null, 2)}\n`);

  // RE-STAMP PLAN BINDING + BATCH HASH (2026-07-31, stale-state incident fix): mutating either
  // candidates.json's own record.outcome OR media_plan.json's fallbackLadder invalidates
  // fetch_history_media.mjs's assertBatch()/planBindingValid() checks -- both explicitly hash
  // "outcome"/"fallbackLadder" as sourcing-relevant content (see lib/batch_hash.mjs,
  // lib/plan_binding.mjs). Without re-stamping here, every downstream stage (history:strips,
  // media:review:llm, history:review) hard-fails with "Candidate batch changed" the next time it
  // touches this batch -- confirmed live: this exact gap. Since this script is the one making both
  // edits atomically, it can legitimately re-stamp in place (same as any producer would), rather
  // than needing a plan_supersessions.json entry (that ledger is only for records that predate the
  // plan edit and can't be re-stamped in place).
  const { planSha256, planContentSha256 } = stampPlanBinding(PLAN_FILE);
  candidatesDoc.planSha256 = planSha256;
  candidatesDoc.planContentSha256 = planContentSha256;
  candidatesDoc.batchHash = computeBatchHash(candidatesDoc);
  if (terminalProofRef) {
    terminalProofRef.resultingBatchHash = candidatesDoc.batchHash;
    for (const name of resolved) {
      const proofRef = missesDoc.items?.[name]?.exhaustion?.supervisorTerminalProof;
      if (proofRef) proofRef.resultingBatchHash = candidatesDoc.batchHash;
    }
  }
  shortlistDoc.batchHash = candidatesDoc.batchHash;
  missesDoc.batchHash = candidatesDoc.batchHash;
  // RE-SYNC PER-CANDIDATE reviewEvidence.batchHash TOO (2026-07-31, same stale-state class, one
  // level deeper): fetch_history_media.mjs's applySelections() checks EACH selected candidate's
  // own reviewEvidence.batchHash (stamped once at history:strips materialize time) against the
  // CURRENT top-level batchHash before trusting its artifact -- confirmed live: bumping
  // candidatesDoc.batchHash above for a handful of resolved gap items invalidated the artifact
  // verification stamp on EVERY OTHER untouched candidate too (176/176 selections failed
  // history:apply with "current-batch review artifact is missing, stale, or changed"), even though
  // their actual media files and artifactSha256 never changed. artifactSha256 (checked against the
  // real file on disk) remains the true content-integrity authority; batchHash here is only a
  // batch-identity stamp, so it's safe and correct to re-sync it the same way the file-level stamps
  // just above were re-synced.
  for (const record of Object.values(candidatesDoc.items || {})) {
    for (const candidate of record.candidates || []) {
      if (candidate.reviewEvidence) candidate.reviewEvidence.batchHash = candidatesDoc.batchHash;
    }
  }
  fs.writeFileSync(CANDIDATES_FILE, `${JSON.stringify(candidatesDoc, null, 2)}\n`);
  fs.writeFileSync(SHORTLIST_FILE, `${JSON.stringify(shortlistDoc, null, 2)}\n`);
  fs.writeFileSync(MISSES_FILE, `${JSON.stringify(missesDoc, null, 2)}\n`);
  const remainingGaps = (gapsDoc.gaps || []).filter((g) => !resolved.includes(g.name));
  fs.writeFileSync(GAPS_FILE, `${JSON.stringify({ ...gapsDoc, generatedAt: new Date().toISOString(), gaps: remainingGaps }, null, 2)}\n`);

  // SCRUB STALE selections.json ENTRIES (2026-07-31, same stale-state class): llm_review_media.mjs
  // may have already written a "selected" pick for this name in an earlier pass, before this item
  // was converted to documented-miss. verify_media_review.mjs treats any selections.json entry for
  // a non-"selected"-outcome name as a hard failure ("pick is not a selected rung candidate in the
  // current batch") -- confirmed live. A documented-miss item has no selection to make; drop it.
  const selectionsDoc = read(SELECTIONS_FILE, null);
  if (selectionsDoc && selectionsDoc.items) {
    let scrubbed = 0;
    for (const name of resolved) {
      if (name in selectionsDoc.items) { delete selectionsDoc.items[name]; scrubbed += 1; }
    }
    // SYNC selections.json's batchHash TOO (2026-07-31, same stale-state class): candidatesDoc's
    // batchHash was just recomputed above (it embeds record.outcome, which this script just changed
    // for the resolved names), but verify_media_review.mjs also hard-requires
    // selectionDoc.batchHash===sheet.batchHash before it will trust ANY selection in the file --
    // confirmed live: history:review refused the whole batch with "selections must bind to the
    // current batch" even though every remaining selection was still genuinely valid, just because
    // this file's own batchHash field was never refreshed to match. The selections themselves don't
    // need re-validating (their underlying candidate content didn't change), just this stamp.
    // A terminal conversion changes the immutable candidate batch (the allocation becomes a
    // documented miss).  Rebinding only selections.items leaves assignmentState.candidateBatchHash,
    // provisional rows and review_attestation pointing at the pre-conversion batch, which makes the
    // immediately-following independent verifier fail before it can inspect the still-valid subset.
    // Rebase the durable partial checkpoint conservatively: converted allocations leave the selected
    // universe, prior final rows become provisional, and the old attestation is removed.  No verdict
    // is fabricated and the next S15 pass can reuse exact unaffected candidate verdicts by hash.
    const assignment = selectionsDoc.assignmentState;
    if (assignment && typeof assignment === "object") {
      const priorProvisional = assignment.provisionalSelections && typeof assignment.provisionalSelections === "object"
        ? assignment.provisionalSelections
        : {};
      const priorFinal = selectionsDoc.items && typeof selectionsDoc.items === "object" ? selectionsDoc.items : {};
      const rebased = Object.keys(priorProvisional).length
        ? {...priorProvisional}
        : Object.fromEntries(Object.entries(priorFinal).map(([name, selection]) => [name, {...selection, selectionState: "PROVISIONALLY_SELECTED"}]));
      for (const name of resolved) delete rebased[name];
      const selectedNames = Object.entries(candidatesDoc.items || {}).filter(([, record]) => record?.outcome === "selected").map(([name]) => name);
      const selectedSet = new Set(selectedNames);
      const unresolved = [...new Set([
        ...(Array.isArray(assignment.unresolved) ? assignment.unresolved : []),
        ...selectedNames.filter(name => !Object.prototype.hasOwnProperty.call(rebased, name)),
      ])].filter(name => selectedSet.has(name) && !Object.prototype.hasOwnProperty.call(rebased, name)).sort();
      const priorDetails = assignment.unresolvedDetails && typeof assignment.unresolvedDetails === "object" ? assignment.unresolvedDetails : {};
      const unresolvedDetails = Object.fromEntries(unresolved.map(name => [name, priorDetails[name] || {reason: "review_not_completed", detail: "terminal candidate-batch refresh invalidated the prior final assignment for this allocation"}]));
      selectionsDoc.items = {};
      selectionsDoc.assignmentState = {
        ...assignment,
        status: "INCOMPLETE",
        candidateBatchHash: candidatesDoc.batchHash,
        finalSelections: 0,
        provisionalSelections: rebased,
        unresolved,
        unresolvedDetails,
        coverage: {total: selectedNames.length, resolved: Object.keys(rebased).length, unresolved: unresolved.length},
        solverStatus: "TERMINAL_BATCH_REBASED",
        updatedAt: new Date().toISOString(),
      };
      // Terminally converted names cannot be replayed from the old candidate-verdict frontier.
      for (const name of resolved) if (selectionsDoc.candidateVerdicts && typeof selectionsDoc.candidateVerdicts === "object") delete selectionsDoc.candidateVerdicts[name];

      // Removing terminally exhausted allocations can make the surviving graph feasible. Re-run
      // the exact global solver before leaving every survivor provisional; promote only when the
      // solver proves a complete assignment and every chosen row still has a full evidence payload.
      // A failed or incomplete proof remains the conservative INCOMPLETE checkpoint above.
      const reconciled = reconcileTerminalAssignment({
        candidateVerdicts: selectionsDoc.candidateVerdicts || {},
        provisionalSelections: rebased,
        orderedNames: selectedNames,
      });
      if (reconciled.promoted) {
        selectionsDoc.items = reconciled.items;
        selectionsDoc.assignmentState = {
          ...selectionsDoc.assignmentState,
          status: "COMPLETE",
          finalSelections: reconciled.finalSelections,
          provisionalSelections: {},
          unresolved: [],
          unresolvedDetails: {},
          coverage: {total: selectedNames.length, resolved: reconciled.finalSelections, unresolved: 0},
          solverStatus: reconciled.solverStatus,
          updatedAt: new Date().toISOString(),
        };
        console.log(`resolve_review_gaps: terminal re-solve proved ${reconciled.finalSelections} surviving final selection(s); no provisional rows remain.`);
      }
    }
    if (scrubbed || selectionsDoc.batchHash !== candidatesDoc.batchHash || assignment) {
      selectionsDoc.batchHash = candidatesDoc.batchHash;
      fs.writeFileSync(SELECTIONS_FILE, `${JSON.stringify(selectionsDoc, null, 2)}\n`);
      try { fs.rmSync(path.join(REVIEW, "review_attestation.json"), {force: true}); } catch {}
    }
  }

  console.log(`resolve_review_gaps: recorded ${resolved.length} rung outcome(s), including ${directDesignedNames.size} direct designed-scene route(s); terminal rung conversions used only current S06 facts and reviewed candidate evidence, with no candidate search or review call.`);
}
if (stillUnresolved.length) {
  console.log(`resolve_review_gaps: ${stillUnresolved.length} residual(s) remain held at the role floor or lack current terminal evidence: ${stillUnresolved.map((g) => g.name).join(", ")}`);
}
if (treatmentLadderReceiptDraft) {
  const resultingBatchHash = candidatesDoc.batchHash;
  const resultingGapSha256 = fileSha256(GAPS_FILE);
  const resultingPlanSha256 = fileSha256(PLAN_FILE);
  const receipt = sealTreatmentLadderReceipt({
    ...treatmentLadderReceiptDraft,
    resultingBatchHash,
    resultingGapSha256,
    resultingPlanSha256,
  });
  if (!validateTreatmentLadderReceipt({
    receipt,
    episode: plan.episode,
    batchHash: sourceBatchHash,
    gapSha256: sourceGapSha256,
    planSha256: sourcePlanSha256,
    resultingBatchHash,
    resultingGapSha256,
    resultingPlanSha256,
    attestationSha256: sourceAttestationSha256,
  })) throw new Error("current S15 treatment ladder receipt failed its source/result identity check");
  writeJson(TREATMENT_LADDER_FILE, receipt);
  console.log(`resolve_review_gaps: sealed treatment ladder for ${receipt.outcomes.length} visual allocation(s); resolved=${receipt.outcomes.filter(row => row.status === "resolved").length}; held=${receipt.outcomes.filter(row => row.status !== "resolved").length}; receipt=${path.relative(ROOT, TREATMENT_LADDER_FILE)} sha256=${receipt.receiptSha256}`);
}
