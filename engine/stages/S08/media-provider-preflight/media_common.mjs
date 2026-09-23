import { createHash } from "node:crypto";

import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { validateExactHeadBinding } from "../../../guards/artifact_binding.mjs";

export const SHA256 = /^[a-f0-9]{64}$/i;
export const SHA1 = /^[a-f0-9]{40}$/i;

export function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (isObject(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  if (value === undefined) return "null";
  return JSON.stringify(value);
}

export function digest(value) {
  return createHash("sha256").update(stable(value)).digest("hex");
}

export function requiredString(value, field, errors) {
  if (typeof value !== "string" || value.trim() === "") errors.push(`${field} must be a non-empty string`);
}

export function hashField(value, field, errors, { optional = false } = {}) {
  if (value === undefined && optional) return;
  if (typeof value !== "string" || !SHA256.test(value)) errors.push(`${field} must be a SHA-256 hash`);
}

export function exactHead(input, errors) {
  if (typeof input?.expectedHead !== "string" || !SHA1.test(input.expectedHead)) errors.push("expectedHead must be a 40-character commit SHA");
  if (typeof input?.actualHead !== "string" || !SHA1.test(input.actualHead)) errors.push("actualHead must be a 40-character commit SHA");
  if (errors.length > 0) return false;
  const result = validateExactHeadBinding({ expectedHead: input.expectedHead, actualHead: input.actualHead });
  errors.push(...result.errors);
  return result.valid;
}

export function baseInput(input, stageId, errors) {
  if (!isObject(input)) {
    errors.push("input must be an object");
    return false;
  }
  if (input.stageId !== undefined && input.stageId !== stageId) errors.push(`stageId must be ${stageId}`);
  requiredString(input.runIdentity, "runIdentity", errors);
  requiredString(input.projectIdentity, "projectIdentity", errors);
  requiredString(input.episodeIdentity, "episodeIdentity", errors);
  exactHead(input, errors);
  return errors.length === 0;
}

export function requireSucceeded(value, stageId, field, errors) {
  if (!isObject(value) || value.stageId !== stageId || value.status !== STAGE_STATUS.SUCCEEDED) errors.push(`${field} must be a succeeded ${stageId} result`);
}

export function blocked(stageId, input, reason, errors, extra = {}) {
  const body = { schemaVersion: 1, stageId, status: STAGE_STATUS.BLOCKED, reason, exactHead: input?.actualHead ?? null, errors: [...errors], ...extra };
  return { ...body, outputHash: digest(body) };
}

export function result(stageId, input, body) {
  const output = { schemaVersion: 1, stageId, exactHead: String(input.actualHead).toLowerCase(), ...body };
  return { ...output, outputHash: digest(output) };
}

export function typedStatus(value) {
  const status = String(value?.status ?? value ?? "").toLowerCase();
  if (["pass", "passed", "ok", "qualified", "available", "ready", "accepted", "approved", "reviewed", "final", "readable"].includes(status)) return "pass";
  if (["defer", "deferred", "cooldown", "unavailable", "transport", "quota"].includes(status)) return "defer";
  if (["reject", "rejected", "fail", "failed", "invalid", "blocked", "missing"].includes(status)) return "fail";
  return "unknown";
}

export function nonEmptyArray(value, field, errors) {
  if (!Array.isArray(value) || value.length === 0) errors.push(`${field} must be a non-empty array`);
  return Array.isArray(value) && value.length > 0;
}

