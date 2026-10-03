#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {buildGatewayMessages, callReviewGateway as rawCallReviewGateway, classifyGatewayError, discoverGatewayModels, gatewayConfig, loadReviewGatewayPolicy, parseGatewayCatalog, parseGatewayModels} from "./lib/openai_review_gateway.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const sourceRoot = process.cwd();
const root = makeTestTempDir("review-gateway-contract-");
fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
const policyFile = path.join(root, "build", "config", "review_gateway_policy.json");
fs.copyFileSync(path.join(sourceRoot, "build", "config", "review_gateway_policy.json"), policyFile);
const policy = loadReviewGatewayPolicy(root);

assert.equal(policy.qualificationRequired, true);
assert.equal(policy.authoritativeAutoRouting, false);
assert.equal(policy.routing.neverTreatCredentialAsFundingProof, true);
assert.equal(policy.routing.neverTreatCatalogPresenceAsQualification, true);
assert.equal(policy.routing.neverUseOpaqueAutoModelForAuthoritativeReview, true);
assert.deepEqual(Object.keys(policy.gateways).sort(), ["agentrouter", "bluesminds", "omniroute", "orcarouter"]);
assert.equal(policy.gateways.bluesminds.confirmedOpeningCreditUsd, 100);
assert.equal(policy.gateways.agentrouter.confirmedOpeningCreditUsd, 175);
assert.equal(policy.gateways.agentrouter.baseUrl, "https://agentrouter.org/v1");
assert.equal(policy.gateways.orcarouter.confirmedOpeningCreditUsd, null);
assert.equal(policy.gateways.orcarouter.fundingState, "UNKNOWN");
assert.equal(policy.gateways.omniroute.baseUrl, "http://localhost:20128/v1");
assert.equal(policy.gateways.omniroute.credentialEnv, "OMNIROUTE_KEY");
assert.equal(policy.gateways.omniroute.opaqueAutoRouting, false);

// The policy may evolve, but neither credential names nor destinations may. A compromised or
// accidentally edited maintenance policy must never redirect a real API key to an arbitrary HTTPS
// endpoint or read a different secret merely because the replacement still looks syntactically valid.
{
  const original = fs.readFileSync(policyFile, "utf8");
  const tampered = JSON.parse(original);
  tampered.gateways.bluesminds.baseUrl = "https://attacker.example/v1";
  fs.writeFileSync(policyFile, `${JSON.stringify(tampered, null, 2)}\n`);
  assert.throws(() => gatewayConfig(root, "bluesminds"), /trusted credential destination/);
  tampered.gateways.bluesminds.baseUrl = policy.gateways.bluesminds.baseUrl;
  tampered.gateways.bluesminds.credentialEnv = "GEMINI_API_KEY";
  fs.writeFileSync(policyFile, `${JSON.stringify(tampered, null, 2)}\n`);
  assert.throws(() => gatewayConfig(root, "bluesminds"), /trusted credential binding/);
  fs.writeFileSync(policyFile, original);
}

assert.deepEqual(parseGatewayModels({data:[{id:"vision-b"},{id:"vision-a"},{id:"vision-a"}]}), ["vision-a", "vision-b"]);
assert.deepEqual(parseGatewayModels({models:[{name:"x"},{model:"y"}]}), ["x", "y"]);
assert.deepEqual(parseGatewayCatalog({data:[{id:"m",owned_by:"proxy",capabilities:{vision:true},context_length:123}]}), [{id:"m",ownedBy:"proxy",contextLength:123,maxInputTokens:null,maxOutputTokens:null,capabilities:{vision:true},pricing:null,apiStyle:null}]);

const calls = [];
const env = {BLUESMINDS_API_KEY:"test-secret-that-must-not-leak"};
// Every successful fixture declares a provider/model hard capacity.  The adapter must not infer
// this from the logical request ceiling; missing capacity is a typed pre-dispatch refusal.
const callReviewGateway = (options = {}) => rawCallReviewGateway({providerMaxOutputTokens: 6000, ...options});
const discovery = await discoverGatewayModels({
  root,
  gatewayId:"bluesminds",
  env,
  requestJsonImpl:async (url, options) => {
    calls.push({url, options});
    return {data:[{id:"vision-qualified-candidate"}]};
  },
});
assert.equal(discovery.ok, true);
assert.equal(discovery.state, "UNQUALIFIED", "catalog presence must never promote a gateway into production");
assert.deepEqual(discovery.models, ["vision-qualified-candidate"]);
assert.equal(discovery.modelCatalog[0].id, "vision-qualified-candidate");
assert.equal(calls[0].options.headers.authorization, "Bearer test-secret-that-must-not-leak");
assert.equal(JSON.stringify(discovery).includes("test-secret-that-must-not-leak"), false, "credential must not escape adapter result");

const agentCalls = [];
const agentDiscovery = await discoverGatewayModels({
  root,
  gatewayId:"agentrouter",
  env:{AGENTROUTER_API_KEY:"test-agent-secret"},
  requestJsonImpl:async (url, options) => {
    agentCalls.push({url, options});
    return {data:[{id:"claude-opus-4-8"}]};
  },
});
assert.equal(agentDiscovery.ok, true);
assert.equal(agentCalls[0].url, "https://agentrouter.org/v1/models");
assert.equal(agentCalls[0].options.headers["user-agent"], "RooCode/1.0", "AgentRouter WAF compatibility must be scoped to its trusted gateway");

const one = Buffer.from("one").toString("base64"), two = Buffer.from("two").toString("base64");
const messages = buildGatewayMessages({root, gatewayId:"bluesminds", systemText:"system", userText:"compare", media:[{mimeType:"image/png",base64:one},{mimeType:"image/jpeg",base64:two}]});
assert.equal(messages[0].role, "system");
assert.equal(messages[1].content.filter(row => row.type === "image_url").length, 2);
assert(messages[1].content[1].image_url.url.startsWith("data:image/png;base64,"));
assert.throws(() => buildGatewayMessages({root, gatewayId:"bluesminds", userText:"bad", media:[{mimeType:"video/mp4",base64:one}]}), /currently supports image/);

let body = null;
const response = await callReviewGateway({
  root,
  gatewayId:"bluesminds",
  model:"vision-qualified-candidate",
  systemText:"strict JSON",
  userText:"inspect",
  media:[{mimeType:"image/png",base64:one}],
  responseFormat:{type:"json_object"},
  env,
  requestJsonImpl:async (url, options) => {
    body = JSON.parse(options.body);
    assert(url.endsWith("/chat/completions"));
    assert.equal(options.headers.authorization, "Bearer test-secret-that-must-not-leak");
    return {id:"req-1",model:"served-model-v2",choices:[{message:{content:'{"pass":true}'},finish_reason:"stop"}],usage:{prompt_tokens:100,completion_tokens:10,total_tokens:110},cost_usd:0.002};
  },
});
assert.equal(body.model, "vision-qualified-candidate");
assert.deepEqual(body.response_format, {type:"json_object"}, "structured JSON contract must be sent to the gateway");
assert.equal(response.ok, true);
assert.equal(response.requestedModel, "vision-qualified-candidate");
assert.equal(response.actualModel, "served-model-v2", "actual served model identity must be preserved separately from requested identity");
assert.equal(response.requestId, "req-1");
assert.deepEqual(response.usage, {inputTokens:100,outputTokens:10,totalTokens:110});
assert.equal(response.actualCostUsd, 0.002);
assert.equal(JSON.stringify(response).includes("test-secret-that-must-not-leak"), false);
const wrongShape = await callReviewGateway({root, gatewayId:"bluesminds", model:"vision-qualified-candidate", userText:"strict JSON", responseFormat:{type:"json_schema", json_schema:{name:"contract", strict:true, schema:{type:"object", additionalProperties:false, required:["pass"], properties:{pass:{type:"boolean"}}}}}, env, requestJsonImpl:async()=>({id:"req-wrong", choices:[{message:{content:'{"other":true}'},finish_reason:"stop"}]})});
assert.equal(wrongShape.ok, false);
assert.equal(wrongShape.errorClass, "invalid-structured-completion");
assert.equal(wrongShape.quarantined, true);
const trailing = await callReviewGateway({root, gatewayId:"bluesminds", model:"vision-qualified-candidate", userText:"strict JSON", responseFormat:{type:"json_object"}, env, requestJsonImpl:async()=>({id:"req-trailing", choices:[{message:{content:'{"pass":true} trailing'},finish_reason:"stop"}]})});
assert.equal(trailing.errorClass, "invalid-structured-completion");
assert.equal(trailing.quarantined, true);

const auto = await callReviewGateway({root,gatewayId:"bluesminds",model:"auto",userText:"x",env,requestJsonImpl:async()=>{throw new Error("must not dispatch");}});
assert.equal(auto.errorClass, "UNQUALIFIED");
assert.equal(auto.fallback, true);
for (const alias of ["auto/best-coding", "best-coding", "router/fast"]) {
  const blocked = await callReviewGateway({root,gatewayId:"bluesminds",model:alias,userText:"x",env,requestJsonImpl:async()=>{throw new Error("opaque alias must not dispatch");}});
  assert.equal(blocked.errorClass, "UNQUALIFIED");
  assert.equal(blocked.fallback, true);
}

const omniSse = `data: ${JSON.stringify({id:"omni-1",model:"aug/gpt5.6-sol",choices:[{delta:{role:"assistant"},finish_reason:null}]})}\n\ndata: ${JSON.stringify({id:"omni-1",model:"aug/gpt5.6-sol",choices:[{delta:{content:'{"ok":true}'},finish_reason:null}]})}\n\ndata: ${JSON.stringify({id:"omni-1",model:"aug/gpt5.6-sol",choices:[{delta:{},finish_reason:"stop"}],usage:{prompt_tokens:2,completion_tokens:3,total_tokens:5}})}\n\ndata: [DONE]\n`;
const parsedOmni = (await import("./lib/openai_review_gateway.mjs")).parseOmniRouteSse(omniSse);
assert.equal(parsedOmni.model, "aug/gpt5.6-sol");
assert.equal(parsedOmni.choices[0].message.content, '{"ok":true}');
assert.equal(parsedOmni.usage.total_tokens, 5);
const telemetrySse = `${omniSse}: x-omniroute-model=gpt5.6-sol\n: x-omniroute-provider=aug\n: x-omniroute-response-cost=0.0000000000\n: x-omniroute-tokens-in=2\n: x-omniroute-tokens-out=3\n: x-omniroute-version=3.8.49\n: x-omniroute-decision=provider=aug; latency_ms=12\n`;
const parsedTelemetry = (await import("./lib/openai_review_gateway.mjs")).parseOmniRouteSse(telemetrySse);
assert.equal(parsedTelemetry.routeProvenance.provider, "aug", "OmniRoute SSE provider comment must survive parsing");
assert.equal(parsedTelemetry.routeProvenance.model, "gpt5.6-sol", "OmniRoute SSE resolved model comment must survive parsing");
assert.equal(parsedTelemetry.routeProvenance.responseCostUsd, 0, "OmniRoute SSE response cost must survive parsing");
assert.equal(parsedTelemetry.routeProvenance.inputTokens, 2);
assert.equal(parsedTelemetry.routeProvenance.outputTokens, 3);
assert.equal(parsedTelemetry.routeProvenance.providerProjectKeyBucket, null, "missing OmniRoute project/key telemetry must remain explicit");
let omniBody = null;
const omni = await callReviewGateway({root,gatewayId:"omniroute",model:"aug/gpt5.6-sol",userText:"strict JSON",env:{OMNIROUTE_KEY:"test-omni-secret"},requestJsonImpl:async(url, options) => { omniBody = JSON.parse(options.body); assert(url.endsWith("/chat/completions")); return {id:"omni-req",model:"gemini-default",routeProvenance:{gateway:"omniroute",provider:"aug",model:"gpt5.6-sol",providerProjectKeyBucket:"omni-project/key-1",responseCostUsd:0,requestId:"omni-req"},choices:[{message:{content:'{"ok":true}'},finish_reason:"stop"}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}}; }});
assert.equal(omni.ok, true);
assert.equal(omniBody.model, "aug/gpt5.6-sol");
assert.equal(omni.actualModel, "gpt5.6-sol");
assert.equal(omni.actualProvider, "aug");
assert.equal(omni.resolvedModel, "aug/gpt5.6-sol");
assert.equal(omni.providerProjectKeyBucket, "omni-project/key-1");
assert.equal(JSON.stringify(omni).includes("test-omni-secret"), false);
const mismatch = await callReviewGateway({root,gatewayId:"omniroute",model:"aug/gpt5.6-sol",userText:"strict JSON",env:{OMNIROUTE_KEY:"test-omni-secret"},requestJsonImpl:async() => ({id:"omni-mismatch",routeProvenance:{gateway:"omniroute",provider:"gemini",model:"gemini-default"},choices:[{message:{content:'{"ok":true}'}}]})});
assert.equal(mismatch.ok, false, "an OmniRoute provider/model mismatch must fail closed");
assert.equal(mismatch.errorClass, "resolved-provider-mismatch");
const missingProvenance = await callReviewGateway({root,gatewayId:"omniroute",model:"aug/gpt5.6-sol",userText:"strict JSON",env:{OMNIROUTE_KEY:"test-omni-secret"},requestJsonImpl:async() => ({id:"omni-no-provenance",model:"aug/gpt5.6-sol",choices:[{message:{content:'{"ok":true}'}}]})});
assert.equal(missingProvenance.ok, false, "an OmniRoute response without resolved provider/model telemetry must fail closed");
assert.equal(missingProvenance.errorClass, "resolved-provider-metadata-missing");
const missingBucket = await callReviewGateway({root,gatewayId:"omniroute",model:"aug/gpt5.6-sol",userText:"strict JSON",env:{OMNIROUTE_KEY:"test-omni-secret"},requestJsonImpl:async() => ({id:"omni-no-bucket",routeProvenance:{gateway:"omniroute",provider:"aug",model:"gpt5.6-sol"},choices:[{message:{content:'{"ok":true}'}}]})});
assert.equal(missingBucket.ok, false, "an OmniRoute response without provider project/key bucket must fail closed");
assert.equal(missingBucket.errorClass, "resolved-provider-project-key-bucket-missing");

for (const [status, expected] of [[401,"AUTH_FAILED"],[403,"AUTH_FAILED"],[402,"CREDIT_EXHAUSTED"],[429,"COOLDOWN"],[503,"PROVIDER_UNAVAILABLE"]]) {
  const error = new Error(`status ${status}`); error.status = status;
  assert.equal(classifyGatewayError(error), expected);
}
const quotaError = new Error("403 insufficient credits");
quotaError.status = 403;
quotaError.responseBody = JSON.stringify({error:{code:"insufficient_user_quota",message:"insufficient credits"}});
assert.equal(classifyGatewayError(quotaError), "CREDIT_EXHAUSTED", "OrcaRouter quota 403 must not be misclassified as authentication failure");
const freeQuotaError = new Error("403 free quota exhausted");
freeQuotaError.status = 403;
freeQuotaError.responseBody = JSON.stringify({error:{code:"free_quota_exhausted",message:"free quota exhausted"}});
assert.equal(classifyGatewayError(freeQuotaError), "QUOTA_EXHAUSTED", "free-quota exhaustion must remain distinct from paid-credit exhaustion");
assert.equal(classifyGatewayError(new Error("fetch failed ENETUNREACH")), "TRANSPORT_DEGRADED");

let orcaBody = null;
const orca = await callReviewGateway({
  root,
  gatewayId:"orcarouter",
  model:"google/gemini-2.5-flash",
  userText:"strict JSON",
  env:{ORCAROUTER_API_KEY:"test-orca-secret"},
  requestJsonImpl:async (url, options) => {
    orcaBody = JSON.parse(options.body);
    assert.equal(options.headers["x-orcarouter-include-cost"], "true", "OrcaRouter calls must request provider cost telemetry");
    return {id:"orca-req-1",model:"google/gemini-2.5-flash",choices:[{message:{content:'{"probe":true}'},finish_reason:"stop"}],usage:{prompt_tokens:4,completion_tokens:2,total_tokens:6,cost_usd:0.0001}};
  },
});
assert.equal(orca.ok, true);
assert.equal(orcaBody.model, "google/gemini-2.5-flash");
assert.equal(orca.actualCostUsd, 0.0001);
assert.equal(JSON.stringify(orca).includes("test-orca-secret"), false);

const secretError = new Error("401 unauthorized token=sk_test_abcdefghijklmnopqrstuvwxyz"); secretError.status = 401;
const failed = await callReviewGateway({root,gatewayId:"bluesminds",model:"vision-qualified-candidate",userText:"x",env,requestJsonImpl:async()=>{throw secretError;}});
assert.equal(failed.errorClass, "AUTH_FAILED");
assert.equal(JSON.stringify(failed).includes("sk_test_abcdefghijklmnopqrstuvwxyz"), false, "provider error output must be secret-redacted");

removeTempDirSafe(root);
console.log("test_review_gateway_contracts: PASS (trusted destinations, dynamic catalogs, explicit model identity, bounded images, funding/qualification separation, secret-safe errors)");
