import { EvidenceError } from "../evidence_context.mjs";

const STRIPS = "assets/history/_review/strips";
const CANDIDATES = "assets/history/_review/candidates.json";

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S14`]);
  if (value.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  return value;
}

export function mapInput(ctx) {
  if (!ctx.exists(STRIPS)) throw new EvidenceError("evidence_missing", [`${STRIPS} does not exist`]);
  const shortlist = prior(ctx, "S13");
  const sheet = ctx.readJson(CANDIDATES);
  ctx.requireEpisode(sheet.episode, CANDIDATES);
  if (!sheet.items || typeof sheet.items !== "object" || Array.isArray(sheet.items)) throw new EvidenceError("evidence_malformed", [`${CANDIDATES} items must be an object`]);
  const byId = new Map();
  for (const item of Object.values(sheet.items)) for (const candidate of item?.candidates ?? []) if (candidate?.id) byId.set(candidate.id, candidate);

  const assignments = shortlist.assignments ?? shortlist.shortlist?.assignments ?? [];
  const artifacts = assignments.map((assignment) => {
    const candidate = byId.get(assignment.candidateId);
    if (!candidate) throw new EvidenceError("evidence_inconsistent", [`${CANDIDATES} has no candidate ${assignment.candidateId} required by S13 assignment ${assignment.assignmentIdentity}`]);
    const evidence = candidate.reviewEvidence;
    if (!evidence || typeof evidence !== "object" || !/^[a-f0-9]{64}$/i.test(evidence.artifactSha256 ?? "")) throw new EvidenceError("contract_producer_mismatch", [`${CANDIDATES} candidate ${assignment.candidateId} has no current reviewEvidence.artifactSha256 for S14`]);
    const artifactPath = candidate.localStrip ?? candidate.localTurntableContactSheet ?? candidate.localPreview ?? candidate.localWaveform;
    if (typeof artifactPath !== "string" || !artifactPath.trim()) throw new EvidenceError("contract_producer_mismatch", [`${CANDIDATES} candidate ${assignment.candidateId} has no materialized review artifact path`]);
    if (!ctx.exists(artifactPath)) throw new EvidenceError("evidence_missing", [`${artifactPath} for candidate ${assignment.candidateId} does not exist`]);
    return { assignmentIdentity: assignment.assignmentIdentity, artifactSha256: evidence.artifactSha256, kind: candidate.localStrip ? "strip" : candidate.localTurntableContactSheet ? "turntable-contact-sheet" : candidate.localWaveform ? "waveform" : "preview", readable: true };
  });
  return { shortlist, artifacts };
}
