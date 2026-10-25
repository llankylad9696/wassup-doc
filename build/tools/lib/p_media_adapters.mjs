import fs from "node:fs";
import {planQueryValues} from "./query_builders/shared.mjs";
import {planShortShapeSources} from "./query_builders/shared.mjs";
import path from "node:path";
import crypto from "node:crypto";
import {pathToFileURL} from "node:url";
import {searchProviderPage, providerAdapterFingerprint} from "./provider_clients.mjs";
import {loadProviderContract, contractHash, sha256, validateProviderContract} from "./provider_contracts.mjs";
import {buildQueryVariants, validateQueryVariant} from "./query_builder.mjs";
import {readAdoptedProviderQualification} from "./provider_qualification_release.mjs";
import {p03PlannerFields, resolvePProviderRequest, selectPProviderRoutes} from "./p_provider_requests.mjs";
import {allocationUnitId, beatRowCounts} from "./shot_units.mjs";
import {isDesignedCandidateId} from "./designed_candidate.mjs";
import {reuseValueHash} from "./reuse_identity.mjs";
import {loadChannelTargetLock} from "./p00_context.mjs";
import {materializePSource} from "./p05_pair_checks.mjs";
import {automatedDownloadBlockedProviders} from "./fair_use_policy.mjs";
export {probePSourceTechnical,probePSourceTechnicalAsync,materializePSource,adaptS13S15CandidateChecks} from "./p05_pair_checks.mjs";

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
  const usable=new Set(adopted.eligibleProviderIds||[]),blocked=new Set(automatedDownloadBlockedProviders(context.root));
  const eligibleProviderIds=[],policyBlocked={};
  for(const providerId of allProviderIds){
    // User 2026-10-23: no automated YouTube audiovisual download (credited_excerpt_policy.json discovery).
    if(blocked.has(providerId)){policyBlocked[providerId]=["automated-audiovisual-download-prohibited"];continue;}
    const contract=contractDoc.providers?.[providerId]?.contract;
    if(!contract||contract.routeState!=="QUALIFIED"||contract.costPolicy?.billingClass!=="free"||contract.costPolicy?.incrementalCostUsd!==0||contract.costPolicy?.currency!=="USD"||!contract.costPolicy?.evidenceRef)continue;
    if(!validateProviderContract(contract).ok)continue;
    const row=releasedRows.get(providerId);
    if(row?.status!=="qualified"||row.contractHash!==contractHash(contract)||!usable.has(providerId))continue;
    eligibleProviderIds.push(providerId);
  }
  return {allProviderIds,eligibleProviderIds,qualificationBinding:adopted.binding,protectedContextByProvider:adopted.protectedContextByProvider||{},ineligibleProviderReasons:{...(adopted.ineligibleProviderReasons||{}),...policyBlocked},issuedAt:adopted.issuedAt||null};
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
  // One route selection per beat (it re-read provider_registry.json once per beat per provider).
  const routeCache=new Map(),routesFor=requirement=>{if(!routeCache.has(requirement))routeCache.set(requirement,selectPProviderRoutes({root:context.root,requirement,qualifiedProviderIds:qualifiedIds,fillProviders}));return routeCache.get(requirement);};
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
      const routing=routesFor(requirement),selected=routing.selected;
      // W741: a provider the route selector leaves out of this beat is recorded with the selector's reason, never dropped silently.
      if(!selected.some(row=>row.providerId===providerId)&&!model3dView){const skip=routing.skipped.find(row=>row.providerId===providerId);skippedVariants.push({providerId,requirementId:requirement.opportunityId,code:"ROUTE_NOT_SELECTED",reason:skip?.reason||"not-selected",query:null});continue;}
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
  return {queryLedger:result.queryLedger,candidateLedger:result.candidateLedger,candidateRecords:result.candidateRecords,recordEvidence:result.recordEvidence||[]};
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
