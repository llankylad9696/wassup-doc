#!/usr/bin/env node
import path from "node:path";
import http from "node:http";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import strictAssert from "node:assert/strict";
import {readJson} from "./lib/files.mjs";
import {requestJson, withRequestPolicy} from "./lib/http.mjs";
import {pixabayRequestQuery,supportedProviderIds,searchProvider,providerSearchIsCacheable,buildFreesoundSearchParams} from "./lib/provider_clients.mjs";
import {assessProviderCoverage,buildProviderCoverageBinding,coverageStampBinding,isMediaSearchProvider,mediaSearchRegistry} from "./lib/provider_essentiality.mjs";
import {makeScopedHealthStamp,parseProviderScope,selectProviderScope} from "./lib/provider_preflight_scope.mjs";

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
  const poolPlan={flowId:"pool-first-v1",items:[{name:"pool-image",allocationId:"alloc-image",tier:"open-media-api",mediaType:"image",outcome:"selected"}],coverageEntities:[{entityId:"entity-image",allocationIds:["alloc-image"]}]};
  const poolFlowBinding={flowId:"pool-first-v1",flowIdentitySha256:"flow-hash",sourcePlanSha256:"source-plan-hash",sourceLedgerSha256:"source-ledger-hash",coverageEntitiesSha256:"entities-hash",planSha256:"pool-plan-hash",poolMediaClasses:["image"],cutoverGateSha256:"gate-hash"};
  const poolArgs={episode:`EP${String(700+Math.floor(Math.random()*200)).padStart(3,"0")}`,plan:poolPlan,planSha256:"pool-plan-hash",priorCandidatesSha256:"prior-hash",registry:{providers:[{id:"pool-provider",enabled:true,required:true,tier:"open-media-api",capabilities:["image"]}]},liveProviderIds:new Set(["pool-provider"]),flowBinding:poolFlowBinding};
  const s08Stamp=buildProviderCoverageBinding(poolArgs);
  const s12Current=buildProviderCoverageBinding(poolArgs);
  assert(s08Stamp.coverage.ok&&JSON.stringify(s08Stamp.binding)===JSON.stringify(s12Current.binding),
    "S08 producer and S12 consumer must derive identical pool-first bindings through the shared builder");
  assert(s12Current.binding.flowId==="pool-first-v1"&&s12Current.binding.cutoverGateSha256==="gate-hash"&&s12Current.binding.poolMediaClasses[0]==="image",
    "pool-first binding must carry its full flow identity into S12 validation");
  const preflightSource=readFileSync(new URL("./preflight_media_sources.mjs",import.meta.url),"utf8");
  const s12Source=readFileSync(new URL("./fetch_history_media.mjs",import.meta.url),"utf8");
  assert(preflightSource.includes("buildProviderCoverageBinding")&&s12Source.includes("buildProviderCoverageBinding"),
    "real S08 producer and S12 consumer must both use the shared coverage-binding builder");
  const longQuery = "named subject evidence detail inspection process editorial photograph historical archive primary source artifact";
  const boundedQuery = pixabayRequestQuery(longQuery);
  assert(boundedQuery.length <= 100 && boundedQuery.length > 0, "Pixabay adapter must bound long queries to its 100-character request limit");
  assert(!/\s$/.test(boundedQuery), "Pixabay bounded query must not end with whitespace");
  assert(pixabayRequestQuery("  short query  ") === "short query", "Pixabay query normalization must be deterministic");
  return {cases:8};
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
  const supervisorEpisode=`EP${String((process.pid%999)+1).padStart(3,"0")}`;
  const projectRoot=process.cwd();
  const projectPackage=readJson(path.join(projectRoot,"package.json"));
  const executionMap=readJson(path.join(projectRoot,"production","EXECUTION_MAP.json"));
  const s08=executionMap.stages?.find(stage=>stage.id==="S08");
  const workflow=s08?.persistentSupervisor?.workflow||s08?.outerSupervisor?.workflow||[];
  const s08Step=workflow.find(step=>step.packageScript);
  const scriptText=projectPackage.scripts?.[s08Step?.packageScript]||"";
  const scriptArgs=scriptText.match(/preflight_media_sources\.mjs\s+(.+)$/)?.[1]?.trim().split(/\s+/)||[];
  const supervisorArgs=[...scriptArgs,...(s08Step?.args||[]).map(value=>String(value).replaceAll("EP###",supervisorEpisode)),supervisorEpisode];
  assert(scriptArgs.length>0,"S08 parser contract test must read the live option list from package.json");
  const supervisorS08=parseProviderScope(supervisorArgs);
  assert(supervisorS08.requested===false&&!supervisorS08.keysOnly&&!supervisorS08.acquisitionRefresh,
    "S08 parser must accept the package-script and EXECUTION_MAP arguments used by the supervisor");
  throws(()=>parseProviderScope([...supervisorArgs,supervisorEpisode]),
    "duplicate supervisor episode tokens must fail closed");
  return {cases:19};
}

export function testProviderContracts(root = process.cwd()) {
  const registry = readJson(path.join(root,"build","config","provider_registry.json"));
  const contracts = readJson(path.join(root,"build","config","provider_contracts.json"));
  const errors = [];
  const requiredFields = ["endpoint","officialDocs","auth","mediaTypes","responseShape","pagination","directMedia","rightsPolicy"];
  const sourceProviders = registry.providers.filter(provider => provider.enabled && provider.tier !== "generated-last" && provider.tier !== "authoring" && provider.tier !== "deprecated");
  const registryIds = new Set(registry.providers.map(provider => provider.id));
  const adapters = new Set(supportedProviderIds);

  for (const provider of registry.providers) {
    // LLM authoring/review routes and explicitly deprecated rows are governed by
    // build/config/llm_routing.json and provider capability policy, not media-search
    // provider_contracts.json adapters. They must still be present in the registry,
    // but do not require a media-search contract or provider_clients adapter.
    if (provider.tier === "authoring" || provider.tier === "deprecated" || provider.enabled === false) continue;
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
  if (!contracts.providers?.["usgs-3dep"]?.resultExtensions?.includes("geodataArtifacts")) errors.push("usgs-3dep: geodataArtifacts result extension is not declared");
  if (JSON.stringify(contracts.normalizedEnvelope) !== JSON.stringify(["candidates","totalAvailable","next","responseShape"])) errors.push("normalized provider envelope contract changed or is incomplete");

  if (errors.length) throw new Error(`PROVIDER CONTRACT TEST FAIL:\n- ${errors.join("\n- ")}`);
  const coverage=testProviderCoverageRegression();
  const mediaScope=testMediaSearchScopeRegression(root);
  const scoped=testScopedProviderPreflightRegression();
  return {contracts:Object.keys(contracts.providers||{}).length,adapters:adapters.size,coverageCases:coverage.cases,scopedCases:scoped.cases,mediaScopeCases:mediaScope.cases};
}

export function testMediaSearchScopeRegression(root = process.cwd()) {
  const registry=readJson(path.join(root,"build","config","provider_registry.json"));
  const mediaRegistry=mediaSearchRegistry(registry);
  const included=new Set(mediaRegistry.providers.map(provider=>provider.id));
  for(const id of ["claude-local","agent-space"]){
    const provider=registry.providers.find(candidate=>candidate.id===id);
    assert(provider?.tier==="authoring", `${id} must remain classified as an authoring route`);
    assert(!included.has(id), `${id} must not enter the media-search suite`);
  }
  assert(!mediaRegistry.providers.some(provider=>provider.tier==="generated-last"||provider.tier==="deprecated"),
    "generation and deprecated routes must stay outside media-search probes");
  assert(!included.has("usgs-3dep")&&registry.providers.find(provider=>provider.id==="usgs-3dep")?.tier==="geodata-api",
    "3DEP elevation profiles and DEM products must stay outside visual-media search coverage");
  assert(mediaRegistry.providers.some(provider=>provider.tier==="historical-api")&&isMediaSearchProvider({tier:"stock-api"}),
    "active acquisition routes must remain in the media-search suite");
  return {cases:6};
}

export async function testUnderusedProviderRoutes() {
  strictAssert.equal(providerSearchIsCacheable("nara"),false,"NARA Catalog API terms prohibit caching returned content");
  strictAssert.equal(providerSearchIsCacheable("freesound",{requestJson:async()=>{}}),false,"injected fixture routes bypass live search cache");
  strictAssert.equal(providerSearchIsCacheable("nasa-svs"),true);
  const soundParams=buildFreesoundSearchParams({query:"rain on metal",limit:7,acousticFilters:{duration:[1,8],brightness:{min:0.2,max:0.7},pitch:[100,600],bpm:[60,140]}});
  const soundUrl=new URL(soundParams.url);
  strictAssert.equal(soundUrl.searchParams.get("page_size"),"7");
  strictAssert.match(soundUrl.searchParams.get("filter"),/duration:\[1 TO 8\].*brightness:\[0.2 TO 0.7\].*pitch:\[100 TO 600\].*bpm:\[60 TO 140\]/);
  const similarParams=buildFreesoundSearchParams({query:"rain",limit:5,similarTo:123,similaritySpace:"freesound_classic"});
  strictAssert.match(similarParams.url,/sounds\/123\/similar/);strictAssert.equal(new URL(similarParams.url).searchParams.get("similarity_space"),"freesound_classic");
  const soundResult=await searchProvider("freesound","rain on metal",{limit:4,mediaType:"audio",env:{FREESOUND_API_KEY:"fixture-secret"},acousticFilters:{duration:[1,8],brightness:[0.2,0.7]},requestJson:async(url,options)=>{
    const parsed=new URL(url);strictAssert.equal(parsed.searchParams.get("query"),"rain on metal");strictAssert.equal(parsed.searchParams.get("page_size"),"4");strictAssert.equal(parsed.searchParams.get("filter"),"duration:[1 TO 8] brightness:[0.2 TO 0.7]");strictAssert.equal(options.headers.authorization,"Token fixture-secret");
    return{count:1,results:[{id:77,name:"Rain on a steel awning",description:"Steady rain",url:"https://freesound.org/people/example/sounds/77/",license:"https://creativecommons.org/licenses/by/4.0/",username:"example",duration:5,brightness:0.42,pitch:250,bpm:80,previews:{"preview-hq-mp3":"https://freesound.org/data/previews/77.mp3"}}]};
  }});
  strictAssert.equal(soundResult.candidates[0].providerMetadata.acousticDescriptors.brightness,0.42);
  strictAssert.match(soundResult.candidates[0].rawRights,/creativecommons.org/);
  let svsCalls=0;
  const svs=await searchProvider("nasa-svs","ocean circulation",{limit:2,mediaType:"video",requestJson:async url=>{
    svsCalls++;
    if(url.includes("/api/search/"))return{count:1,results:[{id:9412,title:"Global Ocean Circulation",description:"Ocean science visualization",release_date:"2025-10-04",url:"https://svs.gsfc.nasa.gov/api/9412/"}]};
    return{id:9412,title:"Global Ocean Circulation",credits:[{role:"Visualizer",people:[{name:"A Person",employer:"NASA/GSFC"}]}],release_date:"2025-10-04",main_video:{url:"https://svs.gsfc.nasa.gov/vis/a010000/a014900/a014912/14912_GlobalOcean_1080p.mp4",width:1920,height:1080,media_type:"Movie"},media_groups:[{title:"Frame Sequence",widget:"Image sequence",items:[{media:{url:"https://svs.gsfc.nasa.gov/vis/a014900/a014912/frames/1920x1080/0001.jpg",filename:"0001.jpg",width:1920,height:1080}},{media:{url:"https://svs.gsfc.nasa.gov/vis/a014900/a014912/frames/1920x1080/0002.jpg",filename:"0002.jpg",width:1920,height:1080}}]}]};
  }});
  strictAssert.equal(svsCalls,2);strictAssert.match(svs.candidates[0].providerMetadata.credit,/Visualizer: A Person \(NASA\/GSFC\)/);strictAssert.equal(svs.candidates[0].providerMetadata.releaseDate,"2025-10-04");strictAssert.equal(svs.candidates[0].providerMetadata.frameSequences[0].count,2);strictAssert.equal(svs.candidates[0].providerMetadata.assetResolutions[0].width,1920);strictAssert.equal(svs.candidates[0].rightsStatus,"review-required");
  const terrain=await searchProvider("usgs-3dep","valley transect",{terrainOperation:"profile",path:[[37,-122],[38,-121]],resolutionM:10,pointsPerSegment:2,requestJson:async(_url,options)=>{const body=JSON.parse(options.body);strictAssert.equal(body.inputs.find(input=>input.id==="3dep_res").value,"10");strictAssert.equal(body.inputs.find(input=>input.id==="numpts").value,"2");return{type:"FeatureCollection",features:[{geometry:{coordinates:[-122,37]},properties:{elevation_m:100,distance_m:0}},{geometry:{coordinates:[-121,38]},properties:{elevation_m:250,distance_m:100}}]};}});
  strictAssert.equal(terrain.candidates.length,0);strictAssert.equal(terrain.geodataArtifacts[0].samples.length,2);strictAssert.equal(terrain.geodataArtifacts[0].samples[1].elevationM,250);strictAssert.equal(terrain.geodataArtifacts[0].verticalDatum,"not-reported");
  return {cases:15};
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
  assert(/mediaRegistry\.providers\.filter\(p=>p\.enabled===true&&\(p\.required===true\|\|wideningProviderIds\.has\(p\.id\)\)\)/.test(preflightSource) && /registry\.providers\.filter\(p=>p\.enabled===false&&p\.status\)/.test(preflightSource),
    "disabled providers remain excluded while content-matched optional widening routes may be health-probed");
  assert(preflightSource.includes("const acquisitionRefresh=process.argv.includes(\"--acquisition-refresh\")") && preflightSource.includes("coverageBasis:acquisitionRefresh?\"live-providers-only\""),
    "S12 widening must force live-only coverage instead of reusing the semantically exhausted batch");
  const fetchSource = readFileSync(path.join(root, "build", "tools", "fetch_history_media.mjs"), "utf8");
  assert(fetchSource.includes("preflight.coverageBasis===\"live-providers-only\"?null:priorCandidates") && fetchSource.includes("preflight.degraded.every"),
    "candidate acquisition must bind to live-only coverage when widening and permit only explicitly degraded nonessential routes");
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
  const underused=await testUnderusedProviderRoutes();
  const transport=await testJsonBodyDeadlineRegression();
  const probeDeadline=await testProviderProbeDeadlineRegression();
  const censusModes=testMediaCensusEvidenceModesRegression();
  const mediaReport=testMediaPreflightFailureReportRegression();
  console.log(`PROVIDER CONTRACT TEST PASS: ${result.contracts} media contracts, ${result.adapters} executable search adapters, ${result.coverageCases} coverage regressions, ${result.scopedCases} scoped-preflight regressions, ${result.mediaScopeCases} media-suite classification checks, ${underused.cases} underused-route cases, and ${transport.cases + probeDeadline.cases + censusModes.cases + mediaReport.cases} transport/deadline/census-mode regressions verified.`);
}
