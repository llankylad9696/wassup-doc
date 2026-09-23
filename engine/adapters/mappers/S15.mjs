import { EvidenceError } from "../evidence_context.mjs";

const CANDIDATES = "assets/history/_review/candidates.json";
const SELECTIONS = "assets/history/_review/selections.json";
const ATTESTATION = "assets/history/_review/review_attestation.json";

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S15`]);
  if (value.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  return value;
}

function hash(value, field) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/i.test(value)) throw new EvidenceError("evidence_malformed", [`${field} must be a SHA-256 hash`]);
  return value;
}

export function mapInput(ctx) {
  const sheet = ctx.readJson(CANDIDATES);
  ctx.requireEpisode(sheet.episode, CANDIDATES);
  const selections = ctx.readJson(SELECTIONS);
  const attestation = ctx.readJson(ATTESTATION);
  if (typeof sheet.batchHash !== "string" || !/^[a-f0-9]{64}$/i.test(sheet.batchHash)) throw new EvidenceError("evidence_malformed", [`${CANDIDATES} batchHash must be a SHA-256 hash`]);
  if (selections.batchHash !== sheet.batchHash || attestation.batchHash !== sheet.batchHash) throw new EvidenceError("evidence_inconsistent", [`${SELECTIONS} and ${ATTESTATION} must bind ${CANDIDATES}.batchHash`]);
  if (!selections.items || typeof selections.items !== "object" || Array.isArray(selections.items)) throw new EvidenceError("evidence_malformed", [`${SELECTIONS} items must be an object`]);
  if (!attestation || typeof attestation !== "object") throw new EvidenceError("evidence_malformed", [`${ATTESTATION} must be an object`]);

  const producerId = attestation.candidateProducerRunId;
  const reviewerId = attestation.reviewerRunId;
  if (typeof producerId !== "string" || !producerId.trim() || typeof reviewerId !== "string" || !reviewerId.trim()) throw new EvidenceError("contract_producer_mismatch", [`${ATTESTATION} candidateProducerRunId and reviewerRunId are required for independent review identity`]);
  if (producerId === reviewerId) throw new EvidenceError("evidence_inconsistent", [`${ATTESTATION} candidateProducerRunId and reviewerRunId must differ`]);

  const allocationByName = new Map();
  const candidateById = new Map();
  for (const [name, item] of Object.entries(sheet.items ?? {})) {
    if (!item || typeof item !== "object" || typeof item.allocationId !== "string") throw new EvidenceError("evidence_malformed", [`${CANDIDATES} items.${name} allocationId is required`]);
    allocationByName.set(name, item.allocationId);
    for (const candidate of item.candidates ?? []) if (candidate?.id) candidateById.set(candidate.id, candidate);
  }
  const assignments = prior(ctx, "S13").assignments ?? prior(ctx, "S13").shortlist?.assignments ?? [];
  const byAllocation = new Map(assignments.map((assignment) => [assignment.allocationId, assignment]));
  const rows = [];
  const state = selections.assignmentState?.status;
  const source = state === "COMPLETE" ? selections.items : selections.assignmentState?.provisionalSelections ?? selections.items;
  for (const [name, record] of Object.entries(source ?? {})) {
    if (!record || typeof record !== "object" || typeof record.pick !== "string" || !record.pick.trim()) throw new EvidenceError("evidence_malformed", [`${SELECTIONS} selection ${name} must contain pick`]);
    const allocationId = allocationByName.get(name);
    const assignment = byAllocation.get(allocationId);
    if (!assignment) throw new EvidenceError("evidence_inconsistent", [`${SELECTIONS} selection ${name} has no matching S13 assignment`]);
    const candidate = candidateById.get(record.pick);
    const candidateSha256 = hash(candidate?.reviewEvidence?.mediaSha256 ?? candidate?.mediaSha256 ?? candidate?.sha256, `${CANDIDATES} candidate ${record.pick} media hash`);
    const decision = state === "COMPLETE" && record.selectionState !== "PROVISIONALLY_SELECTED" ? "final" : "provisional";
    rows.push({ assignmentIdentity: assignment.assignmentIdentity, decision, ...(candidateSha256 ? { candidateSha256 } : {}) });
  }
  if (rows.length === 0) throw new EvidenceError("contract_producer_mismatch", [`${SELECTIONS} contains no final or provisional selection rows to map into S15 decisions`]);

  return {
    artifacts: prior(ctx, "S14"),
    shortlist: prior(ctx, "S13"),
    plan: prior(ctx, "S09"),
    producerId,
    reviewerId,
    decisions: rows
  };
}
