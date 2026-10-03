#!/usr/bin/env node
import assert from "node:assert/strict";
import {loadFailurePolicy, resolveFailureClassification, transientRetryDelay, UnknownFailureClassificationError, validateFailurePolicy} from "./lib/failure_policy.mjs";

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
console.log("test_failure_policy: PASS");
