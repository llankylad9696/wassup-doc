import { EvidenceError, secToMs } from "../evidence_context.mjs";

const PLAN = "build/music_plan.json";
const MANIFEST = "assets/audio/music/music_manifest.json";
const ATTESTATION = "assets/audio/music/_review/review_attestation.json";
const SHA256 = /^[a-f0-9]{64}$/i;

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S19`]);
  if (value.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  return value;
}

function sourceFor(mode, file) {
  if (mode === "owned-library") return "owned";
  if (mode === "suno-generated") return "generated";
  if (mode === "silence") return "silence";
  throw new EvidenceError("evidence_contract_mismatch", [`${MANIFEST} cue mode ${mode ?? "missing"} is not representable by S19`]);
}

export function mapInput(ctx) {
  const census = prior(ctx, "S18");
  const plan = ctx.readJson(PLAN);
  const manifest = ctx.readJson(MANIFEST);
  const attestation = ctx.readJson(ATTESTATION);
  for (const [value, file] of [[plan, PLAN], [manifest, MANIFEST]]) ctx.requireEpisode(value.episode, file);
  if (census.episodeIdentity !== ctx.episode) throw new EvidenceError("prior_stage_mismatch", [`ctx.prior.S18 episodeIdentity is ${census.episodeIdentity ?? "missing"}, expected ${ctx.episode}`]);
  if (!Array.isArray(plan.cues)) throw new EvidenceError("evidence_malformed", [`${PLAN} cues must be an array`]);
  if (!Array.isArray(manifest.cues)) throw new EvidenceError("evidence_malformed", [`${MANIFEST} cues must be an array`]);
  if (attestation.schemaVersion !== 1 || typeof attestation.reviewerRunId !== "string" || !attestation.reviewerRunId.trim()) throw new EvidenceError("evidence_malformed", [`${ATTESTATION} must contain schemaVersion 1 and reviewerRunId`]);
  if (!Array.isArray(attestation.reviewedCueIds)) throw new EvidenceError("evidence_malformed", [`${ATTESTATION} reviewedCueIds must be an array`]);
  const planById = new Map(plan.cues.map((cue) => [cue.id, cue]));
  const reviewed = new Set(attestation.reviewedCueIds ?? []);
  const producerId = attestation.candidateProducerRunId ?? attestation.candidateProducerRunIds?.[0];
  const errors = [];
  const cues = manifest.cues.map((row, index) => {
    const label = `${MANIFEST} cues[${index}]`;
    if (typeof row.id !== "string" || !row.id.trim()) errors.push(`${label}.id is required`);
    const source = sourceFor(row.mode);
    const planCue = planById.get(row.id);
    if (!planCue) errors.push(`${label}.id ${row.id ?? "missing"} is absent from ${PLAN}`);
    if (!Number.isFinite(Number(row.startSec)) || !Number.isFinite(Number(row.endSec)) || Number(row.endSec) <= Number(row.startSec)) errors.push(`${label} must have finite startSec/endSec`);
    if (planCue && (Math.abs(Number(planCue.startSec) - Number(row.startSec)) > 0.001 || Math.abs(Number(planCue.endSec) - Number(row.endSec)) > 0.001)) errors.push(`${label} timing differs from ${PLAN}`);
    const cue = { cueId: row.id, startMs: secToMs(row.startSec), endMs: secToMs(row.endSec), source };
    if (source !== "silence") {
      if (!SHA256.test(String(row.fileSha256 ?? ""))) errors.push(`${label}.fileSha256 must be a SHA-256 hash`);
      cue.mediaSha256 = row.fileSha256;
      if (row.rights && typeof row.rights === "object" && !Array.isArray(row.rights)) cue.rights = row.rights;
      else if (typeof row.rightsEvidence === "string" && row.rightsEvidence.trim()) cue.rights = { basis: row.mode, evidence: row.rightsEvidence };
      else errors.push(`${label}.rights is required by S19 but producer evidence has no rights record`);
      cue.provenance = row.provenance && typeof row.provenance === "object" ? row.provenance : { mode: row.mode, file: row.file ?? null, provider: row.provider ?? null, taskId: row.taskId ?? null, sourceCandidate: row.sourceCandidate ?? null, prompt: row.prompt ?? null };
    }
    if (row.mix?.volumeDb !== undefined) cue.volumeDb = row.mix.volumeDb;
    if (!reviewed.has(row.id)) errors.push(`${label} is not listed in ${ATTESTATION} reviewedCueIds[]`);
    return cue;
  });
  if (errors.length) throw new EvidenceError("evidence_contract_mismatch", errors);
  if (cues.length > 0 && (typeof producerId !== "string" || !producerId.trim())) throw new EvidenceError("evidence_malformed", [`${ATTESTATION} candidateProducerRunId is required for non-empty music cues`]);
  const durationSec = manifest.durationSec ?? plan.durationSec ?? (Number.isFinite(census.census?.durationMs) ? census.census.durationMs / 1000 : undefined);
  return { census, ...(Number.isFinite(durationSec) ? { durationMs: secToMs(durationSec) } : {}), cues, producerId, reviewerId: attestation.reviewerRunId, reviews: cues.map((cue) => ({ cueId: cue.cueId, decision: "final" })) };
}
