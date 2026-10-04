#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {admitOutputBudget, classifyPreDispatchFailure, normalizeStructuredContract, OUTPUT_HEADROOM_RATIO, typedFailure, validateLlmCompletion} from "./lib/llm_limits.mjs";
import {resolveDispatchRoute} from "./lib/llm_client.mjs";
import {callReviewGateway} from "./lib/openai_review_gateway.mjs";
import {executeOpenCodeWorker} from "./lib/opencode_worker_executor.mjs";
import {runOpenRouterShadowAnalysis} from "./lib/openrouter_shadow.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = process.cwd();
const source = fs.readFileSync("build/tools/lib/llm_client.mjs", "utf8");
assert.match(source, /admitOutputBudget/, "direct LLM adapter must use shared output admission");
assert.match(source, /validateLlmCompletion/, "direct LLM adapter must validate complete termination");

const admitted = admitOutputBudget({requestedOutputTokens: 100, providerMaxOutputTokens: 200, provider: "fixture", model: "fixture-model"});
assert.equal(admitted.ok, true);
assert.equal(admitted.budget.admitted, true);
assert(admitted.budget.headroomRatio >= OUTPUT_HEADROOM_RATIO);
assert.equal(admitted.providerMaxOutputTokens, 200);
assert(admitted.reservedOutputTokens <= admitted.providerMaxOutputTokens, "reservation must fit inside the authoritative provider ceiling");
assert.equal(admitOutputBudget({requestedOutputTokens: 120, providerMaxOutputTokens: 100}).ok, false);
assert.equal(admitOutputBudget({requestedOutputTokens: 100, providerMaxOutputTokens: 250, inputTokens: 95, contextWindow: 200}).errorClass, "output-budget-rejected");
assert.equal(admitOutputBudget({requestedOutputTokens: 100, providerMaxOutputTokens: 200, supportsOutputReservation: false}).ok, false, "unsupported native reservation must fail closed before dispatch");
assert.equal(admitOutputBudget({requestedOutputTokens: 20, providerMaxOutputTokens: 27}).providerOutputTokens, 27, "reservation boundary rounds up to at least 35 percent");
assert.equal(admitOutputBudget({requestedOutputTokens: 100}).errorClass, "output-budget-rejected", "missing provider capacity must fail closed");
for(const [logical,reserved] of [[16000,21600],[1500,2025],[8000,10800],[6000,8100]]){const result=admitOutputBudget({requestedOutputTokens:logical,providerMaxOutputTokens:reserved,supportsOutputReservation:true,reservationControl:"max_tokens",inputTokens:0});assert.equal(result.ok,true,`W368 reservation boundary ${logical}`);assert.equal(result.providerOutputTokens,reserved);assert.equal(admitOutputBudget({requestedOutputTokens:logical,providerMaxOutputTokens:reserved-1,supportsOutputReservation:true,reservationControl:"max_tokens"}).ok,false,`one token below W368 boundary ${logical}`);}

const geminiRoute = resolveDispatchRoute({
  taskName: "media-review",
  spec: {provider: "gemini", model: "gemini-3.5-flash-lite"},
  routing: {multimodalModels: ["gemini-3.5-flash-lite"], geminiModelLimits: {"gemini-3.5-flash-lite": {maxOutputTokens: 8192}}},
  input: {media: [{mimeType: "image/png", base64: "fixture"}]},
});
assert.equal(geminiRoute.ok, true);
assert.equal(geminiRoute.route.providerMaxOutputTokens, 8192, "Gemini review capacity must come from durable routing config");
assert.equal(geminiRoute.route.providerMaxOutputTokensSource, "routing-config");
assert.equal(admitOutputBudget({requestedOutputTokens: 3000, providerMaxOutputTokens: geminiRoute.route.providerMaxOutputTokens}).ok, true);
assert.equal(classifyPreDispatchFailure(typedFailure({errorClass: "output-budget-rejected", completionStatus: "rejected-before-dispatch"})), "provider_unavailable");
assert.equal(typedFailure({errorClass: "credential-required"}).preDispatch, true, "credential refusal remains explicitly pre-dispatch");
assert.equal(classifyPreDispatchFailure({errorClass: "credential-blocked"}), "provider_unavailable");
assert.equal(classifyPreDispatchFailure({results: [
  {errorClass: "output-budget-rejected", completionStatus: "rejected-before-dispatch"},
  {errorClass: "resolved-provider-mismatch"},
]}), "provider_unavailable");
assert.equal(classifyPreDispatchFailure({results: [
  {errorClass: "output-budget-rejected", completionStatus: "rejected-before-dispatch"},
  {errorClass: "MODEL_OUTPUT_SCHEMA_INVALID"},
]}), null, "mixed pre-dispatch and semantic failures must remain fail-closed review failures");

const valid = validateLlmCompletion({response: {id: "r1", text: "answer", finishReason: "stop", usage: {completion_tokens: 4}}, budget: admitted.budget});
assert.equal(valid.ok, true);
assert.equal(valid.finishReason, "stop");
assert.equal(valid.requestId, "r1");
const completeUsageOverage = validateLlmCompletion({
  response: {id: "r-over", text: "complete answer", finishReason: "stop", usage: {completion_tokens: 205}},
  budget: admitted.budget,
});
assert.equal(completeUsageOverage.ok, true, "a complete response is inspected before usage-overage classification");
assert.equal(completeUsageOverage.telemetry.usage.completionTokens, 205);
assert.equal(completeUsageOverage.telemetry.completionStatus, "complete_with_usage_overage");
assert.equal(completeUsageOverage.telemetry.usageOverage, true);
assert.equal(completeUsageOverage.telemetry.requestedOutputTokens, admitted.budget.requestedOutputTokens);
assert.equal(completeUsageOverage.telemetry.returnedCompletionTokens, 205);
for (const [response, expected] of [
  [{text: "answer"}, "missing-termination"],
  [{text: "partial", finishReason: "length"}, "truncated-completion"],
  [{text: "", finishReason: "stop"}, "empty-completion"],
  [{text: "not-json", finishReason: "stop"}, "invalid-structured-completion"],
]) assert.equal(validateLlmCompletion({response, budget: admitted.budget, strictJson: expected === "invalid-structured-completion"}).errorClass, expected);
const strictSchema = {type: "object", additionalProperties: false, required: ["verdict"], properties: {verdict: {type: "string", minLength: 2}}};
assert.equal(normalizeStructuredContract({jsonMode: true, responseJsonSchema: strictSchema}).ok, true);
for (const [text, expected] of [
  ['{"verdict":"ok"}', true],
  ['```json\n{"verdict":"ok"}\n```', false],
  ['{"verdict":"ok"} trailing', false],
  ['{"wrong":"ok"}', false],
  ['{"verdict":""}', false],
]) assert.equal(validateLlmCompletion({response: {text, finishReason: "stop"}, budget: admitted.budget, responseJsonSchema: strictSchema}).ok, expected, `strict schema case ${text}`);
assert.equal(normalizeStructuredContract({jsonMode: true, responseFormat: {type: "json_schema", json_schema: {name: "bad", strict: false, schema: strictSchema}}}).ok, false, "unverifiable non-strict schema must be rejected");

let gatewayBody = null;
const gateway = await callReviewGateway({
  root,
  gatewayId: "bluesminds",
  model: "fixture-model",
  modelMetadata: {maxOutputTokens: 6000},
  env: {BLUESMINDS_API_KEY: "fixture-secret"},
  userText: "budget",
  requestJsonImpl: async (_url, options) => {
    gatewayBody = JSON.parse(options.body);
    return {id: "gateway-r1", model: "fixture-model", choices: [{message: {content: "ok"}, finish_reason: "stop"}], usage: {prompt_tokens: 2, completion_tokens: 1}};
  },
});
assert.equal(gateway.ok, true);
assert.equal(gateway.finishReason, "stop");
assert.equal(gateway.outputBudget.admitted, true);
  assert.equal(gatewayBody.max_tokens, gateway.outputBudget.providerOutputTokens);
  assert(gatewayBody.max_tokens >= Math.ceil(4096 * 1.35), "gateway must reserve provider-side final-output headroom");
const gatewayMissing = await callReviewGateway({
  root,
  gatewayId: "bluesminds",
  model: "fixture-model",
  modelMetadata: {maxOutputTokens: 6000},
  env: {BLUESMINDS_API_KEY: "fixture-secret"},
  userText: "budget",
  requestJsonImpl: async () => ({id: "gateway-r2", choices: [{message: {content: "missing terminal"}}]}),
});
assert.equal(gatewayMissing.ok, false);
assert.equal(gatewayMissing.errorClass, "missing-termination");

const openCodeRoot = makeTestTempDir("llm-output-budget-opencode-");
fs.mkdirSync(path.join(openCodeRoot, "build", "config"), {recursive: true});
fs.copyFileSync(path.join(root, "build", "config", "worker_orchestration.json"), path.join(openCodeRoot, "build", "config", "worker_orchestration.json"));
fs.writeFileSync(path.join(openCodeRoot, ".env"), "OPENCODE_API_KEY=fixture-opencode-secret\n");
try {
  const openCode = await executeOpenCodeWorker({
    root: openCodeRoot,
    model: "mimo-v2-flash",
    metadata: {apiStyle: "chat-completions", maxOutputTokens: 22000},
    prompt: "budget",
    requestJsonImpl: async (_url, options) => {
      const body = JSON.parse(options.body);
      assert.equal(body.max_tokens, Math.ceil(16000 * 1.35));
      assert(body.max_tokens >= Math.ceil(16000 * 1.35), "OpenCode must reserve provider-side final-output headroom");
      return {id: "opencode-r1", choices: [{message: {content: "ok"}, finish_reason: "stop"}], usage: {prompt_tokens: 2, completion_tokens: 1}};
    },
  });
  assert.equal(openCode.finishReason, "stop");
  assert.equal(openCode.outputBudget.admitted, true);
} finally {
  removeTempDirSafe(openCodeRoot);
}

const media = [{mimeType: "image/png", base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="}];
const shadow = await runOpenRouterShadowAnalysis({
  root,
  episode: "EP-FIXTURE",
  prompt: "budget",
  media,
  providerMaxOutputTokens: 1200,
  authorityResolver: () => ({authority: "fixture", provider: "openrouter", purpose: "candidate-review-shadow"}),
  requestJsonImpl: async () => ({id: "shadow-r1", model: "fixture", choices: [{message: {content: '{"ok":true}'}, finish_reason: "stop"}], usage: {prompt_tokens: 2, completion_tokens: 1}}),
});
// No credential is required to prove the local admission path; the adapter must remain truthful
// when the runtime key is absent and never claim an authoritative success.
assert.equal(shadow.authoritative, false);
assert.equal(shadow.outputBudget.admitted, true);

console.log("test_llm_output_budget: PASS (shared admission, 35% headroom, complete termination, strict failure, and route telemetry)");
