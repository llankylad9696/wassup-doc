export const PREFLIGHT_SCHEMA_VERSION = 1;
export const PREFLIGHT_CHECK_STATUS = Object.freeze({ PASS: "pass", DEFER: "defer", FAIL: "fail" });

const SHA1 = /^[a-f0-9]{40}$/i;
const REQUIRED_CHECKS = Object.freeze(["capabilities", "dependencies", "credentials", "gates", "storage", "providers"]);

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeObservation(value, name) {
  if (value === true) return { status: PREFLIGHT_CHECK_STATUS.PASS, detail: "explicit-true" };
  if (value === false || value === undefined || value === null) return { status: PREFLIGHT_CHECK_STATUS.FAIL, detail: "missing-or-false" };
  if (typeof value === "string") {
    const status = value.toLowerCase();
    if (["pass", "passed", "ok", "qualified", "available", "ready", "zero-egress"].includes(status)) return { status: PREFLIGHT_CHECK_STATUS.PASS, detail: value };
    if (["defer", "deferred", "cooldown", "unavailable"].includes(status)) return { status: PREFLIGHT_CHECK_STATUS.DEFER, detail: value };
    return { status: PREFLIGHT_CHECK_STATUS.FAIL, detail: value };
  }
  if (!object(value)) return { status: PREFLIGHT_CHECK_STATUS.FAIL, detail: "invalid-observation" };
  if (value.zeroEgress === true || value.qualified === true || value.pass === true) return { status: PREFLIGHT_CHECK_STATUS.PASS, detail: value.detail ?? "qualified" };
  const status = String(value.status ?? "").toLowerCase();
  if (["pass", "passed", "ok", "qualified", "available", "ready", "zero-egress"].includes(status)) return { status: PREFLIGHT_CHECK_STATUS.PASS, detail: value.detail ?? status };
  if (["defer", "deferred", "cooldown", "unavailable"].includes(status)) return { status: PREFLIGHT_CHECK_STATUS.DEFER, detail: value.detail ?? status };
  return { status: PREFLIGHT_CHECK_STATUS.FAIL, detail: value.detail ?? "not-qualified" };
}

export function normalizePreflightChecks(checks = {}) {
  if (!object(checks)) return { valid: false, errors: ["checks must be an object"], checks: {} };
  const errors = [];
  const normalized = {};
  for (const name of REQUIRED_CHECKS) {
    if (!(name in checks)) errors.push(`missing required check: ${name}`);
    normalized[name] = normalizeObservation(checks[name], name);
  }
  return { valid: errors.length === 0, errors, checks: normalized };
}

export function validatePreflightInput(input = {}) {
  const errors = [];
  if (!object(input)) return { valid: false, errors: ["input must be an object"] };
  if (!object(input.mode) || input.mode.stageId !== "S02" || input.mode.status !== "succeeded") errors.push("mode must be a succeeded S02 result");
  if (typeof input.expectedHead !== "string" || !SHA1.test(input.expectedHead)) errors.push("expectedHead must be a 40-character commit SHA");
  if (typeof input.actualHead !== "string" || !SHA1.test(input.actualHead)) errors.push("actualHead must be a 40-character commit SHA");
  const checkResult = normalizePreflightChecks(input.checks);
  errors.push(...checkResult.errors);
  return { valid: errors.length === 0, errors, checks: checkResult.checks };
}

