import { createHash } from "node:crypto";
import path from "node:path";

import { EvidenceError } from "../evidence_context.mjs";

const COMPLETE = "build/delivery_complete.json";
const VERIFICATION = "build/delivery_verification.json";
const SHA256 = /^[a-f0-9]{64}$/i;

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") {
    throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S29`]);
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

function validateBinding(ctx, binding, expectedPath, label) {
  if (!binding || binding.path !== expectedPath || !SHA256.test(binding.sha256 ?? "") || path.isAbsolute(binding.path) || binding.path.includes("..")) {
    throw new EvidenceError("evidence_malformed", [`${label} is not a safe ${expectedPath} binding`]);
  }
  const bound = readJsonText(ctx, binding.path);
  if (createHash("sha256").update(bound.text).digest("hex") !== binding.sha256) {
    throw new EvidenceError("evidence_inconsistent", [`${label} changed after it was bound`]);
  }
  return bound.value;
}

export function mapInput(ctx) {
  const verification = prior(ctx, "S28");
  const complete = ctx.readJson(COMPLETE);
  ctx.requireEpisode(complete.episode, COMPLETE);
  const expectedAssemblyId = ctx.prior?.S25?.runSummary?.assemblyId;
  if (complete.status !== "production-delivery-complete" || typeof complete.assemblyRunId !== "string" || (expectedAssemblyId && complete.assemblyRunId !== expectedAssemblyId)) {
    throw new EvidenceError("evidence_inconsistent", [`${COMPLETE} is not the current S28 delivery completion`]);
  }
  const deliveryVerification = validateBinding(ctx, complete.deliveryVerification, VERIFICATION, `${COMPLETE} deliveryVerification`);
  if (deliveryVerification.episode !== ctx.episode || deliveryVerification.status !== "delivery-verified" || typeof deliveryVerification.assemblyRunId !== "string" || (expectedAssemblyId && deliveryVerification.assemblyRunId !== expectedAssemblyId)) {
    throw new EvidenceError("evidence_inconsistent", [`${VERIFICATION} is not a current delivery verification`]);
  }
  return { verification, completionEvidence: complete };
}
