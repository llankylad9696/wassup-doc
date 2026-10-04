#!/usr/bin/env node
// Agent.Space fallback route of the supervisor's reasoning adapter (build/tools/autopilot.mjs): transient service
// drops defer and retry in a fresh session; real failures stay failures and carry the provider's own error line.
import assert from "node:assert/strict";
import {agentSpaceTransient, codexUsageLimited, workerErrorLine} from "./autopilot.mjs";
import {callAgentSpaceText} from "./lib/agent_space_client.mjs";

const drop = `ERROR: {"request_id":"r","error":{"message":"The model request could not be completed.","type":"invalid_request_error","code":"invalid_request"}}`;
assert.equal(agentSpaceTransient(drop), true, "the Agent.Space invalid_request drop is transient (a fresh session survives it)");
assert.equal(agentSpaceTransient("unexpected status 422 Unprocessable Entity: The request result could not be confirmed"), true);
assert.equal(agentSpaceTransient("stream disconnected before completion"), true);
assert.equal(agentSpaceTransient("ERROR: permission denied writing scripts/x.json"), false, "an ordinary failure is not transient");
assert.equal(workerErrorLine(`noise\n${drop}\n`, 1), "worker exited 1: The model request could not be completed. (invalid_request)", "the provider's own message becomes the recorded cause");
assert.equal(workerErrorLine("", 2), "worker exited 2");
assert.equal(codexUsageLimited("You've hit your usage limit. Try again at 5:28 PM."), true, "a Codex usage-limit exit moves the retry to Agent.Space");
assert.equal(codexUsageLimited("ERROR: permission denied"), false);
for(const [status,normalized,retryable] of [[402,"QUOTA_EXHAUSTED",false],[429,"RATE_LIMIT",true]]){await assert.rejects(callAgentSpaceText({env:{AGENT_SPACE_API_KEY:"fixture"},model:"gpt-6-astra",maxAttempts:1,requestJsonImpl:async()=>{throw Object.assign(new Error("fixture provider failure"),{status});}}),error=>error.normalizedCode===normalized&&error.retryable===retryable&&error.code===(status===402?"agent-space-quota-exhausted":"agent-space-rate-limit"));}
console.log("test_agent_space_route: PASS (transient drops defer, real failures carry the provider error)");
