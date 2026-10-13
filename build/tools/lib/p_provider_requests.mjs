import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {formatProviderNativeQuery, providerFitsContentClass, STOCK_PROVIDERS} from "./sourcing_query_planner.mjs";
import {providerProfileSupportsMediaType} from "./sourcing_query_planner.mjs";
import {providerAdapterFingerprint, providerCorpusFingerprint} from "./provider_clients.mjs";
import {normalizeCandidateV2} from "./candidate_normalizer.mjs";
import {sourceQueryDescriptor} from "./source_query_contract.mjs";
import {contractHash as hashContract, validateQueryVariant} from "./provider_contracts.mjs";
import {planQueryValues} from "./query_builders/shared.mjs";
import {providerQueryProfile} from "./provider_query_profiles.mjs";

const HASH = /^[a-f0-9]{64}$/i;
const stable = value => Array.isArray(value) ? `[${value.map(stable).join(",")}]`
  : value && typeof value === "object" ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`
    : JSON.stringify(value);
const sha256 = value => crypto.createHash("sha256").update(typeof value === "string" ? value : stable(value)).digest("hex");
const safeText = value => typeof value === "string" && value.trim() ? value.trim() : null;

/** Content identity for an actual provider request; requirement aliases are deliberately absent. */
export function pProviderRequestKey(resolved = {}) {
  const identity = {
    providerId: resolved.providerId,
    adapterHash: resolved.adapterHash,
    normalizerHash: resolved.normalizerHash,
    contractHash: resolved.contractHash,
    corpusHash: resolved.corpusHash ?? null,
    nativeQuery: resolved.nativeQuery,
    filters: resolved.filters || {},
    mediaType: resolved.mediaType,
    limit: resolved.limit,
    cursor: resolved.cursor ?? null,
  };
  if (!safeText(identity.providerId) || !HASH.test(identity.adapterHash || "") || !HASH.test(identity.normalizerHash || "") || !HASH.test(identity.contractHash || "") || !identity.nativeQuery || typeof identity.nativeQuery !== "object" || !Number.isSafeInteger(identity.limit) || identity.limit < 1 || identity.limit > 200) {
    throw new TypeError("resolved provider request is incomplete or unbounded");
  }
  return `request-v1-${sha256(identity)}`;
}

/** Build a credential-free, serializable dispatch descriptor from the frozen P04 inputs. */
export function resolvePProviderRequest({root = process.cwd(), requirement, variant, contract, profile, cursor = variant?.cursor ?? null, env = process.env, requestJson, clock} = {}) {
  void env; void requestJson; void clock;
  if (!requirement || typeof requirement !== "object" || !variant || typeof variant !== "object") throw new TypeError("requirement and QueryVariantV1 are required");
  const validation = validateQueryVariant(variant);
  if (!validation.ok) throw Object.assign(new TypeError(`invalid QueryVariantV1: ${validation.errors.join("; ")}`), {code: "SCHEMA_MISMATCH"});
  if (contract?.providerId !== variant.providerId || contract.routeState !== "QUALIFIED") throw Object.assign(new Error("provider contract is not qualified for this request"), {code: "CAPABILITY_UNAVAILABLE"});
  const requirementId = requirement.requirementId ?? requirement.opportunityId ?? requirement.id;
  if (!requirementId || variant.requirementId !== requirementId) throw Object.assign(new Error("query variant is not bound to its requirement"), {code: "STALE_CHECKPOINT"});
  const mediaType = variant.filters?.find?.(row => row.name === "mediaType")?.value || requirement.mediaType || requirement.requestedMediaType || contract.query.acceptedMediaKinds?.[0];
  if (!mediaType || !contract.query.acceptedMediaKinds.includes(mediaType)) throw Object.assign(new Error("requested media kind is unsupported by provider contract"), {code: "CAPABILITY_UNAVAILABLE"});
  const plainFilters = Object.fromEntries((variant.filters || []).map(row => [row.name, row.value]));
  const filters = Object.fromEntries(Object.entries(plainFilters).filter(([name]) => name !== "mediaType"));
  const domain = requirement.domain || requirement.context?.domain || requirement.trigger?.domain || null;
  const querySeed = domain && variant.queryKind === "domain" ? domain : variant.query;
  // A shot-plan query (W496) is already the exact phrase to search: no stock-noise stripping or word compaction.
  // A W535 provider-profile variant is likewise the exact phrase that provider's probes chose.
  const planQuery = planQueryValues(requirement).includes(variant.query) || Boolean(providerQueryProfile(variant.providerId));
  const nativeQuery = formatProviderNativeQuery(variant.providerId, querySeed, {...requirement, mediaType, ...plainFilters, ...(planQuery ? {exactQuery: true} : {})});
  // A structured variant is already compacted to the provider limit with its anchors; protected admission requires the
  // exact variant query on the wire, so provider-native rewording must not truncate it (W495).
  if (nativeQuery && typeof nativeQuery === "object" && (variant.protectedContext?.mode === "structured" || planQuery)) nativeQuery.query = variant.query;
  if (!nativeQuery || typeof nativeQuery !== "object" || !safeText(nativeQuery.query)) throw Object.assign(new Error("provider-native query is empty"), {code: "MISSING_FIELD"});
  nativeQuery.protectedContext = structuredClone(variant.protectedContext);
  nativeQuery.negativeContext = [...variant.negativeContext];
  nativeQuery.positiveContext = {
    entities: [...new Set([...(requirement.entities || []), ...(requirement.queryContext?.entities || []), ...(requirement.queryContext?.subject ? [requirement.queryContext.subject] : [])])],
    places: [...new Set([...(requirement.places || []), ...(requirement.queryContext?.places || [])])],
    eras: [...new Set([...(requirement.eras || []), ...(requirement.queryContext?.eras || []), ...(requirement.queryContext?.era ? [requirement.queryContext.era] : [])])],
    actions: [...new Set([...(requirement.actions || []), ...(requirement.queryContext?.actions || [])])],
    exclusions: [...new Set([...(requirement.exclusions || []), ...(requirement.queryContext?.exclusions || []), ...variant.negativeContext])],
  };
  const limit = Math.max(1, Math.min(Number(contract.pagination.maxPageSize || contract.pagination.pageSize), Number(profile?.globalLimits?.perRequestResults || profile?.globalLimits?.maxResults || contract.pagination.pageSize)));
  const source = variant.providerId === "fixture-local" ? null : sourceQueryDescriptor({providerId: variant.providerId, queryKind: variant.queryKind, query: variant.query});
  const operation = source?.operation || "fixture-manifest";
  const endpoint = source?.endpoint || contract.request.endpoint;
  const identity = {
    providerId: variant.providerId,
    adapterHash: providerAdapterFingerprint(variant.providerId),
    normalizerHash: sha256(normalizeCandidateV2.toString()),
    contractHash: hashContract(contract),
    corpusHash: providerCorpusFingerprint(variant.providerId),
    nativeQuery,
    filters,
    mediaType,
    limit,
    cursor,
  };
  return Object.freeze({
    requirementId, variantId: variant.variantId, canonicalKey: variant.canonicalKey,
    providerId: variant.providerId, adapterHash: identity.adapterHash, normalizerHash: identity.normalizerHash,
    contractHash: identity.contractHash, corpusHash: identity.corpusHash,
    query: variant.query, nativeQuery, queryKind: variant.queryKind, mediaType, limit, cursor,
    filters: Object.freeze(filters), protectedContext: structuredClone(variant.protectedContext),
    negativeContext: [...variant.negativeContext], operation, endpoint,
    requestDeadlineMs: Math.max(1, Math.min(120000, Number(profile?.globalLimits?.requestDeadlineMs || profile?.requestDeadlineMs || 30000))),
    requestKey: pProviderRequestKey(identity),
    options: Object.freeze({queryKind: variant.queryKind, operation, endpoint, mediaType, limit, cursor, nativeQuery, filters, contractFilters: filters, protectedContext: structuredClone(variant.protectedContext), negativeContext: [...variant.negativeContext], requestDeadlineMs: Math.max(1, Math.min(120000, Number(profile?.globalLimits?.requestDeadlineMs || profile?.requestDeadlineMs || 30000)))}),
  });
}

export const ESSENTIAL_REQUIREDNESS=Object.freeze(["essential","required"]);
export function isEssentialRequirement(requirement){return ESSENTIAL_REQUIREDNESS.includes(requirement?.requiredness);}
export function classifyDeferredDiscovery({requirements=[],queryLedger=[],candidateLedger=[]}={}){
  if(!Array.isArray(requirements)||!Array.isArray(queryLedger)||!Array.isArray(candidateLedger))throw new TypeError("requirements, queryLedger and candidateLedger must be arrays");
  const byId=new Map(requirements.map(r=>[r.requirementId??r.opportunityId??r.id,r]));
  const alternatives=new Map();
  for(const row of candidateLedger)if(row?.status==="completed"&&Array.isArray(row.candidateIds)&&row.candidateIds.length){if(!alternatives.has(row.requirementId))alternatives.set(row.requirementId,new Set());alternatives.get(row.requirementId).add(row.providerId);}
  const running=[],degradable=[],blocking=[];
  for(const row of queryLedger){const requirement=byId.get(row.requirementId),essential=isEssentialRequirement(requirement),cause=row.errors?.at(-1)||{},entry={row,requirementId:row.requirementId,providerId:row.providerId,code:cause.code||"TRANSPORT_FAILURE",nextEligibleAt:cause.nextEligibleAt||null,essential};
    if(row.status==="running")running.push({...entry,reason:"running"});
    else if(row.status==="deferred"){
      if(!requirement)blocking.push({...entry,reason:"unknown-requirement"});
      else if(!essential)degradable.push({...entry,reason:"non-essential-requirement"});
      else if([...(alternatives.get(row.requirementId)||[])].some(providerId=>providerId!==row.providerId))degradable.push({...entry,reason:"capable-alternative-completed"});
      else blocking.push({...entry,reason:"essential-without-alternative"});
    }
  }
  return {running,degradable,blocking};
}

/** Explicitly route only providers compatible with this requirement and current qualification set. */
// P03 opportunity rows keep their meaning in context.{entities,places,eras,actions,claims}; the provider-fit planner reads
// visualIntent/narrativeContext/queryContext/entityName. Without this projection every P03 row classified as
// "modern-generic" and archives were never selected (first live P04, 2026-10-11).
export function p03PlannerFields(requirement = {}) {
  const context = requirement?.context;
  if (!context || typeof context !== "object" || Array.isArray(context) || !Array.isArray(context.entities)) return {};
  const labels = (rows, key) => (rows || []).map(row => row?.[key]).filter(value => typeof value === "string" && value.trim());
  const entities = labels(context.entities, "name"), places = labels(context.places, "label"), eras = labels(context.eras, "label"), actions = labels(context.actions, "label");
  return {
    visualIntent: [requirement.purpose, ...actions].filter(Boolean).join(" "),
    narrativeContext: labels(context.claims, "text").join(" "),
    entityName: entities[0] || null,
    queryContext: {subject: entities[0] || places[0] || null, entities, places, eras, era: eras[0] || null, activity: actions[0] || null},
  };
}

// fillProviders (P08 gap resolution): stock libraries join every requirement as generic fill, whatever its content class;
// P04 primary sourcing keeps class routing so P05 does not review stock clips for beats the archives serve.
export function selectPProviderRoutes({root = process.cwd(), requirement, qualifiedProviderIds = [], fillProviders = false} = {}) {
  if (!requirement || typeof requirement !== "object" || !Array.isArray(qualifiedProviderIds)) throw new TypeError("requirement and qualifiedProviderIds are required");
  const registry = JSON.parse(fs.readFileSync(path.join(root, "build", "config", "provider_registry.json"), "utf8"));
  const requirementMedia = requirement.mediaType || requirement.requestedMediaType || requirement.context?.mediaType;
  const source = {...p03PlannerFields(requirement), ...requirement, mediaType: requirementMedia, contentClass: requirement.contentClass || requirement.visualRole || requirement.context?.contentClass};
  const eligible = new Set(qualifiedProviderIds);
  const routes = registry.providers.filter(row => eligible.has(row.id)).map(row => {
    const mediaOk = !requirementMedia || (row.capabilities || []).some(type => type === requirementMedia || providerProfileSupportsMediaType(row.id, requirementMedia));
    const contentOk = providerFitsContentClass(row.id, source) || (fillProviders && STOCK_PROVIDERS.has(row.id));
    return {providerId: row.id, selected: row.enabled === true && mediaOk && contentOk, reason: row.enabled !== true ? "provider-disabled" : !mediaOk ? "media-kind-incompatible" : !contentOk ? "content-class-incompatible" : "qualified-compatible"};
  }).sort((a, b) => a.providerId.localeCompare(b.providerId));
  const selected = routes.filter(row => row.selected);
  const skipped = routes.filter(row => !row.selected);
  const essential = isEssentialRequirement(requirement);
  return {selected, skipped, coverageBlocker: essential && selected.length === 0 ? {status: "blocked", requirementId: requirement.requirementId ?? requirement.opportunityId ?? requirement.id, reason: "no-compatible-qualified-provider"} : null};
}
