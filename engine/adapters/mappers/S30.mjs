import { createHash } from "node:crypto";
import path from "node:path";

import { EvidenceError } from "../evidence_context.mjs";

const CLOSE = "build/project_close.json";
const DELIVERY_COMPLETE = "build/delivery_complete.json";
const SHA256 = /^[a-f0-9]{64}$/i;

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") {
    throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S30`]);
  }
  if (value.status !== "succeeded") {
    throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  }
  return value;
}

function readJsonText(ctx, relative) {
  const text = ctx.readText(relative);
  try {
    return { text, value: JSON.parse(text) };
  } catch (error) {
    throw new EvidenceError("evidence_malformed", [`${relative}: ${error.message}`]);
  }
}

function validateBinding(ctx, binding, label, { json = false } = {}) {
  if (!binding || typeof binding.path !== "string" || path.isAbsolute(binding.path) || binding.path.includes("..") || !SHA256.test(binding.sha256 ?? "")) {
    throw new EvidenceError("evidence_malformed", [`${label} must contain a safe path and SHA-256 hash`]);
  }
  const relative = binding.path.replaceAll("\\", "/");
  if (!ctx.exists(relative)) throw new EvidenceError("evidence_missing", [`${label} target ${relative} does not exist`]);
  if (json) {
    const read = readJsonText(ctx, relative);
    if (createHash("sha256").update(read.text).digest("hex") !== binding.sha256) {
      throw new EvidenceError("evidence_inconsistent", [`${label} changed after it was bound`]);
    }
    return read.value;
  }
  return { path: relative, sha256: binding.sha256 };
}

export function mapInput(ctx) {
  const completion = prior(ctx, "S29");
  const close = ctx.readJson(CLOSE);
  ctx.requireEpisode(close.episode, CLOSE);
  if (close.status !== "complete" || typeof close.closedAt !== "string" || !close.closedAt.trim()) {
    throw new EvidenceError("evidence_inconsistent", [`${CLOSE} is not a completed project-close record`]);
  }

  if (close.deliveryComplete?.path !== DELIVERY_COMPLETE) {
    throw new EvidenceError("evidence_inconsistent", [`${CLOSE} deliveryComplete must bind ${DELIVERY_COMPLETE}`]);
  }
  const deliveryComplete = validateBinding(ctx, close.deliveryComplete, `${CLOSE} deliveryComplete`, { json: true });
  if (deliveryComplete.episode !== ctx.episode || deliveryComplete.status !== "production-delivery-complete") {
    throw new EvidenceError("evidence_inconsistent", [`${DELIVERY_COMPLETE} is not a current delivery completion`]);
  }
  const final = validateBinding(ctx, close.final, `${CLOSE} final`);
  const metadata = validateBinding(ctx, close.metadata, `${CLOSE} metadata`, { json: true });
  if (metadata.episode !== ctx.episode) {
    throw new EvidenceError("evidence_episode_mismatch", [`${CLOSE} metadata is bound to ${metadata.episode ?? "no episode"}`]);
  }

  return {
    completion,
    retainedEvidence: [
      { path: DELIVERY_COMPLETE, sha256: close.deliveryComplete.sha256 },
      final,
      { path: close.metadata.path.replaceAll("\\", "/"), sha256: close.metadata.sha256 }
    ]
  };
}
