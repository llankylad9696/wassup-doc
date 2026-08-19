#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {buildGatewayMessages, callReviewGateway, classifyGatewayError, discoverGatewayModels, gatewayConfig, loadReviewGatewayPolicy, parseGatewayModels} from "./lib/openai_review_gateway.mjs";

const sourceRoot = process.cwd();
const root = fs.mkdtempSync(path.join(os.tmpdir(), "review-gateway-contract-"));
fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
const policyFile = path.join(root, "build", "config", "review_gateway_policy.json");
fs.copyFileSync(path.join(sourceRoot, "build", "config", "review_gateway_policy.json"), policyFile);
const policy = loadReviewGatewayPolicy(root);

assert.equal(policy.qualificationRequired, true);
assert.equal(policy.authoritativeAutoRouting, false);
assert.equal(policy.routing.neverTreatCredentialAsFundingProof, true);
assert.equal(policy.routing.neverTreatCatalogPresenceAsQualification, true);
assert.equal(policy.routing.neverUseOpaqueAutoModelForAuthoritativeReview, true);
assert.deepEqual(Object.keys(policy.gateways).sort(), ["agentrouter", "bluesminds", "orcarouter"]);
assert.equal(policy.gateways.bluesminds.confirmedOpeningCreditUsd, 100);
assert.equal(policy.gateways.agentrouter.confirmedOpeningCreditUsd, 175);
assert.equal(policy.gateways.orcarouter.confirmedOpeningCreditUsd, null);
assert.equal(policy.gateways.orcarouter.fundingState, "UNKNOWN");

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

const calls = [];
const env = {BLUESMINDS_API_KEY:"test-secret-that-must-not-leak"};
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
assert.equal(calls[0].options.headers.authorization, "Bearer test-secret-that-must-not-leak");
assert.equal(JSON.stringify(discovery).includes("test-secret-that-must-not-leak"), false, "credential must not escape adapter result");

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
  env,
  requestJsonImpl:async (url, options) => {
    body = JSON.parse(options.body);
    assert(url.endsWith("/chat/completions"));
    assert.equal(options.headers.authorization, "Bearer test-secret-that-must-not-leak");
    return {id:"req-1",model:"served-model-v2",choices:[{message:{content:'{"pass":true}'}}],usage:{prompt_tokens:100,completion_tokens:10,total_tokens:110},cost_usd:0.002};
  },
});
assert.equal(body.model, "vision-qualified-candidate");
assert.equal(response.ok, true);
assert.equal(response.requestedModel, "vision-qualified-candidate");
assert.equal(response.actualModel, "served-model-v2", "actual served model identity must be preserved separately from requested identity");
assert.equal(response.requestId, "req-1");
assert.deepEqual(response.usage, {inputTokens:100,outputTokens:10,totalTokens:110});
assert.equal(response.actualCostUsd, 0.002);
assert.equal(JSON.stringify(response).includes("test-secret-that-must-not-leak"), false);

const auto = await callReviewGateway({root,gatewayId:"bluesminds",model:"auto",userText:"x",env,requestJsonImpl:async()=>{throw new Error("must not dispatch");}});
assert.equal(auto.errorClass, "UNQUALIFIED");
assert.equal(auto.fallback, true);

for (const [status, expected] of [[401,"AUTH_FAILED"],[403,"AUTH_FAILED"],[402,"CREDIT_EXHAUSTED"],[429,"COOLDOWN"],[503,"PROVIDER_UNAVAILABLE"]]) {
  const error = new Error(`status ${status}`); error.status = status;
  assert.equal(classifyGatewayError(error), expected);
}
assert.equal(classifyGatewayError(new Error("fetch failed ENETUNREACH")), "TRANSPORT_DEGRADED");

const secretError = new Error("401 unauthorized token=sk_test_abcdefghijklmnopqrstuvwxyz"); secretError.status = 401;
const failed = await callReviewGateway({root,gatewayId:"bluesminds",model:"vision-qualified-candidate",userText:"x",env,requestJsonImpl:async()=>{throw secretError;}});
assert.equal(failed.errorClass, "AUTH_FAILED");
assert.equal(JSON.stringify(failed).includes("sk_test_abcdefghijklmnopqrstuvwxyz"), false, "provider error output must be secret-redacted");

fs.rmSync(root,{recursive:true,force:true});
console.log("test_review_gateway_contracts: PASS (trusted destinations, dynamic catalogs, explicit model identity, bounded images, funding/qualification separation, secret-safe errors)");
