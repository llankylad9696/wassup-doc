import assert from "node:assert/strict";
import crypto from "node:crypto";
import {hashTreatmentRegistrySnapshot} from "./lib/channel_profile_builder.mjs";
import {discoverMotionOptions, validateMotionOptionLedger} from "./p04_discovery.mjs";
import {validateCandidateV2} from "./lib/candidate_normalizer.mjs";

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
const candidateRecords=[];
function fullCandidate(providerId,candidateId,contentHash=hash(`${providerId}:${candidateId}:payload`),mediaType="image"){
  const h=hash(`${providerId}:${candidateId}`),audio=mediaType==="audio";const row={schemaVersion:"2.0.0",candidateId,providerId,providerItemId:candidateId,mediaType,sourceUrl:`https://media.example.test/${candidateId}`,directUrl:`https://media.example.test/${candidateId}.${audio?"mp3":"jpg"}`,thumbnailUrl:null,
    rights:{status:"KNOWN",license:"cc-by",statement:"fixture rights",evidenceUri:"https://media.example.test/rights"},technical:audio?{mimeType:"audio/mpeg",codec:"mp3",bytes:100,width:null,height:null,durationMs:4000,frameRate:null,colorSpace:null,audioChannels:2}:{mimeType:"image/jpeg",codec:null,bytes:100,width:100,height:100,durationMs:null,frameRate:null,colorSpace:null,audioChannels:null},
    relevance:{queryTerms:["dam"],matchedTerms:["dam"],coverage:1,score:90,warning:false},contentHash,requestHash:h,
    fieldStates:{mediaType:"VALUE",sourceUrl:"VALUE",directUrl:"VALUE",thumbnailUrl:"ABSENT",rights:"VALUE",mimeType:"VALUE",codec:audio?"VALUE":"NOT_APPLICABLE",bytes:"VALUE",width:audio?"NOT_APPLICABLE":"VALUE",height:audio?"NOT_APPLICABLE":"VALUE",durationMs:audio?"VALUE":"NOT_APPLICABLE",frameRate:"NOT_APPLICABLE",colorSpace:"NOT_APPLICABLE",audioChannels:audio?"VALUE":"NOT_APPLICABLE",contentHash:"VALUE"},
    provenance:{contractHash:hash("contract"),requestHash:h,rawRecordHash:h,queryVariantId:`${providerId}-variant`,retrievedAt:"2026-10-03T00:00:00.000Z"}};
  row.transferRecipe={providerId:row.providerId,providerItemId:row.providerItemId,recordUri:row.sourceUrl,adapterHash:hash("fixture-transfer-adapter-v1"),contractHash:row.provenance.contractHash,sourceKind:row.mediaType,renditionPolicy:"provider-default",providerMetadata:{}};
  assert.deepEqual(validateCandidateV2(row),[]); return row;
}
function page(requirementId, providerId, candidateId, status = "completed", errors = [], mediaType = "image") {
  const queryVariantId = `${requirementId}-${providerId}-query`;
  const pageKey = `page-v1-${hash(`${requirementId}:${providerId}`)}`;
  const row = {runId, requirementId, providerId, queryVariantId, pageKey, cursor: null, rawResponseHash: hash(`${providerId}:response`), status, attempt: 1, nextCursor: null, candidateIds: candidateId ? [candidateId] : [], errors};
  queryLedger.push(row);
  if (candidateId) {candidateLedger.push({...row});candidateRecords.push(fullCandidate(providerId,candidateId,hash(`${providerId}:${candidateId}:payload`),mediaType));}
}
page("hoover-map", "protomaps", "hoover-map-candidate");
page("hoover-3d", "model3d-catalog", "hoover-model-candidate");
page("hoover-audio", "freesound", "hoover-audio-candidate", "completed", [], "audio");
page("hoover-audio", "archive-audio", "hoover-archive-image-candidate");
page("hoover-evidence", "nara", "hoover-document-candidate");
page("hoover-action", "nara", "hoover-action-candidate");
page("hoover-residual", "openverse", "hoover-context-candidate");
page("hoover-map", "wikidata", null, "deferred", [{code: "RATE_LIMIT", action: "BACKOFF", message: "provider rate limit; this frontier is deferred", retryAfterMs: 30000, nextEligibleAt: "2026-10-03T12:00:00.000Z"}]);

const providerFrontier={runId,queryLedger,candidateLedger,candidateRecords};
const result = discoverMotionOptions({requirements, providerFrontier, channelProfile, capabilitySnapshot});
const byRequirement = new Map(result.motionOptionLedgers.map(row => [row.requirementId, row]));
assert.equal(byRequirement.get("hoover-map").options[0].providerId, "protomaps", "map requirement routes through the map provider frontier");
assert.equal(byRequirement.get("hoover-map").options[0].treatmentId, "map-route");
assert.equal(byRequirement.get("hoover-3d").options[0].treatmentId, "object-3d", "3D discovery retains treatment capability identity");
assert.equal(byRequirement.get("hoover-audio").options.find(row => row.candidateId === "hoover-audio-candidate").audioOption.kind, "sfx", "Freesound audio is typed sfx from the source-class registry");
assert.equal(byRequirement.get("hoover-audio").options.find(row => row.candidateId === "hoover-archive-image-candidate").audioOption.kind, "none", "a provider id containing audio no longer types an image as audio");
assert.equal(byRequirement.get("hoover-evidence").options[0].generationEligibility.eligible, false, "evidence requirements cannot be generated");
assert.equal(byRequirement.get("hoover-action").options[0].generationEligibility.eligible, false, "action requirements cannot be generated");
assert.equal(byRequirement.get("hoover-residual").options[0].generationEligibility.eligible, true, "policy-eligible narrative residuals are marked for later generation");
assert.ok(result.dataSourceLedger.sources.some(row => row.status === "deferred" && row.frontierEvidence.errors[0].code === "RATE_LIMIT"), "deferred provider evidence and cooldown survive discovery");
for (const ledger of result.motionOptionLedgers) assert.equal(validateMotionOptionLedger(ledger).ok, true);

const duplicate = structuredClone(byRequirement.get("hoover-map"));
duplicate.options.push(structuredClone(duplicate.options[0]));
assert.equal(validateMotionOptionLedger(duplicate).ok, false, "duplicate option identity is rejected");
assert.throws(() => discoverMotionOptions({requirements: [{...requirements[0], candidateTreatmentIds: ["unknown-treatment"]}], providerFrontier: {runId, queryLedger: [queryLedger[0]], candidateLedger: [candidateLedger[0]],candidateRecords}, channelProfile, capabilitySnapshot}), /not qualified/);
const firstHash=result.dataSourceLedger.sources.find(row=>row.candidateId==="hoover-map-candidate")?.dataSourceHash;
const changedRecords=candidateRecords.map(row=>row.candidateId==="hoover-map-candidate"?{...row,contentHash:hash("different fetched payload bytes")}:row);
const changed=discoverMotionOptions({requirements,providerFrontier:{...providerFrontier,candidateRecords:changedRecords},channelProfile,capabilitySnapshot});
assert.notEqual(changed.dataSourceLedger.sources.find(row=>row.candidateId==="hoover-map-candidate")?.dataSourceHash,firstHash,"different fetched payload bytes invalidate the data-source identity");
console.log("P04 discovery routing fixtures passed");
