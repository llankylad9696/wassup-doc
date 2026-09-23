import { createHash } from "node:crypto";

import { EvidenceError } from "../evidence_context.mjs";

const SUMMARY = "build/RUN_SUMMARY.md";
const IDENTITY = "build/run_summary_identity.json";
const SHA256 = /^[a-f0-9]{64}$/i;

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") {
    throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S25`]);
  }
  if (value.status !== "succeeded") {
    throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  }
  return value;
}

function classifySummary(text) {
  if (/producer=SEMANTIC_REVIEW|##\s+Semantic review required/i.test(text)) return "semantic-review-required";
  if (/STOPPED EARLY|##\s+\w[^\n]*FAIL/i.test(text)) return "failed-producer";
  const required = ["SLICE", "AUDIT", "RENDER", "VISUALQA", "CONCAT", "YTMETA"];
  if (required.every((stage) => new RegExp(`##\\s+${stage}[^\\n]*PASS`, "i").test(text))) return "fresh-final-pass";
  throw new EvidenceError("evidence_inconsistent", [`${SUMMARY} has no permitted S25 classification`]);
}

function resultStatus(classification) {
  if (classification === "failed-producer") return "failed";
  // A semantic-review yield is a successful guarded assembly whose next route is
  // S27; it is not a failed/deferred assembly and must not trigger repair routing.
  return "succeeded";
}

export function mapInput(ctx) {
  const audit = prior(ctx, "S24");
  const summaryText = ctx.readText(SUMMARY);
  const identity = ctx.readJson(IDENTITY);
  ctx.requireEpisode(identity.episode, IDENTITY);
  if (identity.stage !== "S25" || identity.stageRunnerName !== "outer-supervisor-guarded-assembly") {
    throw new EvidenceError("evidence_inconsistent", [`${IDENTITY} is not an S25 outer-supervisor identity`]);
  }
  if (typeof identity.assemblyRunId !== "string" || !identity.assemblyRunId.trim()) {
    throw new EvidenceError("evidence_malformed", [`${IDENTITY} assemblyRunId is required`]);
  }
  const summaryHash = createHash("sha256").update(summaryText).digest("hex");
  if (identity.runSummary?.path !== SUMMARY || identity.runSummary?.sha256 !== summaryHash || !SHA256.test(summaryHash)) {
    throw new EvidenceError("evidence_inconsistent", [`${IDENTITY} does not bind the current ${SUMMARY}`]);
  }
  const classification = classifySummary(summaryText);
  if (identity.classification !== classification) {
    throw new EvidenceError("evidence_inconsistent", [`${IDENTITY} classification ${identity.classification ?? "missing"} differs from ${SUMMARY}`]);
  }

  // run_episode removes its ephemeral handoff grant after the wrapper exits;
  // assemblyRunId is the durable capability identity retained in the S25 record.
  return {
    audit,
    assemblyRunId: identity.assemblyRunId,
    capability: {
      id: identity.assemblyRunId,
      kind: "assembly",
      oneUse: true,
      consumed: false,
      scope: {
        runIdentity: ctx.identity.runIdentity,
        projectIdentity: ctx.identity.projectIdentity,
        episodeIdentity: ctx.episode
      }
    },
    assembly: {
      assemblyId: identity.assemblyRunId,
      status: resultStatus(classification),
      reason: classification === "fresh-final-pass" ? null : classification
    }
  };
}
