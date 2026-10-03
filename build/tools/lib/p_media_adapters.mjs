import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {probeMediaTechnical} from "./media_probe.mjs";
import {searchProviderPage} from "./provider_clients.mjs";
import {runCandidateChecks, buildCandidateCheckContext} from "./candidate_checks.mjs";
import {loadProviderContract, contractHash} from "./provider_contracts.mjs";
import {buildQueryVariants} from "./query_builder.mjs";
import {validate as validateSchema} from "./schema_check.mjs";

const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const read = (root, relative) => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));

export function adaptS10OwnedInventory({context, requirements = []} = {}) {
  const source = context?.services?.ownedInventory;
  if (typeof source === "function") return source({context, requirements});
  const file = path.join(context.root, "production", "OWNED_MEDIA_ROOTS.json");
  let declarations = {roots: []};
  if (fs.existsSync(file)) declarations = read(context.root, "production/OWNED_MEDIA_ROOTS.json");
  if (!Array.isArray(declarations.roots)) throw Object.assign(new Error("declared owned roots are malformed"), {code:"SCHEMA_MISMATCH"});
  return {schemaVersion:"OwnedInventoryV1", roots: declarations.roots.map(row => ({path:row.path,sourceHash:row.sha256||null})), assets:[], metadataRecipes:[], requirementsHash:digest(requirements)};
}

export async function adaptS08ProviderPreflight({context, providerIds = []} = {}) {
  const preflight = context?.services?.providerPreflight;
  if (typeof preflight === "function") return preflight({context, providerIds});
  const registry = read(context.root, "build/config/provider_registry.json");
  const contracts = read(context.root, "build/config/provider_contracts.json");
  const rows = providerIds.map(providerId => {
    const contract = contracts.providers?.[providerId]?.contract;
    const provider = registry.providers?.find(row => row.id === providerId);
    return {providerId, enabled:provider?.enabled===true, routeState:contract?.routeState||"DISABLED", status:provider?.enabled===true&&contract?.routeState==="QUALIFIED"?"eligible":"policy-ineligible", reason:provider?.enabled!==true?"provider-disabled":contract?.routeState!=="QUALIFIED"?"provider-route-not-qualified":""};
  });
  return {schemaVersion:"ProviderPreflightV1", current:true, providers:rows, checkedAt:new Date().toISOString()};
}

export async function adaptS12ProviderFrontier({context, requirements, queries = []} = {}) {
  const run = context?.services?.providerFrontier;
  if (typeof run === "function") return run({context, requirements, queries});
  const registry = read(context.root, "build/config/provider_registry.json");
  const contractDoc = read(context.root, "build/config/provider_contracts.json");
  const providers = {};
  const queryRows = [];
  const allProviderIds = registry.providers.filter(row => row.id !== "fixture-local" && row.enabled).map(row=>row.id).sort();
  const eligible = [];
  for (const providerId of allProviderIds) {
    const contract = contractDoc.providers?.[providerId]?.contract;
    if (!contract || contract.routeState !== "QUALIFIED") continue;
    if (contract.incrementalCostUsd !== 0 && contract.billingClass !== "free") continue;
    eligible.push(providerId);
    for (const requirement of requirements) for (const variant of buildQueryVariants({requirement,providerId,contract,protectedContext:requirement.inventoryQuery.protectedContext})) {
      queryRows.push({...variant,requirementId:requirement.opportunityId,providerId});
    }
    providers[providerId] = (query, options) => searchProviderPage(providerId, query, options);
  }
  const providerIds = allProviderIds;
  const providerPreflight = await adaptS08ProviderPreflight({context,providerIds});
  const reuseIdentity = digest({requirements, contracts:contractDoc.providers, adapters:eligible.map(id=>[id,"provider-adapter-current"]), eligible});
  const {runDiscoveryFrontier} = await import("../p04_discovery.mjs");
  const frontier = await runDiscoveryFrontier({requirements,queries:queryRows,providers,checkpointStore:context.checkpointStore,root:context.root,runId:context.runId,reuseIdentity});
  return {frontier,providerPreflight,allProviderIds,eligibleProviderIds:eligible};
}

export function probePSourceTechnical({file,kind,contract={},qualification=null,sourceRefs=[]}={}) {
  if (["video","image","audio"].includes(kind)) return probeMediaTechnical({file,contract});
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
export async function materializePSource({context,candidate,requirement}={}) {
  const materializer=context?.services?.materializeCandidate;
  if(typeof materializer!=="function")return {status:"UNKNOWN",reason:"no qualified transient media materializer is available",asset:null,file:null,qualification:null};
  const resolved=await materializer({context,candidate,requirement});
  if(!resolved||typeof resolved!="object"||typeof resolved.file!=="string"||!resolved.file.trim())return {status:"UNKNOWN",reason:"materializer returned no local file",asset:null,file:null,qualification:null};
  const file=path.resolve(resolved.file),root=path.resolve(context.root),workspace=path.resolve(root,"videos",context.episode,"_work",context.runId);
  if(!file.startsWith(`${workspace}${path.sep}`)||!fs.existsSync(file)||!fs.statSync(file).isFile())return {status:"INVALID",reason:"materialized bytes are outside the current transient run workspace",asset:null,file:null,qualification:null};
  const bytes=fs.readFileSync(file),sourceHash=crypto.createHash("sha256").update(bytes).digest("hex");
  if(candidate.contentHash&&candidate.contentHash!==sourceHash)return {status:"INVALID",reason:"materialized bytes do not match the candidate content hash",asset:null,file,qualification:null};
  if(!candidate.rights||candidate.rights.status!=="KNOWN"||!candidate.rights.evidenceUri)return {status:"INVALID",reason:"candidate lacks a current rights evidence reference",asset:null,file,qualification:null};
  const relative=path.relative(root,file).replaceAll("\\","/"),mediaKind=["video","open-video"].includes(candidate.mediaType)?"video":["audio","music","sfx"].includes(candidate.mediaType)?"audio":["image","still","map","document","diagram","open-photo"].includes(candidate.mediaType)?"image":candidate.mediaType;
  if(!["video","image","audio","data","designed"].includes(mediaKind))return {status:"INVALID",reason:"candidate media type has no materialization contract",asset:null,file,qualification:null};
  const asset={assetId:`asset-v1-${crypto.createHash("sha256").update(`${candidate.candidateId}\0${sourceHash}`).digest("hex")}`,candidateId:candidate.candidateId,kind:mediaKind,path:relative,sourceHash,rightsReceiptHash:crypto.createHash("sha256").update(JSON.stringify({rights:candidate.rights,provenance:candidate.provenance})).digest("hex"),recipe:{providerId:candidate.providerId,sourceUrl:candidate.directUrl,providerItemId:candidate.providerItemId,contractHash:candidate.provenance.contractHash,parametersHash:crypto.createHash("sha256").update(JSON.stringify({requirementId:requirement.opportunityId})).digest("hex")},geometry:Number.isInteger(candidate.technical.width)&&Number.isInteger(candidate.technical.height)?{width:candidate.technical.width,height:candidate.technical.height}:null,probeHash:sourceHash,lifetime:"transient-candidate",inputHashes:{candidate:crypto.createHash("sha256").update(JSON.stringify(candidate)).digest("hex")}};
  return {status:"MATERIALIZED",file,sourceHash,asset,qualification:resolved.qualification||null,probe:probePSourceTechnical({file,kind:candidate.mediaType,contract:resolved.probeContract||{},qualification:resolved.qualification||null,sourceRefs:[candidate.rights.evidenceUri]})};
}

export async function adaptS13S15CandidateChecks({context,candidate,requirement,capabilitySnapshot,observation=null,mediaProbe=null}={}) {
  const custom=context?.services?.candidateChecks;
  if(typeof custom==="function")return custom({context,candidate,requirement,capabilitySnapshot,observation,mediaProbe});
  const rubric=requirement.relevanceRubric||context.profile.relevanceRubric;
  const checkContext=buildCandidateCheckContext({requirement,rubric,adjudicationReceipt:requirement.adjudicationReceipt||null});
  const materialization=mediaProbe?null:await materializePSource({context,candidate,requirement});
  const probe=mediaProbe||materialization?.probe||probePSourceTechnical({file:null,kind:candidate.mediaType,contract:{}});
  return {check:runCandidateChecks({candidate,requirement,checkContext,capabilitySnapshot,mediaProbe:probe,observation}),checkContext,materialization};
}

export function providerContractDigest(root, providerId) { return contractHash(loadProviderContract(root,providerId)); }
