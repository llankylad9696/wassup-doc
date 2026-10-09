#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {readJson, renameWithRetry} from "./lib/files.mjs";
import {autoLogInvocation} from "./lib/invocation_log.mjs";
import {loadEnv, credential, resolveEngineRoot, validateWikimediaAccessToken} from "./lib/env.mjs";
import {asUrl, requestJson, withRequestPolicy, setDefaultUserAgent, redactSensitiveText} from "./lib/http.mjs";
import {attachProviderPreflightFlowIdentity,buildProviderCoverageBinding,computeEssentialProviders,createProviderPreflightFlowBinding,deferredProvidersForUncoveredCoverage,mediaSearchRegistry,providerLeaseFingerprint as buildProviderLeaseFingerprint} from "./lib/provider_essentiality.mjs";
import {computeBatchHash} from "./lib/batch_hash.mjs";
import {isFixtureEpisode, FIXTURE_PROVIDER_ID} from "./lib/fixture_episode.mjs";
import {episodeFrom} from "./lib/stage_journal.mjs";
import {makeScopedHealthStamp,parseProviderScope,selectProviderScope,providerPreflightReuseIdentity,recordProviderReuse} from "./lib/provider_preflight_scope.mjs";
import {isBotChallengeResponse} from "./lib/providers/archival_sources.mjs";
import {capabilityFingerprint,capabilityLeasePolicy,getOrProbeProviderLease} from "./lib/capability_lease.mjs";
import {fallbackProviderEntries,relevantProviders as resolveRelevantProviders} from "./lib/sourcing_policy.mjs";

const ROOT=process.cwd(), STAMP=path.join(ROOT,"build","media_preflight_pass.json"),SCOPED_STAMP=path.join(ROOT,"build","media_preflight_scoped_pass.json"),RESULT=path.join(ROOT,"build","media_preflight_result.json");
// Resolve through the active-job/reservation/cursor authority; environment values
// can select an episode only when they agree with that authority.
const EPISODE=episodeFrom(ROOT,process.env.EPISODE_ID||"")||"";
const REGISTRY=path.join(ROOT,"build","config","provider_registry.json");
const CONTRACTS=path.join(ROOT,"build","config","provider_contracts.json");
const DOCS_AUDIT=path.join(ROOT,"build","config","provider_docs_audit.json");
const PLAN=path.join(ROOT,"build","media_plan.json");
const PRIOR_CANDIDATES=path.join(ROOT,"assets","history","_review","candidates.json");
const readJsonSafe=file=>{try{return readJson(file);}catch{return null;}};
verifyGateIntegrity("preflight_media_sources.mjs");
autoLogInvocation("preflight_media_sources.mjs",process.argv.slice(2));
try{fs.rmSync(RESULT,{force:true});}catch{}
const writeResult=doc=>{try{fs.writeFileSync(RESULT,`${JSON.stringify(doc,null,2)}\n`);}catch{}};

const rawArgs=process.argv.slice(2);
// Parse the optional scope before loading credentials or constructing any probe.  The parser keeps
// unscoped --keys-only/--acquisition-refresh duplicate semantics byte-compatible while rejecting
// an ambiguous provider selector closed at the command boundary.
const parsedScope=parseProviderScope(rawArgs);
const keysOnly=process.argv.includes("--keys-only");
const acquisitionRefresh=process.argv.includes("--acquisition-refresh");
for(const file of [REGISTRY,CONTRACTS,DOCS_AUDIT])if(!fs.existsSync(file))throw new Error(`Required provider contract missing: ${file}`);
const registry=readJson(REGISTRY);
const contracts=readJson(CONTRACTS);
if(registry.schemaVersion!==2||!Array.isArray(registry.providers))throw new Error("provider_registry.json must be schemaVersion 2 with providers[]");
if(contracts.schemaVersion!==1||!contracts.providers)throw new Error("provider_contracts.json must be schemaVersion 1 with providers{}");
// This suite covers acquisition search routes. Authoring, generation, and deprecated tiers use
// their own contracts and are not media-search providers.
const mediaRegistry=mediaSearchRegistry(registry);
const providerScope=selectProviderScope({argv:rawArgs,registry:mediaRegistry});
const scoped=Boolean(providerScope);
const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
// DYNAMIC ESSENTIALITY (2026-07-28, see lib/provider_essentiality.mjs header for the full rationale):
// a required provider only has to live-probe PASS if it is actually load-bearing for the current
// plan's remaining coverage -- computed fresh every run from the plan + any already-fetched
// candidates, never a static per-provider flag. plan/priorCandidates are both optional; their
// absence is exactly the fail-closed bootstrap case the essentiality function handles itself.
const plan=readJsonSafe(PLAN);
const priorCandidates=readJsonSafe(PRIOR_CANDIDATES);
const planFileSha256=plan&&fs.existsSync(PLAN)?sha(PLAN):null;
const preflightFlowBinding=createProviderPreflightFlowBinding({plan,planSha256:planFileSha256,registry:mediaRegistry});
// S12's bounded quality-gap widening is intentionally different from a normal resume: the
// existing candidate batch is known to be semantically insufficient for named beats, so it may
// not make the provider probe look unnecessary.  The package route is protected and supplies
// this explicit mode; ordinary preflight keeps the zero-network current-batch fast path.
const coveragePriorCandidates=acquisitionRefresh?null:priorCandidates;
const {essential:essentialIds,blockedBy}=scoped
  ? {essential:new Set([providerScope.providerId]),blockedBy:new Map()}
  : computeEssentialProviders({registry:mediaRegistry,plan,priorCandidates:coveragePriorCandidates,planSha256:planFileSha256});
const planSha256=planFileSha256, priorCandidatesSha256=priorCandidates&&fs.existsSync(PRIOR_CANDIDATES)?sha(PRIOR_CANDIDATES):null;
const providerLeasePolicy=capabilityLeasePolicy(resolveEngineRoot(ROOT));
let providerLeaseBaseFingerprint=null;
const providerLeaseFingerprint=provider=>{
  const extra=preflightFlowBinding
    ? {purpose:"media-provider-health-v1",...preflightFlowBinding}
    : {purpose:"media-provider-health-v1"};
  providerLeaseBaseFingerprint ||= capabilityFingerprint({root:ROOT,extra}).fingerprint;
  return buildProviderLeaseFingerprint({base:providerLeaseBaseFingerprint,provider,contract:contracts.providers[provider.id]||null,flowBinding:preflightFlowBinding});
};
const env={...loadEnv(ROOT),...process.env};
if(rawArgs.includes("--qualify-gemini-live")&&!keysOnly&&!scoped){
  const {renewGeminiLiveQualifications}=await import("./maintenance_daily.mjs");
  const qualification=await renewGeminiLiveQualifications({root:ROOT,episode:EPISODE||null});
  const rows=Array.isArray(qualification.models)?qualification.models:[];
  console.log(`GEMINI LIVE QUALIFICATION: ${qualification.status}; ${rows.map(row=>`${row.model}=${row.status}`).join(", ")||"no configured models"}`);
}
if(!keysOnly&&!scoped){
  // P5 EFFICIENCY FIX (2026-07-27): this used to unconditionally delete the stamp and re-probe
  // all required providers LIVE on every single invocation, even seconds after a clean PASS --
  // the "biggest win" flagged in the P5 audit. Honor the existing 4h TTL: if a stamp already
  // covers the exact current registry/contracts/docs-audit content, the exact current essential-
  // provider set (plan/candidates unchanged too, since those drive essentiality), and every
  // essential provider passed, reuse it instead of re-probing. The validity predicate deliberately
  // mirrors fetch_history_media.mjs's own consumer-side check exactly, so a stamp this tool
  // considers reusable is provably the same one that check accepts.
  let reuse=false, existing=null;
  try{
    if(fs.existsSync(STAMP)){
      existing=readJson(STAMP);
      const essentialIdsNow=[...essentialIds].sort();
      const stampedEssentialIds=(existing.essentialIds||[]).slice().sort();
      const stampedLiveProviderIds=new Set((existing.providers||[]).filter(p=>p.liveProbe===true&&p.status==="pass").map(p=>p.id));
      const {coverage:stampedCoverage,binding:stampedBinding}=buildProviderCoverageBinding({episode:EPISODE,plan,priorCandidates:coveragePriorCandidates,planSha256:planFileSha256,priorCandidatesSha256,registry:mediaRegistry,liveProviderIds:stampedLiveProviderIds,flowBinding:preflightFlowBinding});
      const {coverage:stampedCurrentCoverage,binding:stampedCurrentBinding}=buildProviderCoverageBinding({episode:EPISODE,plan,priorCandidates:coveragePriorCandidates,planSha256:planFileSha256,priorCandidatesSha256,registry:mediaRegistry,liveProviderIds:new Set(),flowBinding:preflightFlowBinding});
      const currentBatchReuse=!acquisitionRefresh&&existing.coverageMode==="current-batch"&&priorCandidates?.schemaVersion===2&&priorCandidates.episode===EPISODE&&priorCandidates.planSha256===planFileSha256&&typeof priorCandidates.producerRunId==="string"&&priorCandidates.producerRunId.trim().length>0&&priorCandidates.batchHash===computeBatchHash(priorCandidates)&&priorCandidatesSha256===existing.priorCandidatesSha256&&stampedCurrentCoverage.ok&&JSON.stringify(existing.coverage)===JSON.stringify(stampedCurrentBinding)&&(existing.providers||[]).every(p=>p.status==="skipped"&&p.liveProbe===false&&p.coveredByCurrentBatch===true);
      reuse = !acquisitionRefresh && existing.schemaVersion===4 && existing.status==="PASS" && existing.episode===EPISODE
        && existing.registrySha256===sha(REGISTRY) && existing.contractsSha256===sha(CONTRACTS) && existing.providerDocsAuditSha256===sha(DOCS_AUDIT)
        && existing.planSha256===planSha256 && existing.priorCandidatesSha256===priorCandidatesSha256
        && Date.now()<Date.parse(existing.expiresAt)
        && JSON.stringify(essentialIdsNow)===JSON.stringify(stampedEssentialIds)
        && existing.coverageVerified===true
        && (currentBatchReuse || ((existing.coverageMode||"acquisition-window")!=="current-batch" && (existing.providers||[]).every(p=>p.liveProbe===true&&p.status==="pass") && essentialIdsNow.every(id=>(existing.providers||[]).some(p=>p.id===id)) && JSON.stringify(existing.coverage)===JSON.stringify(stampedBinding) && stampedCoverage.ok));
    }
  }catch{reuse=false;}
  if(reuse){
    const identity=providerPreflightReuseIdentity({root:ROOT,step:"provider-preflight",providerId:"all",route:essentialIds,adapter:"preflight-media-sources-v1",inputs:{planSha256:planFileSha256,priorCandidatesSha256,stamp:{registrySha256:existing.registrySha256,contractsSha256:existing.contractsSha256,providerDocsAuditSha256:existing.providerDocsAuditSha256}}});
    recordProviderReuse({root:ROOT,identity,outcome:"ran"});
    console.log(`MEDIA SOURCE PREFLIGHT: reusing valid stamp (expires ${existing.expiresAt}) -- registry/contracts/docs-audit/plan/candidates unchanged and every essential provider already passed live. Delete build/media_preflight_pass.json to force a fresh re-probe.`);
    process.exit(0);
  }
  fs.rmSync(STAMP,{force:true}); // no valid reusable stamp -- a failed/restarted/expired run may never leave a stale PASS
}
setDefaultUserAgent(credential(env, "DOCUMENTARY_USER_AGENT") || "TQP-hyper-media-pipeline/1.0 (automated media sourcing)");
const present=name=>credential(env,name).length>0;
const assert=(condition,message)=>{if(!condition)throw new Error(message);};
// The outer stage supervisor has a bounded child deadline. Every probe must therefore carry its
// own absolute budget through requestJson so 429 retries and Retry-After sleeps cannot outlive the
// child and leave a false stale-running stage behind. LOC gets the only long exception because its
// documented endpoint can legitimately take close to a minute; all other routes degrade quickly.
const DEFAULT_PROBE_DEADLINE_MS=30000,LOC_PROBE_DEADLINE_MS=45000;
const j=(url,options={},timeoutMs=15000,maxAttempts=0)=>requestJson(url,options,timeoutMs,maxAttempts);
const bearer=value=>({authorization:`Bearer ${value}`,accept:"application/json"});
const ua=()=>({"user-agent":credential(env,"DOCUMENTARY_USER_AGENT"),"api-user-agent":credential(env,"DOCUMENTARY_USER_AGENT"),accept:"application/json"});

const probes={
  wikimedia:async()=>{const tokenCheck=validateWikimediaAccessToken(env);assert(tokenCheck.ok,tokenCheck.errors.join("; "));const body=await j(asUrl("https://commons.wikimedia.org/w/api.php",{action:"query",meta:"siteinfo",siprop:"general",format:"json"}),{headers:{...ua(),authorization:`Bearer ${credential(env,"WIKIMEDIA_ACCESS_TOKEN")}`}});assert(body.query?.general?.sitename,"missing query.general.sitename");return "query.general.sitename";},
  "commons-agency":async()=>{const body=await j(asUrl("https://commons.wikimedia.org/w/api.php",{action:"query",list:"search",srnamespace:6,srsearch:"hastemplate:PD-USGov-NOAA",srlimit:1,format:"json",origin:"*"}),{headers:ua()});assert(Array.isArray(body.query?.search),"missing Commons agency query.search[]");return "query.search[] PD-USGov agency template";},
  // LOC can legitimately take close to a minute under load; keep the probe
  // bounded but do not classify a slow healthy route as unavailable.
  loc:async()=>{const body=await j(asUrl("https://www.loc.gov/photos/",{q:"history",fo:"json",c:1}),{headers:{accept:"application/json"}},75000);assert(Array.isArray(body.results)&&body.pagination,"missing results[] or pagination");return "results[]+pagination";},
  europeana:async()=>{const body=await j(asUrl("https://api.europeana.eu/record/v2/search.json",{query:"history",rows:1,profile:"rich",reusability:"open",media:"true"}),{headers:{"X-Api-Key":credential(env,"EUROPEANA_API_KEY"),accept:"application/json"}});assert(body.success!==false&&Array.isArray(body.items)&&Number.isFinite(Number(body.totalResults)),"missing items[] or totalResults");return "items[]+totalResults authenticated by X-Api-Key";},
  smithsonian:async()=>{const body=await j(asUrl("https://api.si.edu/openaccess/api/v1.0/search",{q:"history",rows:1,api_key:credential(env,"DATA_GOV_API_KEY")}));assert(Array.isArray(body.response?.rows)&&Number.isFinite(Number(body.response?.rowCount)),"missing response.rows[] or rowCount");return "response.rows[]+rowCount";},
  "nasa-3d":async()=>{const body=await j("https://api.github.com/repos/nasa/NASA-3D-Resources",{headers:{accept:"application/vnd.github+json","user-agent":"TQP-hyper-media-pipeline/1.0"}});assert(typeof body.default_branch==="string"&&body.default_branch.length>0,"missing NASA 3D default_branch");return "GitHub repository default_branch";},
  polyhaven:async()=>{const headers={accept:"application/json","user-agent":"TQP-hyper-media-pipeline/1.0 (Poly Haven preflight)"};const search=await j(asUrl("https://api.polyhaven.com/search",{q:"rock",t:"models",limit:1}),{headers});assert(Array.isArray(search?.results)&&Number.isFinite(Number(search.total)),"missing Poly Haven search results/total");const slug=String(search.results[0]?.slug||"");assert(slug,"Poly Haven model search returned no fixtureable asset");const [info,files]=await Promise.all([j(`https://api.polyhaven.com/info/${encodeURIComponent(slug)}`,{headers}),j(`https://api.polyhaven.com/files/${encodeURIComponent(slug)}`,{headers})]);assert(info&&typeof info.name==="string"&&files&&typeof files==="object","missing Poly Haven info/files response");const urls=[];const walk=value=>{if(typeof value==="string"&&/^https:\/\//i.test(value))urls.push(value);else if(value&&typeof value==="object")Object.values(value).forEach(walk);};walk(files);assert(urls.some(url=>/\.(?:gltf|glb)(?:[?#]|$)/i.test(url)),"Poly Haven files response has no supported model URL");return "search.results[].slug + info metadata + files model URL; t=models";},
  "internet-archive":async()=>{const body=await j(asUrl("https://archive.org/advancedsearch.php",{q:"history","fl[]":["identifier"],rows:1,output:"json"}));assert(Array.isArray(body.response?.docs)&&Number.isFinite(Number(body.response?.numFound)),"missing response.docs[] or numFound");return "response.docs[]+numFound";},
  dpla:async()=>{const body=await j(asUrl("https://api.dp.la/v2/items",{q:"history",page_size:1,rights:'"http://rightsstatements.org/vocab/NoC-US/1.0/"',exact_field_match:"true","sourceResource.type":"image",api_key:credential(env,"DPLA_API_KEY")}));assert(Array.isArray(body.docs)&&Number.isFinite(Number(body.count)),"missing docs[] or count");return "docs[]+count; quoted exact rights URI + exact_field_match=true + case-sensitive sourceResource.type";},
  "noaa-photo":async()=>{const body=await j(asUrl("https://www.photolib.noaa.gov/search",{_format:"json",search_api_fulltext:"deep sea",page:0,items_per_page:1}),{headers:{accept:"application/json"}});const rows=body.results||body.items||body.data;assert(Array.isArray(rows),"missing NOAA results/items/data[]");return "results[]|items[]|data[]";},
  usgs:async()=>{const body=await j(asUrl("https://www.sciencebase.gov/catalog/items",{format:"json",q:"earthquake",max:1}),{headers:{accept:"application/json"}});assert(Array.isArray(body.items||body.results),"missing ScienceBase items[] or results[]");return "items[]|results[]";},
  nara:async()=>{const body=await j(asUrl("https://catalog.archives.gov/api/v2/records/search",{q:"Project Blue Book",availableOnline:"true",limit:25,sourceIncludes:"naId,title,useRestriction.status,digitalObjects.objectUrl,digitalObjects.objectType"}),{headers:{"x-api-key":credential(env,"NARA_API_KEY"),"Content-Type":"application/json",accept:"application/json"}});const hits=body.body?.hits?.hits||body.hits?.hits;assert(Array.isArray(hits),"missing body.hits.hits[] or hits.hits[]");return "body.hits.hits[]|hits.hits[] authenticated availableOnline/sourceIncludes fixture";},
  trove:async()=>{const body=await j(asUrl("https://api.trove.nla.gov.au/v3/result",{key:credential(env,"TROVE_API_KEY"),category:"all",q:"history",n:1,s:"*",reclevel:"full",include:"all",encoding:"json"}));assert(Array.isArray(body.category),"missing category[]");return "category[]";},
  openverse:async()=>{const body=await j(asUrl("https://api.openverse.org/v1/images/",{q:"history",page_size:1,license:"by,by-sa,cc0,pdm"}));assert(Array.isArray(body.results)&&Number.isFinite(Number(body.result_count)),"missing results[] or result_count");return "results[]+result_count";},
  freesound:async()=>{const body=await j(asUrl("https://freesound.org/apiv2/search/text/",{query:"paper",page_size:1,fields:"id,name,license,previews"}),{headers:{authorization:`Token ${credential(env,"FREESOUND_API_KEY")}`,accept:"application/json"}});assert(Array.isArray(body.results)&&Number.isFinite(Number(body.count)),"missing results[] or count");return "results[]+count";},
  nasa:async()=>{const body=await j(asUrl("https://images-api.nasa.gov/search",{q:"earth",page_size:1}));assert(Array.isArray(body.collection?.items)&&body.collection?.metadata,"missing collection.items[] or metadata");return "collection.items[]+metadata";},
  pexels:async()=>{const body=await j(asUrl("https://api.pexels.com/v1/search",{query:"food",per_page:1}),{headers:{authorization:credential(env,"PEXELS_API_KEY"),accept:"application/json"}});assert(Array.isArray(body.photos)&&Number.isFinite(Number(body.total_results)),"missing photos[] or total_results");return "photos[]+total_results";},
  pixabay:async()=>{const body=await j(asUrl("https://pixabay.com/api/",{key:credential(env,"PIXABAY_API_KEY"),q:"food",per_page:3,safesearch:"true"}));assert(Array.isArray(body.hits)&&Number.isFinite(Number(body.totalHits)),"missing hits[] or totalHits");return "hits[]+totalHits";},
  unsplash:async()=>{const body=await j(asUrl("https://api.unsplash.com/search/photos",{query:"documentary",page:1,per_page:1,content_filter:"high",orientation:"landscape"}),{headers:{authorization:`Client-ID ${credential(env,"UNSPLASH_ACCESS_KEY")}`,accept:"application/json","accept-version":"v1"}});assert(Array.isArray(body.results)&&Number.isFinite(Number(body.total))&&Number.isFinite(Number(body.total_pages)),"missing results[], total, or total_pages");return "results[]+total+total_pages";},
  "logo-dev":async()=>{const body=await j(asUrl("https://api.logo.dev/search",{q:"OpenAI"}),{headers:bearer(credential(env,"LOGODEV_SECRET_KEY"))});assert(Array.isArray(body)&&(body.length===0||body[0]?.domain||body[0]?.name),"expected search result array");return "brand search array";},
  brandfetch:async()=>{const body=await j("https://api.brandfetch.io/v2/brands/domain/brandfetch.com",{headers:bearer(credential(env,"BRANDFETCH_API_KEY"))});assert(body&&typeof body==="object"&&body.domain&&Array.isArray(body.logos),"missing domain or logos[]");return "brand object+logos[]";},
  klipy:async()=>{const body=await j(asUrl("https://api.klipy.com/v2/search",{q:"history",key:credential(env,"KLIPY_API_KEY"),client_key:"tqp-hyper",limit:1,contentfilter:"high"}));assert(Array.isArray(body.results)&&("next" in body),"missing Tenor-compatible results[] or next");return "results[]+next";},
  ai33:async()=>{const body=await j("https://api.ai33.pro/v1/health-check",{headers:{"xi-api-key":credential(env,"AI33_API_KEY"),accept:"application/json"}});assert(body&&typeof body==="object"&&(body.success===true||body.status||body.message),"unexpected health-check object");return "health object";},
  // x-goog-api-key, NOT Authorization: Bearer -- verified live 2026-07-26 (Bearer returns 401).
  gemini:async()=>{const body=await j("https://generativelanguage.googleapis.com/v1beta/models?pageSize=5",{headers:{"x-goog-api-key":credential(env,"GEMINI_API_KEY"),accept:"application/json"}});assert(Array.isArray(body?.models)&&body.models.length>0,"gemini models list empty or missing");return "models list";},
  // A REAL probe of the fixture adapter, not a stub that returns true. It runs an actual search
  // through the same searchProvider() path the producer will use and asserts a usable candidate
  // comes back with a local file that exists on disk. That is the same question the network probes
  // ask of their providers: "does this route actually return the shape I depend on, right now?"
  // A fixture whose media was deleted, or whose manifest was never generated, fails here rather
  // than midway through sourcing.
  [FIXTURE_PROVIDER_ID]:async()=>{
    const {searchProvider}=await import("./lib/provider_clients.mjs");
    const result=await searchProvider(FIXTURE_PROVIDER_ID,"fixture preflight probe",{limit:1});
    const candidate=(result?.candidates||[])[0];
    assert(candidate,"fixture adapter returned no candidates -- regenerate with: npm run fixture -- --spec build/fixtures/<spec>.json");
    assert(candidate.downloadUrl&&fs.existsSync(candidate.downloadUrl),`fixture candidate ${candidate.id} points at a missing file (${candidate.downloadUrl})`);
    return "fixture manifest assets[] (local files, no network)";
  }
};

// FIXTURE EPISODES PROBE THE FIXTURE PROVIDER, AND ONLY IT (2026-08-07).
//
// A synthetic episode sources exclusively from the local fixture adapter, so live-probing the real
// providers would authenticate and network-call a set of services the run will never touch. This
// preflight's purpose is "prove every provider you are about to use works right now" -- for a
// fixture episode that set is exactly one, and probing it locally satisfies that purpose fully
// rather than skipping it.
//
// The narrowing is scoped on isFixtureEpisode(), which lives in the HARDCODED guard module and
// matches only the reserved synthetic range. A real episode cannot reach this branch, so real
// preflight behaviour is unchanged -- deliberately not a flag or an env var, either of which would
// be a way to turn the real gate off.
const fixtureRun=isFixtureEpisode(EPISODE);
const providerWatch=readJsonSafe(path.join(ROOT,"build","runtime","provider_watch","latest.json"));
const watchDegraded=new Set(Array.isArray(providerWatch?.degraded)?providerWatch.degraded.map(String):[]);
const wideningProviderIds=new Set((plan?.items||[])
  .filter(item=>item&&(!item.outcome||item.outcome==="selected"))
  .flatMap(item=>fallbackProviderEntries(item,route=>resolveRelevantProviders(route,mediaRegistry)).map(row=>row.provider.id))
  .filter(providerId=>providerId!==FIXTURE_PROVIDER_ID));
const configuredEnabled=scoped
  ? [providerScope.provider]
  : fixtureRun
  ? mediaRegistry.providers.filter(p=>p.id===FIXTURE_PROVIDER_ID)
  : mediaRegistry.providers.filter(p=>p.enabled===true&&(p.required===true||wideningProviderIds.has(p.id)));
const enabled=configuredEnabled.filter(provider=>!watchDegraded.has(String(provider.id)));
for(const provider of configuredEnabled.filter(provider=>watchDegraded.has(String(provider.id)))) console.log(`DEGRADED ${provider.name||provider.id} provider-contract-watch; excluded from preflight until a fresh passing watch`);
if(fixtureRun&&!scoped){
  if(!enabled.length)throw new Error(`fixture episode ${EPISODE} but provider ${FIXTURE_PROVIDER_ID} is not in the registry -- a fixture run has no provider to source from`);
  console.log(`FIXTURE EPISODE ${EPISODE}: probing ${FIXTURE_PROVIDER_ID} only; the real providers are not contacted because this run will not source from them.`);
}
for(const provider of registry.providers.filter(p=>p.enabled===false&&p.status))console.log(`PENDING ${provider.name.padEnd(27)} status=${provider.status}; excluded from required probes and sourcing under the current provider policy`);
// A failed/restarted preflight may have deleted the old acquisition stamp after the candidate
// batch was already written.  If that exact current batch still clears every comparison floor,
// it is sufficient evidence for census without pretending any provider was live-probed.  This
// mode is deliberately narrow: exact file hash, exact plan binding, schema-valid coverage, and
// zero live-provider claims.  Stale or under-floor candidates fall through to ordinary probes.
const currentBatchCoverage=coveragePriorCandidates&&coveragePriorCandidates.schemaVersion===2&&priorCandidatesSha256===sha(PRIOR_CANDIDATES)&&coveragePriorCandidates.planSha256===planSha256
  ? buildProviderCoverageBinding({episode:EPISODE,plan,priorCandidates:coveragePriorCandidates,planSha256,priorCandidatesSha256,registry:mediaRegistry,liveProviderIds:new Set(),flowBinding:preflightFlowBinding}).coverage : null;
const exactCurrentBatch=Boolean(!acquisitionRefresh&&!keysOnly&&priorCandidates?.schemaVersion===2&&priorCandidates.episode===EPISODE&&priorCandidates.planSha256===planSha256&&typeof priorCandidates.producerRunId==="string"&&priorCandidates.producerRunId.trim().length>0&&priorCandidates.batchHash===computeBatchHash(priorCandidates)&&currentBatchCoverage?.ok&&priorCandidatesSha256===sha(PRIOR_CANDIDATES));
if(exactCurrentBatch){
  const skipped=enabled.map(provider=>({id:provider.id,name:provider.name,required:true,credentialsReady:(provider.keys||[]).every(present),liveProbe:false,validatedShape:"covered-by-current-batch",error:null,route:provider.route,status:"skipped",coveredByCurrentBatch:true}));
  const TTL_MS=4*60*60*1000;
  const currentBatchBinding=buildProviderCoverageBinding({episode:EPISODE,plan,priorCandidates:coveragePriorCandidates,planSha256,priorCandidatesSha256,registry:mediaRegistry,liveProviderIds:new Set(),flowBinding:preflightFlowBinding}).binding;
  const payload=attachProviderPreflightFlowIdentity({schemaVersion:4,status:"PASS",episode:EPISODE,at:new Date().toISOString(),expiresAt:new Date(Date.now()+TTL_MS).toISOString(),coverageMode:"current-batch",coverageBasis:"current-plan-candidates",registry:path.relative(ROOT,REGISTRY),registrySha256:sha(REGISTRY),contracts:path.relative(ROOT,CONTRACTS),contractsSha256:sha(CONTRACTS),providerDocsAudit:path.relative(ROOT,DOCS_AUDIT),providerDocsAuditSha256:sha(DOCS_AUDIT),planSha256,priorCandidatesSha256,essentialIds:[...essentialIds].sort(),providers:skipped,degraded:[],coverageVerified:true,coverage:currentBatchBinding},preflightFlowBinding);
  const temp=`${STAMP}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(payload,null,2)}\n`,{flag:"wx"});renameWithRetry(temp,STAMP,{removeSourceOnFailure:true});
  console.log(`\nMEDIA SOURCE PREFLIGHT PASS: exact current candidate batch covers every selected item; skipped ${skipped.length} live probes and stamped covered-by-current-batch evidence.`);
  process.exit(0);
}
if(!enabled.length)throw new Error("MEDIA SOURCE PREFLIGHT FAIL: no enabled required provider routes; PASS is permitted only for an exact current-batch coverage attestation");
// P5 EFFICIENCY FIX (2026-07-27): these are independent live network probes against different
// providers with no shared state -- running them serially with await in a for-loop meant the
// total wait was the SUM of every provider's round-trip. Run them all concurrently instead; each
// still resolves to the exact same {ok,shape,error} shape as before, so downstream logic and the
// written stamp are unchanged.
const probeOne=async(provider)=>{
  const missing=(provider.keys||[]).filter(key=>!present(key));
  let probe={ok:false,shape:null,error:null};
  if(/^provider-deprecated:/i.test(String(provider.status||"")))probe.error=`provider-deprecated: ${provider.id} routes cannot be probed or transmitted`;
  else if(!contracts.providers[provider.id]&&!['logo-dev','brandfetch','klipy'].includes(provider.id))probe.error="missing provider_contracts entry";
  else if(missing.length)probe.error=`missing credentials: ${missing.join(",")}`;
  else if(keysOnly)probe={ok:true,shape:"not-probed",error:null};
  else if(!probes[provider.id])probe.error="enabled required provider has no live probe adapter";
  else {
    const lease=await getOrProbeProviderLease({
      root:ROOT,provider:provider.id,fingerprint:providerLeaseFingerprint(provider),
      ttlSeconds:providerLeasePolicy.providerHealthTtlSeconds,maxRetryMs:providerLeasePolicy.maxProviderRetryMs,
      probe:async()=>{
        try{
          const totalDeadlineMs=provider.id==="loc"?LOC_PROBE_DEADLINE_MS:DEFAULT_PROBE_DEADLINE_MS;
          return {ok:true,shape:await withRequestPolicy({totalDeadlineMs},()=>probes[provider.id]())};
        }catch(error){
          const blocked=isBotChallengeResponse(error),message=blocked?"provider-blocked-bot-challenge":String(error.message||error).replace(/([?&](?:api[_-]?key|key|token|wskey)=[^&\s]+)/gi,"$1[REDACTED]").slice(0,500);
          return {ok:false,error:message,code:blocked?"provider-blocked-bot-challenge":(error?.code||null),status:error?.status||error?.statusCode||null,retryAfterMs:error?.retryAfterMs||null,deferClass:error?.deferClass||null};
        }
      },
    });
    if(lease.status==="reused"||lease.status==="probed")probe={ok:true,shape:lease.result.shape||null,error:null,leaseStatus:lease.status,leaseExpiresAt:lease.expiresAt};
    else if(lease.status==="deferred")probe={ok:false,shape:null,error:lease.result.error,code:"provider-deferred",deferClass:lease.result.deferClass,eligibleAt:lease.result.eligibleAt,leaseStatus:lease.reused?"deferred-reused":"deferred-cached",leaseExpiresAt:lease.expiresAt};
    else probe={ok:false,shape:null,error:lease.result?.error||"provider probe failed",code:lease.result?.code||null,leaseStatus:"unavailable"};
    const identity=providerPreflightReuseIdentity({root:ROOT,step:"provider-probe",providerId:provider.id,credentialFingerprint:providerLeaseFingerprint(provider),route:provider.route,adapter:probes[provider.id]?.toString?.()||null,validatorFiles:["build/tools/preflight_media_sources.mjs","build/tools/lib/capability_lease.mjs"],inputs:{scope:scoped?"scoped":"required",providerContract:contracts.providers[provider.id]||null}});
    recordProviderReuse({root:ROOT,identity,outcome:probe.ok?"ran":"miss",missReason:probe.deferClass?"deferred-or-error":"probe-failed"});
  }
  return {provider,missing,probe};
};
if(scoped){
  // A scoped ITEM10 health run intentionally stops after the one selected route.  It never
  // computes collective coverage, invokes a candidate producer, downloads media, or writes the
  // broad media_preflight_pass.json consumed by the normal acquisition gates.
  fs.rmSync(SCOPED_STAMP,{force:true});
  const [{provider,missing,probe}]=await Promise.all([probeOne(providerScope.provider)]);
  const at=new Date().toISOString();
  const scopedStamp=attachProviderPreflightFlowIdentity(makeScopedHealthStamp({
    episode:EPISODE,
    planSha256,
    registrySha256:sha(REGISTRY),
    contractsSha256:sha(CONTRACTS),
    providerDocsAuditSha256:sha(DOCS_AUDIT),
    selection:providerScope,
    credentialsReady:missing.length===0,
    credentialPresent:missing.length===0,
    probe,
    at,
    ...(probe.leaseExpiresAt?{expiresAt:probe.leaseExpiresAt}:{}),
  }),preflightFlowBinding);
  writeResult(scopedStamp);
  const temp=`${SCOPED_STAMP}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(temp,`${JSON.stringify(scopedStamp,null,2)}\n`,{flag:"wx"});
  renameWithRetry(temp,SCOPED_STAMP,{removeSourceOnFailure:true});
  if(!probe.ok){
    if(probe.deferClass){
      console.error(`\nMEDIA SOURCE PREFLIGHT DEFERRED: scoped ${provider.name} ${probe.deferClass} until ${probe.eligibleAt}; no candidate acquisition or broad coverage was attempted.`);
      process.exitCode=75;
    }else{
      console.error(`\nMEDIA SOURCE PREFLIGHT FAIL: scoped ${provider.name} health/response-shape probe failed (${probe.error||"unknown error"}); no candidate acquisition or broad coverage was attempted.`);
      process.exitCode=1;
    }
  }else{
    console.log(`\nMEDIA SOURCE PREFLIGHT PASS: scoped ${provider.name} health/response-shape route only (ITEM10 targeted-source-replenishment); no candidate acquisition or collective provider coverage claimed. Stamp expires in 4 hours.`);
  }
  process.exit(probe.ok ? 0 : probe.deferClass ? 75 : 1);
}
const probed=await Promise.all(enabled.map(probeOne));
const results=[];const degraded=[];const essentialDeferrals=[];let failures=0;
for(const {provider,missing,probe} of probed){
  const isEssential=essentialIds.has(provider.id);
  if(!probe.ok&&isEssential&&probe.deferClass)essentialDeferrals.push({provider:provider.id,deferClass:probe.deferClass,eligibleAt:probe.eligibleAt,error:probe.error});
  else if(!probe.ok&&isEssential&&!missing.length&&probe.code!=="provider-blocked-bot-challenge"&&probe.error!=="provider-blocked-bot-challenge")failures++;
  const blocked=probe.code==="provider-blocked-bot-challenge"||probe.error==="provider-blocked-bot-challenge";
  const entry={id:provider.id,name:provider.name,required:true,credentialsReady:missing.length===0,liveProbe:probe.ok,validatedShape:probe.shape,error:probe.error,code:probe.code||null,route:provider.route,status:probe.ok?"pass":probe.deferClass?"deferred":missing.length||blocked?"skipped":"fail",...(probe.deferClass?{deferClass:probe.deferClass,eligibleAt:probe.eligibleAt}:{}),...(probe.leaseStatus?{leaseStatus:probe.leaseStatus,leaseExpiresAt:probe.leaseExpiresAt}: {})};
  if(probe.ok){
    results.push(entry);
    console.log(`PASS ${provider.name.padEnd(30)} shape=${probe.shape}`);
  }else if(missing.length){
    degraded.push({...entry,essential:false,skipReason:"missing-credential"});
    console.log(`SKIPPED ${provider.name.padEnd(27)} missing credentials: ${missing.join(", ")} -- no live coverage claimed`);
  }else if(blocked){
    degraded.push({...entry,essential:false,skipReason:"provider-blocked-bot-challenge"});
    console.log(`SKIPPED ${provider.name.padEnd(27)} provider-blocked-bot-challenge -- ladder fallback required; no bypass attempted`);
  }else if(probe.deferClass){
    if(isEssential)results.push(entry);else degraded.push({...entry,essential:false});
    console.log(`DEFERRED ${provider.name.padEnd(26)} ${probe.deferClass} until ${probe.eligibleAt} -- provider health lease suppresses repeated probes`);
  }else if(isEssential){
    results.push(entry);
    const blockedItems=(blockedBy.get(provider.id)||[]).slice(0,5);
    console.log(`FAIL ${provider.name.padEnd(30)} ${probe.error} -- ESSENTIAL: blocks ${(blockedBy.get(provider.id)||[]).length} item(s) with no other coverage (e.g. ${blockedItems.join(", ")})`);
  }else{
    degraded.push({...entry,essential:false});
    console.log(`DEGRADED ${provider.name.padEnd(27)} ${probe.error} -- not currently essential (other providers cover every plan item that would use it); excluded from this run, continuing`);
  }
}
const liveProviderIds=new Set(probed.filter(({probe})=>probe.ok).map(({provider})=>provider.id));
const {coverage, binding:coverageBinding}=buildProviderCoverageBinding({episode:EPISODE,plan,priorCandidates:coveragePriorCandidates,planSha256:planFileSha256,priorCandidatesSha256,registry:mediaRegistry,liveProviderIds,flowBinding:preflightFlowBinding});
if(preflightFlowBinding){
  const additionalDeferrals=deferredProvidersForUncoveredCoverage({
    coverage,
    providerObservations:probed.map(({provider,probe})=>({provider:provider.id,status:probe.deferClass?"deferred":probe.ok?"pass":"fail",deferClass:probe.deferClass||null,eligibleAt:probe.eligibleAt||null,error:probe.error||null})),
  });
  const knownDeferrals=new Set(essentialDeferrals.map(row=>row.provider));
  for(const row of additionalDeferrals)if(!knownDeferrals.has(row.provider)){essentialDeferrals.push(row);knownDeferrals.add(row.provider);}
}
if(essentialDeferrals.length){
  const eligibleAt=new Date(Math.max(...essentialDeferrals.map(row=>Date.parse(row.eligibleAt)).filter(Number.isFinite))).toISOString();
  const classes=[...new Set(essentialDeferrals.map(row=>row.deferClass))];
  const deferClass=classes.length===1?classes[0]:"mixed-provider";
  const payload=attachProviderPreflightFlowIdentity({schemaVersion:1,status:"DEFERRED",classification:"provider-retryable",invocationId:process.env.PREFLIGHT_INVOCATION_ID||null,deferClass,deferClasses:classes.sort(),provider:essentialDeferrals.length===1?essentialDeferrals[0].provider:null,nextEligibleAt:eligibleAt,reason:`essential provider preflight deferred (${essentialDeferrals.length} provider(s))`,episode:EPISODE,at:new Date().toISOString(),providers:[...results,...degraded].map(provider=>({id:provider.id,status:provider.status,liveProbe:provider.liveProbe,essential:provider.essential??essentialIds.has(provider.id),deferClass:provider.deferClass||null,eligibleAt:provider.eligibleAt||null,error:provider.error||null})),failures,uncovered:coverage.uncovered.length},preflightFlowBinding);
  writeResult(payload);
  console.error(`\nMEDIA SOURCE PREFLIGHT DEFERRED: ${essentialDeferrals.length} essential provider probe(s) await ${deferClass}; eligible after ${eligibleAt}. No semantic coverage miss was recorded.`);
  process.exit(75);
}
if(failures||!coverage.ok){
  const uncovered=coverage.uncovered.slice(0,5).map(item=>`${item.name} (needs ${item.floor}; prior ${item.priorCount}; routes ${item.providers.join(",")})`).join("; ");
  writeResult(attachProviderPreflightFlowIdentity({schemaVersion:1,status:"FAIL",episode:EPISODE,at:new Date().toISOString(),failures,uncovered:coverage.uncovered.length,providers:[...results,...degraded].map(provider=>({id:provider.id,name:provider.name,status:provider.status,liveProbe:provider.liveProbe,essential:provider.essential??essentialIds.has(provider.id),error:provider.error}))},preflightFlowBinding));
  console.error(`\nMEDIA SOURCE PREFLIGHT FAIL: ${failures} individually essential provider route(s) failed and ${coverage.uncovered.length} selected item(s) have no current candidate floor or live relevant provider${uncovered?`: ${uncovered}`:""}. No stale pass stamp remains.`);
  process.exitCode=1;
}
else if(keysOnly)console.log(`\nMEDIA SOURCE KEY DIAGNOSTIC PASS: ${enabled.length}/${enabled.length} configured. This did not create a production stamp.`);
else{
  // 2026-07-20: TTL was 30 minutes -- far shorter than a real media-sourcing session (preflight
  // -> plan -> library -> library-review -> candidates -> previews/strips/waveforms ->
  // history:review -> apply -> census, per the mandated media-first order), so it routinely
  // expired mid-pipeline and forced a full live re-auth across every required provider just to
  // refresh a timestamp, not because connectivity actually changed. 4 hours spans a realistic
  // single-episode sourcing session while still forcing re-validation across a genuine break.
  const TTL_MS=4*60*60*1000;
  const payload=attachProviderPreflightFlowIdentity({schemaVersion:4,status:"PASS",episode:EPISODE,at:new Date().toISOString(),expiresAt:new Date(Date.now()+TTL_MS).toISOString(),coverageMode:"acquisition-window",coverageBasis:acquisitionRefresh?"live-providers-only":"current-plan-candidates-or-live",registry:path.relative(ROOT,REGISTRY),registrySha256:sha(REGISTRY),contracts:path.relative(ROOT,CONTRACTS),contractsSha256:sha(CONTRACTS),providerDocsAudit:path.relative(ROOT,DOCS_AUDIT),providerDocsAuditSha256:sha(DOCS_AUDIT),planSha256,priorCandidatesSha256,essentialIds:[...essentialIds].sort(),providers:results,degraded,coverageVerified:true,coverage:coverageBinding},preflightFlowBinding);
  writeResult(attachProviderPreflightFlowIdentity({schemaVersion:1,status:"PASS",episode:EPISODE,at:payload.at,providers:results.map(provider=>({id:provider.id,status:provider.status,liveProbe:provider.liveProbe}))},preflightFlowBinding));
  // Temp name carries random bytes, not just the pid (2026-08-06): with a pid-only name, a run
  // killed between writeFileSync and renameSync leaves <STAMP>.<pid>.tmp behind forever, and the
  // next run that the OS happens to hand the same pid dies on an unhandled EEXIST from "wx" --
  // permanently unable to stamp. "wx" is kept (it is what makes a concurrent writer collide loudly
  // instead of interleaving); randomness just makes the name genuinely unique per attempt.
  const temp=`${STAMP}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(payload,null,2)}\n`,{flag:"wx"});renameWithRetry(temp,STAMP,{removeSourceOnFailure:true});
  console.log(`\nMEDIA SOURCE PREFLIGHT PASS: ${results.length}/${enabled.length} routes authenticated with expected response shapes${degraded.length?`, ${degraded.length} degraded-and-non-essential provider(s) excluded (see DEGRADED lines above)`:""}. Stamp expires in 4 hours.`);
}
