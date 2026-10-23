import fs from "node:fs";
import {planQueryValues} from "./query_builders/shared.mjs";
import {planShortShapeSources} from "./query_builders/shared.mjs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath,pathToFileURL} from "node:url";
import {spawnSync} from "node:child_process";
import {probeMediaTechnical} from "./media_probe.mjs";
import {searchProviderPage,providerAdapterFingerprint} from "./provider_clients.mjs";
import {runCandidateChecks, buildCandidateCheckContext} from "./candidate_checks.mjs";
import {loadProviderContract, contractHash, sha256, validateProviderContract} from "./provider_contracts.mjs";
import {validateQualificationReceipt} from "./provider_qualification_evidence.mjs";
import {buildQueryVariants,validateQueryVariant} from "./query_builder.mjs";
import {validate as validateSchema} from "./schema_check.mjs";
import {buildPCheckedPair} from "./p_candidate_evidence.mjs";
import {readAdoptedProviderQualification} from "./provider_qualification_release.mjs";
import {validateProtectedContextAssessment} from "./provider_protected_context.mjs";
import {p03PlannerFields,resolvePProviderRequest,selectPProviderRoutes} from "./p_provider_requests.mjs";
import {isFallbackRightsBasis, validateFairUseAdmission} from "./rights_licenses.mjs";
import {buildFairUseAdmission, observeFairUseExcerptWindow} from "./fair_use_fallback.mjs";
import {allocationUnitId,beatRowCounts} from "./shot_units.mjs";
import {isDesignedCandidateId} from "./designed_candidate.mjs";
import {reuseValueHash} from "./reuse_identity.mjs";
import {p05RelevanceFromVisual} from "./p05_claude_judge.mjs";
import {loadChannelTargetLock} from "./p00_context.mjs";

const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const read = (root, relative) => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
export const MEDIA_PROVIDER_TIERS = new Set(["historical-api", "open-media-api", "stock-api", "logo-api", "youtube-transformative", "geodata-api"]);

export function adaptS10OwnedInventory({context, requirements = []} = {}) {
  const source = context?.services?.ownedInventory;
  if (typeof source === "function") return source({context, requirements});
  const declarations=read(context.root,"build/config/media_library_roots.json");
  if (!Array.isArray(declarations.roots)||!Array.isArray(declarations.excludeDirectoryNames)) throw Object.assign(new Error("declared media library roots are malformed"), {code:"SCHEMA_MISMATCH"});
  const assets=[],metadataRecipes=[],rootRows=[];
  const types={".mp4":"video",".mov":"video",".webm":"video",".mkv":"video",".jpg":"image",".jpeg":"image",".png":"image",".webp":"image",".gif":"image",".mp3":"audio",".wav":"audio",".m4a":"audio",".ogg":"audio",".flac":"audio"};
  const visit=(rootPath,relative,role)=>{let entries;try{entries=fs.readdirSync(path.join(context.root,relative),{withFileTypes:true});}catch(error){if(error.code==="ENOENT")return;throw error;}for(const entry of entries){if(declarations.excludeDirectoryNames.includes(entry.name))continue;const child=path.posix.join(relative.replaceAll("\\","/"),entry.name),absolute=path.join(context.root,child);if(entry.isSymbolicLink())continue;if(entry.isDirectory()){visit(rootPath,child,role);continue;}if(!entry.isFile()||role==="decorative-background")continue;const mediaType=types[path.extname(entry.name).toLowerCase()];if(!mediaType)continue;const bytes=fs.readFileSync(absolute),contentHash=crypto.createHash("sha256").update(bytes).digest("hex"),candidateId=`owned-v1-${digest({path:child,contentHash}).slice(0,32)}`,rightsFile=`${absolute}.rights.json`;let right={status:"UNKNOWN",license:null,statement:null,evidenceUri:null};if(fs.existsSync(rightsFile)){try{const row=JSON.parse(fs.readFileSync(rightsFile,"utf8"));if(row.status==="KNOWN"&&row.license&&row.evidenceUri)right={status:"KNOWN",license:row.license,statement:row.statement||null,evidenceUri:row.evidenceUri};}catch{}}
      const queryHash=digest({candidateId,contentHash,role}),candidate={schemaVersion:"2.0.0",candidateId,providerId:"owned-library",providerItemId:child,mediaType,sourceUrl:null,directUrl:new URL(child,pathToFileURL(path.resolve(context.root)+path.sep)).href,thumbnailUrl:null,rights:right,technical:{mimeType:null,codec:null,bytes:null,width:null,height:null,durationMs:null,frameRate:null,colorSpace:null,audioChannels:null},relevance:{queryTerms:[],matchedTerms:[],coverage:null,score:null,warning:null},contentHash,requestHash:queryHash,fieldStates:{mediaType:"VALUE",sourceUrl:"NOT_APPLICABLE",directUrl:"VALUE",thumbnailUrl:"ABSENT",rights:right.status==="KNOWN"?"VALUE":"UNKNOWN",mimeType:"UNKNOWN",codec:"UNKNOWN",bytes:"UNKNOWN",width:"UNKNOWN",height:"UNKNOWN",durationMs:"UNKNOWN",frameRate:"UNKNOWN",colorSpace:"UNKNOWN",audioChannels:"UNKNOWN",contentHash:"VALUE"},provenance:{contractHash:digest(declarations),requestHash:queryHash,rawRecordHash:contentHash,queryVariantId:`owned-${role}`,retrievedAt:new Date().toISOString()}};
      // CandidateV2 requires a transfer recipe; owned bytes are read in place (no remote record).
      candidate.transferRecipe={providerId:"owned-library",providerItemId:child,recordUri:null,adapterHash:digest("owned-library-local-read-v1"),contractHash:digest(declarations),sourceKind:mediaType,renditionPolicy:"exact-item-rendition",providerMetadata:{assetId:candidateId}};
      assets.push(candidate);metadataRecipes.push({candidateId,contentSha256:contentHash,ownedPath:child,root:rootPath,role,rightsReceipt: right.status==="KNOWN"?right:null});}};
  for(const row of declarations.roots){if(!row||typeof row.path!=="string"||!row.path.trim()||!row.role)throw Object.assign(new Error("media library root row is malformed"),{code:"SCHEMA_MISMATCH"});const absolute=path.resolve(context.root,row.path);if(!absolute.startsWith(`${path.resolve(context.root)}${path.sep}`))throw Object.assign(new Error("media library root escapes the project"),{code:"SCHEMA_MISMATCH"});const rootHash=fs.existsSync(absolute)?digest(fs.readdirSync(absolute).sort()):null;rootRows.push({path:row.path,role:row.role,sourceHash:rootHash});if(["subject-media","credited-excerpt"].includes(row.role))visit(row.path,row.path,row.role);}
  return {schemaVersion:"OwnedInventoryV1",roots:rootRows,assets,metadataRecipes,requirementsHash:digest(requirements)};
}

export function qualifyProviderRoutes({context}={}){
  const registry=read(context.root,"build/config/provider_registry.json"),contractDoc=read(context.root,"build/config/provider_contracts.json");
  const docsFile=path.join(context.root,"build/config/provider_docs_audit.json"),docs=fs.existsSync(docsFile)?read(context.root,"build/config/provider_docs_audit.json"):null;
  const allProviderIds=registry.providers.filter(row=>row.id!=="fixture-local"&&row.enabled===true&&MEDIA_PROVIDER_TIERS.has(row.tier)).map(row=>row.id).sort();
  let adopted;
  try{adopted=readAdoptedProviderQualification({root:context.root,episodeId:context.episodeId||context.episode?.episodeId||context.episode});}catch(error){return {allProviderIds,eligibleProviderIds:[],qualificationError:`qualification-evidence-stale: ${error.message}`,ineligibleProviderReasons:{},issuedAt:null};}
  const releasedRows=new Map(adopted.snapshot.rows.map(row=>[row.providerId,row]));
  const usable=new Set(adopted.eligibleProviderIds||[]);
  const eligibleProviderIds=[];
  for(const providerId of allProviderIds){
    const contract=contractDoc.providers?.[providerId]?.contract;
    if(!contract||contract.routeState!=="QUALIFIED"||contract.costPolicy?.billingClass!=="free"||contract.costPolicy?.incrementalCostUsd!==0||contract.costPolicy?.currency!=="USD"||!contract.costPolicy?.evidenceRef)continue;
    if(!validateProviderContract(contract).ok)continue;
    const row=releasedRows.get(providerId);
    if(row?.status!=="qualified"||row.contractHash!==contractHash(contract)||!usable.has(providerId))continue;
    eligibleProviderIds.push(providerId);
  }
  return {allProviderIds,eligibleProviderIds,qualificationBinding:adopted.binding,protectedContextByProvider:adopted.protectedContextByProvider||{},ineligibleProviderReasons:adopted.ineligibleProviderReasons||{},issuedAt:adopted.issuedAt||null};
}

export function pProviderPreflightFromQualification({qualification, providerIds = [], registry, contractDoc} = {}) {
  const eligible = new Set(qualification?.eligibleProviderIds || []), reasons = qualification?.ineligibleProviderReasons || {}, error = qualification?.qualificationError || null;
  const providers = providerIds.map(providerId => {
    const contract = contractDoc?.providers?.[providerId]?.contract, provider = registry?.providers?.find(row => row.id === providerId), ok = eligible.has(providerId);
    const routeState = ["QUALIFIED", "INELIGIBLE", "DISABLED"].includes(contract?.routeState) ? contract.routeState : contract ? "INELIGIBLE" : "DISABLED";
    return {providerId, enabled: provider?.enabled === true, routeState, status: ok ? "eligible" : "policy-ineligible", reason: ok ? "" : String(reasons[providerId] || error || "provider-not-qualified")};
  });
  return {schemaVersion: "ProviderPreflightV1", current: !error, providers, checkedAt: qualification?.issuedAt || "1970-01-01T00:00:00.000Z"};
}

// W495 compact queries carry a subset of the requirement's anchors; mode, exact query and exclusions must be unchanged.
function shortAnchorPrefix(query, context, extraSources = []) {
  const words = String(query || "").normalize("NFKC").trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  if (!words.length || words.length > 2) return false;
  return [...(context?.entities || []), ...(context?.places || []), ...extraSources].some(anchor => {
    const anchorWords = String(anchor).normalize("NFKC").trim().toLocaleLowerCase().split(/\s+/u);
    return anchorWords.length > words.length && words.every((word, index) => anchorWords[index] === word);
  });
}

export function variantContextMatchesRequirement(variantContext, requirementContext, planQueries = [], shortSources = []) {
  if (JSON.stringify(variantContext) === JSON.stringify(requirementContext)) return true;
  // W496: a shot-plan phrase naming no anchor is sent as that exact query; only the shot plan's own queries qualify.
  // W536: a provider's short-keyword shape (the first one or two words of the requirement's own entity or place) is also admitted.
  if (variantContext?.mode === "exact-query" && requirementContext?.mode === "structured") return planQueries.includes(variantContext.exactQuery) || shortAnchorPrefix(variantContext.exactQuery, requirementContext, shortSources);
  if (!variantContext || !requirementContext || variantContext.mode !== requirementContext.mode || (variantContext.exactQuery ?? null) !== (requirementContext.exactQuery ?? null)) return false;
  if (JSON.stringify(variantContext.exclusions ?? []) !== JSON.stringify(requirementContext.exclusions ?? [])) return false;
  return ["entities", "places", "eras"].every(key => Array.isArray(variantContext[key]) && variantContext[key].every(term => (requirementContext[key] || []).includes(term)));
}

export function p04DiscoveryReuseIdentity() {
  // Fetch checkpoints bind the adapter, wire request and contract. The page projection
  // separately binds the normalizer, so a normalizer change can reuse saved metadata.
  return reuseValueHash({contract:"p04-page-projection-v2"});
}

export function supportsModel3dRequirement({root,requirement,provider,contract}={}){
  const categories=read(root,"build/config/treatment_categories.json");
  return (requirement?.dataRefs||[]).some(ref=>ref.kind==="model3d")
    &&(requirement?.candidateTreatmentIds||[]).some(id=>categories.treatments?.[id]?.category==="threeDimensional")
    &&(provider?.capabilities||[]).includes("model3d")
    &&(contract?.query?.acceptedMediaKinds||[]).includes("model3d");
}

export function buildP04Model3dVariants({root,requirement,providerId,provider,contract,profile}={}){
  if(!supportsModel3dRequirement({root,requirement,provider,contract}))return [];
  const protectedContext=requirement.inventoryQuery?.protectedContext||requirement.protectedContext||{};
  const entities=(p03PlannerFields(requirement).queryContext?.entities||[]).slice(0,2);
  return entities.flatMap(entity=>{
    const modelRequirement={...requirement,query:entity,mediaType:"model3d",requestedMediaType:"model3d",queryKind:"model3d",filters:{...(requirement.filters||{}),mediaType:"model3d"}};
    const modelProtectedContext={mode:"structured",exactQuery:null,entities:[entity],places:[],eras:[],exclusions:protectedContext.exclusions||[]};
    return buildQueryVariants({requirement:modelRequirement,providerId,contract,profile,protectedContext:modelProtectedContext}).map(variant=>({queryVariant:variant,modelEntity:entity}));
  });
}

const providerSearchPlanRequirements=new WeakMap();
export async function planProviderSearch({context, requirements, fillProviders = false, queries = []} = {}) {
  const registry = read(context.root, "build/config/provider_registry.json");
  const contractDoc = read(context.root, "build/config/provider_contracts.json");
  const providers = {};
  const queryRows = [];
  const qualification=qualifyProviderRoutes({context});
  const {allProviderIds,eligibleProviderIds:qualifiedIds,protectedContextByProvider={}}=qualification;
  const qualifiedRoutes=new Set(qualifiedIds);
  const eligible = [];
  const skippedProviders=[];
  const skippedVariants=[];
  let targetMovingFootage = false;
  try { targetMovingFootage = loadChannelTargetLock({root:context.root,profile:context.profile}).targets.minimumMovingFootageShare > 0; } catch {}
  for (const providerId of allProviderIds) {
    const contract = contractDoc.providers?.[providerId]?.contract;
    const provider=registry.providers?.find(row=>row.id===providerId);
    const supported=new Set(contract?.mediaTypes||contract?.supportedMediaTypes||provider?.mediaTypes||[]);
    const compatible=requirements.some(requirement=>{const kind=requirement.inventoryQuery?.mediaKind||requirement.mediaKind;return supportsModel3dRequirement({root:context.root,requirement,provider,contract})||!kind||supported.size===0||supported.has(kind)||supported.has(({video:"open-video",image:"still"})[kind]||kind);});
    const reason=!contract?"provider-contract-missing":contract.routeState!=="QUALIFIED"?"route-not-qualified":contract.costPolicy?.billingClass!=="free"||contract.costPolicy?.incrementalCostUsd!==0||!contract.costPolicy?.evidenceRef?"non-free-or-unproven-route":!qualifiedRoutes.has(providerId)?(qualification.qualificationError||"qualification-evidence-stale"):!compatible?"no-compatible-request-media-kind":null;
    if(reason){skippedProviders.push({providerId,reason});continue;}
    const providerVariants=[];let protectedContextRefused=false;
    for (const requirement of requirements) {
      const protectedContext=requirement.inventoryQuery?.protectedContext||requirement.protectedContext||{};
      const structuredContext=protectedContext.mode!=="exact-query";
      const requestOptions={requirement,providerId,contract,protectedContext,root:context.root,episodeId:context.episodeId||context.episode?.episodeId||context.episode};
      const kind=requirement.inventoryQuery?.mediaKind||requirement.mediaKind;
      const model3dView=supportsModel3dRequirement({root:context.root,requirement,provider,contract});
      if(kind&&supported.size&&!supported.has(kind)&&!supported.has(({video:"open-video",image:"still"})[kind]||kind)&&!model3dView)continue;
      const selected=selectPProviderRoutes({root:context.root,requirement,qualifiedProviderIds:qualifiedIds,fillProviders}).selected;
      if(!selected.some(row=>row.providerId===providerId)&&!model3dView)continue;
      if(structuredContext){
        const capability=protectedContextByProvider[providerId];
        let currentFingerprint=null;try{currentFingerprint=providerAdapterFingerprint(providerId);}catch{}
        // User decision 2026-10-12 (W495): no capability -> anchored-unqualified admission at search time; a capability
        // bound to a different adapter build is stale and still refuses the provider.
        if(capability&&capability.adapterFingerprint!==currentFingerprint){skippedProviders.push({providerId,code:"CAPABILITY_UNAVAILABLE",reason:"protected-context-unqualified"});protectedContextRefused=true;providerVariants.length=0;break;}
      }
      try{
        const built=selected.some(row=>row.providerId===providerId)?buildQueryVariants(requestOptions):[];
        const supplied=queries.filter(row=>row?.providerId===providerId&&row?.requirementId===requirement.opportunityId);
        const variants=supplied.length?supplied:queries.length===0?built:[];
        for(const variant of variants){const valid=validateQueryVariant(variant);if(!valid.ok||variant.contractHash!==contractHash(contract)||!variantContextMatchesRequirement(variant.protectedContext,protectedContext,planQueryValues(requirement),planShortShapeSources(requirement,variant.queryKind))){skippedVariants.push({providerId,requirementId:requirement.opportunityId,code:"VARIANT_CONTEXT_MISMATCH",query:variant.query??null});continue;}const resolvedRequest=resolvePProviderRequest({root:context.root,requirement,variant,contract,profile:context.profile,env:process.env});providerVariants.push({queryVariant:variant,resolvedRequest});}
        const acceptedMediaKinds=contract.query?.acceptedMediaKinds||[];
        if(queries.length===0&&!kind&&acceptedMediaKinds.includes("video")&&acceptedMediaKinds.some(value=>value!=="video")&&contract.filters?.supported?.includes("mediaType")&&targetMovingFootage){
          const videoRequirement={...requirement,mediaType:"video",requestedMediaType:"video",filters:{...(requirement.filters||{}),mediaType:"video"}};
          for(const queryVariant of buildQueryVariants({...requestOptions,requirement:videoRequirement})){
            const valid=validateQueryVariant(queryVariant);
            if(!valid.ok||queryVariant.contractHash!==contractHash(contract)||!variantContextMatchesRequirement(queryVariant.protectedContext,protectedContext,planQueryValues(videoRequirement),planShortShapeSources(videoRequirement,queryVariant.queryKind))){skippedVariants.push({providerId,requirementId:requirement.opportunityId,code:"VARIANT_CONTEXT_MISMATCH",query:queryVariant.query??null});continue;}
            const resolvedRequest=resolvePProviderRequest({root:context.root,requirement:videoRequirement,variant:queryVariant,contract,profile:context.profile,env:process.env});
            if(resolvedRequest.mediaType!=="video"){skippedVariants.push({providerId,requirementId:requirement.opportunityId,code:"FOOTAGE_FILTER_UNRESOLVED",query:queryVariant.query??null});continue;}
            providerVariants.push({queryVariant,resolvedRequest,mediaType:"video"});
            break;
          }
        }
        if(model3dView){
          for(const {queryVariant,modelEntity} of buildP04Model3dVariants({root:context.root,requirement,providerId,provider,contract,profile:context.profile})){
            const modelRequirement={...requirement,mediaType:"model3d",requestedMediaType:"model3d",queryKind:"model3d"};
            const resolvedRequest=resolvePProviderRequest({root:context.root,requirement:modelRequirement,variant:queryVariant,contract,profile:context.profile,env:process.env});providerVariants.push({queryVariant,resolvedRequest,mediaType:"model3d",modelEntity});
          }
        }
      }
      catch(error){if(error instanceof ReferenceError||error instanceof SyntaxError)throw error;
        // One requirement whose variant cannot be built (e.g. its protected anchors do not fit the provider's query) skips that
        // requirement only, under its real reason. Refusing the whole provider here dropped Wikimedia, NARA, Internet Archive,
        // DPLA and seven more for every EP001 requirement because 3-34 of 379 failed (P04 2026-10-23).
        if(structuredContext){skippedVariants.push({providerId,requirementId:requirement.opportunityId,code:error.code||"VARIANT_UNBUILDABLE",reason:`variant-unbuildable:${String(error.message||error).slice(0,160)}`,query:null});continue;}throw error;}
    }
    if(protectedContextRefused)continue;
    eligible.push(providerId);queryRows.push(...providerVariants);
    providers[providerId] = (query, options) => searchProviderPage(providerId, query, options);
  }
  const providerIds = allProviderIds;
  const providerPreflight = typeof context?.services?.providerPreflight === "function" ? await context.services.providerPreflight({context, providerIds}) : pProviderPreflightFromQualification({qualification, providerIds, registry, contractDoc});
  const planningSkips=[...skippedProviders.map(row=>({providerId:row.providerId,requirementId:null,code:row.code||"PROVIDER_SKIPPED",reason:row.reason,query:null})),...skippedVariants.map(row=>({providerId:row.providerId,requirementId:row.requirementId,code:row.code,reason:row.reason||"variant-context-mismatch",query:row.query??null}))];
  if(planningSkips.length)providerPreflight.planningSkips=planningSkips;
  const plan={providers,queryRows,eligibleProviderIds:eligible,allProviderIds,providerPreflight,coverageBlockers:planningSkips.length?planningSkips:[]};
  providerSearchPlanRequirements.set(plan,requirements);
  return plan;
}

// Every provider-frontier entry uses this store. The frontier keys pages as P04 work so later stages reuse what P04 searched; a
// stage-bound store refuses records stamped by another stage ("stored checkpoint stage differs": EP001 P05 failed three times
// on 2026-10-22/23, the last through adaptS12ProviderFrontier after only dispatchProviderSearch had been fixed).
export async function frontierCheckpointStore(context){
  const store=context?.checkpointStore;
  if(!store?.stageId)return store;
  const {openCheckpointStore}=await import("./checkpoint_store.mjs");
  return openCheckpointStore({root:context.root,runId:context.runId});
}

export async function dispatchProviderSearch({context,plan,queries,pagesPerQuery=1,allowQuery=()=>true}={}) {
  const {runDiscoveryFrontier}=await import("./provider_frontier.mjs");
  const requirements=providerSearchPlanRequirements.get(plan);
  if(!Array.isArray(requirements))throw Object.assign(new TypeError("provider search plan was not created by planProviderSearch"),{code:"STALE_CHECKPOINT"});
  const result=await runDiscoveryFrontier({requirements,queries,providers:plan.providers,checkpointStore:await frontierCheckpointStore(context),root:context.root,episodeId:context.episodeId||context.episode?.episodeId||context.episode,runId:context.runId,reuseIdentity:p04DiscoveryReuseIdentity(),pagesPerQuery,allowQuery});
  return {queryLedger:result.queryLedger,candidateLedger:result.candidateLedger,candidateRecords:result.candidateRecords};
}

export async function adaptS12ProviderFrontier({context, requirements, queries = [], fillProviders = false, openOnly = false} = {}) {
  const run = context?.services?.providerFrontier;
  if(typeof run==="function")return run({context,requirements,queries});
  const plan=await planProviderSearch({context,requirements,fillProviders,queries});
  const {providers,queryRows,eligibleProviderIds:eligible,allProviderIds,providerPreflight,coverageBlockers}=plan;
  const skippedProviders=coverageBlockers.filter(row=>row.requirementId===null).map(row=>({providerId:row.providerId,code:row.code,reason:row.reason}));
  const skippedVariants=coverageBlockers.filter(row=>row.requirementId!==null).map(row=>({providerId:row.providerId,requirementId:row.requirementId,code:row.code,query:row.query}));
  if(coverageBlockers.length)providerPreflight.planningSkips=coverageBlockers;
  // pageIdentity binds the individual requirement, request, adapter, contract,
  // credentials and corpus. Never include the episode's requirement/provider census.
  const reuseIdentity = p04DiscoveryReuseIdentity();
  // openOnly (P08 gap ladder): the checkpointed frontier is opened for the given requirements and walked lazily by the caller;
  // running the full discovery here searched every requirement of the episode again (EP001 rehearsal: 30 min budget, 143 requests).
  if (openOnly) {
    const {openProviderFrontier} = await import("./provider_frontier.mjs");
    const frontier = openProviderFrontier({requirements,queries:queryRows,providers,checkpointStore:await frontierCheckpointStore(context),root:context.root,episodeId:context.episodeId||context.episode?.episodeId||context.episode,runId:context.runId,reuseIdentity,pagesPerQuery:1});
    return {frontier,providerPreflight,allProviderIds,eligibleProviderIds:eligible,skippedProviders,skippedVariants};
  }
  const {runDiscoveryFrontier} = await import("../p04_discovery.mjs");
  // P04 keeps 8 candidates per requirement and one page returns 10-50 per provider; deeper cursors only cost requests.
  const frontier = await runDiscoveryFrontier({requirements,queries:queryRows,providers,checkpointStore:await frontierCheckpointStore(context),root:context.root,episodeId:context.episodeId||context.episode?.episodeId||context.episode,runId:context.runId,reuseIdentity,pagesPerQuery:1,channelProfile:context.profile||{}});
  return {frontier,providerPreflight,allProviderIds,eligibleProviderIds:eligible,skippedProviders,skippedVariants};
}

export function probePSourceTechnical({file,kind,contract={},qualification=null,sourceRefs=[]}={}) {
  const mediaKind=({music:"audio",sfx:"audio","open-video":"video",still:"image",map:"image",document:"image",diagram:"image","open-photo":"image"})[kind]||kind;
  if (["video","image","audio"].includes(mediaKind)) {
    const probe=probeMediaTechnical({file,contract});
    if(probe.status==="PASS"&&["video","image"].includes(mediaKind)&&(!Number.isSafeInteger(probe.measured?.width)||probe.measured.width<1||!Number.isSafeInteger(probe.measured?.height)||probe.measured.height<1))return {...probe,status:"UNKNOWN",reason:"media probe did not measure positive frame geometry"};
    if(probe.status!=="PASS"||mediaKind!=="audio")return probe;
    const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../../.."),bundled=path.join(root,"node_modules","ffprobe-static","bin",process.platform,process.arch,`ffprobe${process.platform==="win32"?".exe":""}`),binary=process.env.FFPROBE_PATH||(fs.existsSync(bundled)?bundled:"ffprobe");
    const extra=spawnSync(binary,["-v","error","-show_entries","stream=sample_rate,channels,codec_name:format=duration,size","-of","json",path.resolve(file)],{encoding:"utf8",timeout:30000,shell:false});
    if(extra.error||extra.status!==0)return {...probe,status:"UNKNOWN",reason:"audio sample-rate/channel probe is unavailable",measured:{...probe.measured,sampleRateHz:null,channels:null}};
    try{const parsed=JSON.parse(extra.stdout||""),stream=(parsed.streams||[]).find(row=>row.codec_type==="audio")||(parsed.streams||[])[0],sampleRateHz=Number(stream?.sample_rate),channels=Number(stream?.channels);if(!Number.isSafeInteger(sampleRateHz)||sampleRateHz<1||!Number.isSafeInteger(channels)||channels<1)return {...probe,status:"UNKNOWN",reason:"audio probe omitted sample rate or channel count",measured:{...probe.measured,sampleRateHz:null,channels:null}};return {...probe,measured:{...probe.measured,sampleRateHz,channels}};}catch{return {...probe,status:"UNKNOWN",reason:"audio probe returned malformed stream metadata",measured:{...probe.measured,sampleRateHz:null,channels:null}};}
  }
  if (kind === "data") {
    try { const bytes=fs.readFileSync(file); const payload=JSON.parse(bytes.toString("utf8")); if(!payload||typeof payload!=="object"||Array.isArray(payload))return {status:"INVALID",reason:"data source is not a JSON object",evidenceRef:null}; const schema=qualification?.schema;if(!schema)return {status:"UNKNOWN",reason:"data source has no declared schema",evidenceRef:null};const errors=validateSchema(payload,schema);return errors.length?{status:"INVALID",reason:"data source fails its declared schema",evidenceRef:null}:{status:"PASS",measured:{fileSha256:crypto.createHash("sha256").update(bytes).digest("hex"),bytes:bytes.length},evidenceRef:{kind:"data-source",sha256:crypto.createHash("sha256").update(bytes).digest("hex"),source:sourceRefs[0]||"declared-source"}}; } catch { return {status:"UNKNOWN",reason:"data payload or schema is unavailable",evidenceRef:null}; }
  }
  if (kind === "designed") {
    if(!file||!path.resolve(file).startsWith(`${path.resolve(qualification?.materializationRoot||path.dirname(file))}${path.sep}`)||!fs.existsSync(file))return {status:"UNKNOWN",reason:"designed renderer input is missing or outside episode storage",evidenceRef:null};
    if(!qualification?.rendererHash||!qualification?.measuredGeometry)return {status:"UNKNOWN",reason:"designed source qualification or measured frame geometry is missing",evidenceRef:null};
    return {status:"PASS",measured:{rendererHash:qualification.rendererHash,geometry:qualification.measuredGeometry},evidenceRef:{kind:"designed-source",sha256:qualification.rendererHash,source:sourceRefs[0]||"qualified-renderer"}};
  }
  return {status:"UNKNOWN",reason:"source kind has no technical checker",evidenceRef:null};
}

/** Resolve bytes only into the current run's transient episode workspace and bind their source recipe. */
export async function materializePSource({context,candidate,requirement,fairUseAdmission=null}={}) {
  if(candidate?.rights?.status!=="KNOWN"||!candidate.rights.evidenceUri)return {status:"INVALID",reason:"candidate has no supported current rights evidence",asset:null,file:null,qualification:null};
  const customMaterializer=context?.services?.materializeCandidate;
  let materializer=customMaterializer;
  if(typeof materializer!=="function"){
    const {createProductionMediaServices}=await import("./p_production_media_services.mjs");
    materializer=createProductionMediaServices({context}).materializeCandidate;
  }
  const expectedMediaKind=({music:"audio",sfx:"audio","open-video":"video",still:"image",map:"image",document:"image",diagram:"image","open-photo":"image"})[candidate?.mediaType]||candidate?.mediaType;
  let resolved;
  try{
    resolved=await materializer({context,candidate,requirement,fairUseAdmission,purpose:requirement?.purpose||"editorial-check",expectedMediaKind,rightsReceipt:candidate?.rights,runId:context.runId});
    if(resolved?.schemaVersion==="PCandidateMaterializationV1")resolved={...resolved,file:path.resolve(context.root,resolved.relativePath),sourceHash:resolved.contentSha256,qualification:null};
    else if(typeof resolved?.file!=="string"&&typeof resolved?.relativePath==="string")resolved={...resolved,file:path.resolve(context.root,resolved.relativePath),sourceHash:resolved.contentSha256};
  }catch(error){if(error?.code==="AUTH_UNAVAILABLE")return {status:"UNKNOWN",reason:error.message,asset:null,file:null,qualification:null};throw error;}
  if(!resolved||typeof resolved!=="object"||typeof resolved.file!=="string"||!resolved.file.trim())return {status:"UNKNOWN",reason:"materializer returned no local file",asset:null,file:null,qualification:null};
  const file=path.resolve(resolved.file),root=path.resolve(context.root),workspace=path.resolve(root,"videos",context.episode,"_work",context.runId);
  if(!file.startsWith(`${workspace}${path.sep}`)||!fs.existsSync(file)||!fs.statSync(file).isFile())return {status:"INVALID",reason:"materialized bytes are outside the current transient run workspace",asset:null,file:null,qualification:null};
  for(let parent=path.dirname(file);parent.startsWith(workspace);parent=path.dirname(parent)){const stat=fs.lstatSync(parent);if(stat.isSymbolicLink())return {status:"INVALID",reason:"materialized media path contains a reparse point",asset:null,file:null,qualification:null};if(parent===workspace)break;}
  const bytes=fs.readFileSync(file),sourceHash=crypto.createHash("sha256").update(bytes).digest("hex");
  if(candidate.contentHash&&candidate.contentHash!==sourceHash)return {status:"INVALID",reason:"materialized bytes do not match the candidate content hash",asset:null,file,qualification:null};
  if(!candidate.rights||candidate.rights.status!=="KNOWN"||!candidate.rights.evidenceUri)return {status:"INVALID",reason:"candidate lacks a current rights evidence reference",asset:null,file,qualification:null};
  const relative=path.relative(root,file).replaceAll("\\","/"),mediaKind=["video","open-video"].includes(candidate.mediaType)?"video":["audio","music","sfx"].includes(candidate.mediaType)?"audio":["image","still","map","document","diagram","open-photo"].includes(candidate.mediaType)?"image":candidate.mediaType;
  if(!["video","image","audio","data","designed"].includes(mediaKind))return {status:"INVALID",reason:"candidate media type has no materialization contract",asset:null,file,qualification:null};
  const exactRightsHash=resolved.rightsReceiptHash||crypto.createHash("sha256").update(JSON.stringify({schemaVersion:"PRightsReceiptV1",candidateId:candidate.candidateId,contentSha256:sourceHash,rights:candidate.rights,provenance:candidate.provenance,contractHash:candidate.provenance.contractHash,checkHash:null})).digest("hex");
  const recipe={providerId:candidate.providerId,sourceUrl:candidate.directUrl,providerItemId:candidate.providerItemId,contractHash:candidate.provenance.contractHash,parametersHash:resolved.recipeHash||null};
  const asset={assetId:`asset-v1-${crypto.createHash("sha256").update(`${candidate.candidateId}\0${sourceHash}`).digest("hex")}`,candidateId:candidate.candidateId,kind:mediaKind,path:relative,sourceHash,rightsReceiptHash:exactRightsHash,recipe,geometry:Number.isInteger(candidate.technical.width)&&Number.isInteger(candidate.technical.height)?{width:candidate.technical.width,height:candidate.technical.height}:null,probeHash:sourceHash,lifetime:"transient-candidate",inputHashes:{candidate:crypto.createHash("sha256").update(JSON.stringify(candidate)).digest("hex")}};
  return {status:"MATERIALIZED",file,sourceHash,asset,qualification:resolved.qualification||null,probe:resolved.probe||probePSourceTechnical({file,kind:mediaKind,contract:resolved.probeContract||{},qualification:resolved.qualification||null,sourceRefs:[candidate.rights.evidenceUri]})};
}

async function materializeP05Preview({context,candidate,requirement,previewUrl:declaredPreviewUrl,index,maxBytes}={}){
  // Archives such as NASA SVS publish http:// record URLs for hosts that serve the same path over HTTPS; the transfer is
  // upgraded, never sent in clear (EP001 P05 2026-10-23 closed eleven Lake Mead SVS visuals on the scheme alone).
  const previewUrl=String(declaredPreviewUrl||"").replace(/^http:\/\//i,"https://");
  if(!/^https:\/\//i.test(String(previewUrl||"")))throw Object.assign(new Error("preview URL must use HTTPS"),{code:"PROVIDER_CONTENT_ERROR"});
  const work=path.resolve(context.root,"videos",context.episode,"_work",context.runId);
  fs.mkdirSync(work,{recursive:true});
  const extension=path.extname(new URL(previewUrl).pathname).toLowerCase();
  const safeExtension=/^\.(png|jpe?g|webp|gif)$/.test(extension)?extension:".jpg";
  const name=crypto.createHash("sha256").update(`${candidate.candidateId}\0${index}\0${previewUrl}`).digest("hex");
  const destination=path.join(work,`preview-${name}${safeExtension}`),part=`${destination}.part`;
  if(fs.existsSync(destination)&&fs.statSync(destination).size<=maxBytes)return destination;
  let downloader=context.services?.downloadMedia;
  if(typeof downloader!=="function")downloader=(await import("./p_production_media_services.mjs")).createProductionMediaServices({context}).downloadMedia;
  if(typeof downloader!=="function")throw Object.assign(new Error("preview media download route is unavailable"),{code:"CAPABILITY_UNAVAILABLE"});
  try{await downloader(previewUrl,part,{maxBytes,timeoutMs:Number(context.policy?.transferTimeoutMs)||120000,expectedKind:"image"});
    if(!fs.existsSync(part)||!fs.statSync(part).isFile()||fs.statSync(part).size<1||fs.statSync(part).size>maxBytes)throw Object.assign(new Error("preview image exceeded its transfer cap or was empty"),{code:"PROVIDER_CONTENT_TOO_LARGE"});
    fs.renameSync(part,destination);
  }catch(error){fs.rmSync(part,{force:true});throw error;}
  return destination;
}

const MIME_BY_CODEC=Object.freeze({png:"image/png",mjpeg:"image/jpeg",jpeg:"image/jpeg",webp:"image/webp",gif:"image/gif",h264:"video/mp4",hevc:"video/mp4",vp9:"video/webm",av1:"video/mp4",mp3:"audio/mpeg",aac:"audio/aac",flac:"audio/flac",vorbis:"audio/ogg",opus:"audio/ogg",pcm_s16le:"audio/wav",pcm_s24le:"audio/wav"});
const MIME_BY_EXTENSION=Object.freeze({".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".webp":"image/webp",".gif":"image/gif",".mp4":"video/mp4",".mov":"video/quicktime",".webm":"video/webm",".mkv":"video/x-matroska",".mp3":"audio/mpeg",".wav":"audio/wav",".m4a":"audio/mp4",".ogg":"audio/ogg",".flac":"audio/flac"});
export async function adaptS13S15CandidateChecks({context,candidate,requirement,capabilitySnapshot,observation=null,mediaProbe=null,fairUseAdmission=null,fairUseDenialReason=null}={}) {
  const custom=context?.services?.candidateChecks;
  const rubric=context.policy?.relevanceRubric||context.profile?.relevanceRubric||requirement.relevanceRubric;
  const checkContext=buildCandidateCheckContext({requirement,rubric,adjudicationReceipt:requirement.adjudicationReceipt||null});
  const demandFile=path.join(context.root,"build/config/p05_demand.json");
  if(!fs.existsSync(demandFile)&&fs.existsSync(path.join(context.root,"build/channel_project.json")))throw Object.assign(new Error("P05 demand config is missing before candidate transfer"),{code:"MISSING_FIELD"});
  const demand=fs.existsSync(demandFile)?JSON.parse(fs.readFileSync(demandFile,"utf8")):{transfer:{maxBytes:Number.MAX_SAFE_INTEGER},preview:{}};
  let maxBytes=demand.transfer?.maxBytes;
  if(!Number.isSafeInteger(maxBytes)||maxBytes<1){if(fs.existsSync(path.join(context.root,"build/channel_project.json")))throw Object.assign(new Error("P05 transfer.maxBytes is missing or malformed"),{code:"SCHEMA_MISMATCH"});maxBytes=Number.MAX_SAFE_INTEGER;}
  const knownBytes=candidate?.fieldStates?.bytes==="VALUE"&&Number.isFinite(candidate?.technical?.bytes)?candidate.technical.bytes:null;
  if(knownBytes!==null&&knownBytes>maxBytes){
    const reason=`over transfer cap: ${candidate.technical.bytes} > ${maxBytes}`;
    const check=runCandidateChecks({candidate,requirement,checkContext,capabilitySnapshot,mediaProbe:{status:"REJECT",reason,evidenceRef:null},observation});
    check.decision="REJECT";const technical=check.checks.find(row=>row.type==="technical");if(technical)technical.reason=reason;
    return {check,checkContext,materialization:{status:"INVALID",reason,asset:null,file:null},checkedCandidate:candidate,adjudication:null};
  }
  const customResult=typeof custom==="function"?await custom({context,candidate,requirement,capabilitySnapshot,observation,mediaProbe,fairUseAdmission,fairUseDenialReason}):null;
  if(isFallbackRightsBasis(candidate?.rights?.license)&&!validateFairUseAdmission(fairUseAdmission,{candidateId:candidate.candidateId,requirementId:requirement.opportunityId,candidateRights:candidate.rights}).ok){
    const check=runCandidateChecks({candidate,requirement,checkContext,capabilitySnapshot,mediaProbe:{status:"REJECT",reason:"fair-use fallback was not admitted; media transfer skipped",evidenceRef:null},observation,fairUseAdmission:null});
    return {check,checkContext,materialization:{status:"INVALID",reason:fairUseDenialReason||"fair-use fallback not admitted",asset:null,file:null},checkedCandidate:candidate,adjudication:null,fairUseDenied:true};
  }
  if(customResult)return customResult;
  const expiry=candidate?.rights?.expiresAt||candidate?.rights?.expiryDate||candidate?.rights?.validUntil;
  if(candidate?.rights?.status!=="KNOWN"||!candidate.rights.evidenceUri||expiry&&(!Number.isFinite(Date.parse(expiry))||Date.parse(expiry)<=Date.now())){
    const check=runCandidateChecks({candidate,requirement,checkContext,capabilitySnapshot,mediaProbe:{status:"UNKNOWN",reason:"rights admission blocked media transfer and model review",evidenceRef:null},observation});
    return {check,checkContext,materialization:{status:"INVALID",reason:"candidate rights are unknown or expired",asset:null,file:null},checkedCandidate:candidate,adjudication:null};
  }
  const gate=context.stageId==="P05"?context.services?.p05MaterializationGate:null;
  const preview=demand.preview||{},previewFrames=candidate?.transferRecipe?.providerMetadata?.previewFrames;
  const previewUrls=[...(Array.isArray(previewFrames)?previewFrames:[]),...(candidate?.fieldStates?.thumbnailUrl==="VALUE"&&candidate.thumbnailUrl?[candidate.thumbnailUrl]:[])].filter(value=>typeof value==="string"&&value.trim()).slice(0,Number(preview.maxFrames)||0);
  const byteCount=knownBytes,qualifiesPreview=(candidate?.fieldStates?.thumbnailUrl==="VALUE"&&Boolean(candidate.thumbnailUrl)||Array.isArray(previewFrames)&&previewFrames.length>0)&&
    (candidate.mediaType==="video"||byteCount===null||byteCount>=Number(preview.minCandidateBytes));
  if(context.stageId==="P05"&&qualifiesPreview&&previewUrls.length){
    const previewFiles=[];
    for(let i=0;i<previewUrls.length;i++){const previewCandidate={...candidate,directUrl:previewUrls[i],sourceUrl:previewUrls[i]};previewFiles.push(await (gate?gate(previewCandidate,()=>materializeP05Preview({context,candidate,requirement,previewUrl:previewUrls[i],index:i,maxBytes:Number(preview.maxBytes)})):materializeP05Preview({context,candidate,requirement,previewUrl:previewUrls[i],index:i,maxBytes:Number(preview.maxBytes)})));}
    const services=await import("./p_production_media_services.mjs"),visualJudge=context.services?.p05VisualJudge||services.createProductionMediaServices({context}).p05VisualJudge;
    const previewAssessment=await visualJudge({candidate,requirement,file:previewFiles[0],previewFiles,mediaKind:"image"});
    if(previewAssessment?.grade==="REJECT"){
      const reason=`preview-reject: ${previewAssessment.caption||previewAssessment.judgeReason||"judge rejected preview"}`;
      const check=runCandidateChecks({candidate,requirement,checkContext,capabilitySnapshot,mediaProbe:{status:"UNKNOWN",reason:"preview only; media not transferred",evidenceRef:null},observation,visualAssessment:previewAssessment});
      const relevance=check.checks.find(row=>row.type==="relevance");if(relevance){relevance.status="REJECT";relevance.reason=reason;}
      const technical=check.checks.find(row=>row.type==="technical");if(technical){technical.status="UNKNOWN";technical.reason="preview only; media not transferred";}
      check.decision="REJECT";
      const projected=(await import("./p05_claude_judge.mjs")).p05RelevanceFromVisual({visualAssessment:previewAssessment,candidate,requirement});
      return {check,checkContext,materialization:null,checkedCandidate:candidate,adjudication:null,relevanceReceipt:projected.relevanceReceipt?{...projected.relevanceReceipt,candidateHash:`sha256:${projected.relevanceReceipt.candidateHash}`,requirementHash:`sha256:${projected.relevanceReceipt.requirementHash}`} : null};
    }
  }
  const materialization=mediaProbe?null:await (gate?gate(candidate,()=>materializePSource({context,candidate,requirement,fairUseAdmission})):materializePSource({context,candidate,requirement,fairUseAdmission}));
  const probe=mediaProbe||materialization?.probe||probePSourceTechnical({file:null,kind:candidate.mediaType,contract:{}});
  const measured=probe?.measured||{};
  // The probe reports a codec, not a MIME type; derive it from the measured codec or the materialized file.
  const measuredMime=measured.mimeType||MIME_BY_CODEC[String(measured.codec||"").toLowerCase()]||MIME_BY_EXTENSION[path.extname(materialization?.file||"").toLowerCase()]||null;
  const technicalCandidate={...candidate,contentHash:measured.fileSha256||candidate.contentHash,technical:{...candidate.technical,mimeType:measuredMime??candidate.technical.mimeType,bytes:measured.bytes??candidate.technical.bytes,codec:measured.codec??candidate.technical.codec,width:measured.width??candidate.technical.width,height:measured.height??candidate.technical.height,durationMs:measured.durationMs??candidate.technical.durationMs,audioChannels:measured.channels??candidate.technical.audioChannels},fieldStates:{...candidate.fieldStates,mimeType:measuredMime?"VALUE":candidate.fieldStates.mimeType,contentHash:measured.fileSha256?"VALUE":candidate.fieldStates.contentHash,bytes:Number.isFinite(measured.bytes)?"VALUE":candidate.fieldStates.bytes,codec:measured.codec?"VALUE":candidate.fieldStates.codec,width:Number.isInteger(measured.width)?"VALUE":candidate.fieldStates.width,height:Number.isInteger(measured.height)?"VALUE":candidate.fieldStates.height,durationMs:Number.isFinite(measured.durationMs)?"VALUE":candidate.fieldStates.durationMs,audioChannels:Number.isInteger(measured.channels)?"VALUE":candidate.fieldStates.audioChannels}};
  const {createProductionMediaServices,relevanceEvidenceHash}=await import("./p_production_media_services.mjs");
  const services=createProductionMediaServices({context});
  if(probe?.status==="INFRASTRUCTURE")throw Object.assign(new Error(probe.reason||"media probe infrastructure failed"),{code:probe.errorClass==="MISSING_EXECUTABLE"?"CAPABILITY_UNAVAILABLE":"TRANSPORT_FAILURE",...(context.stageId==="P05"?{nextEligibleAt:probe.nextEligibleAt||null}:{})});
  let visualAssessment=null;
  if(context.stageId==="P05"&&materialization?.status==="MATERIALIZED"&&["image","video"].includes(materialization.asset?.kind)){
    try{const judge=()=>(context.services?.p05VisualJudge||services.p05VisualJudge)({candidate:technicalCandidate,requirement,file:materialization.file,mediaKind:materialization.asset.kind});/* W573: never judge inside the materialization gate: the gate holds a download slot, and a P05 judgement waits for its whole requirement batch (coordinator), so four waiting judges held every slot and deadlocked P05 (EP001 2026-10-14). */visualAssessment=await judge();}
    catch(error){
      // W567: the Claude judge's availability errors (desktop session absent, quota, budget split) defer the pair; they must not
      // become an UNVIEWABLE verdict that rejects media nobody looked at.
      if(context.services?.p05ClaudeJudgeActive===true)throw Object.assign(error instanceof Error?error:new Error(String(error)),{code:error?.code||"TRANSPORT_FAILURE"});
      visualAssessment={schemaVersion:"VisualAssessmentV1",verdict:"UNVIEWABLE",score:0,caption:"",shotScale:null,violated:[],imageSha256:crypto.createHash("sha256").update("").digest("hex"),model:"gemma-4-26b-a4b-it",requestId:null};}
  }
  const stageId=context.stageId;
  if(!["P05","P06"].includes(stageId))throw Object.assign(new Error("candidate relevance is not registered for this actual stage"),{code:"AUTH_UNAVAILABLE"});
  // W567: in P05 the Haiku visual verdict is the acceptance signal; its relevance row is projected from that verdict (no Luna
  // text call). A malformed verdict defers only this pair (rejudged next run); media with no viewable frames fails relevance.
  const claudeGraded=stageId==="P05"&&context.services?.p05ClaudeJudgeActive===true;
  if(claudeGraded&&visualAssessment&&!visualAssessment.grade)throw Object.assign(new Error(visualAssessment.judgeReason||"P05 visual judge verdict is malformed"),{code:"TRANSPORT_FAILURE",retryClass:"malformed-model-response"});
  const relevance=claudeGraded?(visualAssessment?p05RelevanceFromVisual({visualAssessment,candidate:technicalCandidate,requirement}):{status:"VALUE",value:{queryTerms:[],score:0,coverage:0,matchedTerms:[],warning:false},authoredBy:null,requestId:null,routeVersion:"no-viewable-media"}):await (context.services?.p05Relevance||services.p05Relevance)({candidate:technicalCandidate,requirement,rubric,stageId});
  if(relevance?.cause)throw Object.assign(new Error(relevance.reason||"relevance transport failed"),{code:relevance.cause,...(stageId==="P05"?{nextEligibleAt:relevance.nextEligibleAt||null}:{})});
  const assessment=relevance.status==="VALUE"?relevance.value.protectedContextAssessment:null;
  const protectedContext= requirement.inventoryQuery?.protectedContext||requirement.protectedContext||null;
  let assessmentCheck=null;
  if(protectedContext?.mode==="structured"){
    // Same canonical hash the Luna relevance request bound (a local non-canonical digest never matched).
    const candidateHash=relevanceEvidenceHash(technicalCandidate),requirementHash=relevanceEvidenceHash(requirement);
    assessmentCheck=validateProtectedContextAssessment({assessment,candidateHash,requirementHash,protectedContext});
  }
  const relevanceValue=relevance.status==="VALUE"?relevance.value:{queryTerms:candidate.relevance?.queryTerms||[],matchedTerms:[],coverage:null,score:null,warning:null};
  const scoredCandidate={...technicalCandidate,relevance:{queryTerms:relevanceValue.queryTerms||[],matchedTerms:relevanceValue.matchedTerms||[],coverage:relevanceValue.coverage??null,score:relevanceValue.score??null,warning:relevanceValue.warning===true},...(visualAssessment?.perceptualFingerprint?{perceptualFingerprint:visualAssessment.perceptualFingerprint}:{})};
  let windowResult={window:null,reason:"fair-use preview was not materialized and probed; no excerpt window"};
  if(isFallbackRightsBasis(candidate?.rights?.license)&&materialization?.status==="MATERIALIZED"&&probe?.status==="PASS")windowResult=await observeFairUseExcerptWindow({context,candidate:scoredCandidate,requirement,admission:fairUseAdmission,materialization,probe});
  if(materialization)materialization.excerptWindow=windowResult.window;
  const fairUseArgs=isFallbackRightsBasis(candidate?.rights?.license)?{fairUseAdmission,fairUseWindow:windowResult.window,fairUseWindowReason:windowResult.reason||null}:{};
  const initial=runCandidateChecks({candidate:scoredCandidate,requirement,checkContext,capabilitySnapshot,mediaProbe:probe,observation,visualAssessment,...fairUseArgs});
  if(protectedContext?.mode==="structured"){
    const row=initial.checks.find(item=>item.type==="relevance");
    // W567: a graded Haiku verdict rejects only a visibly VIOLATED term; an UNKNOWN place on SUBSTITUTE/GENERIC media is the grade itself.
    const gradedUnviolated=claudeGraded&&assessmentCheck?.ok&&!["entities","places","eras","exclusions"].some(key=>assessment?.[key]?.some(item=>item.verdict==="VIOLATED"));
    if((!assessmentCheck?.ok||!assessmentCheck.satisfied)&&row?.reason!=="visual-context-mismatch"&&!gradedUnviolated){const violated=assessmentCheck?.ok&&["entities","places","eras","exclusions"].some(key=>assessment?.[key]?.some(item=>item.verdict==="VIOLATED"));if(row){row.status=violated?"REJECT":"UNKNOWN";row.reason=violated?"protected-context assessment reports a violated required term":"protected-context assessment is missing, unknown, or malformed";row.evidenceRef={kind:"protected-context-assessment",sha256:crypto.createHash("sha256").update(JSON.stringify(assessment||null)).digest("hex"),source:"authenticated-luna-response"};}if(stageId==="P06")initial.decision="REJECT";}
  }
  if(materialization?.status==="MATERIALIZED"){
    const bind=()=>(context.services?.materializeCandidate||services.materializeCandidate)({context,candidate:scoredCandidate,requirement,fairUseAdmission,purpose:requirement?.purpose||"editorial-check",expectedMediaKind:({music:"audio",sfx:"audio","open-video":"video",still:"image",map:"image",document:"image","open-photo":"image"})[candidate.mediaType]||candidate.mediaType,rightsReceipt:candidate.rights,runId:context.runId});
    const bound=await (gate?gate(candidate,bind):bind());/* asset rights are candidate+bytes scoped so one source can serve many requirements; the pair binding lives in PCheckedPairV1 */
    materialization.asset.rightsReceiptHash=bound.rightsReceiptHash;
    materialization.asset.recipe.parametersHash=bound.recipeHash;
    materialization.pcCandidate=bound;
  }
  let adjudication=null;
  const bindPair=(check,ctx)=>{check.checkedPair=buildPCheckedPair({candidate:scoredCandidate,requirement,check,checkContext:ctx,materialization,observation:visualAssessment?{geminiObservation:observation,visualAssessment}:observation,adjudicationReceipt:check.opusAdjudicationReceipt,routeVersion:relevance.routeVersion||null,rubricVersion:crypto.createHash("sha256").update(JSON.stringify(rubric||null)).digest("hex"),modelVersion:relevance.authoredBy?.model||null,excerptWindow:windowResult.window});if(visualAssessment)check.checkedPair.visualAssessment=visualAssessment;return check;};
  if(stageId==="P05"&&initial.checks.some(row=>row.type==="relevance"&&row.status==="UNKNOWN"))throw Object.assign(new Error("P05 relevance unresolved after the Gemini -> Haiku ladder"),{code:"TRANSPORT_FAILURE",retryClass:"ladder-unresolved"});
  const result=bindPair(initial,checkContext);if(protectedContext?.mode==="structured"&&assessment)result.checkedPair.protectedContextAssessment=assessment;return {check:result,visualAssessment,checkContext,materialization,checkedCandidate:scoredCandidate,adjudication,relevanceReceipt:relevance.relevanceReceipt?{...relevance.relevanceReceipt,candidateHash:`sha256:${relevance.relevanceReceipt.candidateHash}`,requirementHash:`sha256:${relevance.relevanceReceipt.requirementHash}`}:null};
}

export function providerContractDigest(root, providerId) { return contractHash(loadProviderContract(root,providerId)); }

/** Build the P-selected census from current allocation and materialized source evidence. */
export function adaptS18SelectedCensus({context,allocation,overlays,assets}={}){
  if(!context?.episode||!context?.runId||allocation?.episodeId!==context.episode||!Array.isArray(allocation.beats)||!Array.isArray(assets?.assets))throw Object.assign(new Error("P selected census requires current allocation and materialization evidence"),{code:"MISSING_FIELD"});
  const root=context.root,base=path.join(root,"build/runtime/pipeline",context.episode,"receipts");
  const receipt=id=>JSON.parse(fs.readFileSync(path.join(base,`${id}.json`),"utf8"));
  const p00=receipt("P00"),p02=receipt("P02");
  const rolePath=(stage,role)=>{const row=receipt(stage).outputs.find(item=>item.role===role);return row?.path;};
  const selected=new Map(assets.assets.map(row=>[row.candidateId,row]));
  const measured=asset=>asset?.geometry&&Number.isInteger(asset.geometry.width)&&asset.geometry.width>0&&Number.isInteger(asset.geometry.height)&&asset.geometry.height>0;
  const rows=[],rowCounts=beatRowCounts(allocation.beats);for(const beat of allocation.beats){if(isDesignedCandidateId(beat.candidateId))continue;const asset=selected.get(beat.candidateId);if(!asset||!measured(asset))throw Object.assign(new Error(`selected beat ${beat.beatId} lacks materialized media with measured frame geometry`),{code:"COVERAGE_BLOCK"});rows.push({allocationId:allocationUnitId(beat,rowCounts),candidateId:asset.candidateId,beatId:beat.beatId,status:"ready",selectedFileSha256:asset.sourceHash,rightsReceipt:asset.rightsReceiptHash,geometry:asset.geometry});}
  for(const overlay of overlays?.overlays||[]){const asset=selected.get(overlay.selectedCandidateId);if(!asset||!measured(asset))throw Object.assign(new Error(`selected overlay ${overlay.optionId} lacks materialized media with measured frame geometry`),{code:"COVERAGE_BLOCK"});rows.push({allocationId:overlay.optionId,candidateId:asset.candidateId,beatId:overlay.beatId,status:"ready",selectedFileSha256:asset.sourceHash,rightsReceipt:asset.rightsReceiptHash,geometry:asset.geometry});}
  const registry="build/config/treatment_registry.json",contracts="build/config/provider_contracts.json",docs="build/config/provider_docs_audit.json";
  const plan=rolePath("P03","opportunities"),preflight=rolePath("P04","provider-preflight");if(!plan||!preflight||!p00||!p02)throw Object.assign(new Error("P selected census has no frozen plan, alignment, or provider binding"),{code:"MISSING_FIELD"});
  const digest=relative=>crypto.createHash("sha256").update(fs.readFileSync(path.join(root,relative))).digest("hex");
  const alignment=JSON.parse(fs.readFileSync(path.join(root,p02.outputs.find(row=>row.role==="narration-alignment").path),"utf8"));
  const census={schemaVersion:3,episode:context.episode,durationSec:alignment.audio.durationMs/1000,plan,planSha256:digest(plan),registry,registrySha256:digest(registry),contracts,contractsSha256:digest(contracts),providerPreflight:preflight,providerPreflightSha256:digest(preflight),providerDocsAudit:fs.existsSync(path.join(root,docs))?docs:contracts,providerDocsAuditSha256:fs.existsSync(path.join(root,docs))?digest(docs):digest(contracts),allocations:rows,status:"ready",generatedAt:new Date().toISOString()};
  census.censusHash=crypto.createHash("sha256").update(JSON.stringify({...census,generatedAt:undefined})).digest("hex");
  return census;
}

export function adaptS16SelectedAssets({context,allocation,overlays,sourceManifest}={}){
  if(!context?.episode||allocation?.episodeId!==context.episode||!Array.isArray(sourceManifest?.assets))throw Object.assign(new Error("P08 selected asset adapter requires current allocation and source manifest"),{code:"MISSING_FIELD"});
  const ids=new Set([...allocation.beats.map(row=>row.candidateId).filter(id=>!isDesignedCandidateId(id)),...(overlays?.overlays||[]).map(row=>row.selectedCandidateId)]),assets=sourceManifest.assets.filter(row=>ids.has(row.candidateId));
  if(assets.length!==ids.size)throw Object.assign(new Error("P08 selected media cannot be materialized from the current candidate manifest"),{code:"COVERAGE_BLOCK"});
  for(const asset of assets){const file=path.resolve(context.root,asset.path),workspace=path.resolve(context.root,"videos",context.episode,"_work",context.runId);if(!file.startsWith(`${workspace}${path.sep}`)||!fs.existsSync(file)||!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink()||crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")!==asset.sourceHash)throw Object.assign(new Error(`P08 selected asset ${asset.assetId} is stale or outside transient episode storage`),{code:"STALE_CHECKPOINT"});}
  return {schemaVersion:"AssetMaterializationManifestV1",episodeId:context.episode,runId:context.runId,assets};
}
export function adaptS17ResidualEligibility({context,gap,policy={}}={}){
  const req=gap?.originalRequirement||gap;if(!req||req.evidenceRequired===true||req.actionRequired===true||req.namedEntityRequired===true)return {eligible:false,reason:"EVIDENCE_ACTION_OR_NAMED_REQUIREMENT"};
  if(policy.zeroCostGeneration!==true||!policy.registeredResidualRoute)return {eligible:false,reason:"NO_CURRENT_ZERO_COST_REGISTERED_RESIDUAL_ROUTE"};
  return {eligible:true,reason:"POLICY_QUALIFIED_ILLUSTRATIVE_RESIDUAL",route:policy.registeredResidualRoute,runId:context.runId};
}
export async function adaptS19S20AudioOptions({context,requirements,candidates,checks}={}){
  const discover=context?.services?.audioOptionDiscovery;
  if(typeof discover==="function")return discover({context,requirements,candidates,checks});
  const {discoverAudioOptions}=await import("../p09_audio_plan.mjs");
  return discoverAudioOptions({requirements,candidates,checks});
}
export async function materializePAudioOption({context,candidate,requirement}={}){
  if(!candidate||!["music","sfx"].includes(candidate.mediaType))throw Object.assign(new Error("P09 selected option is not a registered music or SFX candidate"),{code:"COVERAGE_BLOCK"});
  return materializePSource({context,candidate,requirement});
}
