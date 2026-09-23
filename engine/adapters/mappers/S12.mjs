import { EvidenceError, secToMs } from "../evidence_context.mjs";

const CANDIDATES = "assets/history/_review/candidates.json";

function prior(ctx, stageId, statuses = ["succeeded"]) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S12`]);
  if (!statuses.includes(value.status)) throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  return value;
}

function hash(value, field) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/i.test(value)) throw new EvidenceError("contract_producer_mismatch", [`${field} must provide a SHA-256 candidate hash`]);
  return value;
}

export function mapInput(ctx) {
  const preflight = prior(ctx, "S08", ["succeeded", "deferred"]);
  const plan = prior(ctx, "S09");
  const review = prior(ctx, "S11");
  if (preflight.status === "deferred") return { plan, review, preflight };

  const sheet = ctx.readJson(CANDIDATES);
  ctx.requireEpisode(sheet.episode, CANDIDATES);
  if (!sheet.items || typeof sheet.items !== "object" || Array.isArray(sheet.items)) throw new EvidenceError("evidence_malformed", [`${CANDIDATES} items must be an object`]);
  if (typeof sheet.batchHash !== "string" || !/^[a-f0-9]{64}$/i.test(sheet.batchHash)) throw new EvidenceError("evidence_malformed", [`${CANDIDATES} batchHash must be a SHA-256 hash`]);

  const byId = new Map();
  for (const [itemName, item] of Object.entries(sheet.items)) {
    if (!item || typeof item !== "object") throw new EvidenceError("evidence_malformed", [`${CANDIDATES} items.${itemName} must be an object`]);
    if (typeof item.allocationId !== "string" || !item.allocationId.trim()) throw new EvidenceError("contract_producer_mismatch", [`${CANDIDATES} items.${itemName}.allocationId is required`]);
    if (!Array.isArray(item.candidates)) throw new EvidenceError("evidence_malformed", [`${CANDIDATES} items.${itemName}.candidates must be an array`]);
    for (const [index, candidate] of item.candidates.entries()) {
      if (!candidate || typeof candidate !== "object") throw new EvidenceError("evidence_malformed", [`${CANDIDATES} items.${itemName}.candidates[${index}] must be an object`]);
      if (typeof candidate.id !== "string" || !candidate.id.trim()) throw new EvidenceError("contract_producer_mismatch", [`${CANDIDATES} items.${itemName}.candidates[${index}].id is required`]);
      const sha256 = candidate.sha256 ?? candidate.mediaSha256 ?? candidate.reviewEvidence?.mediaSha256;
      if (!sha256) throw new EvidenceError("contract_producer_mismatch", [`${CANDIDATES} items.${itemName}.candidates[${index}] has no sha256/mediaSha256/reviewEvidence.mediaSha256; S12 input requires a hash`]);
      const rights = {
        license: candidate.license ?? null,
        rightsStatus: candidate.rightsStatus ?? null,
        rawRights: candidate.rawRights ?? null,
        attribution: candidate.attribution ?? null
      };
      if (!rights.license && !rights.rightsStatus && !rights.rawRights) throw new EvidenceError("contract_producer_mismatch", [`${CANDIDATES} items.${itemName}.candidates[${index}] has no rights metadata`]);
      const normalized = {
        candidateId: candidate.id,
        sha256: hash(sha256, `${CANDIDATES} items.${itemName}.candidates[${index}]`),
        allocationIds: [item.allocationId],
        mediaType: candidate.mediaType ?? null,
        durationMs: typeof candidate.durationMs === "number" ? candidate.durationMs : typeof candidate.duration === "number" ? secToMs(candidate.duration) : null,
        rights,
        provenance: {
          provider: candidate.provider ?? null,
          providerId: candidate.providerId ?? null,
          recordUrl: candidate.recordUrl ?? null,
          source: candidate.downloadLocation ?? null
        }
      };
      const existing = byId.get(normalized.candidateId);
      if (!existing) byId.set(normalized.candidateId, normalized);
      else {
        if (existing.sha256.toLowerCase() !== normalized.sha256.toLowerCase() || existing.mediaType !== normalized.mediaType) throw new EvidenceError("evidence_inconsistent", [`${CANDIDATES} candidate ${normalized.candidateId} has conflicting identity fields`]);
        existing.allocationIds = [...new Set([...existing.allocationIds, item.allocationId])].sort();
      }
    }
  }

  return {
    plan,
    review,
    preflight,
    candidates: [...byId.values()].sort((a, b) => a.candidateId.localeCompare(b.candidateId))
  };
}
