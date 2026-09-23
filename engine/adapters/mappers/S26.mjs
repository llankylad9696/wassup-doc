import { createHash } from "node:crypto";

import { EvidenceError } from "../evidence_context.mjs";

const ROUTE = "build/run_summary_route.json";
const SUMMARY = "build/RUN_SUMMARY.md";
const IDENTITY = "build/run_summary_identity.json";
const SHA256 = /^[a-f0-9]{64}$/i;

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") {
    throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S26`]);
  }
  if (value.status !== "succeeded") {
    throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  }
  return value;
}

function bindingMatches(binding, pathName, text) {
  return binding?.path === pathName && binding.sha256 === createHash("sha256").update(text).digest("hex");
}

function parseJson(relative, text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new EvidenceError("evidence_malformed", [`${relative}: ${error.message}`]);
  }
}

export function mapInput(ctx) {
  const assembly = prior(ctx, "S25");
  const route = ctx.readJson(ROUTE);
  ctx.requireEpisode(route.episode, ROUTE);
  const summaryText = ctx.readText(SUMMARY);
  const identityText = ctx.readText(IDENTITY);
  const identity = parseJson(IDENTITY, identityText);
  ctx.requireEpisode(identity.episode, IDENTITY);
  if (!bindingMatches(route.runSummary, SUMMARY, summaryText) || !bindingMatches(route.runSummaryIdentity, IDENTITY, identityText)) {
    throw new EvidenceError("evidence_inconsistent", [`${ROUTE} is not hash-bound to the current S25 summary and identity`]);
  }
  if (route.assemblyRunId !== identity.assemblyRunId || route.assemblyRunId !== assembly.runSummary?.assemblyId) {
    throw new EvidenceError("evidence_inconsistent", [`${ROUTE} assemblyRunId does not match the current S25 result`]);
  }
  if (!SHA256.test(assembly.runSummaryHash ?? "")) {
    throw new EvidenceError("prior_stage_malformed", ["S25 runSummaryHash is required for S26 routing"]);
  }

  const repair = route.repair ?? null;
  if (route.classification === "failed-producer") {
    if (!repair || typeof repair !== "object" || Array.isArray(repair)) throw new EvidenceError("contract_producer_mismatch", [`${ROUTE} failed-producer route has no repair identity; S26 refuses unchanged failed output`]);
    const changedIdentity = typeof repair.changedInputIdentity === "string" && repair.changedInputIdentity.trim() && repair.changedInputIdentity !== ctx.identity.runIdentity;
    const sourceHash = SHA256.test(String(repair.sourceChangeHash ?? ""));
    if (!changedIdentity && !sourceHash) throw new EvidenceError("contract_producer_mismatch", [`${ROUTE}.repair must carry a changedInputIdentity or sourceChangeHash`]);
    if (route.next !== "S25" || !["failed", "deferred"].includes(String(assembly.runSummary?.resultStatus ?? assembly.resultStatus ?? "").toLowerCase())) {
      throw new EvidenceError("evidence_inconsistent", [`${ROUTE} failed-producer classification is not consistent with S25`]);
    }
  } else if (route.classification === "semantic-review-required") {
    if (route.next !== "S27" || assembly.resultStatus !== "succeeded") {
      throw new EvidenceError("evidence_inconsistent", [`${ROUTE} semantic-review classification is not consistent with S25`]);
    }
  } else if (route.classification === "fresh-final-pass") {
    if (route.next !== "S28" || assembly.resultStatus !== "succeeded") {
      throw new EvidenceError("evidence_inconsistent", [`${ROUTE} fresh-final classification is not consistent with S25`]);
    }
  } else {
    throw new EvidenceError("evidence_malformed", [`${ROUTE} classification is not permitted`]);
  }

  return {
    assembly,
    repair,
    currentEvidence: { runSummaryHash: assembly.runSummaryHash }
  };
}
