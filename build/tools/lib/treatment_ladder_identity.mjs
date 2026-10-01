import crypto from "node:crypto";
import {beatVisualRole, REVIEW_FLOORS, scoreCandidate, validateSelection} from "./review.mjs";
import {evidenceCardEligibility} from "./evidence_card.mjs";
import {reviewRequirementsForBeat, evidenceCardRoleAllowed} from "./media_role_policy.mjs";
import {illustrativeResidualEligibility, reviewedTreatmentRung} from "./terminal_review_recovery.mjs";
import {TREATMENT_LADDER_STATUS, TREATMENT_LADDER_VISUAL_CLASS} from "./treatment_ladder_vocabulary.mjs";

const stable = value => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (!value || typeof value !== "object") return JSON.stringify(value);
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
};
const sha256 = value => crypto.createHash("sha256").update(typeof value === "string" ? value : stable(value)).digest("hex");
const text = value => String(value ?? "").trim();
const enabledTreatment = (ids, id) => ids.has(text(id));

export function treatmentLadderGapBudget({reviewQualityGaps = [], outcomes = [], directDesignedNames = new Set(), maxAutoResolve = 500} = {}) {
  const queuedNames = new Set((Array.isArray(outcomes) ? outcomes : [])
    .filter(row => row?.status === TREATMENT_LADDER_STATUS.QUEUED_FOR_REVIEW)
    .map(row => text(row?.name)).filter(Boolean));
  const designedNames = directDesignedNames instanceof Set ? directDesignedNames : new Set(directDesignedNames || []);
  let queuedCount = 0, directDesignedCount = 0;
  const actionable = (Array.isArray(reviewQualityGaps) ? reviewQualityGaps : []).filter(gap => {
    const name = text(gap?.name);
    if (queuedNames.has(name)) { queuedCount += 1; return false; }
    if (designedNames.has(name)) { directDesignedCount += 1; return false; }
    return true;
  });
  const ceiling = Number(maxAutoResolve);
  return {actionableCount: actionable.length, queuedCount, directDesignedCount,
    exceeded: !Number.isFinite(ceiling) || ceiling < 0 || actionable.length > ceiling};
}

function planAssignment(row) {
  if (!row) return null;
  return {
    name: text(row.name),
    outcome: text(row.outcome),
    treatmentId: text(row.treatmentId) || null,
    assignmentResolution: text(row.assignmentResolution) || null,
    assetClass: text(row.assetClass) || null,
    manifest: text(row.manifest) || null,
    manifestName: text(row.manifestName) || null,
    specSha256: text(row.evidenceCardSpecSha256 || row.specSha256) || null,
  };
}

/**
 * Derive the receipt row and its identity from the same current candidate, plan, miss, and
 * assignment documents. The resolver and independent verifier both call this function.
 * Registry evidence names the current planned assignment; future S17 media bytes are deliberately
 * not an S15 prerequisite.
 */
export function buildTreatmentLadderIdentityRows({
  candidateDoc,
  planDoc,
  selectionDoc,
  missDoc = {items: {}},
  scriptBeatById = new Map(),
  enabledTreatments = [],
  rungs = ["bounded-widening", "narrative-broll", "still-motion", "designed-registry", "generated-illustrative-last"],
  verifiedSelectionProofs = null,
  movingFootageTarget,
} = {}) {
  if (!candidateDoc || !planDoc || !Array.isArray(planDoc.items) || !selectionDoc || !Array.isArray(rungs))
    throw new Error("treatment ladder identity requires current candidates, plan, selections, and configured rungs");
  if (!Number.isFinite(Number(movingFootageTarget))) throw new Error("treatment ladder identity requires the resolved moving-footage target");

  const enabled = new Set((enabledTreatments instanceof Set ? [...enabledTreatments] : enabledTreatments).map(text));
  const candidateRows = new Map();
  for (const [name, record] of Object.entries(candidateDoc.items || {})) {
    const allocationId = text(record?.allocationId);
    if (!allocationId) continue;
    const rows = candidateRows.get(allocationId) || [];
    rows.push({name, record});
    candidateRows.set(allocationId, rows);
  }
  const planRows = new Map();
  for (const row of planDoc.items) {
    if (row?.lane !== "visual-primary" || !text(row.allocationId)) continue;
    const rows = planRows.get(text(row.allocationId)) || [];
    rows.push(row);
    planRows.set(text(row.allocationId), rows);
  }
  const finalSelections = selectionDoc.items && typeof selectionDoc.items === "object" ? selectionDoc.items : {};
  const provisionalSelections = selectionDoc.assignmentState?.provisionalSelections && typeof selectionDoc.assignmentState.provisionalSelections === "object"
    ? selectionDoc.assignmentState.provisionalSelections
    : {};
  const outcomes = [];
  const errors = [];

  for (const [allocationId, assignments] of [...planRows.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const currentRows = candidateRows.get(allocationId) || [];
    let name = "";
    let record = null;
    let candidateRowId = null;
    let candidateRowSha256 = null;
    if (currentRows.length === 1) {
      ({name, record} = currentRows[0]);
      candidateRowId = name;
      candidateRowSha256 = sha256(record);
    } else if (currentRows.length === 0) {
      // A direct storyboard design is a planned registry assignment, not a missing sourced row.
      // Keep its candidate-row identity explicitly null and bind the current S06-backed plan row.
      const plannedDesigns = assignments.filter(row => row?.outcome === "designed-selected" && row?.assetClass === "designed-html" && enabledTreatment(enabled, row?.treatmentId));
      if (plannedDesigns.length === 1 && assignments.length === 1 && text(plannedDesigns[0]?.name)) {
        name = text(plannedDesigns[0].name);
        record = plannedDesigns[0];
      } else {
        errors.push(`${allocationId}: no current candidate row and no unique registered direct-design assignment`);
        continue;
      }
    } else {
      errors.push(`${allocationId}: expected one current candidate row for visual allocation, found ${currentRows.length}`);
      continue;
    }
    const beatId = text(record.beatId || assignments.find(row => row.beatId)?.beatId);
    const sortedAssignments = [...assignments].sort((a, b) => Number(a.rung || 0) - Number(b.rung || 0) || text(a.name).localeCompare(text(b.name)));
    const basePlan = sortedAssignments.find(row => row.name === name) || sortedAssignments.find(row => row.outcome === "selected") || sortedAssignments[0] || {};
    const scriptBeatId = text(record.scriptBeatId || basePlan.scriptBeatId);
    const beat = scriptBeatById instanceof Map ? scriptBeatById.get(scriptBeatId) || {} : scriptBeatById?.[scriptBeatId] || {};
    const requirements = reviewRequirementsForBeat({...basePlan, ...record, scriptBeatId}, beat);
    const derivedRole = beatVisualRole(requirements) || "evidence";
    const plannedDirectDesign = sortedAssignments.find(row => row.outcome === "designed-selected" && row.assetClass === "designed-html"
      && enabledTreatment(enabled, row.treatmentId));
    const role = plannedDirectDesign && String(plannedDirectDesign.visualRole || "") === "designed" && derivedRole !== "evidence"
      ? "designed"
      : derivedRole;
    const selection = finalSelections[name] || provisionalSelections[name] || null;
    const selectionState = selection
      ? text(selection.selectionState) || (finalSelections[name] ? "FINAL_SELECTED" : "PROVISIONALLY_SELECTED")
      : "UNSELECTED";
    const candidate = (record.candidates || []).find(row => text(row?.id) === text(selection?.pick)) || null;
    const selectionErrors = selection && candidate
      ? validateSelection(selection, candidate, record.candidates || [], {
          ...requirements,
          semanticallyReviewedCount: (selectionDoc.candidateVerdicts?.[name] || []).length,
        })
      : ["selection or exact reviewed candidate is missing"];
    const proof = verifiedSelectionProofs instanceof Map ? verifiedSelectionProofs.get(name) : null;
    const selectionValid = Boolean(selection && candidate && !selectionErrors.length && (!verifiedSelectionProofs || proof));
    const selectedCandidate = selectionValid && proof?.candidate ? proof.candidate : selectionValid ? candidate : null;
    const reviewResult = selectionValid && proof?.reviewResult
      ? proof.reviewResult
      : selectionValid && selection?.scorecard
        ? scoreCandidate(selection.scorecard, selectedCandidate.mediaType, requirements)
        : null;

    const directDesigned = sortedAssignments.find(row => row.outcome === "designed-selected" && row.assetClass === "designed-html" && enabledTreatment(enabled, row.treatmentId)) || null;
    const evidenceCard = sortedAssignments.find(row => row.outcome === "designed-selected" && row.assignmentResolution === "evidence-card" &&
      row.name === `${name}_evidence_card` && enabledTreatment(enabled, row.treatmentId || "evidence-card")) || null;
    const generated = sortedAssignments.find(row => row.outcome === "generated-selected" && row.name === `${name}_generated` &&
      row.illustrativeOnly === true && row.visualRole === "narrative-broll" && row.mediaType === "image" && enabledTreatment(enabled, row.treatmentId)) || null;
    const miss = missDoc.items?.[name] || null;
    const generatedEligible = Boolean(generated && miss?.status === "verified-miss" && miss.generationEligibility === "illustrative-generatable" &&
      illustrativeResidualEligibility({visualRole: generated.visualRole, evidenceBearing: generated.evidenceBearing, actionRequirement: generated.actionRequirement}).eligible);
    const evidenceCardEligible = Boolean(evidenceCard && role === "evidence" && evidenceCardRoleAllowed(requirements, beat) &&
      evidenceCardEligibility({...record, ...basePlan}).eligible && enabledTreatment(enabled, evidenceCard.treatmentId || "evidence-card"));
    const directDesignedEligible = Boolean(directDesigned && role === "designed");
    const terminalAssignment = directDesignedEligible || evidenceCardEligible || generatedEligible;
    const terminalRung = evidenceCardEligible ? "designed-registry" : generatedEligible ? "generated-illustrative-last" : null;
    const mediaType = text(selectedCandidate?.mediaType || basePlan.mediaType).toLowerCase();
    const stillTreatmentId = text(basePlan.treatmentId || basePlan.desiredTreatment);
    const passedRung = reviewedTreatmentRung({
      visualRole: role,
      directDesigned: directDesignedEligible,
      terminalRung,
      selectionPresent: Boolean(selection),
      selectionValid,
      reviewResult,
      mediaType,
      stillTreatmentId,
    });
    const status = passedRung
      ? selectionState === "PROVISIONALLY_SELECTED" && !terminalAssignment && !directDesignedEligible ? TREATMENT_LADDER_STATUS.PROVISIONAL : TREATMENT_LADDER_STATUS.RESOLVED
      : TREATMENT_LADDER_STATUS.HELD_AT_ROLE_FLOOR;
    const visualBase = directDesigned?.visualBaseAsset || evidenceCard?.visualBaseAsset || null;
    const visualClass = generatedEligible ? TREATMENT_LADDER_VISUAL_CLASS.GENERATED
      : visualBase ? TREATMENT_LADDER_VISUAL_CLASS.PHOTO_BACKED_DESIGN
        : directDesignedEligible || evidenceCardEligible ? TREATMENT_LADDER_VISUAL_CLASS.DESIGNED
          : selectionValid && mediaType === "video" ? TREATMENT_LADDER_VISUAL_CLASS.FOOTAGE
            : selectionValid && ["image", "document"].includes(mediaType) ? TREATMENT_LADDER_VISUAL_CLASS.STILL_MOTION
              : TREATMENT_LADDER_VISUAL_CLASS.BLOCKED;

    const ladderRows = rungs.map((rung, index) => {
      if (role === "designed" && index < 3) return {name: rung, status: "not-applicable", reason: "storyboard treatment role routes directly to the registered design"};
      if (passedRung && rung === passedRung) return {name: rung, status: "selected"};
      if (passedRung && rungs.indexOf(passedRung) < index) return {name: rung, status: "not-needed"};
      if (index === 0) return {name: rung, status: record.outcome === "documented-miss" || miss ? "exhausted" : "not-needed"};
      if (rung === "narrative-broll") return {name: rung, status: role === "evidence" ? "not-applicable" : "no-acceptable-reviewed-assignment", floor: REVIEW_FLOORS.roles["narrative-broll"]};
      if (rung === "still-motion") return {name: rung, status: stillTreatmentId === "still-motion" && selectionValid && ["image", "document"].includes(mediaType) && reviewResult?.passesTolerance === true
        ? "available" : role === "evidence" ? "requires-strict-source" : "no-reviewed-still-passed-role-floor", treatmentId: stillTreatmentId || null};
      if (rung === "designed-registry") return {name: rung, status: evidenceCardEligible ? "available" : "no-eligible-sourced-treatment"};
      if (rung === "generated-illustrative-last") return {name: rung, status: role === "evidence" ? "forbidden-evidence-role" : generatedEligible ? "available" : "unresolved-after-terminal-review"};
      return {name: rung, status: "not-evaluated"};
    });

    const chosenAssignment = directDesignedEligible ? directDesigned : evidenceCardEligible ? evidenceCard : generatedEligible ? generated : null;
    const candidateHash = candidate ? text(candidate.reviewEvidence?.artifactSha256 || candidate.contentHash || candidate.mediaSha256) || sha256(candidate) : null;
    const assignmentEvidence = chosenAssignment ? planAssignment(chosenAssignment) : null;
    const identity = {
      allocationId,
      beatId,
      candidateRowId,
      candidateRowSha256,
      selectedCandidateId: text(candidate?.id) || null,
      selectedCandidateSha256: candidateHash,
      selectionState: terminalAssignment ? "PLANNED_REGISTRY_ASSIGNMENT" : selectionState,
      rungEvidence: {
        kind: terminalAssignment ? "planned-registry-assignment" : selectionValid ? "reviewed-candidate-selection" : "no-current-selection",
        selectedRung: passedRung,
        candidateRowId,
        candidateRowSha256,
        candidateId: text(candidate?.id) || null,
        candidateSha256: candidateHash,
        assignment: assignmentEvidence,
        assignmentSha256: assignmentEvidence ? sha256(assignmentEvidence) : null,
      },
    };
    outcomes.push({
      allocationId,
      beatId,
      name,
      role,
      visualClass,
      status,
      ...(passedRung ? {selectedRung: passedRung} : {reason: role === "evidence" ? "no strict reviewed source or eligible sourced evidence card" : "no truthful reviewed or registered treatment cleared its role floor"}),
      rungs: ladderRows,
      identity,
    });
  }

  const currentMovingFootageShare = outcomes.length
    ? outcomes.filter(row => row.visualClass === TREATMENT_LADDER_VISUAL_CLASS.FOOTAGE).length / outcomes.length
    : 0;
  if (currentMovingFootageShare < Number(movingFootageTarget)) {
    for (const outcome of outcomes) {
      if (outcome.role !== "narrative-broll" || outcome.visualClass === TREATMENT_LADDER_VISUAL_CLASS.FOOTAGE) continue;
      const record = candidateRows.get(outcome.allocationId)?.find(row => row.name === outcome.name)?.record;
      if (!record) continue;
      const verdicts = Array.isArray(selectionDoc.candidateVerdicts?.[outcome.name]) ? selectionDoc.candidateVerdicts[outcome.name] : [];
      const pendingTopicPoolPairs = (record.candidates || [])
        .filter(candidate => candidate?.mediaType === "video"
          && candidate.topicPoolMatch?.targetVisualRole === "narrative-broll"
          && String(candidate.topicPoolMatch?.targetAllocationId || "") === text(record.allocationId)
          && Number(candidate.topicPoolMatch?.rank) >= 1 && Number(candidate.topicPoolMatch?.rank) <= 3)
        .map(candidate => {
          const contentHash = text(candidate.reviewEvidence?.artifactSha256 || candidate.contentHash || candidate.mediaSha256).toLowerCase();
          const alreadyReviewed = /^[a-f0-9]{64}$/.test(contentHash) && verdicts.some(verdict =>
            text(verdict?.id) === text(candidate.id) && text(verdict?.contentHash || verdict?.artifactHash).toLowerCase() === contentHash);
          return alreadyReviewed ? null : {
            candidateId: text(candidate.id),
            contentHash: /^[a-f0-9]{64}$/.test(contentHash) ? contentHash : null,
            candidateSha256: sha256(candidate),
            topicPoolRank: Number(candidate.topicPoolMatch.rank),
          };
        })
        .filter(pair => pair?.candidateId && /^[a-f0-9]{64}$/.test(String(pair.candidateSha256 || "")))
        .sort((a, b) => a.topicPoolRank - b.topicPoolRank || a.candidateId.localeCompare(b.candidateId));
      if (!pendingTopicPoolPairs.length) continue;

      const priorEvidence = {
        selectionState: outcome.identity.selectionState,
        selectedCandidateId: outcome.identity.selectedCandidateId,
        selectedCandidateSha256: outcome.identity.selectedCandidateSha256,
        rungEvidence: outcome.identity.rungEvidence,
      };
      outcome.status = TREATMENT_LADDER_STATUS.QUEUED_FOR_REVIEW;
      outcome.visualClass = TREATMENT_LADDER_VISUAL_CLASS.QUEUED_FOR_REVIEW;
      delete outcome.selectedRung;
      outcome.reason = "moving-footage share is below target; exact topic-pool clips must be reviewed before a lower rung is accepted";
      outcome.queueType = "topic-pool";
      outcome.pendingReviewPairs = pendingTopicPoolPairs;
      outcome.rungs = outcome.rungs.map(rung => {
        const position = rungs.indexOf(rung.name);
        if (rung.name === "narrative-broll") return {...rung, status: TREATMENT_LADDER_STATUS.QUEUED_FOR_REVIEW, pendingReviewPairs: pendingTopicPoolPairs};
        if (rung.status === "selected") return {...rung, status: "blocked-by-pending-review"};
        if (position > rungs.indexOf("narrative-broll") && rung.status !== "not-needed")
          return {...rung, status: "blocked-by-pending-review"};
        return rung;
      });
      outcome.identity = {
        ...outcome.identity,
        selectionState: "REVIEW_QUEUED",
        rungEvidence: {
          kind: "topic-pool-review-queue",
          selectedRung: null,
          candidateRowId: outcome.identity.candidateRowId,
          candidateRowSha256: outcome.identity.candidateRowSha256,
          queueType: "topic-pool",
          pendingReviewPairs: pendingTopicPoolPairs,
          priorEvidence,
        },
      };
    }
  }
  const ledgerDeferredPairs = selectionDoc.assignmentState?.candidateBatchHash === candidateDoc.batchHash
    ? selectionDoc.assignmentState?.ledgerReconciliation?.deferredPairs || []
    : [];
  for (const outcome of outcomes) {
    if (outcome.status !== TREATMENT_LADDER_STATUS.HELD_AT_ROLE_FLOOR) continue;
    const record = candidateRows.get(outcome.allocationId)?.find(row => row.name === outcome.name)?.record;
    if (!record) continue;
    const verdicts = Array.isArray(selectionDoc.candidateVerdicts?.[outcome.name]) ? selectionDoc.candidateVerdicts[outcome.name] : [];
    const pendingReviewPairs = ledgerDeferredPairs
      .filter(pair => text(pair?.name) === outcome.name)
      .map(pair => {
        const candidate = (record.candidates || []).find(row => text(row?.id) === text(pair?.candidateId));
        if (!candidate) return null;
        const contentHash = text(candidate.reviewEvidence?.artifactSha256 || candidate.contentHash || candidate.mediaSha256).toLowerCase();
        if (/^[a-f0-9]{64}$/.test(contentHash) && verdicts.some(verdict =>
          text(verdict?.id) === text(candidate.id) && text(verdict?.contentHash || verdict?.artifactHash).toLowerCase() === contentHash)) return null;
        return {candidateId: text(candidate.id), contentHash: /^[a-f0-9]{64}$/.test(contentHash) ? contentHash : null,
          candidateSha256: sha256(candidate), topicPoolRank: Number(candidate.topicPoolMatch?.rank) || null};
      })
      .filter(pair => pair?.candidateId && /^[a-f0-9]{64}$/.test(String(pair.candidateSha256 || "")))
      .sort((a, b) => (Number(a.topicPoolRank) || 99) - (Number(b.topicPoolRank) || 99) || a.candidateId.localeCompare(b.candidateId));
    if (!pendingReviewPairs.length) continue;
    const queueRungName = outcome.role === "narrative-broll" ? "narrative-broll" : "bounded-widening";
    const priorEvidence = {selectionState: outcome.identity.selectionState, selectedCandidateId: outcome.identity.selectedCandidateId,
      selectedCandidateSha256: outcome.identity.selectedCandidateSha256, rungEvidence: outcome.identity.rungEvidence};
    outcome.status = TREATMENT_LADDER_STATUS.QUEUED_FOR_REVIEW;
    outcome.visualClass = TREATMENT_LADDER_VISUAL_CLASS.QUEUED_FOR_REVIEW;
    delete outcome.selectedRung;
    outcome.reason = "current S15 ledger contains exact deferred candidate pairs; resume those reviews before accepting another rung";
    outcome.queueType = "ledger-deferred";
    outcome.pendingReviewPairs = pendingReviewPairs;
    outcome.rungs = outcome.rungs.map(rung => rung.name === queueRungName
      ? {...rung, status: TREATMENT_LADDER_STATUS.QUEUED_FOR_REVIEW, pendingReviewPairs}
      : rung.status === "selected" || (rungs.indexOf(rung.name) > rungs.indexOf(queueRungName) && rung.status !== "not-needed")
        ? {...rung, status: "blocked-by-pending-review"}
        : rung);
    outcome.identity = {...outcome.identity, selectionState: "REVIEW_QUEUED", rungEvidence: {
      kind: "s15-review-queue", selectedRung: null, candidateRowId: outcome.identity.candidateRowId,
      candidateRowSha256: outcome.identity.candidateRowSha256, queueType: "ledger-deferred", pendingReviewPairs, priorEvidence,
    }};
  }
  for (const outcome of outcomes) {
    if (outcome.status !== TREATMENT_LADDER_STATUS.HELD_AT_ROLE_FLOOR) continue;
    const record = candidateRows.get(outcome.allocationId)?.find(row => row.name === outcome.name)?.record;
    const illustrative = illustrativeResidualEligibility({
      visualRole: outcome.role,
      evidenceBearing: record?.evidenceBearing,
      actionRequirement: record?.actionRequirement,
    }).eligible;
    if (outcome.role === "narrative-broll" && illustrative) {
      outcome.status = TREATMENT_LADDER_STATUS.QUEUED_FOR_TERMINAL_REVIEW;
      outcome.visualClass = TREATMENT_LADDER_VISUAL_CLASS.QUEUED_FOR_TERMINAL_REVIEW;
      outcome.reason = "narrative residual awaits supervisor proof before the generated-illustration rung";
      outcome.rungs = outcome.rungs.map(rung => rung.name === "generated-illustrative-last"
        ? {...rung, status: "awaiting-terminal-proof"}
        : rung);
    } else {
      outcome.status = TREATMENT_LADDER_STATUS.BLOCKED_BY_ROLE_FLOOR;
      outcome.visualClass = TREATMENT_LADDER_VISUAL_CLASS.BLOCKED;
      outcome.reason = outcome.role === "evidence"
        ? "strict source evidence is still required; synthetic substitution is forbidden"
        : "no truthful source or registered treatment cleared its role floor";
    }
  }
  return {outcomes, errors, allocations: planRows.size};
}

export function stableTreatmentLadderIdentity(value) {
  return stable(value);
}
