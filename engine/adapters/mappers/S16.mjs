import { EvidenceError } from "../evidence_context.mjs";

const MANIFEST = "assets/history/history_manifest.json";

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S16`]);
  if (value.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  return value;
}

export function mapInput(ctx) {
  const manifest = ctx.readJson(MANIFEST);
  if (!manifest || typeof manifest !== "object" || !Array.isArray(manifest.assets)) throw new EvidenceError("evidence_malformed", [`${MANIFEST} assets must be an array`]);
  for (const [index, asset] of manifest.assets.entries()) {
    if (!asset || typeof asset !== "object") throw new EvidenceError("evidence_malformed", [`${MANIFEST} assets[${index}] must be an object`]);
    if (typeof asset.candidateId !== "string" || !asset.candidateId.trim()) throw new EvidenceError("contract_producer_mismatch", [`${MANIFEST} assets[${index}].candidateId is required for S16 identity binding`]);
    if (typeof asset.fileSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(asset.fileSha256)) throw new EvidenceError("contract_producer_mismatch", [`${MANIFEST} assets[${index}].fileSha256 must be a SHA-256 hash`]);
  }

  const review = prior(ctx, "S15");
  const input = { review, plan: prior(ctx, "S09") };
  if (ctx.prior?.S12?.status === "succeeded") input.candidates = ctx.prior.S12;
  return input;
}
