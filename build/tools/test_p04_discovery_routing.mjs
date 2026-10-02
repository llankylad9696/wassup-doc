import assert from "node:assert/strict";
import crypto from "node:crypto";
import {hashTreatmentRegistrySnapshot} from "./lib/channel_profile_builder.mjs";
import {discoverMotionOptions, validateMotionOptionLedger} from "./p04_discovery.mjs";

const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const runId = `run-v1-${hash("w297-hoover-fixture")}`;
const capabilitySnapshot = {
  schemaVersion: "CapabilitySnapshotV1",
  registryHash: hash("w297-registry"),
  engineCommit: "1".repeat(40),
  profileId: "hoover-fixture-profile",
  treatments: ["map-route", "object-3d", "still-motion"].map(id => ({
    id, status: "qualified", qualificationRefs: [hash(`qualification:${id}`)],
    requiredDataKinds: id === "map-route" ? ["coordinates"] : id === "object-3d" ? ["model3d"] : ["media-candidate"],
    rendererDependencies: [{rendererId: `renderer-${id}`, manifestHash: hash(`renderer:${id}`)}], fallbackTreatmentIds: [],
  })),
};
const channelProfile = {
  profileId: capabilitySnapshot.profileId, status: "APPROVED",
  registrySnapshotHash: hashTreatmentRegistrySnapshot(capabilitySnapshot),
};
const requirements = [
  {requirementId: "hoover-map", requiredness: "essential", dataRefs: [{kind: "coordinates", refIds: ["hoover-dam"]}], candidateTreatmentIds: ["map-route"], fallbackTreatmentIds: [], trigger: {requiredFields: ["place"]}, context: {actions: []}},
  {requirementId: "hoover-3d", requiredness: "optional", dataRefs: [{kind: "model3d", refIds: ["dam-model"]}], candidateTreatmentIds: ["object-3d"], fallbackTreatmentIds: [], trigger: {requiredFields: ["entity"]}, context: {actions: []}},
  {requirementId: "hoover-audio", requiredness: "optional", dataRefs: [{kind: "media-candidate", refIds: ["water-ambience"]}], candidateTreatmentIds: ["still-motion"], fallbackTreatmentIds: [], trigger: {requiredFields: []}, context: {actions: []}},
  {requirementId: "hoover-evidence", requiredness: "optional", dataRefs: [{kind: "source-claim", refIds: ["claim-hoover"]}], candidateTreatmentIds: ["still-motion"], fallbackTreatmentIds: [], trigger: {requiredFields: ["claim"]}, context: {actions: []}},
  {requirementId: "hoover-action", requiredness: "optional", dataRefs: [{kind: "media-candidate", refIds: ["dam-action"]}], candidateTreatmentIds: ["still-motion"], fallbackTreatmentIds: [], trigger: {requiredFields: ["action"]}, context: {actions: [{actionId: "dam-action", label: "Hoover Dam action"}]}},
  {requirementId: "hoover-residual", visualRole: "narrative-broll", requiredness: "optional", dataRefs: [{kind: "media-candidate", refIds: ["dam-context"]}], candidateTreatmentIds: ["still-motion"], fallbackTreatmentIds: [], trigger: {requiredFields: []}, context: {actions: []}},
];
const queryLedger = [];
const candidateLedger = [];
function page(requirementId, providerId, candidateId, status = "completed", errors = []) {
  const queryVariantId = `${requirementId}-${providerId}-query`;
  const pageKey = `page-v1-${hash(`${requirementId}:${providerId}`)}`;
  const row = {runId, requirementId, providerId, queryVariantId, pageKey, cursor: null, rawResponseHash: hash(`${providerId}:response`), status, attempt: 1, nextCursor: null, candidateIds: candidateId ? [candidateId] : [], errors};
  queryLedger.push(row);
  if (candidateId) candidateLedger.push({...row});
}
page("hoover-map", "protomaps", "hoover-map-candidate");
page("hoover-3d", "model3d-catalog", "hoover-model-candidate");
page("hoover-audio", "archive-audio", "hoover-audio-candidate");
page("hoover-evidence", "nara", "hoover-document-candidate");
page("hoover-action", "nara", "hoover-action-candidate");
page("hoover-residual", "openverse", "hoover-context-candidate");
page("hoover-map", "wikidata", null, "deferred", [{code: "RATE_LIMIT", action: "BACKOFF", message: "provider rate limit; this frontier is deferred", retryAfterMs: 30000, nextEligibleAt: "2026-10-03T12:00:00.000Z"}]);

const result = discoverMotionOptions({requirements, providerFrontier: {runId, queryLedger, candidateLedger}, channelProfile, capabilitySnapshot});
const byRequirement = new Map(result.motionOptionLedgers.map(row => [row.requirementId, row]));
assert.equal(byRequirement.get("hoover-map").options[0].providerId, "protomaps", "map requirement routes through the map provider frontier");
assert.equal(byRequirement.get("hoover-map").options[0].treatmentId, "map-route");
assert.equal(byRequirement.get("hoover-3d").options[0].treatmentId, "object-3d", "3D discovery retains treatment capability identity");
assert.equal(byRequirement.get("hoover-audio").options[0].audioOption.kind, "music", "audio discovery emits a typed audio option");
assert.equal(byRequirement.get("hoover-evidence").options[0].generationEligibility.eligible, false, "evidence requirements cannot be generated");
assert.equal(byRequirement.get("hoover-action").options[0].generationEligibility.eligible, false, "action requirements cannot be generated");
assert.equal(byRequirement.get("hoover-residual").options[0].generationEligibility.eligible, true, "policy-eligible narrative residuals are marked for later generation");
assert.ok(result.dataSourceLedger.sources.some(row => row.status === "deferred" && row.frontierEvidence.errors[0].code === "RATE_LIMIT"), "deferred provider evidence and cooldown survive discovery");
for (const ledger of result.motionOptionLedgers) assert.equal(validateMotionOptionLedger(ledger).ok, true);

const duplicate = structuredClone(byRequirement.get("hoover-map"));
duplicate.options.push(structuredClone(duplicate.options[0]));
assert.equal(validateMotionOptionLedger(duplicate).ok, false, "duplicate option identity is rejected");
assert.throws(() => discoverMotionOptions({requirements: [{...requirements[0], candidateTreatmentIds: ["unknown-treatment"]}], providerFrontier: {runId, queryLedger: [queryLedger[0]], candidateLedger: [candidateLedger[0]]}, channelProfile, capabilitySnapshot}), /not qualified/);
console.log("P04 discovery routing fixtures passed");
