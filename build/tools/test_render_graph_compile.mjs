import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {computeRegistryHash} from "./lib/capability_registry.mjs";
import {lockAndCompileStoryboard, writeRenderInputAtomic} from "./p10_lock_compile.mjs";
import {buildAssetClosure, compileRenderGraph, renderGraphHash, validateRenderGraph} from "./lib/render_graph.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const episode = assertFixtureEpisode("EP" + 9 + "01", "create render graph fixture");
const digest = value => renderGraphHash(value);
const hash = value => digest(value);
const allocation = {
  schemaVersion: "StoryboardAllocationV1", episodeId: episode, allocationId: "allocation-fixture",
  beats: [{beatId: "beat-fixture", wordStartMs: 0, wordEndMs: 1200, candidateId: "candidate-fixture", treatmentId: "still-motion",
    opportunityIds: ["opportunity-fixture"], rationale: "fixture", fallbackChain: [], parameterOptions: [], opusDecisionReceipt: {
      provider: "claude-local", model: "claude-opus-5-5", requestId: "request-fixture", budgetReservationId: "budget-fixture", decisionHash: "a".repeat(64)}}],
  opusDecisionReceipt: {provider: "claude-local", model: "claude-opus-5-5", requestId: "request-fixture", budgetReservationId: "budget-fixture", decisionHash: "a".repeat(64)},
};
const overlays = {schemaVersion: "OverlayResolutionV1", episodeId: episode, resolutionId: "overlay-fixture", baseAllocationHash: hash(allocation),
  wordAlignmentHash: "b".repeat(64), overlays: [], opusDecisionReceipt: {provider: "claude-local", model: "claude-opus-5-5", requestId: "request-overlay", decisionHash: "c".repeat(64)}};
const audio = {schemaVersion: "MusicPlanV2", planId: "music-fixture", allocationHash: hash(allocation), audioOptionsHash: "d".repeat(64),
  alignmentHash: "e".repeat(64), silencePolicy: "intentional-silence-when-no-eligible-option", cues: [{cueId: "music-beat-fixture", kind: "music",
    eventId: "beat-fixture", candidateId: null, rightsReceipt: null, sourceHash: null, wordStartMs: 0, wordEndMs: 1200,
    startSec: 0, endSec: 1.2, fadeInMs: 0, fadeOutMs: 0, levelDb: -24, silencePolicy: "intentional-silence", provenance: null}]};
const registry = JSON.parse(fs.readFileSync(new URL("../config/treatment_registry.json", import.meta.url), "utf8"));
const capabilitySnapshot = {schemaVersion: "CapabilitySnapshotV1", registryHash: computeRegistryHash(registry), engineCommit: "a".repeat(40), profileId: "fixture",
  treatments: [{id: "still-motion", status: "qualified", qualificationRefs: ["1".repeat(64)], requiredDataKinds: [], rendererDependencies: [], fallbackTreatmentIds: []}]};
const sourceHash = "2".repeat(64), rightsReceipt = "3".repeat(64);
const assets = [{assetId: "candidate-fixture", sourceHash, rightsReceipt, geometry: {width: 1920, height: 1080, sourceWidth: 1920, sourceHeight: 1080, aspectRatio: 16 / 9, fit: "cover"}}];
const manifestHash = "4".repeat(64);
const census = {schemaVersion: 3, episode, status: "ready", plan: "build/media_plan.json", planSha256: manifestHash,
  registry: "build/config/provider_registry.json", registrySha256: manifestHash, contracts: "build/config/provider_contracts.json", contractsSha256: manifestHash,
  providerPreflight: "build/media_preflight_pass.json", providerPreflightSha256: manifestHash,
  providerDocsAudit: "build/config/provider_docs_audit.json", providerDocsAuditSha256: manifestHash,
  allocations: [{allocationId: "beat-fixture", beatId: "beat-fixture", status: "ready", candidateId: "candidate-fixture", selectedFileSha256: sourceHash, rightsReceipt,
    geometry: {width: 1920, height: 1080, sourceWidth: 1920, sourceHeight: 1080, aspectRatio: 16 / 9, fit: "cover"}}],
  generatedAt: "2026-10-03T00:00:00.000Z"};
census.censusHash = crypto.createHash("sha256").update(JSON.stringify(Object.fromEntries(Object.entries(census).filter(([key]) => key !== "generatedAt")))).digest("hex");

const compiled = lockAndCompileStoryboard({allocation, overlays, audio, census, capabilitySnapshot});
assert.equal(compiled.lock.closed, true);
assert.equal(compiled.renderGraph.closed, true);
assert.equal(compiled.renderGraph.nodes.length, 1);
assert.deepEqual(validateRenderGraph(compiled.renderGraph, {capabilitySnapshot}), {ok: true, errors: []});
assert.equal(buildAssetClosure(compiled.renderGraph).closed, true);
assert.equal(lockAndCompileStoryboard({allocation, overlays, audio, census, capabilitySnapshot}).renderGraph.graphHash, compiled.renderGraph.graphHash);
const tempRoot = makeTestTempDir("render-graph-");
try {
  fs.mkdirSync(path.join(tempRoot,"build/config"),{recursive:true});
  fs.copyFileSync(new URL("../config/treatment_registry.json",import.meta.url),path.join(tempRoot,"build/config/treatment_registry.json"));
  assert.equal(lockAndCompileStoryboard({allocation,overlays,audio,census,capabilitySnapshot,root:tempRoot}).renderGraph.graphHash,compiled.renderGraph.graphHash,"registry resolution honors the provided project root");
  const alternateRegistry=JSON.parse(fs.readFileSync(path.join(tempRoot,"build/config/treatment_registry.json"),"utf8"));alternateRegistry.defaultTreatment="missing-treatment";fs.writeFileSync(path.join(tempRoot,"build/config/treatment_registry.json"),JSON.stringify(alternateRegistry));
  assert.throws(()=>lockAndCompileStoryboard({allocation,overlays,audio,census,capabilitySnapshot,root:tempRoot}),/invalid registry|stale for the current treatment registry/i);
  fs.copyFileSync(new URL("../config/treatment_registry.json",import.meta.url),path.join(tempRoot,"build/config/treatment_registry.json"));
  const output = writeRenderInputAtomic({root: tempRoot, renderGraph: compiled.renderGraph, assetClosure: compiled.assetClosure});
  assert.equal(path.relative(tempRoot, output).replaceAll("\\", "/"), "build/render_graph.json");
  assert.equal(JSON.parse(fs.readFileSync(output, "utf8")).graphHash, compiled.renderGraph.graphHash);
  assert.equal(JSON.parse(fs.readFileSync(path.join(tempRoot, "build/asset_closure.json"), "utf8")).graphHash, compiled.renderGraph.graphHash);
} finally {
  const tempBase = path.resolve(os.tmpdir()) + path.sep;
  assert.ok(path.resolve(tempRoot).startsWith(tempBase));
  removeTempDirSafe(tempRoot);
}

const missingId = structuredClone(allocation); missingId.beats[0].candidateId = "not-present";
assert.throws(() => compileRenderGraph({lock: compiled.lock, allocation: missingId, overlays, audio, assets, capabilitySnapshot}), /stale|missing asset/i);
const staleCapability = structuredClone(capabilitySnapshot); staleCapability.treatments[0].status = "blocked";
assert.throws(() => compileRenderGraph({lock: compiled.lock, allocation, overlays, audio, assets, capabilitySnapshot: staleCapability}), /stale|unqualified/i);
assert.equal(validateRenderGraph(compiled.renderGraph, {capabilitySnapshot: staleCapability}).ok, false);
const invalidParams = structuredClone(allocation); invalidParams.beats[0].parameterOptions = [{name: "variant", value: 8}];
assert.throws(() => lockAndCompileStoryboard({allocation: invalidParams, overlays: {...overlays, baseAllocationHash: hash(invalidParams)}, audio: {...audio, allocationHash: hash(invalidParams)}, census, capabilitySnapshot}), /parameter/i);
assert.throws(() => compileRenderGraph({lock: compiled.lock, allocation, overlays, audio, assets: [{...assets[0], rightsReceipt: "9".repeat(64)}], capabilitySnapshot}), /stale|lock/i);
const handEdited = structuredClone(compiled.renderGraph); handEdited.nodes[0].endSec += 1;
assert.equal(validateRenderGraph(handEdited, {capabilitySnapshot}).ok, false);
assert.throws(() => writeRenderInputAtomic({root: tempRoot, renderGraph: compiled.renderGraph, assetClosure: {...compiled.assetClosure, closed: false}}), /stale or hand-edited/i);
const gap = structuredClone(allocation); gap.beats[0].wordEndMs = 0;
assert.throws(() => compileRenderGraph({lock: compiled.lock, allocation: gap, overlays, audio, assets, capabilitySnapshot}), /invalid|timed|stale/i);
const audioGap = structuredClone(audio); audioGap.cues[0].endSec = 0.9;
assert.throws(() => lockAndCompileStoryboard({allocation, overlays, audio: audioGap, census, capabilitySnapshot}), /word-timed/i);
const geometryGap = structuredClone(census); geometryGap.allocations[0].geometry = null;
geometryGap.censusHash = crypto.createHash("sha256").update(JSON.stringify(Object.fromEntries(Object.entries(geometryGap).filter(([key]) => key !== "generatedAt" && key !== "censusHash")))).digest("hex");
assert.throws(() => lockAndCompileStoryboard({allocation, overlays, audio, census: geometryGap, capabilitySnapshot}), /geometry gap/i);
console.log("render graph compile: valid closure, deterministic hashes, missing IDs, stale capability, invalid parameters, rights mismatch, geometry/audio timing, and edited graph checks passed");
