import { createHash } from "node:crypto";

import { EvidenceError } from "../evidence_context.mjs";

const MODE = "build/production_mode.json";
const RESULT = "build/preflight_result.json";
const PASS = "build/preflight_pass.json";
const REQUIRED = ["capabilities", "dependencies", "credentials", "gates", "storage", "providers"];

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S03`]);
  if (value.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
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

export function mapInput(ctx) {
  const modeEvidence = ctx.readJson(MODE);
  ctx.requireEpisode(modeEvidence.episode, MODE);
  const resultRead = readJsonText(ctx, RESULT);
  const result = resultRead.value;
  const pass = readJsonText(ctx, PASS).value;
  ctx.requireEpisode(result.episode, RESULT);
  ctx.requireEpisode(pass.episode, PASS);
  if (result.status !== "PASS" && result.status !== "FAIL") {
    throw new EvidenceError("evidence_malformed", [`${RESULT} status must be PASS or FAIL`]);
  }
  if (typeof pass.preflightResultSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(pass.preflightResultSha256)) {
    throw new EvidenceError("evidence_malformed", [`${PASS} preflightResultSha256 must be a SHA-256 hash`]);
  }
  const expectedHash = createHash("sha256").update(resultRead.text).digest("hex");
  if (expectedHash !== pass.preflightResultSha256) {
    throw new EvidenceError("evidence_inconsistent", [`${PASS} preflightResultSha256 does not bind ${RESULT}`]);
  }

  const checks = {};
  if (result.checks && typeof result.checks === "object" && !Array.isArray(result.checks)) {
    for (const name of REQUIRED) {
      const observation = result.checks[name];
      if (!observation || typeof observation !== "object" || !["pass", "fail", "defer"].includes(String(observation.status).toLowerCase())) {
        throw new EvidenceError("contract_producer_mismatch", [`${RESULT} checks.${name} must contain a real pass/fail/defer status`]);
      }
      checks[name] = { status: String(observation.status).toLowerCase(), detail: String(observation.detail ?? "producer preflight check") };
    }
  } else if (result.status === "PASS") {
    const detail = `producer preflight PASS${Number.isFinite(result.checks) ? ` (${result.checks} checks)` : ""}`;
    for (const name of REQUIRED) checks[name] = { status: "pass", detail, derivedFrom: "preflight_result.status" };
  } else {
    const failed = Array.isArray(result.failedChecks) ? result.failedChecks.map((entry) => String(entry?.name ?? entry)) : [];
    const unresolved = REQUIRED.filter((name) => !failed.includes(name));
    if (unresolved.length > 0) {
      throw new EvidenceError("evidence_contract_mismatch", [`${RESULT} FAIL does not expose per-check outcomes for: ${unresolved.join(", ")}`]);
    }
    for (const name of REQUIRED) checks[name] = { status: "fail", detail: "producer preflight reported this required check failed", derivedFrom: "preflight_result.failedChecks" };
  }
  return { mode: prior(ctx, "S02"), checks };
}
