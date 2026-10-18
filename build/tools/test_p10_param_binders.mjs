#!/usr/bin/env node
// Engine-owned treatment params: P07 offers only what P10 can bind, and P10 binds it (2026-10-18 rehearsal: 110 of 279 picks unbindable).
import assert from "node:assert/strict";
import {loadTreatmentRegistry, validateTreatmentParams} from "./lib/treatment_registry.mjs";
import {fillRequiredEnumParams} from "./lib/treatment_params.mjs";
import {bindEngineParams, contextText, engineOfferBlockers, unboundRequiredParams} from "./lib/p10_param_binders.mjs";

const registry = loadTreatmentRegistry(process.cwd()), byId = new Map(registry.treatments.map(row => [row.id, row]));
const opportunity = {opportunityId: "opp-1", context: {places: [{label: "Hoover Dam"}], entities: [{name: "concrete dam", type: "object"}, {name: "Bureau of Reclamation", type: "organization"}], claims: [{text: "NASA describes the mineralized shoreline band left by previously submerged parts of Lake Mead as a bathtub ring."}]}};
const asset = {candidateId: "commons-agency:45413662", kind: "image", sourceHash: "a".repeat(64), rightsReceiptHash: "b".repeat(64)};
const candidate = {candidateId: asset.candidateId, providerId: "commons-agency", mediaType: "image", rights: {license: "cc-by-sa", evidenceUri: "https://commons.wikimedia.org/wiki/File:Lake_Mead.jpg"}};
const unbound = (id, kind = "image", opportunities = [opportunity]) => unboundRequiredParams({treatment: byId.get(id), candidateKind: kind, opportunities});
const bindAndValidate = (id, beat = {}) => {
  const treatment = byId.get(id), {parameterOptions, bound} = bindEngineParams({treatment, beat: {treatmentId: id, parameterOptions: [], ...beat}, opportunities: [opportunity], asset, candidate});
  const filled = fillRequiredEnumParams(treatment, parameterOptions).parameterOptions;
  return {bound, params: Object.fromEntries(filled.map(row => [row.name, row.value])), errors: validateTreatmentParams(treatment, Object.fromEntries(filled.map(row => [row.name, row.value])))};
};

assert.equal(contextText([opportunity], 80), "Hoover Dam", "a place label is the preferred on-screen title");
assert.equal(contextText([{context: {entities: [{name: "concrete dam", type: "object"}, {name: "Bureau of Reclamation", type: "organization"}]}}], 80), "Bureau of Reclamation", "generic object entities are never titles");
assert.equal(contextText([{context: {claims: [{text: "x".repeat(200)}]}}], 180), null, "a claim too long to show whole is never truncated into a title");

for (const id of ["push-in", "pull-back-reveal", "titlecard-calm", "lt-side-rule", "swiss-grid", "designed-scene", "still-motion", "video"]) assert.deepEqual(unbound(id), [], `${id} is engine-bindable for a sourced image beat`);
assert.deepEqual(unbound("parallax-zoom"), ["depthMap", "foregroundFile", "foregroundSha256"], "2.5D moves need depth/cutout assets no P-stage derives yet (W639)");
assert(unbound("before-after-wipe").includes("states") && unbound("comparison").includes("items"), "paired-state treatments need a matched pair (W638)");
assert.deepEqual(unbound("titlecard-calm", "image", [{context: {}}]), ["title"], "no script text -> the title card is not offered");
assert.deepEqual(unbound("parallax-zoom", "designed"), [], "designed beats are materialized whole");

const pushIn = bindAndValidate("push-in");
assert.deepEqual(pushIn.errors, [], "push-in validates after the engine binds its source");
assert.deepEqual(pushIn.params.source, {sourceId: asset.candidateId, citation: "commons-agency · CC-BY-SA · https://commons.wikimedia.org/wiki/File:Lake_Mead.jpg", sha256: asset.sourceHash, sourceType: "image"}, "source binds the materialized asset hash and the candidate rights record, only schema-declared fields");
const title = bindAndValidate("titlecard-calm");
assert.deepEqual(title.errors, []); assert.equal(title.params.title, "Hoover Dam");
const scene = bindAndValidate("designed-scene");
assert.deepEqual(scene.errors, []); assert.equal(scene.params.cardHeadline, opportunity.context.claims[0].text, "a card headline leads with the beat's own claim");
const kept = bindAndValidate("titlecard-calm", {parameterOptions: [{name: "title", value: "Black Canyon"}]});
assert.equal(kept.params.title, "Black Canyon", "an editor-set param is never overwritten");
assert.deepEqual(bindEngineParams({treatment: byId.get("push-in"), beat: {parameterOptions: []}, opportunities: [opportunity], asset: {...asset, sourceHash: "bad"}, candidate}).bound, [], "an asset without a verified hash binds no source");
const blockers = (id, kind) => engineOfferBlockers({treatment: byId.get(id), candidateKind: kind, opportunities: [opportunity]});
assert.deepEqual(blockers("object-3d", "image"), ["assetClass:image"], "object-3d is never offered on a photo");
assert.deepEqual(blockers("object-3d", "video"), ["assetClass:video"], "object-3d is never offered on a clip");
assert.deepEqual(blockers("object-3d", "model3d"), [], "object-3d takes a 3D model");
assert.deepEqual(blockers("still-motion", "video"), ["assetClass:video"], "a still treatment is never given a clip");
assert.deepEqual(blockers("video", "image"), ["assetClass:image"]);
assert.deepEqual(blockers("push-in", "image"), []);
assert.deepEqual(blockers("parallax-zoom", "image"), ["param:depthMap", "param:foregroundFile", "param:foregroundSha256"]);
assert.deepEqual(blockers("object-3d", "designed"), [], "designed beats are materialized whole");
console.log("test_p10_param_binders: PASS");
