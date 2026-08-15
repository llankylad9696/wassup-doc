#!/usr/bin/env node
import path from "node:path";
import http from "node:http";
import {fileURLToPath} from "node:url";
import {readJson} from "./lib/files.mjs";
import {requestJson} from "./lib/http.mjs";
import {supportedProviderIds} from "./lib/provider_clients.mjs";
import {assessProviderCoverage,coverageStampBinding} from "./lib/provider_essentiality.mjs";

function assert(condition, message) { if (!condition) throw new Error(message); }

export function testProviderCoverageRegression() {
  const registry={providers:[
    {id:"provider-a",enabled:true,required:true,tier:"open-media-api",capabilities:["image"]},
    {id:"provider-b",enabled:true,required:true,tier:"open-media-api",capabilities:["image"]},
  ]};
  const item={name:"coverage-shot",mediaType:"image",tier:"open-media-api",outcome:"selected"};
  const plan={items:[item]}, planSha256="current-plan";
  const currentBatch={planSha256,items:{"coverage-shot":{candidates:[
    {id:"1"},{id:"2"},{id:"3"},{id:"4"},
  ]}}};
  const staleBatch={...currentBatch,planSha256:"stale-plan"};
  const assess=args=>assessProviderCoverage({registry,plan,planSha256,...args});

  assert(!assess({priorCandidates:null,liveProviderIds:new Set()}).ok,
    "all offline relevant providers without current candidates must fail coverage");
  assert(assess({priorCandidates:null,liveProviderIds:new Set(["provider-a"])}).ok,
    "one live relevant provider must cover an item for fresh sourcing");
  assert(assess({priorCandidates:currentBatch,liveProviderIds:new Set()}).ok,
    "a current-plan candidate batch at the comparison floor must cover an offline item");
  assert(!assess({priorCandidates:staleBatch,liveProviderIds:new Set()}).ok,
    "stale-plan candidates must not cover an offline item");
  const onlineCoverage=assess({priorCandidates:null,liveProviderIds:new Set(["provider-a"])});
  const binding=coverageStampBinding({episode:"EP###",planSha256,priorCandidatesSha256:null,coverage:onlineCoverage,liveProviderIds:new Set(["provider-a"])});
  assert(JSON.stringify(binding)===JSON.stringify({episode:"EP###",planSha256,priorCandidatesSha256:null,liveProviderIds:["provider-a"],selectedItemCount:1,coveredItemCount:1,uncoveredItemCount:0}),
    "coverage binding must bind the episode, current plan, prior batch, live route set, and collective result");
  return {cases:5};
}

export function testProviderContracts(root = process.cwd()) {
  const registry = readJson(path.join(root,"build","config","provider_registry.json"));
  const contracts = readJson(path.join(root,"build","config","provider_contracts.json"));
  const errors = [];
  const requiredFields = ["endpoint","officialDocs","auth","mediaTypes","responseShape","pagination","directMedia","rightsPolicy"];
  const sourceProviders = registry.providers.filter(provider => provider.enabled && provider.tier !== "generated-last");
  const registryIds = new Set(registry.providers.map(provider => provider.id));
  const adapters = new Set(supportedProviderIds);

  for (const provider of registry.providers) {
    const contract = contracts.providers?.[provider.id];
    if (!contract) { errors.push(`${provider.id}: missing provider contract`); continue; }
    for (const field of requiredFields) { const v = contract[field]; if (v == null || v === "" || (Array.isArray(v) && !v.length) || (typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length)) errors.push(`${provider.id}: contract.${field} missing`); }
    const declared = new Set(contract.mediaTypes || []);
    for (const capability of provider.capabilities || []) if (!declared.has(capability)) errors.push(`${provider.id}: registry capability ${capability} absent from contract.mediaTypes`);
    // http:// endpoints are checked too (2026-08-06): the pattern was https-only, so an internal or
    // test endpoint declared over http silently skipped host verification entirely. Non-URL
    // endpoint descriptors (yt-dlp invocation, agent-integrated) match neither scheme and are
    // still excluded, as before.
    // The `provider.id === "pixabay" && contractHost === "pixabay.com"` escape hatch that used to
    // live on this line is gone: the registry now records pixabay's host as pixabay.com, so the
    // exception matched nothing -- it was dead provider-specific special-casing in shared code.
    if (/^https?:\/\//.test(contract.endpoint) && provider.host !== "agent-integrated") {
      const contractHost = new URL(contract.endpoint.replace(/\{[^}]+\}/g,"search")).hostname;
      if (contractHost !== provider.host) errors.push(`${provider.id}: contract host ${contractHost} differs from registry host ${provider.host}`);
    }
  }
  // Orphan contracts: the loop above walks the REGISTRY, so a contract left behind for a provider
  // that has since been removed was never looked at -- stale config that nothing validates and
  // nothing would notice. Contracts and registry must be exactly the same provider set.
  for (const id of Object.keys(contracts.providers || {})) if (!registryIds.has(id)) errors.push(`${id}: provider_contracts.json defines a contract with no provider_registry.json entry`);
  for (const provider of sourceProviders) if (!adapters.has(provider.id)) errors.push(`${provider.id}: enabled search provider has no executable adapter`);
  for (const adapter of adapters) if (!registryIds.has(adapter)) errors.push(`${adapter}: executable adapter has no registry entry`);
  if (JSON.stringify(contracts.normalizedEnvelope) !== JSON.stringify(["candidates","totalAvailable","next","responseShape"])) errors.push("normalized provider envelope contract changed or is incomplete");

  if (errors.length) throw new Error(`PROVIDER CONTRACT TEST FAIL:\n- ${errors.join("\n- ")}`);
  const coverage=testProviderCoverageRegression();
  return {contracts:registry.providers.length,adapters:adapters.size,coverageCases:coverage.cases};
}

export async function testJsonBodyDeadlineRegression() {
  const server=http.createServer((_request,response)=>{
    response.writeHead(200,{"content-type":"application/json"});
    response.flushHeaders();
    // Deliberately never finish the body. The request deadline must abort this state instead of
    // leaving candidate generation alive forever behind a healthy stage-runner heartbeat.
  });
  await new Promise((resolve,reject)=>{
    server.once("error",reject);
    server.listen(0,"127.0.0.1",resolve);
  });
  const address=server.address(), started=Date.now();
  let failure=null;
  try {
    await requestJson(`http://127.0.0.1:${address.port}/stalled-json`,{},80,1);
  } catch (error) {
    failure=error;
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve=>server.close(resolve));
  }
  const elapsed=Date.now()-started;
  assert(failure,"a JSON response that stalls after headers must fail its request deadline");
  assert(failure.name==="AbortError"||/abort/i.test(String(failure.message)),`stalled JSON body must fail as an abort, got ${failure.name}: ${failure.message}`);
  assert(elapsed<1000,`stalled JSON body exceeded its bounded deadline (${elapsed}ms)`);
  return {cases:1};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = testProviderContracts();
  const transport=await testJsonBodyDeadlineRegression();
  console.log(`PROVIDER CONTRACT TEST PASS: ${result.contracts} contracts, ${result.adapters} executable search adapters, ${result.coverageCases} coverage regressions, and ${transport.cases} transport regression verified.`);
}
