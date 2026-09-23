import { EvidenceError } from "../evidence_context.mjs";

const PASS = "build/media_preflight_pass.json";

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S08`]);
  if (value.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  return value;
}

export function mapInput(ctx) {
  const briefStage = prior(ctx, "S07");
  const pass = ctx.readJson(PASS);
  ctx.requireEpisode(pass.episode, PASS);
  if (!Array.isArray(pass.providers)) {
    if (pass.zeroEgress === true) return { brief: briefStage.brief, policy: briefStage.brief?.policy, providers: {}, zeroEgress: true };
    throw new EvidenceError("evidence_malformed", [`${PASS} providers must be an array`]);
  }
  const providers = {};
  for (const [index, row] of pass.providers.entries()) {
    if (!row || typeof row !== "object" || typeof row.id !== "string" || !row.id.trim() || typeof row.status !== "string") {
      throw new EvidenceError("evidence_malformed", [`${PASS} providers[${index}] requires id and status`]);
    }
    if (providers[row.id]) throw new EvidenceError("evidence_inconsistent", [`${PASS} contains duplicate provider ${row.id}`]);
    const status = row.coveredByCurrentBatch === true ? "pass" : row.status;
    if (!["pass", "fail", "defer", "deferred", "unavailable", "cooldown", "quota"].includes(status.toLowerCase())) {
      throw new EvidenceError("evidence_malformed", [`${PASS} provider ${row.id} has unknown status ${row.status}`]);
    }
    providers[row.id] = {
      status,
      detail: row.error ?? row.validatedShape ?? row.status,
      zeroEgress: row.zeroEgress === true,
      ...(Number.isInteger(row.ttlMs) ? { ttlMs: row.ttlMs } : {})
    };
  }
  if (Object.keys(providers).length === 0 && pass.zeroEgress !== true) {
    throw new EvidenceError("evidence_malformed", [`${PASS} has no provider observations and no zero-egress attestation`]);
  }
  let ttlMs;
  if (typeof pass.at === "string" && typeof pass.expiresAt === "string") {
    const at = Date.parse(pass.at);
    const expires = Date.parse(pass.expiresAt);
    if (!Number.isFinite(at) || !Number.isFinite(expires) || expires <= at) throw new EvidenceError("evidence_malformed", [`${PASS} at/expiresAt must define a positive TTL`]);
    if (expires <= Date.now()) throw new EvidenceError("evidence_stale", [`${PASS} expired at ${pass.expiresAt}`]);
    ttlMs = expires - at;
  }
  return { brief: briefStage.brief, policy: briefStage.brief?.policy, providers, ...(ttlMs ? { ttlMs } : {}) };
}
