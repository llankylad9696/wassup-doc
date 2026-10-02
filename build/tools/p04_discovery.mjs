import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {validate as validateJsonSchema} from "./lib/schema_check.mjs";
import {QUERY_LEDGER_V2_SCHEMA, CANDIDATE_LEDGER_V2_SCHEMA, runDiscoveryFrontier as runFrontier} from "./lib/provider_frontier.mjs";
import {hashTreatmentRegistrySnapshot} from "./lib/channel_profile_builder.mjs";
import {illustrativeResidualEligibility} from "./lib/terminal_review_recovery.mjs";

const SCHEMA_DIR = fileURLToPath(new URL("../schemas/", import.meta.url));
const MOTION_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, "MotionOptionLedgerV1.schema.json"), "utf8"));
const DATA_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, "DataSourceLedgerV1.schema.json"), "utf8"));
const HASH = /^[a-f0-9]{64}$/;
const TERMINAL_QUERY_STATES = new Set(["completed", "terminal", "deferred"]);
const DATA_TREATMENT_BY_KIND = Object.freeze({
  coordinates: ["map-locator", "map-route", "map-choropleth", "globe-corridor"],
  entity: ["diagram", "comparison"],
  "numeric-series": ["chart", "stat-callout", "timeline"],
  "paired-states": ["comparison", "diagram"],
  "media-candidate": [],
  model3d: ["object-3d"],
  "source-claim": ["source-document", "still-motion"],
  "chapter-boundary": ["chapter-title", "designed-scene"],
});
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const text = value => typeof value === "string" && value.trim().length > 0;
const fail = (code, message) => Object.assign(new Error(message), {code});

/** Execute the resumable provider/query/page discovery frontier. */
export function runDiscoveryFrontier({requirements, queries, providers, checkpointStore, root, runId, reuseIdentity, now} = {}) {
  return runFrontier({requirements, queries, providers, checkpointStore, root, runId, reuseIdentity, now});
}

function digest(value) {
  return crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

function assertSchema(value, schema, label) {
  const errors = validateJsonSchema(value, schema);
  if (errors.length) throw fail("SCHEMA_MISMATCH", `${label} failed schema validation: ${errors.join("; ")}`);
}

function validateCapabilityShape(snapshot) {
  const keys = ["schemaVersion", "registryHash", "engineCommit", "profileId", "treatments"];
  if (!isObject(snapshot) || Object.keys(snapshot).length !== keys.length || keys.some(key => !Object.hasOwn(snapshot, key)) ||
      snapshot.schemaVersion !== "CapabilitySnapshotV1" || !HASH.test(snapshot.registryHash || "") ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(snapshot.engineCommit || "") || !text(snapshot.profileId) || !Array.isArray(snapshot.treatments)) {
    throw fail("SCHEMA_MISMATCH", "CapabilitySnapshotV1 has an invalid shape");
  }
  const seen = new Set();
  let previousId = "";
  for (const row of snapshot.treatments) {
    const rowKeys = ["id", "status", "qualificationRefs", "requiredDataKinds", "rendererDependencies", "fallbackTreatmentIds"];
    if (!isObject(row) || Object.keys(row).length !== rowKeys.length || rowKeys.some(key => !Object.hasOwn(row, key)) ||
        !text(row.id) || seen.has(row.id) || previousId && previousId.localeCompare(row.id) >= 0 ||
        !["enabled", "qualified", "blocked", "deprecated"].includes(row.status) || !Array.isArray(row.qualificationRefs) ||
        row.qualificationRefs.some(ref => !HASH.test(ref)) || new Set(row.qualificationRefs).size !== row.qualificationRefs.length ||
        !(row.requiredDataKinds === null || Array.isArray(row.requiredDataKinds) && row.requiredDataKinds.every(text) && new Set(row.requiredDataKinds).size === row.requiredDataKinds.length) ||
        !(row.rendererDependencies === null || Array.isArray(row.rendererDependencies) && row.rendererDependencies.every(dep =>
          isObject(dep) && Object.keys(dep).length === 2 && text(dep.rendererId) && HASH.test(dep.manifestHash || ""))) ||
        !Array.isArray(row.fallbackTreatmentIds) || row.fallbackTreatmentIds.some(id => !text(id)) || new Set(row.fallbackTreatmentIds).size !== row.fallbackTreatmentIds.length ||
        row.status === "qualified" && (!row.qualificationRefs.length || row.requiredDataKinds === null || row.rendererDependencies === null)) {
      throw fail("SCHEMA_MISMATCH", "CapabilitySnapshotV1 contains a malformed treatment row");
    }
    seen.add(row.id);
    previousId = row.id;
  }
  for (const row of snapshot.treatments) {
    if (row.fallbackTreatmentIds.some(id => !seen.has(id) || id === row.id)) throw fail("SCHEMA_MISMATCH", `CapabilitySnapshotV1 has an invalid fallback for ${row.id}`);
  }
}

function requirementId(requirement) {
  const id = requirement?.requirementId ?? requirement?.opportunityId ?? requirement?.id;
  if (!text(id)) throw fail("MISSING_FIELD", "requirement must have requirementId or opportunityId");
  return id;
}

function contextTreatments(requirement) {
  return [...new Set([...(requirement.candidateTreatmentIds || []), ...(requirement.fallbackTreatmentIds || [])])];
}

function validateInputs({requirements, providerFrontier, channelProfile, capabilitySnapshot}) {
  if (!Array.isArray(requirements) || !requirements.length) throw fail("MISSING_FIELD", "requirements must be a nonempty array");
  if (!isObject(providerFrontier) || !text(providerFrontier.runId) || !Array.isArray(providerFrontier.queryLedger) || !Array.isArray(providerFrontier.candidateLedger)) {
    throw fail("MISSING_FIELD", "providerFrontier must contain runId, queryLedger and candidateLedger");
  }
  if (!isObject(channelProfile) || !text(channelProfile.profileId)) throw fail("MISSING_FIELD", "an approved channelProfile is required");
  if (channelProfile.status !== "APPROVED") throw fail("CAPABILITY_UNAVAILABLE", "P04 requires an approved channel profile");
  validateCapabilityShape(capabilitySnapshot);
  if (capabilitySnapshot.profileId !== channelProfile.profileId || channelProfile.registrySnapshotHash !== hashTreatmentRegistrySnapshot(capabilitySnapshot)) {
    throw fail("STALE_CHECKPOINT", "capability snapshot does not match the approved channel profile");
  }
  const reqById = new Map();
  for (const requirement of requirements) {
    if (!isObject(requirement)) throw fail("SCHEMA_MISMATCH", "requirements must contain objects");
    const id = requirementId(requirement);
    if (reqById.has(id)) throw fail("SCHEMA_MISMATCH", `duplicate requirement identity ${id}`);
    reqById.set(id, requirement);
  }
  const queries = new Map();
  for (const row of providerFrontier.queryLedger) {
    assertSchema(row, QUERY_LEDGER_V2_SCHEMA, "QueryLedgerV2");
    if (row.runId !== providerFrontier.runId || !reqById.has(row.requirementId)) throw fail("STALE_CHECKPOINT", "query ledger contains a foreign run or requirement");
    const key = `${row.requirementId}\0${row.providerId}\0${row.queryVariantId}\0${row.pageKey}`;
    if (queries.has(key)) throw fail("SCHEMA_MISMATCH", `duplicate query/page identity ${row.pageKey}`);
    queries.set(key, row);
  }
  const candidates = [];
  const candidateKeys = new Set();
  for (const row of providerFrontier.candidateLedger) {
    assertSchema(row, CANDIDATE_LEDGER_V2_SCHEMA, "CandidateLedgerV2");
    if (row.runId !== providerFrontier.runId || !reqById.has(row.requirementId)) throw fail("STALE_CHECKPOINT", "candidate ledger contains a foreign run or requirement");
    const key = `${row.requirementId}\0${row.providerId}\0${row.queryVariantId}\0${row.pageKey}`;
    const query = queries.get(key);
    if (!query || query.cursor !== row.cursor || query.status !== row.status) throw fail("STALE_CHECKPOINT", "candidate page does not match its query frontier entry");
    for (const candidateId of row.candidateIds) {
      const identity = `${row.requirementId}\0${row.providerId}\0${candidateId}`;
      if (candidateKeys.has(identity)) throw fail("SCHEMA_MISMATCH", `duplicate candidate identity ${candidateId}`);
      candidateKeys.add(identity);
      candidates.push({row, candidateId, query});
    }
  }
  return {reqById, queries, candidates};
}

function treatmentsFor(requirement, capabilitySnapshot, kind) {
  const available = new Set(capabilitySnapshot.treatments.filter(row => row.status === "qualified").map(row => row.id));
  const allowedByKind = DATA_TREATMENT_BY_KIND[kind] || [];
  return contextTreatments(requirement).filter(id => {
    if (!available.has(id)) throw fail("CAPABILITY_UNAVAILABLE", `treatment ${id} is not qualified in the current capability snapshot`);
    return !allowedByKind.length || allowedByKind.includes(id);
  });
}

function generationDecision(requirement) {
  const decision = illustrativeResidualEligibility({
    visualRole: requirement.visualRole || "unknown",
    evidenceBearing: (requirement.dataRefs || []).some(ref => ref.kind === "source-claim") || (requirement.sourceSpan?.claimIds || []).length > 0,
    actionRequirement: {mode: (requirement.trigger?.requiredFields || []).includes("action") || (requirement.context?.actions || []).length ? "required" : "none"},
  });
  const allowed = decision.eligible && requirement.requiredness === "optional";
  const hasEvidence = (requirement.dataRefs || []).some(ref => ref.kind === "source-claim") || (requirement.sourceSpan?.claimIds || []).length > 0;
  const hasAction = (requirement.trigger?.requiredFields || []).includes("action") || (requirement.context?.actions || []).length > 0;
  return {
    eligible: allowed,
    reason: allowed ? "POLICY_ELIGIBLE_ILLUSTRATIVE_RESIDUAL" : hasEvidence ? "EVIDENCE_REQUIRED" : hasAction ? "ACTION_REQUIRED" : "POLICY_NOT_ELIGIBLE",
  };
}

function sourceKind(requirement, candidateId, providerId) {
  if (providerId === "hyperframes") return "hyperframes";
  if (/audio|music|sfx|freesound/i.test(providerId)) return "audio";
  const kinds = (requirement.dataRefs || []).map(row => row.kind);
  if (kinds.includes("model3d")) return "model3d";
  if (kinds.includes("coordinates")) return "map";
  if (kinds.includes("numeric-series") || kinds.includes("paired-states")) return "data";
  return candidateId.toLowerCase().includes("archive") ? "archival" : "contemporary";
}

function frontierEvidence(query) {
  return {
    status: query.status,
    attempt: query.attempt,
    nextEligibleAt: query.errors.map(error => error.nextEligibleAt).find(Boolean) ?? null,
    errors: query.errors,
  };
}

/** Bind completed frontier candidates to requirement, provider, query, page and qualified treatments. */
export function discoverMotionOptions({requirements, providerFrontier, channelProfile, capabilitySnapshot} = {}) {
  const {reqById, queries, candidates} = validateInputs({requirements, providerFrontier, channelProfile, capabilitySnapshot});
  const optionsByRequirement = new Map([...reqById.keys()].map(id => [id, []]));
  const dataSources = [];
  const dataSourceKeys = new Set();
  const capabilitySnapshotHash = digest(capabilitySnapshot);
  for (const {row, candidateId, query} of candidates) {
    if (query.status !== "completed") continue;
    const requirement = reqById.get(row.requirementId);
    const kinds = [...new Set((requirement.dataRefs || []).map(ref => ref.kind))];
    const matchedKinds = kinds.filter(kind => DATA_TREATMENT_BY_KIND[kind]?.length);
    const treatmentIds = matchedKinds.length
      ? [...new Set(matchedKinds.flatMap(kind => treatmentsFor(requirement, capabilitySnapshot, kind)))]
      : treatmentsFor(requirement, capabilitySnapshot, "media-candidate");
    const kind = sourceKind(requirement, candidateId, row.providerId);
    const dataSourceHash = digest({runId: row.runId, requirementId: row.requirementId, providerId: row.providerId, queryVariantId: row.queryVariantId, pageKey: row.pageKey, candidateId, kind});
    if (matchedKinds.length) {
      const sourceKey = `${row.requirementId}\0${dataSourceHash}`;
      if (dataSourceKeys.has(sourceKey)) throw fail("SCHEMA_MISMATCH", `duplicate data source identity ${dataSourceHash}`);
      dataSourceKeys.add(sourceKey);
      dataSources.push({
        runId: row.runId, requirementId: row.requirementId, providerId: row.providerId,
        queryVariantId: row.queryVariantId, pageKey: row.pageKey, candidateId,
        dataSourceHash, dataKinds: matchedKinds, status: "completed", frontierEvidence: frontierEvidence(query),
      });
    }
    for (const treatmentId of treatmentIds) {
      const optionId = `motion-v1-${digest({runId: row.runId, requirementId: row.requirementId, providerId: row.providerId, queryVariantId: row.queryVariantId, pageKey: row.pageKey, candidateId, treatmentId}).slice(0, 32)}`;
      const audioOption = kind === "audio"
        ? {kind: row.providerId.toLowerCase().includes("sfx") ? "sfx" : "music", candidateId, sourceHash: dataSourceHash}
        : {kind: "none", candidateId: null, sourceHash: null};
      optionsByRequirement.get(row.requirementId).push({
        optionId, providerId: row.providerId, queryVariantId: row.queryVariantId, pageKey: row.pageKey,
        candidateId, treatmentId, dataSourceHash: matchedKinds.length ? dataSourceHash : null,
        audioOption, generationEligibility: generationDecision(requirement),
        capabilitySnapshotHash,
      });
    }
  }
  for (const row of providerFrontier.queryLedger) {
    if (TERMINAL_QUERY_STATES.has(row.status) && row.status !== "completed") {
      const dataSourceHash = digest({runId: row.runId, requirementId: row.requirementId, providerId: row.providerId, queryVariantId: row.queryVariantId, pageKey: row.pageKey, deferred: true});
      dataSources.push({
        runId: row.runId, requirementId: row.requirementId, providerId: row.providerId,
        queryVariantId: row.queryVariantId, pageKey: row.pageKey, candidateId: null,
        dataSourceHash, dataKinds: [], status: row.status, frontierEvidence: frontierEvidence(row),
      });
    }
  }
  const motionLedger = [...reqById.entries()].map(([id, requirement]) => ({
    runId: providerFrontier.runId, requirementId: id,
    options: optionsByRequirement.get(id).sort((a, b) => a.optionId.localeCompare(b.optionId)),
  }));
  for (const ledger of motionLedger) assertSchema(ledger, MOTION_SCHEMA, "MotionOptionLedgerV1");
  const dataSourceLedger = {runId: providerFrontier.runId, sources: dataSources};
  assertSchema(dataSourceLedger, DATA_SCHEMA, "DataSourceLedgerV1");
  return {motionOptionLedgers: motionLedger, dataSourceLedger};
}

/** Validate ledger shape and ensure option identities and treatment capability bindings are unique. */
export function validateMotionOptionLedger(value) {
  const errors = validateJsonSchema(value, MOTION_SCHEMA);
  if (errors.length) return {ok: false, errors};
  const identities = new Set();
  for (const option of value.options) {
    const identity = `${option.providerId}\0${option.queryVariantId}\0${option.pageKey}\0${option.candidateId}\0${option.treatmentId}`;
    if (identities.has(identity)) errors.push("duplicate provider/query/page/candidate/treatment identity");
    identities.add(identity);
  }
  return {ok: errors.length === 0, errors};
}
