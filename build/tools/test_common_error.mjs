import assert from "node:assert/strict";
import fs from "node:fs";
import {validate} from "./lib/schema_check.mjs";

const HASH_A = `sha256:${"a".repeat(64)}`;
const schema = JSON.parse(fs.readFileSync(new URL("../schemas/CommonErrorV1.schema.json", import.meta.url), "utf8"));
const mappings = {
  SCHEMA_MISMATCH: ["REPAIR", "REPAIR_INPUT"],
  MISSING_FIELD: ["REPAIR", "REPAIR_INPUT"],
  AUTH_UNAVAILABLE: ["DEFERRED", "DEFER"],
  RATE_LIMIT: ["BACKOFF", "BACKOFF"],
  TRANSPORT_FAILURE: ["BACKOFF", "RETRY"],
  PROVIDER_SHAPE_ERROR: ["TERMINAL", "QUARANTINE_UNIT"],
  UNKNOWN_RIGHTS: ["TERMINAL", "REJECT_UNIT"],
  TECHNICAL_REJECT: ["TERMINAL", "REJECT_UNIT"],
  RELEVANCE_REJECT: ["TERMINAL", "REJECT_UNIT"],
  NO_COVERAGE: ["TERMINAL", "BLOCK_RUN"],
  CAPABILITY_UNAVAILABLE: ["TERMINAL", "BLOCK_RUN"],
  QUOTA_EXHAUSTED: ["DEFERRED", "DEFER"],
  RENDER_FAILURE: ["BACKOFF", "RETRY"],
  QA_FAILURE: ["TERMINAL", "BLOCK_RUN"],
  STALE_CHECKPOINT: ["REPAIR", "REOPEN_CHECKPOINT"],
};
const errorFor = code => ({
  schemaVersion: "CommonErrorV1",
  code,
  stageId: "S12",
  unitId: "unit-1",
  providerId: code === "PROVIDER_SHAPE_ERROR" || code === "AUTH_UNAVAILABLE" ? "provider-a" : null,
  retryClass: mappings[code]?.[0],
  attempt: 1,
  inputHashes: {"build/input.json": HASH_A},
  recoveryAction: mappings[code]?.[1],
  message: "Fixture failure",
});
const policyErrors = error => {
  const errors = validate(error, schema);
  const expected = mappings[error?.code];
  if (errors.length === 0 && expected && (error.retryClass !== expected[0] || error.recoveryAction !== expected[1]))
    errors.push(`code ${error.code} must map to ${expected[0]} / ${expected[1]}`);
  return errors;
};

for (const code of Object.keys(mappings)) {
  const error = errorFor(code);
  assert.deepEqual(policyErrors(error), [], `${code} must be accepted with its approved mapping`);
  assert.equal(error.schemaVersion, "CommonErrorV1");
  assert.ok(error.stageId.length > 0);
  assert.ok(error.unitId.length > 0);
  assert.ok(error.attempt >= 1);
  assert.ok(Object.values(error.inputHashes).every(value => /^sha256:[0-9a-f]{64}$/.test(value)));
  assert.ok(error.message.length > 0);
  assert.ok(error.providerId === null || error.providerId.length > 0);
  const mismatchedRetry = {...error, retryClass: error.retryClass === "BACKOFF" ? "TERMINAL" : "BACKOFF"};
  assert.ok(policyErrors(mismatchedRetry).length, `${code} must reject a mismatched retry mapping`);
  const mismatched = {...error, recoveryAction: error.recoveryAction === "BLOCK_RUN" ? "REJECT_UNIT" : "BLOCK_RUN"};
  assert.ok(policyErrors(mismatched).length, `${code} must reject a mismatched recovery mapping`);
}

for (const retryClass of ["NONE", "BACKOFF", "DEFERRED", "REPAIR", "TERMINAL"])
  assert.deepEqual(validate({...errorFor("SCHEMA_MISMATCH"), retryClass}, schema), [], `${retryClass} is a valid enum value`);
for (const recoveryAction of ["NONE", "RETRY", "BACKOFF", "DEFER", "REPAIR_INPUT", "REQUALIFY_PROVIDER", "QUARANTINE_UNIT", "REJECT_UNIT", "BLOCK_RUN", "REOPEN_CHECKPOINT"])
  assert.deepEqual(validate({...errorFor("SCHEMA_MISMATCH"), recoveryAction}, schema), [], `${recoveryAction} is a valid enum value`);

assert.ok(validate({...errorFor("SCHEMA_MISMATCH"), code: "UNKNOWN_FAILURE"}, schema).length);
assert.ok(validate({...errorFor("SCHEMA_MISMATCH"), attempt: 0}, schema).length);
assert.ok(validate({...errorFor("SCHEMA_MISMATCH"), inputHashes: {bad: "not-a-hash"}}, schema).length);
for (const field of ["providerId", "retryClass", "attempt", "inputHashes", "recoveryAction", "message"]) {
  const omitted = {...errorFor("SCHEMA_MISMATCH")};
  delete omitted[field];
  assert.ok(validate(omitted, schema).length, `${field} is required`);
}
assert.ok(validate({...errorFor("SCHEMA_MISMATCH"), extra: true}, schema).length);

console.log("CommonErrorV1 tests passed");
