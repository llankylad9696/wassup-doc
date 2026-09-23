import { EvidenceError } from "../evidence_context.mjs";

const SHORTLIST = "assets/history/_review/shortlist.json";
const CANDIDATES = "assets/history/_review/candidates.json";

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S13`]);
  if (value.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  return value;
}

export function mapInput(ctx) {
  const shortlist = ctx.readJson(SHORTLIST);
  if (shortlist.episode !== undefined) ctx.requireEpisode(shortlist.episode, SHORTLIST);
  if (typeof shortlist.batchHash !== "string" || !/^[a-f0-9]{64}$/i.test(shortlist.batchHash)) throw new EvidenceError("evidence_malformed", [`${SHORTLIST} batchHash must be a SHA-256 hash`]);
  if (!shortlist.items || typeof shortlist.items !== "object" || Array.isArray(shortlist.items)) throw new EvidenceError("evidence_malformed", [`${SHORTLIST} items must be an object`]);
  const sheet = ctx.readJson(CANDIDATES);
  ctx.requireEpisode(sheet.episode, CANDIDATES);
  if (!sheet.items || typeof sheet.items !== "object" || Array.isArray(sheet.items)) throw new EvidenceError("evidence_malformed", [`${CANDIDATES} items must be an object`]);

  const candidates = prior(ctx, "S12");
  const candidateRows = candidates.batch?.candidates ?? candidates.candidates;
  if (!Array.isArray(candidateRows)) throw new EvidenceError("prior_stage_malformed", [`ctx.prior.S12 has no candidate rows for shortlist binding`]);
  const byId = new Map(candidateRows.map((candidate) => [candidate.candidateId, candidate]));
  const assignmentHints = [];
  for (const [itemName, choices] of Object.entries(shortlist.items)) {
    if (!Array.isArray(choices) || choices.length === 0) throw new EvidenceError("evidence_malformed", [`${SHORTLIST} items.${itemName} must be a non-empty candidate-id array`]);
    const first = choices[0];
    const candidateId = typeof first === "string" ? first : first?.candidateId ?? first?.id;
    if (typeof candidateId !== "string" || !candidateId.trim()) throw new EvidenceError("evidence_malformed", [`${SHORTLIST} items.${itemName}[0] has no candidate id`]);
    const sourceItem = sheet.items[itemName];
    if (!sourceItem || typeof sourceItem !== "object" || typeof sourceItem.allocationId !== "string" || !sourceItem.allocationId.trim()) throw new EvidenceError("evidence_inconsistent", [`${SHORTLIST} item ${itemName} has no matching producer allocationId in ${CANDIDATES}`]);
    const candidate = byId.get(candidateId);
    if (!candidate) throw new EvidenceError("evidence_inconsistent", [`${SHORTLIST} items.${itemName} references unknown candidate ${candidateId}`]);
    if (!Array.isArray(candidate.allocationIds) || !candidate.allocationIds.includes(sourceItem.allocationId)) throw new EvidenceError("evidence_inconsistent", [`${SHORTLIST} candidate ${candidateId} is not bound to allocation ${sourceItem.allocationId}`]);
    assignmentHints.push({ allocationId: sourceItem.allocationId, candidateId });
  }
  return { plan: prior(ctx, "S09"), candidates, assignmentHints };
}
