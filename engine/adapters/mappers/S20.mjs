import { EvidenceError, secToMs } from "../evidence_context.mjs";

const PLAN = "build/sfx_generation_plan.json";
const MANIFEST = "assets/audio/sfx/generated_sfx_manifest.json";
const ATTESTATION = "assets/audio/sfx/generated_sfx_review_attestation.json";
const SHA256 = /^[a-f0-9]{64}$/i;

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S20`]);
  if (value.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  return value;
}

export function mapInput(ctx) {
  const census = prior(ctx, "S18");
  const music = prior(ctx, "S19");
  const plan = ctx.readJson(PLAN);
  const manifest = ctx.readJson(MANIFEST);
  const attestation = ctx.readJson(ATTESTATION);
  ctx.requireEpisode(plan.episode, PLAN);
  ctx.requireEpisode(manifest.episode, MANIFEST);
  if (!Array.isArray(plan.cues)) throw new EvidenceError("evidence_malformed", [`${PLAN} cues must be an array`]);
  if (!Array.isArray(manifest.cues)) throw new EvidenceError("evidence_malformed", [`${MANIFEST} cues must be an array`]);
  if (manifest.schemaVersion !== 2 || manifest.status !== "complete") throw new EvidenceError("producer_blocked", [`${MANIFEST} must be a complete schema-v2 manifest`]);
  if (attestation.schemaVersion !== 1 || typeof attestation.reviewerRunId !== "string" || !attestation.reviewerRunId.trim()) throw new EvidenceError("evidence_malformed", [`${ATTESTATION} must contain schemaVersion 1 and reviewerRunId`]);
  if (!Array.isArray(attestation.reviewedCueNames)) throw new EvidenceError("evidence_malformed", [`${ATTESTATION} reviewedCueNames must be an array`]);
  const planByName = new Map(plan.cues.map((cue) => [cue.name, cue]));
  const reviewed = new Set(attestation.reviewedCueNames ?? []);
  const errors = [];
  const cues = manifest.cues.map((row, index) => {
    const label = `${MANIFEST} cues[${index}]`;
    if (typeof row.name !== "string" || !row.name.trim()) errors.push(`${label}.name is required`);
    const planned = planByName.get(row.name);
    if (!planned) errors.push(`${label}.name ${row.name ?? "missing"} is absent from ${PLAN}`);
    if (row.kind !== undefined && (typeof row.kind !== "string" || !row.kind.trim())) errors.push(`${label}.kind is malformed`);
    if (row.kind === undefined && (typeof planned?.kind !== "string" || !planned.kind.trim())) errors.push(`${label}.kind is required by S20 but producer plan/manifest has no cue kind`);
    if (!SHA256.test(String(row.fileSha256 ?? ""))) errors.push(`${label}.fileSha256 must be a SHA-256 hash`);
    if (!Number.isFinite(Number(row.startSec)) || !Number.isFinite(Number(row.durationSeconds)) || Number(row.durationSeconds) <= 0) errors.push(`${label} requires finite startSec and durationSeconds`);
    if (!reviewed.has(row.name)) errors.push(`${label} is not listed in ${ATTESTATION} reviewedCueNames[]`);
    const cue = { cueId: row.name, kind: row.kind ?? planned?.kind, startMs: secToMs(row.startSec), endMs: secToMs(Number(row.startSec) + Number(row.durationSeconds)), source: "generated", mediaSha256: row.fileSha256 };
    if (row.kind === undefined) cue.kindDerivedFrom = `${PLAN}.cues[].kind`;
    if (!row.rights || typeof row.rights !== "object" || Array.isArray(row.rights)) errors.push(`${label}.rights is required by S20 but producer evidence has no rights record`);
    else {
      cue.rights = row.rights;
      for (const field of ["provider", "model", "generatedAt", "requestId"]) if (cue.rights[field] === null || cue.rights[field] === undefined || String(cue.rights[field]).trim() === "") errors.push(`${label}.rights.${field} is required from the generated SFX record`);
    }
    if (row.provenance !== undefined && (!row.provenance || typeof row.provenance !== "object" || Array.isArray(row.provenance))) errors.push(`${label}.provenance is malformed`);
    else if (row.provenance && typeof row.provenance === "object" && !Array.isArray(row.provenance)) cue.provenance = row.provenance;
    else { cue.provenance = { provider: row.provider ?? null, taskId: row.taskId ?? null, prompt: row.prompt ?? null, intendedBeat: row.intendedBeat ?? null, derivedFrom: `${MANIFEST}.legacy-fields` }; cue.provenanceDerivedFrom = `${MANIFEST}.legacy-fields`; }
    if (row.volumeDb !== undefined) cue.volumeDb = Number(row.volumeDb);
    return cue;
  });
  if (errors.length) throw new EvidenceError("contract_producer_mismatch", errors);
  const producerId = manifest.producerRunId;
  const durationSec = plan.durationSec ?? (Number.isFinite(census.census?.durationMs) ? census.census.durationMs / 1000 : undefined);
  return { census, music, ...(Number.isFinite(durationSec) ? { durationMs: secToMs(durationSec) } : {}), cues, producerId, reviewerId: attestation.reviewerRunId, reviews: cues.map((cue) => ({ cueId: cue.cueId, decision: "final" })) };
}
