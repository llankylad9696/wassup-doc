#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  OPENROUTER_SHADOW_MAX_CASES,
  OPENROUTER_SHADOW_MODEL,
  runOpenRouterShadowAnalysis,
  runOpenRouterShadowCanary,
  openRouterShadowCanPruneFrontier,
  openRouterShadowMayAuthorEvidence,
  openRouterShadowReviewerQuorumEligible,
} from "./lib/openrouter_shadow.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("openrouter-shadow-");
const priorKey = process.env.OPENROUTER_API_KEY;
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const media = [{mimeType: "image/png", base64: png}];
const authority = () => ({authority: "delegated-by-user", provider: "openrouter", purpose: "candidate-review-shadow"});
let calls = 0;
let concurrent = 0;
let maxConcurrent = 0;
const requestJsonImpl = async (_url, options) => {
  calls += 1;
  concurrent += 1;
  maxConcurrent = Math.max(maxConcurrent, concurrent);
  try {
    const body = JSON.parse(options.body);
    assert.equal(body.model, OPENROUTER_SHADOW_MODEL);
    assert.equal(body.messages[0].content[1].type, "image_url");
    assert.match(body.messages[0].content[1].image_url.url, /^data:image\/png;base64,/);
    assert.match(String(options.headers.authorization), /^Bearer /);
    await new Promise(resolve => setTimeout(resolve, 5));
    return {id: `fixture-${calls}`, model: OPENROUTER_SHADOW_MODEL, choices: [{message: {content: '{"semanticMatch":true,"candidateId":"model-must-not-author"}'}, finish_reason: "stop"}], usage: {prompt_tokens: 3, completion_tokens: 2, total_tokens: 5}};
  } finally { concurrent -= 1; }
};

try {
  delete process.env.OPENROUTER_API_KEY;
  const missing = await runOpenRouterShadowAnalysis({root, episode: "EP-FIXTURE", prompt: "missing key", media, providerMaxOutputTokens: 1200, authorityResolver: authority, requestJsonImpl});
  assert.equal(missing.ok, false);
  assert.equal(missing.errorClass, "credential-missing");
  assert.equal(missing.reviewerQuorumEligible, false);
  assert.equal(calls, 0, "missing OpenRouter key must fail closed before network dispatch");

  process.env.OPENROUTER_API_KEY = "fixture-openrouter-key";
  const denied = await runOpenRouterShadowAnalysis({root, episode: "EP-FIXTURE", prompt: "denied", media, providerMaxOutputTokens: 1200, authorityResolver: () => null, requestJsonImpl});
  assert.equal(denied.ok, false);
  assert.equal(denied.status, "deferred");
  assert.equal(denied.errorClass, "transmission-authorization-required");
  assert.equal(calls, 0, "credential alone must not grant media transmission authority");

  const accepted = await runOpenRouterShadowAnalysis({root, episode: "EP-FIXTURE", prompt: "authorized shadow", media, providerMaxOutputTokens: 1200, authorityResolver: authority, requestJsonImpl});
  assert.equal(accepted.ok, true);
  assert.equal(accepted.value.authority, "assist-only");
  assert.equal(accepted.value.authoritative, false);
  assert.equal(accepted.value.evidenceAdmission, false);
  assert.equal(accepted.value.reviewerQuorumEligible, false);
  assert.equal(accepted.value.canPruneFrontier, false);
  assert.match(accepted.identity.input.hash, /^[a-f0-9]{64}$/);
  assert.equal(accepted.quota.usage.totalTokens, 5);
  assert.equal(calls, 1);

  const [first, second] = await Promise.all([
    runOpenRouterShadowAnalysis({root, episode: "EP-FIXTURE", prompt: "concurrency a", media, providerMaxOutputTokens: 1200, authorityResolver: authority, requestJsonImpl}),
    runOpenRouterShadowAnalysis({root, episode: "EP-FIXTURE", prompt: "concurrency b", media, providerMaxOutputTokens: 1200, authorityResolver: authority, requestJsonImpl}),
  ]);
  assert.equal([first, second].filter(result => result.ok).length, 1, "shadow lane must allow one in-flight call");
  assert.equal([first, second].filter(result => result.errorClass === "concurrency-cap").length, 1, "second concurrent call must defer at the lane cap");
  assert.equal(maxConcurrent, 1);

  const fixtureCases = Array.from({length: OPENROUTER_SHADOW_MAX_CASES + 2}, (_, index) => ({episode: "EP-FIXTURE", prompt: `canary ${index}`, media, providerMaxOutputTokens: 1200}));
  const canary = await runOpenRouterShadowCanary({root, cases: fixtureCases, authorityResolver: authority, requestJsonImpl});
  assert.equal(canary.caseCount, OPENROUTER_SHADOW_MAX_CASES);
  assert.equal(canary.ok, true);
  assert.equal(canary.authoritative, false);
  assert.equal(canary.evidenceAdmission, false);
  assert.equal(calls, 1 + 1 + OPENROUTER_SHADOW_MAX_CASES, "bounded canary should make exactly one request per case");
  assert.equal(openRouterShadowMayAuthorEvidence(), false);
  assert.equal(openRouterShadowCanPruneFrontier(), false);
  assert.equal(openRouterShadowReviewerQuorumEligible(), false);
  console.log("openrouter shadow tests: ok");
} finally {
  if (priorKey === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = priorKey;
  removeTempDirSafe(root);
}
