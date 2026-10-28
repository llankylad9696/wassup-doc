#!/usr/bin/env node
import assert from "node:assert/strict";
import {HYPERFRAMES_FAILURE_CAUSES,loadFailurePolicy,resolveFailureClassification,resolveHyperFramesFailurePolicy,transientRetryDelay,UnknownFailureClassificationError,validateFailurePolicy} from "./lib/failure_policy.mjs";

const policy = loadFailurePolicy(process.cwd());
assert.equal(validateFailurePolicy(policy), policy);
assert.equal(resolveFailureClassification("rate-limited", policy).class, "transient");
assert.equal(resolveFailureClassification("engine-not-ready", policy).class, "infrastructure");
assert.equal(resolveFailureClassification("episode-repairable", policy).class, "input-config");
assert.equal(resolveFailureClassification("engineering-repair-required", policy).class, "engine-defect");
assert.equal(resolveFailureClassification("content-rejected", policy).class, "creative-quality");
assert.equal(resolveFailureClassification("rights-failure", policy).class, "policy-rights");
assert.equal(resolveFailureClassification("interrupted", policy).class, "control-flow");
assert.throws(() => resolveFailureClassification("unlisted-fixture-failure", policy), UnknownFailureClassificationError);

const transient = policy.classes.transient;
assert.equal(transientRetryDelay({policy: transient, attempt: 1, random: () => 0}), Math.round(transient.baseMs * (1 - transient.jitterRatio)));
assert.equal(transientRetryDelay({policy: transient, attempt: 99, random: () => 1}), transient.maxMs);
assert.throws(() => transientRetryDelay({policy: policy.classes.infrastructure, attempt: 1, random: () => 0}), /requires the backoff policy/);
assert.deepEqual(Object.keys(policy.hyperframes.causes).sort(), [...HYPERFRAMES_FAILURE_CAUSES].sort());
assert.equal(resolveHyperFramesFailurePolicy("readiness-timeout",policy).retry,1);
assert.equal(resolveHyperFramesFailurePolicy("browser-start",policy).requiresFreshBrowser,true);
for(const cause of HYPERFRAMES_FAILURE_CAUSES.filter(name=>!['readiness-timeout','browser-start'].includes(name))) {
  assert.equal(resolveHyperFramesFailurePolicy(cause,policy).retry,0,`${cause} does not retry`);
  assert.equal(resolveHyperFramesFailurePolicy(cause,policy).requiresFreshBrowser,false,`${cause} does not require a fresh browser`);
}
const malformedHyperFrames=structuredClone(policy);malformedHyperFrames.hyperframes.causes.gpu.retry=1;
assert.throws(()=>validateFailurePolicy(malformedHyperFrames),/HyperFrames retry policy is malformed: gpu/);
console.log("test_failure_policy: PASS");
