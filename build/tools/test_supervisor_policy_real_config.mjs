#!/usr/bin/env node
// The committed SUPERVISOR_POLICY.json + llm_routing.json must pass the supervisor's own start-up validators (2026-10-20: W690h and
// W690n added Gemini tasks under creativeAuthor.maxCallsPerEpisode, which made the real policy invalid while every lane test, all
// on fixtures, passed). Also proves authoringCallCeiling reads both sections and validateAuthoringReviewCalls fails closed.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {validateCreativeAuthorPolicy} from "./lib/autopilot_supervisor.mjs";
import {validateAuthoringReviewCalls, authoringCallCeiling} from "./lib/authoring_call_ceilings.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const policy = JSON.parse(fs.readFileSync(path.join(root, "production/SUPERVISOR_POLICY.json"), "utf8"));
const routing = JSON.parse(fs.readFileSync(path.join(root, "build/config/llm_routing.json"), "utf8"));

assert.doesNotThrow(() => validateCreativeAuthorPolicy(policy, root), "real creativeAuthor policy passes the supervisor validator");
assert.doesNotThrow(() => validateAuthoringReviewCalls(policy, routing), "real authoringReviewCalls section is valid");

assert.equal(authoringCallCeiling(policy, "script-draft"), policy.creativeAuthor.maxCallsPerEpisode["script-draft"]);
assert.equal(authoringCallCeiling(policy, "research-extract"), policy.authoringReviewCalls.maxCallsPerEpisode["research-extract"]);
assert.equal(authoringCallCeiling(policy, "no-such-task"), null);

const bad = structuredClone(policy);
bad.authoringReviewCalls.maxCallsPerEpisode["script-draft"] = 2;
assert.throws(() => validateAuthoringReviewCalls(bad, routing), /creative-author route|both creativeAuthor/);
const missing = structuredClone(policy);
missing.authoringReviewCalls.maxCallsPerEpisode["no-such-task"] = 1;
assert.throws(() => validateAuthoringReviewCalls(missing, routing), /no llm_routing.json route/);
const tooHigh = structuredClone(policy);
tooHigh.authoringReviewCalls.maxCallsPerEpisode["research-extract"] = 5000;
assert.throws(() => validateAuthoringReviewCalls(tooHigh, routing), /invalid call ceiling/);

console.log("test_supervisor_policy_real_config: PASS");
