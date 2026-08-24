import assert from "node:assert/strict";
import fs from "node:fs";
import {buildInventory} from "./refresh_omniroute_free_inventory.mjs";

const fixtures = {
  "/api/providers": [{id: "gemini-main", provider: "gemini", testStatus: "active", quotaVisible: true}, {id: "nvidia", provider: "nvidia", testStatus: "active"}],
  "/api/keys": [{id: "redacted-key", quotaVisible: true}],
  "/api/combos": [],
  "/api/monitoring/health": {status: "healthy", activeConnections: 2, circuitBreakers: {open: 0}},
  "/v1/models": {data: [
    {id: "openrouter/google/gemma-4-31b-it:free"},
    {id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning"},
    {id: "gemini/gemini-embedding-2"},
    {id: "auto/best"},
  ]},
};
const inventory = await buildInventory({now: new Date("2026-08-23T00:00:00.000Z"), fetchImpl: async url => {
  const key = new URL(url).pathname;
  const value = fixtures[key];
  return {ok: value !== undefined, status: value === undefined ? 404 : 200, text: async () => JSON.stringify(value)};
}});
assert.equal(inventory.transmissionOpened, false);
assert.equal(inventory.routingMutation, false);
assert.equal(inventory.defaultRouteState, "DISABLED_UNQUALIFIED");
assert.equal(inventory.opaqueAutoRouting, "forbidden");
assert.equal(inventory.providerDocumentation.opaqueAutoRouting, "forbidden");
assert.equal(inventory.providerDocumentation.stale, false);
assert.equal(inventory.providerDocumentation.staleAfterSeconds, 604800);
assert.equal(inventory.connections.count, 2);
assert.equal(inventory.keyMetadata.count, 1);
assert.equal(inventory.combos.count, 0);
assert.equal(inventory.catalog.count, 4);
assert.equal(inventory.catalog.freeCandidateCount, 3);
assert(inventory.freeCandidates.every(row => row.enabled === false && row.qualificationStatus === "unqualified"));
assert(inventory.freeCandidates.some(row => row.modelId.endsWith(":free")));
assert(inventory.freeCandidates.some(row => row.modelId.includes("nemotron-3-nano-omni")));
for (const [provider, source] of Object.entries(inventory.providerDocumentation.sources)) {
  assert.match(source.verifiedAt, /^2026-08-24$/);
  assert.equal(source.staleAfterSeconds, 604800, `${provider} source freshness missing`);
  assert.equal(typeof source.resetSemantics, "string", `${provider} reset semantics missing`);
  assert.equal(typeof source.freeStatus, "string", `${provider} free status missing`);
}
const docs = inventory.providerDocumentation.sources;
const geminiExamples = docs.gemini.publishedExamples;
assert.equal(geminiExamples.find(row => row.modelId === "gemini-2.5-flash").freeStandardModalities.join(","), "text,image,video,audio");
assert.equal(geminiExamples.find(row => row.modelId === "gemini-2.5-flash-lite").freeStandardModalities.join(","), "text,image,video");
const geminiNativeAudio = geminiExamples.find(row => row.modelId === "gemini-2.5-flash-native-audio-preview-12-2025");
assert.deepEqual(geminiNativeAudio.freeInputModalities, ["audio", "video", "text"]);
assert.deepEqual(geminiNativeAudio.freeOutputModalities, ["audio", "text"]);
assert.equal(geminiNativeAudio.structuredOutputs, "unsupported");
assert(geminiExamples.every(row => !String(row.modelId || "").includes("gemini-3")), "free examples must not overstate future model names");

const nvidiaExamples = docs.nvidia.publishedExamples;
assert.equal(nvidiaExamples[0].filter, "Free Endpoint");
assert.equal(nvidiaExamples[0].asOf, "2026-08-24");
assert.equal(nvidiaExamples[0].endpointCount, 58);
assert(docs.nvidia.urls.includes("https://docs.api.nvidia.com/nim/docs/api-quickstart"));
assert(docs.nvidia.urls.includes("https://build.nvidia.com/settings/api-key"));
assert(docs.nvidia.urls.some(url => url.includes("NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf")));
assert(!docs.nvidia.urls.some(url => url.includes("forums.developer.nvidia.com")), "NVIDIA registry must use official docs, not forum claims");

const groqExamples = docs.groq.publishedExamples;
assert.equal(groqExamples.find(row => row.modelId === "openai/gpt-oss-120b").rpm, 30);
assert.equal(groqExamples.find(row => row.modelId === "openai/gpt-oss-120b").tpm, "8K");
assert.equal(groqExamples.find(row => row.modelId === "whisper-large-v3").ash, "7.2K");
assert.equal(docs.groq.rateLimitHeaders.scope, "organization-model");
assert(docs.groq.rateLimitHeaders.telemetry.includes("x-ratelimit-remaining-tokens"));

const cerebrasExamples = docs.cerebras.publishedExamples;
for (const modelId of ["gpt-oss-120b", "gemma-4-31b"]) {
  const example = cerebrasExamples.find(row => row.modelId === modelId);
  assert.equal(example.rpm, 5);
  assert.equal(example.tpm, "30K");
  assert.equal(example.tph, "1M");
  assert.equal(example.tpd, "1M");
  assert.equal(example.imageRequestsPerRequest, 2);
  assert.equal(example.imageMaxMegabytes, 4);
}
assert.equal(docs.cerebras.freeTrial.creditsUsd, 5);
assert.equal(docs.cerebras.freeTrial.expiresAfterDays, 30);
assert.equal(docs.cerebras.freeTrial.permanentFreeTier, false);
assert.match(docs.cerebras.imagePayloadDocumentation, /4 MB.*10 MB/i);
assert.equal(docs.cerebras.limits.rpd, "not-published-in-free-trial-table");

assert.equal(docs.openrouter.accountScope, "global-account");
assert.match(docs.openrouter.keyPolicy, /do not multiply/i);
assert.equal(docs.openrouter.publishedExamples.find(row => row.accountState === "free account").rpd, 50);
assert.equal(docs.openrouter.publishedExamples.find(row => row.accountState === "free account").rpm, 20);
assert.equal(docs.openrouter.publishedExamples.find(row => row.creditsThresholdUsd === 10).rpd, 1000);
assert(docs.openrouter.urls.includes("https://openrouter.ai/blog/tutorials/free-llm-apis-compared/"));
assert.match(docs.antigravity.freeTier, /weekly refresh/i);
assert.equal(docs.antigravity.limits.rpm, "not-published");
assert.equal(docs.bluesminds.publishedExamples[0].rpm, 20);
assert.equal(docs.bluesminds.publishedExamples[0].rpd, 300);
assert.equal(docs.bluesminds.freeStatus, "conditional");
assert.equal(docs.agentrouter.freeStatus, "not-free");
assert.equal(docs.agentrouter.limits.rpm, "not-published");
assert.match(inventory.evidenceHash, /^[a-f0-9]{64}$/);
assert(!JSON.stringify(inventory).includes("redacted-secret"));
console.log("test_omniroute_free_inventory: PASS (read-only discovery, documented limits, disabled-by-default candidates, no secret or routing mutation)");
