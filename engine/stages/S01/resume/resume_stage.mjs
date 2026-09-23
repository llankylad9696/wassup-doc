import { createHash } from "node:crypto";

import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { validateExactHeadBinding } from "../../../guards/artifact_binding.mjs";
import { RESUME_CONTRACT_SCHEMA_VERSION, RESUME_DECISION, validateResumeInput } from "./resume_contract.mjs";

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function digest(value) {
  return createHash("sha256").update(stable(value)).digest("hex");
}

function stageNumber(id) {
  const match = /^S(\d+)$/.exec(id ?? "");
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

function resumableStage(states) {
  const candidates = Object.entries(states ?? {})
    .filter(([, state]) => ["pending", "ready", "running", "deferred", "blocked"].includes(state?.status))
    .map(([stageId, state]) => ({ stageId, status: state.status }))
    .sort((a, b) => stageNumber(a.stageId) - stageNumber(b.stageId) || a.stageId.localeCompare(b.stageId));
  return candidates[0] ?? null;
}

function hold(reason, input, errors = []) {
  return {
    schemaVersion: RESUME_CONTRACT_SCHEMA_VERSION,
    stageId: "S01",
    status: STAGE_STATUS.BLOCKED,
    decision: RESUME_DECISION.HOLD,
    runIdentity: input.runIdentity,
    exactHead: input.actualHead,
    errors,
    reason,
    outputHash: digest({ stageId: "S01", status: STAGE_STATUS.BLOCKED, reason, errors })
  };
}

/** Reconcile a fresh start or the smallest resumable checkpoint unit. */
export function reconcileResume(input = {}) {
  const shape = validateResumeInput(input);
  if (!shape.valid) return hold("invalid_input", input, shape.errors);

  const head = validateExactHeadBinding({ expectedHead: input.expectedHead, actualHead: input.actualHead });
  if (!head.valid) return hold("exact_head_mismatch", input, head.errors);
  if (input.episodeIdentity !== undefined && input.resumeState.episode !== input.episodeIdentity) {
    return hold("resume_state_episode_mismatch", input, [`resumeState.episode ${input.resumeState.episode} does not match episodeIdentity ${input.episodeIdentity}`]);
  }

  const owner = input.activeOwner;
  if (owner && typeof owner === "object" && owner.active === false) {
    return hold("active_owner_inactive", input, ["active owner is not active"]);
  }
  const checkpoint = input.checkpoint;
  if (checkpoint && checkpoint.runIdentity !== input.runIdentity) {
    return hold("checkpoint_run_mismatch", input, ["checkpoint.runIdentity does not match runIdentity"]);
  }

  const next = checkpoint ? resumableStage(checkpoint.states) : null;
  const decision = next ? RESUME_DECISION.RESUME : RESUME_DECISION.FRESH;
  const result = {
    schemaVersion: RESUME_CONTRACT_SCHEMA_VERSION,
    stageId: "S01",
    status: STAGE_STATUS.SUCCEEDED,
    decision,
    runIdentity: input.runIdentity,
    exactHead: input.actualHead.toLowerCase(),
    checkpointIdentity: checkpoint ? { runIdentity: checkpoint.runIdentity, sequence: checkpoint.sequence ?? 0 } : null,
    continuity: next ? { nextStageId: next.stageId, priorStatus: next.status } : { nextStageId: "S01", priorStatus: "none" },
    cursor: { stageId: input.resumeState.stageId, nextAction: input.resumeState.nextAction },
    outputBindings: ["reconciled stage cursor", "continuity decision"],
    errors: []
  };
  return { ...result, outputHash: digest(result) };
}

export const runResume = reconcileResume;
