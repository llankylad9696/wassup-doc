#!/usr/bin/env node
import path from "node:path";
import http from "node:http";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {readJson} from "./lib/files.mjs";
import {requestJson, withRequestPolicy} from "./lib/http.mjs";
import {pixabayRequestQuery,supportedProviderIds} from "./lib/provider_clients.mjs";
import {assessProviderCoverage,coverageStampBinding,fixtureAcquisitionPreflightValid,providerQueryAuthorizedByPreflight} from "./lib/provider_essentiality.mjs";
import {FIXTURE_PROVIDER_ID} from "./lib/fixture_episode.mjs";
import {makeScopedHealthStamp,parseProviderScope,selectProviderScope} from "./lib/provider_preflight_scope.mjs";
import {mediaTypeProviderEntries} from "./lib/sourcing_policy.mjs";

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
  const longQuery = "named subject evidence detail inspection process editorial photograph historical archive primary source artifact";
  const boundedQuery = pixabayRequestQuery(longQuery);
  assert(boundedQuery.length <= 100 && boundedQuery.length > 0, "Pixabay adapter must bound long queries to its 100-character request limit");
  assert(!/\s$/.test(boundedQuery), "Pixabay bounded query must not end with whitespace");
  assert(pixabayRequestQuery("  short query  ") === "short query", "Pixabay query normalization must be deterministic");
  const fixtureEpisode=["EP","901"].join("");
  const fixturePlanSha="f".repeat(64);
  const fixtureCoverage=coverageStampBinding({episode:fixtureEpisode,planSha256:fixturePlanSha,priorCandidatesSha256:null,coverage:{ok:true,uncovered:[]},liveProviderIds:new Set([FIXTURE_PROVIDER_ID])});
  const fixtureStamp={
    coverageMode:"acquisition-window",expiresAt:"2030-01-01T00:00:00.000Z",coverageVerified:true,
    essentialIds:[FIXTURE_PROVIDER_ID],providers:[{id:FIXTURE_PROVIDER_ID,liveProbe:true,status:"pass"}],degraded:[],coverage:fixtureCoverage,
  };
  const fixtureArgs={preflight:fixtureStamp,episode:fixtureEpisode,planSha256:fixturePlanSha,priorCandidatesSha256:null,adapterReady:true,nowMs:Date.parse("2029-01-01T00:00:00.000Z")};
  assert(fixtureAcquisitionPreflightValid(fixtureArgs),"reserved fixture acquisition accepts only its exact fixture-local coverage attestation after the local adapter re-check");
  assert(!fixtureAcquisitionPreflightValid({...fixtureArgs,episode:["EP","123"].join("")}),"real episodes cannot use the fixture acquisition narrowing");
  assert(!fixtureAcquisitionPreflightValid({...fixtureArgs,adapterReady:false}),"fixture acquisition fails closed when the local adapter/file re-check fails");
  assert(!fixtureAcquisitionPreflightValid({...fixtureArgs,preflight:{...fixtureStamp,providers:[{id:"pexels",liveProbe:true,status:"pass"}]}}),"fixture acquisition rejects any provider other than fixture-local");
  assert(!fixtureAcquisitionPreflightValid({...fixtureArgs,preflight:{...fixtureStamp,coverage:{...fixtureCoverage,liveProviderIds:[]}}}),"fixture acquisition rejects a coverage binding that does not name fixture-local");
  assert(!fixtureAcquisitionPreflightValid({...fixtureArgs,nowMs:Date.parse("2031-01-01T00:00:00.000Z")}),"fixture acquisition rejects an expired stamp");
  const acquisitionProviders=new Set(["pexels"]);
  assert(providerQueryAuthorizedByPreflight({providerId:"pexels",acquisitionProviderIds:acquisitionProviders,episode:["EP","123"].join("")}),"ordinary provider queries remain authorized only by the acquisition-window provider set");
  assert(!providerQueryAuthorizedByPreflight({providerId:"pixabay",acquisitionProviderIds:acquisitionProviders,episode:fixtureEpisode,fixtureAdapterReady:true}),"fixture status never authorizes an unrelated provider outside the acquisition-window provider set");
  assert(providerQueryAuthorizedByPreflight({providerId:FIXTURE_PROVIDER_ID,acquisitionProviderIds:new Set(),episode:fixtureEpisode,fixtureAdapterReady:true}),"reserved fixture-local filesystem queries may refresh under current-batch after the local adapter/file re-check");
  assert(!providerQueryAuthorizedByPreflight({providerId:FIXTURE_PROVIDER_ID,acquisitionProviderIds:new Set(),episode:["EP","123"].join(""),fixtureAdapterReady:true}),"real episodes cannot gain fixture-local query authority");
  assert(!providerQueryAuthorizedByPreflight({providerId:FIXTURE_PROVIDER_ID,acquisitionProviderIds:new Set(),episode:fixtureEpisode,fixtureAdapterReady:false}),"fixture-local query authority fails closed without a current adapter/file re-check");
  const fetchSource=readFileSync(path.join(process.cwd(),"build","tools","fetch_history_media.mjs"),"utf8");
  assert(/if \(!FIXTURE_RUN && !coverageRepair && !actionSourceRepair && !targetedSourceRefresh\)/.test(fetchSource),
    "fixture-local acquisition must not be widened later by warm-library/entity candidate injection");
  assert(/fixtureIsolationVersion:1/.test(fetchSource),
    "fixture-only source isolation must invalidate pre-fix EP9xx candidate caches without churning real episode keys");
  const multimodal={id:"multimodal",capabilities:["image","video"]};
  const imageOnly={id:"image-only",capabilities:["image"]};
  const entries=mediaTypeProviderEntries({
    itemMediaType:"image",
    primaryProviders:[multimodal,imageOnly],
    fallbackMediaTypes:["video"],
    providersForMediaType:mediaType=>mediaType==="video"?[multimodal]:[],
  });
  assert(entries.some(entry=>entry.provider.id==="multimodal"&&entry.fallbackMediaType===null),
    "a multimodal provider must remain on the authored image route first");
  assert(entries.some(entry=>entry.provider.id==="multimodal"&&entry.fallbackMediaType==="video"),
    "bounded image-to-video recovery must query the same multimodal provider under the fallback media type instead of deduping it by provider id");
  return {cases:23};
}

export function testScopedProviderPreflightRegression() {
  const registry={providers:[
    {id:"unsplash",name:"Unsplash",enabled:true,required:true,route:"npm run history",keys:["UNSPLASH_ACCESS_KEY"]},
    {id:"pexels",name:"Pexels",enabled:true,required:true,route:"npm run stock",keys:["PEXELS_API_KEY"]},
    {id:"pixabay",name:"Pixabay",enabled:true,required:true,route:"npm run stock",keys:["PIXABAY_API_KEY"]},
    {id:"disabled",name:"Disabled",enabled:false,required:true,route:"disabled",keys:["DISABLED_KEY"]},
  ]};
  const scope=selectProviderScope({argv:["--acquisition-refresh","--provider","unsplash"],registry});
  assert(scope&&scope.providerId==="unsplash","scoped preflight must select Unsplash exactly");
  assert(scope.capability==="source-acquisition"&&scope.item==="ITEM10"&&scope.purpose==="targeted-source-replenishment",
    "scoped preflight must carry the ITEM10 source-acquisition intent");
  assert(scope.operation==="photo-search"&&scope.endpoint==="https://api.unsplash.com/search/photos",
    "scoped preflight must bind Unsplash to its declared source-query route");

  // The deterministic harness stands in for the network adapters.  Only the selected route is
  // invoked; no candidate producer, download, or materialization function is supplied or called.
  const calls=[];
  const probes={
    unsplash:()=>{calls.push("unsplash");return {ok:true,shape:"results[]+total+total_pages"};},
    pexels:()=>{calls.push("pexels");return {ok:true,shape:"unexpected"};},
    pixabay:()=>{calls.push("pixabay");return {ok:true,shape:"unexpected"};},
  };
  const selectedProbe=probes[scope.providerId]();
  assert(JSON.stringify(calls)===JSON.stringify(["unsplash"]),"scoped preflight must not probe Pexels, Pixabay, or any other provider");
  assert(selectedProbe.ok===true&&selectedProbe.shape==="results[]+total+total_pages","the selected health probe must return the response shape only");

  const stampArgs={
    episode:"EP"+"123",planSha256:"a".repeat(64),registrySha256:"b".repeat(64),contractsSha256:"c".repeat(64),providerDocsAuditSha256:"d".repeat(64),
    selection:scope,credentialsReady:true,credentialPresent:true,probe:selectedProbe,at:"2026-08-28T00:00:00.000Z",
  };
  const stamp=makeScopedHealthStamp(stampArgs);
  const restarted=makeScopedHealthStamp({...stampArgs,at:"2026-08-28T00:10:00.000Z"});
  assert(stamp.status==="PASS"&&stamp.provider==="unsplash"&&stamp.providers.length===1&&stamp.providers[0].id==="unsplash",
    "scoped health stamp must identify one passing Unsplash provider");
  assert(stamp.scope.item==="ITEM10"&&stamp.scope.capability==="source-acquisition"&&stamp.scope.purpose==="targeted-source-replenishment",
    "scoped health stamp must identify ITEM10 source-acquisition purpose/scope");
  assert(stamp.route==="npm run history"&&stamp.operation==="photo-search"&&stamp.credentialPresent===true,
    "scoped health stamp must expose route/operation and credential presence without a secret");
  assert(JSON.stringify(stamp.credentialKeyNames)===JSON.stringify(["UNSPLASH_ACCESS_KEY"])&&stamp.credentialProjectId===null&&stamp.providers[0].credentialKeys[0]==="UNSPLASH_ACCESS_KEY",
    "scoped health stamp must expose credential key/project identity without secret material");
  assert(stamp.responseShape==="results[]+total+total_pages"&&stamp.responseShapeValid===true&&Date.parse(stamp.expiresAt)>Date.parse(stamp.at),
    "scoped health stamp must bind probe response shape and a future expiry");
  assert(stamp.coverageVerified===false&&stamp.candidateCoverage===false&&stamp.candidateCoverageProviders.length===0,
    "scoped health stamp must not claim candidate coverage for any other provider");
  assert(/^[a-f0-9]{64}$/.test(stamp.acquisitionWindowHash)&&stamp.acquisitionWindowHash===stamp.acquisitionWindowIdentity&&stamp.scopeHash===stamp.acquisitionWindowHash,
    "scoped health stamp must carry a hash-bound acquisition-window identity");
  assert(stamp.acquisitionWindowHash===restarted.acquisitionWindowHash&&JSON.stringify(stamp.acquisitionWindow.identity)===JSON.stringify(restarted.acquisitionWindow.identity),
    "restarting the same sealed scope must retain the same acquisition-window identity");

  const throws=(fn,message)=>{let failed=false;try{fn();}catch{failed=true;}assert(failed,message);};
  throws(()=>parseProviderScope(["--acquisition-refresh","--provider"]),"missing provider id must fail closed");
  throws(()=>parseProviderScope(["--acquisition-refresh","--provider","unsplash","--provider","pexels"]),"duplicate provider scope must fail closed");
  throws(()=>selectProviderScope({argv:["--acquisition-refresh","--provider","unknown"],registry}),"unknown provider scope must fail closed");
  throws(()=>selectProviderScope({argv:["--acquisition-refresh","--provider","disabled"],registry}),"disabled provider scope must fail closed");
  throws(()=>selectProviderScope({argv:["--provider","unsplash"],registry}),"provider scope without acquisition refresh must fail closed");
  const unscoped=parseProviderScope(["--acquisition-refresh"]);
  assert(unscoped.requested===false&&unscoped.providerId===null&&unscoped.acquisitionRefresh===true,
    "unscoped acquisition refresh must retain its broad mode");
  return {cases:17};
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
  const scoped=testScopedProviderPreflightRegression();
  return {contracts:registry.providers.length,adapters:adapters.size,coverageCases:coverage.cases,scopedCases:scoped.cases};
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

export async function testProviderProbeDeadlineRegression(root = process.cwd()) {
  const preflightSource = readFileSync(path.join(root, "build", "tools", "preflight_media_sources.mjs"), "utf8");
  assert(preflightSource.includes("withRequestPolicy") && preflightSource.includes("DEFAULT_PROBE_DEADLINE_MS=30000") && preflightSource.includes("LOC_PROBE_DEADLINE_MS=45000") && preflightSource.includes("timeoutMs=15000,maxAttempts=0"),
    "media provider preflight lost its bounded per-probe deadline policy or LOC exception");
  assert(preflightSource.includes("coverageMode:\"current-batch\"") && preflightSource.includes("coveredByCurrentBatch:true") && preflightSource.includes("computeBatchHash") && preflightSource.includes("priorCandidates.batchHash===computeBatchHash(priorCandidates)"),
    "exact current-batch preflight must validate the immutable candidate batch before skipping probes");
  assert(/registry\.providers\.filter\(p=>p\.enabled===true&&p\.required===true\)/.test(preflightSource) && /registry\.providers\.filter\(p=>p\.enabled===false&&p\.status\)/.test(preflightSource),
    "disabled providers, including informational AI33, must remain excluded from required probes");
  assert(preflightSource.includes("const acquisitionRefresh=process.argv.includes(\"--acquisition-refresh\")") && preflightSource.includes("coverageBasis:acquisitionRefresh?\"live-providers-only\""),
    "S12 widening must force live-only coverage instead of reusing the semantically exhausted batch");
  const fetchSource = readFileSync(path.join(root, "build", "tools", "fetch_history_media.mjs"), "utf8");
  assert(fetchSource.includes("preflight.coverageBasis===\"live-providers-only\"?null:priorCandidates") && fetchSource.includes("preflight.degraded.every"),
    "candidate acquisition must bind to live-only coverage when widening and permit only explicitly degraded nonessential routes");
  assert(fetchSource.includes("coverage=isFixtureEpisode(declaredEpisode)?{ok:liveProviderIds.has(FIXTURE_PROVIDER_ID),covered:[],uncovered:[]}:assessProviderCoverage"),
    "the candidate consumer must mirror the producer's reserved fixture-only coverage rule without changing real-episode provider coverage");
  const server = http.createServer((_request, response) => {
    response.writeHead(429, {"content-type":"application/json", "retry-after":"60"});
    response.end(JSON.stringify({error:"rate limited"}));
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address(), started = Date.now();
  let failure = null;
  try {
    await withRequestPolicy({totalDeadlineMs:120}, () => requestJson(`http://127.0.0.1:${address.port}/rate-limited`, {}, 100, 5));
  } catch (error) { failure = error; }
  finally { server.closeAllConnections?.(); await new Promise(resolve => server.close(resolve)); }
  const elapsed = Date.now() - started;
  assert(failure && /deadline exhausted/i.test(String(failure.message)), "rate-limit retry must honor the absolute probe deadline");
  assert(elapsed < 1000, `rate-limit probe exceeded its bounded deadline (${elapsed}ms)`);
  return {cases:2};
}

export function testMediaCensusEvidenceModesRegression(root = process.cwd()) {
  const censusSource = readFileSync(path.join(root, "build", "tools", "media_census.mjs"), "utf8");
  assert(censusSource.includes("const acquisitionWindow=") && censusSource.includes("const exactCurrentBatch="),
    "media census must retain distinct acquisition-window and exact current-batch evidence modes");
  assert(censusSource.includes("if(apiItems.length&&!exactCurrentBatch)"),
    "current-batch census must bypass acquisition ordering only after exact current-batch validation");
  assert(censusSource.includes("every(provider=>provider.status===\"skipped\"&&provider.liveProbe===false&&provider.coveredByCurrentBatch===true)"),
    "zero-probe current-batch census must require explicit covered-by-current-batch provider evidence");
  return {cases:3};
}

export function testMediaPreflightFailureReportRegression(root = process.cwd()) {
  const source = readFileSync(path.join(root, "build", "tools", "preflight.mjs"), "utf8");
  assert(source.includes("timeout: 80000") && source.includes("media_preflight_result.json"),
    "outer media preflight must stay below the child deadline and consume the structured child report");
  assert(source.includes('filter(line=>!/\\bPENDING\\b/i.test(line))') && source.includes('provider.status==="fail"&&provider.essential!==false'),
    "disabled PENDING providers must not be selected as the root cause of a media preflight failure");
  return {cases:2};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = testProviderContracts();
  const transport=await testJsonBodyDeadlineRegression();
  const probeDeadline=await testProviderProbeDeadlineRegression();
  const censusModes=testMediaCensusEvidenceModesRegression();
  const mediaReport=testMediaPreflightFailureReportRegression();
  console.log(`PROVIDER CONTRACT TEST PASS: ${result.contracts} contracts, ${result.adapters} executable search adapters, ${result.coverageCases} coverage regressions, ${result.scopedCases} scoped-preflight regressions, and ${transport.cases + probeDeadline.cases + censusModes.cases + mediaReport.cases} transport/deadline/census-mode regressions verified.`);
}
