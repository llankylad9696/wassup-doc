import crypto from "node:crypto";
import fs from "node:fs";
import {validateCandidateV2} from "./candidate_normalizer.mjs";
import {POOL_CATALOG_ADAPTER_SCHEMA} from "./pool_catalog_adapter.mjs";
import {loadSpatialPolicy, normalizeSpatialIntent, providerPreferenceForMode, rankSpatialCandidates, routeSpatialIntent, validateSpatialAssetProvenance} from "./spatial_visuals.mjs";
import {createMapsCatalogAdapter} from "../media_adapters/maps/catalog.mjs";
import {createDiagramsCatalogAdapter} from "../media_adapters/diagrams/catalog.mjs";
import {createThreeDCatalogAdapter} from "../media_adapters/three_d/catalog.mjs";

const sha = value => crypto.createHash("sha256").update(typeof value === "string" ? value : canonical(value), "utf8").digest("hex");
function canonical(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("spatial catalog values must be finite JSON numbers");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (!value || typeof value !== "object") throw new TypeError("spatial catalog values must be JSON serializable");
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
}
const text = value => typeof value === "string" ? value.normalize("NFKC").replace(/\s+/g, " ").trim() : "";
const HASH = /^[a-f0-9]{64}$/i;
const SPATIAL_TAG = /\s*\[spatial-routing kind=(maps|diagrams|three_d) modes=([A-Z0-9_,]*)\]\s*$/;
const ADAPTER_HASH = crypto.createHash("sha256").update(fs.readFileSync(new URL("./pool_catalog_adapter.mjs", import.meta.url))).digest("hex");

function intentText(requirement = {}) {
  return [
    requirement.purpose,
    requirement.trigger?.event,
    ...(requirement.trigger?.requiredFields || []),
    requirement.visualPlan?.visualRole,
    requirement.visualPlan?.idealShot,
    requirement.visualPlan?.subject,
    ...(requirement.visualPlan?.mustShow || []),
    ...(requirement.dataRefs || []).map(row => row.kind),
    ...(requirement.candidateTreatmentIds || []),
    ...(requirement.context?.places || []).map(row => row.label),
    ...(requirement.context?.entities || []).map(row => `${row.name} ${row.type}`),
    ...(requirement.context?.actions || []).map(row => row.label),
    ...(requirement.context?.claims || []).map(row => row.text),
  ].filter(Boolean).join(" ");
}

function spatialKind(requirement = {}, value = intentText(requirement)) {
  const normalized = normalizeSpatialIntent(value);
  const dataKinds = new Set((requirement.dataRefs || []).map(row => row.kind));
  const treatments = (requirement.candidateTreatmentIds || []).join(" ").toLowerCase();
  if (dataKinds.has("model3d") || /(?:^|[- ])(?:3d|three-dimensional|model3d|object-3d)(?:$|[- ])/u.test(normalized) || /object-3d/u.test(treatments)) return "three_d";
  if (requirement.visualPlan?.visualRole === "map" || /(?:^|[- ])(?:map|maps|route|region|regional|geograph|location|boundary|migration)(?:$|[- ])/u.test(normalized) || /map-route/u.test(treatments)) return "maps";
  if (/(?:^|[- ])(?:diagram|diagrams|chart|cutaway|cross-section)(?:$|[- ])/u.test(normalized)) return "diagrams";
  return null;
}

function routingFor(requirement, {policy, sources} = {}) {
  const value = intentText(requirement);
  const kind = spatialKind(requirement, value);
  const match = text(requirement?.purpose).match(SPATIAL_TAG);
  const taggedModes = match ? match[2].split(",").filter(Boolean) : [];
  let routeText = value;
  if (kind === "maps") routeText += " location regional-comparison";
  if (kind === "three_d") routeText += " structure";
  const modes = taggedModes.length ? taggedModes.map(mode => ({mode, score: 0, matchedIntents: []})) : routeSpatialIntent(routeText, {policy, sources});
  return {kind: match?.[1] || kind, modes, normalizedIntent: normalizeSpatialIntent(value)};
}

/** Persist the spatial route inside the schema-approved purpose text until the requirement schema gains a typed field. */
export function tagSpatialRequirement(requirement, context = {}) {
  if (!requirement || typeof requirement !== "object" || Array.isArray(requirement)) throw new TypeError("spatial tagging requires a requirement object");
  if (!spatialKind(requirement)) return requirement;
  let loaded = context.policy && context.sources ? context : null;
  if (!loaded) {
    try { loaded = loadSpatialPolicy(context.root); }
    catch (error) {
      // Older channel fixtures may not yet carry these engine registries. Preserve the typed
      // intent marker with no precomputed modes; P04 will resolve it against its current policy.
      if (error?.code !== "ENOENT") throw error;
    }
  }
  const route = loaded ? routingFor(requirement, loaded) : {kind: spatialKind(requirement), modes: []};
  if (!route.kind) return requirement;
  const purpose = text(requirement.purpose);
  if (SPATIAL_TAG.test(purpose)) return requirement;
  const modes = route.modes.map(row => row.mode).sort();
  const marker = `[spatial-routing kind=${route.kind} modes=${modes.join(",")}]`;
  return {...requirement, purpose: purpose ? `${purpose} ${marker}` : marker};
}

export function tagSpatialRequirements(requirements, context = {}) {
  if (!Array.isArray(requirements)) throw new TypeError("spatial requirements must be an array");
  let loaded = context.policy && context.sources ? context : null;
  return requirements.map(row => {
    if (!spatialKind(row)) return row;
    if (!loaded) {
      try { loaded = loadSpatialPolicy(context.root); }
      catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
    }
    return tagSpatialRequirement(row, loaded || context);
  });
}

const catalogAdapter = (type, options) => ({
  maps: createMapsCatalogAdapter(options),
  diagrams: createDiagramsCatalogAdapter(options),
  three_d: createThreeDCatalogAdapter(options),
})[type];

function catalogLoader(services, catalogType, providerId) {
  if (typeof services?.spatialCatalogLoader === "function") return services.spatialCatalogLoader;
  const rows = services?.spatialCatalogLoaders || services?.spatialCatalogs;
  const direct = rows?.[catalogType]?.[providerId] || rows?.[providerId];
  return typeof direct === "function" ? direct : null;
}

function queryFor(requirement) {
  const queries = requirement.visualPlan?.queries || {};
  return text(queries.location || queries.literal || queries.generic || requirement.purpose).replace(SPATIAL_TAG, "").slice(0, 512);
}

function providerSupportsCatalog(provider, catalogType) {
  const kinds = new Set(provider?.mediaKinds || []);
  if (catalogType === "maps") return [...kinds].some(kind => /map|boundary|geospatial|earth-observation|tile-layer|terrain/i.test(kind));
  if (catalogType === "three_d") return [...kinds].some(kind => /3d|model|specimen|terrain|texture/i.test(kind));
  return [...kinds].some(kind => /diagram|chart|scientific-visual|image/i.test(kind));
}

function makeCandidate({poolCandidate, rawRecord, requirement, providerId, catalogType, mode, queryVariantId, query, retrievedAt, contractHash}) {
  const sourceVersion = text(rawRecord.sourceVersion || rawRecord.version || rawRecord.revision || rawRecord.updatedAt);
  const contentSha256 = text(rawRecord.contentSha256 || rawRecord.contentHash || rawRecord.sha256).toLowerCase();
  const attribution = text(poolCandidate.attribution || rawRecord.attribution || rawRecord.creator || rawRecord.author);
  const licenseOrUsageBasis = text(poolCandidate.license || poolCandidate.rawRights || poolCandidate.rights?.scope || rawRecord.usageBasis);
  const rightsStatus = text(poolCandidate.rightsStatus || "unknown").toLowerCase();
  const mediaKind = catalogType === "three_d" ? "model3d" : catalogType === "maps" ? "map" : "diagram";
  const provenance = {
    providerId,
    sourceUrl: poolCandidate.recordUrl,
    sourceAssetId: text(poolCandidate.providerAssetId),
    sourceVersion,
    retrievedAt,
    contentSha256,
    rightsStatus,
    licenseOrUsageBasis,
    attribution,
    mediaKind,
  };
  validateSpatialAssetProvenance(provenance, {policy: mode.policy, sources: mode.sources});
  if (rightsStatus === "not-usable" || rightsStatus === "restricted") throw new Error("catalog item rights are marked not-usable");
  const scoreInput = {
    assetId: text(poolCandidate.providerAssetId),
    mode: mode.mode,
    scores: rawRecord.scores,
  };
  const ranked = rankSpatialCandidates([scoreInput], {policy: mode.policy, sources: mode.sources}).find(row => row.assetId === scoreInput.assetId);
  if (!ranked) throw new Error("catalog item is below the configured spatial selection thresholds");
  if (!HASH.test(contentSha256)) throw new Error("catalog item has no verified source content SHA-256");
  if (!sourceVersion) throw new Error("catalog item has no source version");
  const candidateId = `spatial-${sha({runId: mode.runId, requirementId: requirement.opportunityId || requirement.requirementId, providerId, sourceAssetId: provenance.sourceAssetId, contentSha256}).slice(0, 32)}`;
  const requestHash = sha({providerId, requirementId: requirement.opportunityId || requirement.requirementId, queryVariantId, query});
  const rawRecordHash = sha({sourceRecordSha256: poolCandidate.providerMetadata.sourceRecordSha256, sourceVersion, spatialProvenance: provenance});
  const threeD = catalogType === "three_d";
  const directUrl = threeD ? poolCandidate.providerMetadata.modelSourceUrl || null : (rawRecord.directUrl || rawRecord.assetUrl || null);
  const sourceUrl = poolCandidate.recordUrl;
  const previewUrl = poolCandidate.previewUrl;
  const rightsEvidence = poolCandidate.rights?.rightsUrl || poolCandidate.recordUrl;
  const knownRights = rightsStatus === "known" && Boolean(licenseOrUsageBasis && rightsEvidence);
  const candidate = {
    schemaVersion: "2.0.0",
    candidateId,
    providerId,
    providerItemId: provenance.sourceAssetId,
    mediaType: threeD ? "model3d" : "image",
    sourceUrl,
    directUrl,
    thumbnailUrl: previewUrl,
    rights: {status: knownRights ? "KNOWN" : "UNKNOWN", license: knownRights ? poolCandidate.license : null, statement: licenseOrUsageBasis || null, evidenceUri: rightsEvidence || null},
    technical: {mimeType: null, codec: null, bytes: null, width: null, height: null, durationMs: null, frameRate: null, colorSpace: null, audioChannels: null},
    relevance: {queryTerms: query.toLowerCase().split(/\s+/u).filter(Boolean).slice(0, 12), matchedTerms: [], coverage: null, score: Number((ranked.score * 100).toFixed(3)), warning: null},
    contentHash: contentSha256,
    requestHash,
    fieldStates: {
      mediaType: "VALUE", sourceUrl: "VALUE", directUrl: directUrl ? "VALUE" : "ABSENT", thumbnailUrl: previewUrl ? "VALUE" : "ABSENT",
      rights: knownRights ? "VALUE" : "UNKNOWN", mimeType: "UNKNOWN", codec: "UNKNOWN", bytes: "UNKNOWN", width: "UNKNOWN", height: "UNKNOWN",
      durationMs: "NOT_APPLICABLE", frameRate: "NOT_APPLICABLE", colorSpace: "UNKNOWN", audioChannels: "NOT_APPLICABLE", contentHash: "VALUE",
    },
    provenance: {contractHash, requestHash, rawRecordHash, queryVariantId, retrievedAt},
    transferRecipe: {
      providerId, providerItemId: provenance.sourceAssetId, recordUri: poolCandidate.recordUrl, adapterHash: ADAPTER_HASH, contractHash,
      sourceKind: mediaKind, renditionPolicy: "provider-default",
      providerMetadata: {assetId: provenance.sourceAssetId, rightsMetadata: {status: knownRights ? "KNOWN" : "UNKNOWN", license: knownRights ? poolCandidate.license : null, statement: licenseOrUsageBasis || null, evidenceUri: rightsEvidence || null}},
    },
  };
  const errors = validateCandidateV2(candidate);
  if (errors.length) throw new Error(`catalog item does not satisfy CandidateV2: ${errors.join("; ")}`);
  return {candidate, score: ranked.score, rawRecordHash};
}

function errorRow(code, message, {action = "QUARANTINE_UNIT", retryAfterMs = null, nextEligibleAt = null} = {}) {
  return {code, action, message: String(message).slice(0, 500), retryAfterMs, nextEligibleAt};
}

/** Add spatial catalog results as ordinary P04 query/candidate frontier rows; no loader means no catalog egress. */
export async function addSpatialCatalogCandidates({context, requirements, frontier} = {}) {
  if (!Array.isArray(requirements) || !frontier || !Array.isArray(frontier.queryLedger) || !Array.isArray(frontier.candidateLedger) || !Array.isArray(frontier.candidateRecords)) throw new TypeError("P04 spatial routing requires requirements and a complete provider frontier");
  if (!requirements.some(row => spatialKind(row))) return frontier;
  const {policy, sources} = loadSpatialPolicy(context?.root || process.cwd());
  const next = {...frontier, queryLedger: [...frontier.queryLedger], candidateLedger: [...frontier.candidateLedger], candidateRecords: [...frontier.candidateRecords]};
  const registered = new Map(sources.providers.map(row => [row.id, row]));
  for (const requirement of requirements) {
    const route = routingFor(requirement, {policy, sources});
    if (!route.kind || !route.modes.length) continue;
    const catalogType = route.kind;
    const providerIds = [...new Set(route.modes.flatMap(row => providerPreferenceForMode(row.mode, {policy, sources})))].filter(providerId => providerSupportsCatalog(registered.get(providerId), catalogType)).sort();
    for (const providerId of providerIds) {
      const loader = catalogLoader(context?.services, catalogType, providerId);
      if (!loader) continue;
      const requirementId = requirement.opportunityId || requirement.requirementId;
      const query = queryFor(requirement);
      const modeRow = route.modes.find(row => providerPreferenceForMode(row.mode, {policy, sources}).includes(providerId));
      const queryVariantId = `spatial-${sha({runId: frontier.runId, requirementId, providerId, catalogType, query}).slice(0, 32)}`;
      const pageKey = `page-v1-${sha({runId: frontier.runId, requirementId, providerId, catalogType, query})}`;
      const contractHash = sha({schema: POOL_CATALOG_ADAPTER_SCHEMA, catalogType, providerId});
      const plannedAt = new Date().toISOString();
      let rawRecords = [];
      const adapter = catalogAdapter(catalogType, {
        providerId,
        loadRecords: async job => {
          const response = await loader({context, requirement, catalogType, providerId, mode: modeRow.mode, query, ...job});
          rawRecords = Array.isArray(response?.records) ? response.records : [];
          return response;
        },
      });
      const outcome = await adapter.searchOutcome({providerId, mediaType: "image", query, requirementId, mode: modeRow.mode});
      const normalized = outcome.status === "complete" ? outcome.response.candidates : [];
      const responseHash = sha({status: outcome.status, catalogType, providerId, candidates: normalized, code: outcome.code || null, eligibleAt: outcome.eligibleAt || null});
      const errors = [];
      const accepted = [];
      for (const poolCandidate of normalized) {
        const rawRecord = rawRecords.find(row => text(row.providerAssetId || row.assetId || row.id) === poolCandidate.providerAssetId);
        try {
          if (!rawRecord) throw new Error("catalog adapter lost the source record required for item-level provenance");
          const retrievedAt = text(rawRecord.retrievedAt || outcome.retrievedAt) || plannedAt;
          const {candidate, score} = makeCandidate({poolCandidate, rawRecord, requirement, providerId, catalogType, mode: {mode: modeRow.mode, policy, sources, runId: frontier.runId}, queryVariantId, query, retrievedAt, contractHash});
          accepted.push({candidate, score});
        } catch (error) {
          const candidateId = `spatial-${sha({runId: frontier.runId, requirementId, providerId, sourceAssetId: poolCandidate.providerAssetId}).slice(0, 32)}`;
          errors.push(errorRow("SCHEMA_MISMATCH", `catalog candidate ${candidateId} rejected: ${error.message}`));
        }
      }
      const status = outcome.status === "complete" ? "completed" : outcome.status === "deferred" ? "deferred" : "terminal";
      if (outcome.status !== "complete") errors.push(errorRow(
        outcome.status === "deferred" ? outcome.deferClass === "quota" ? "RATE_LIMIT" : "TRANSPORT_FAILURE" : "CAPABILITY_UNAVAILABLE",
        `spatial ${catalogType} catalog ${providerId} is ${outcome.status}${outcome.code ? ` (${outcome.code})` : ""}`,
        outcome.status === "deferred" ? {action: "BACKOFF", retryAfterMs: Number.isInteger(outcome.retryAfterMs) ? outcome.retryAfterMs : null, nextEligibleAt: outcome.eligibleAt || null} : {},
      ));
      const candidateIds = accepted.map(row => row.candidate.candidateId).sort();
      const row = {
        runId: frontier.runId, requirementId, providerId, query, queryKind: `spatial-${catalogType}`, mediaType: "image", queryVariantId, pageKey, cursor: null,
        rawResponseHash: responseHash, status, attempt: 1, nextCursor: null, candidateIds, errors,
        plannedAt, dispatchedAt: plannedAt, ...(status === "completed" ? {completedAt: new Date().toISOString()} : {}),
      };
      next.queryLedger.push(row);
      if (candidateIds.length) {
        next.candidateLedger.push({runId: frontier.runId, requirementId, providerId, queryVariantId, pageKey, cursor: null, rawResponseHash: responseHash, status: "completed", attempt: 1, nextCursor: null, candidateIds, errors});
        for (const {candidate} of accepted) next.candidateRecords.push(candidate);
      }
    }
  }
  return next;
}

export {normalizeSpatialIntent, routeSpatialIntent, rankSpatialCandidates, validateSpatialAssetProvenance};
