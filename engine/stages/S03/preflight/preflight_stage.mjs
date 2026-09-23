import { createHash } from "node:crypto";

import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { validateExactHeadBinding } from "../../../guards/artifact_binding.mjs";
import { PREFLIGHT_SCHEMA_VERSION, PREFLIGHT_CHECK_STATUS, validatePreflightInput } from "./preflight_contract.mjs";

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function digest(value) {
  return createHash("sha256").update(stable(value)).digest("hex");
}

function blocked(input, reason, errors) {
  return {
    schemaVersion: PREFLIGHT_SCHEMA_VERSION,
    stageId: "S03",
    status: STAGE_STATUS.BLOCKED,
    reason,
    exactHead: input.actualHead,
    checks: {},
    errors,
    outputHash: digest({ stageId: "S03", status: STAGE_STATUS.BLOCKED, reason, errors })
  };
}

/** Run deterministic capability/preflight observations supplied by the supervisor. */
export function runPreflight(input = {}) {
  const shape = validatePreflightInput(input);
  if (!shape.valid) return blocked(input, "invalid_input", shape.errors);
  const head = validateExactHeadBinding({ expectedHead: input.expectedHead, actualHead: input.actualHead });
  if (!head.valid) return blocked(input, "exact_head_mismatch", head.errors);

  const checks = shape.checks;
  const failed = Object.entries(checks).filter(([, value]) => value.status === PREFLIGHT_CHECK_STATUS.FAIL);
  const deferred = Object.entries(checks).filter(([, value]) => value.status === PREFLIGHT_CHECK_STATUS.DEFER);
  const status = failed.length > 0 ? STAGE_STATUS.BLOCKED : deferred.length > 0 ? STAGE_STATUS.DEFERRED : STAGE_STATUS.SUCCEEDED;
  const reason = failed.length > 0 ? "required_check_failed" : deferred.length > 0 ? "provider_or_dependency_deferred" : "all_required_checks_passed";
  const result = {
    schemaVersion: PREFLIGHT_SCHEMA_VERSION,
    stageId: "S03",
    status,
    reason,
    exactHead: input.actualHead.toLowerCase(),
    modeHash: input.mode.modeHash ?? null,
    checks,
    failedChecks: failed.map(([name]) => name),
    deferredChecks: deferred.map(([name]) => name),
    outputTargets: ["build/preflight_result.json", "build/preflight_pass.json"],
    errors: failed.map(([name, observation]) => `${name}: ${observation.detail}`)
  };
  return { ...result, outputHash: digest(result) };
}

export const executePreflight = runPreflight;
