import assert from "node:assert/strict";
import {makeFailure} from "./lib/provider_frontier.mjs";

// refused admission preserves cause
const refusal=makeFailure(Object.assign(new Error("query omits a protected anchor"),{code:"CAPABILITY_UNAVAILABLE"}),0);
assert.equal(refusal.message,"provider route is unavailable: query omits a protected anchor");

const secret=makeFailure(Object.assign(new Error("query omits protected anchor; token=sk_test_ABCDEFGHIJKLMNOPQRSTUV"),{code:"CAPABILITY_UNAVAILABLE"}),0);
assert.match(secret.message,/provider route is unavailable: query omits protected anchor; token=\[REDACTED\]/);
assert.doesNotMatch(secret.message,/sk_test_ABCDEFGHIJKLMNOPQRSTUV/);

const shape=makeFailure(Object.assign(new Error("invalid result shape"),{code:"PROVIDER_SHAPE_ERROR"}),0);
assert.equal(shape.message,"provider response did not satisfy its declared shape: invalid result shape");
console.log("test_provider_frontier_admission_message: PASS");
