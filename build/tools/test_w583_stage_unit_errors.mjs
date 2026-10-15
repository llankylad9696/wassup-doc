#!/usr/bin/env node
// W583: one unit's bad bytes or a transient network/file-lock error never blocks a whole stage as non-retryable.
// EP001 2026-10-15: unknown codes (ETIMEDOUT, EBUSY, PROVIDER_CONTENT_TRUNCATED, ...) became SCHEMA_MISMATCH BLOCKED and the
// unattended pipeline sat idle for hours. classifyPFailure maps them; P05/P06 close the unit and keep going.
import assert from "node:assert/strict";
import fs from "node:fs";
import {classifyPFailure,TRANSIENT_FAILURE_CODES} from "./lib/p_stage_runtime.mjs";
import {ProviderMaterializationError} from "./lib/candidate_batch_integrity.mjs";
import {reviewFindingObjects} from "./lib/p_editorial_options.mjs";
import {validate as validateJsonSchema} from "./lib/schema_check.mjs";

for (const code of ["ETIMEDOUT", "ECONNRESET", "EBUSY", "EPERM", "TIMEOUT", "PROVIDER_REQUEST_FAILED", "PROVIDER_DEFERRED"]) {
  const value = classifyPFailure({error: Object.assign(new Error(`fixture ${code}`), {code}), attempt: 1});
  assert.equal(value.error.code, "TRANSPORT_FAILURE", `${code} is a transport failure`);
  assert.equal(value.status, "BACKOFF", `${code} backs off and retries`);
}
const wrapped = classifyPFailure({error: Object.assign(new Error("fetch failed"), {cause: {code: "ECONNRESET"}}), attempt: 1});
assert.equal(wrapped.status, "BACKOFF", "a wrapped network cause backs off");
for (const code of ["PROVIDER_CONTENT_TRUNCATED", "PROVIDER_CONTENT_TYPE_MISMATCH", "PROVIDER_CONTENT_BODY_MISSING"]) {
  const value = classifyPFailure({error: new ProviderMaterializationError(`fixture ${code}`, code)});
  assert.equal(value.error.code, "TECHNICAL_REJECT", `${code} is a unit rejection, not a schema mismatch`);
  assert.equal(value.error.action, "REJECT_UNIT");
}
assert.equal(classifyPFailure({error: new TypeError("engine bug")}).error.code, "SCHEMA_MISMATCH", "an engine defect stays a defect");
assert.ok(TRANSIENT_FAILURE_CODES.has("EBUSY") && !TRANSIENT_FAILURE_CODES.has("ENOENT"), "a missing binary is not transient");

const p05 = fs.readFileSync(new URL("./lib/p05_pair.mjs", import.meta.url), "utf8"); // W592: pair production lives in lib/p05_pair.mjs
assert.ok(/isProviderMaterializationError\(error\)&&!TRANSIENT_FAILURE_CODES/.test(p05), "P05 closes every provider content error per pair");
const p06 = fs.readFileSync(new URL("./p06_inventory_gate.mjs", import.meta.url), "utf8");
assert.ok(p06.includes("if(isPUnitContentError(error)){process.stderr.write(`P06_CANDIDATE_SKIPPED")&&p06.includes("continue;}throw error;}"), "P06 skips one unusable recovered candidate and rethrows anything else");
// A PASS review with reviewer notes (strings) must still be a valid committed PIndependentReviewV1 findings array.
const reviewSchema = JSON.parse(fs.readFileSync(new URL("../schemas/PIndependentReviewV1.schema.json", import.meta.url), "utf8"));
const findingsSchema = reviewSchema.oneOf[0].properties.findings;
const notes = reviewFindingObjects(["pacing is fine", "beat 12 could use a wider shot"], "P07_BASE", "PASS");
assert.deepEqual(validateJsonSchema(notes, findingsSchema), [], "string notes become schema-valid finding objects");
assert.equal(notes[1].evidenceRefs[0], "beat 12 could use a wider shot", "the note text is kept");
console.log("test_w583_stage_unit_errors: PASS");
