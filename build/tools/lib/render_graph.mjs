import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {validate as validateSchema} from "./schema_check.mjs";
import {loadTreatmentRegistry, validateTreatmentParams} from "./treatment_registry.mjs";
import {computeRegistryHash} from "./capability_registry.mjs";
import {allocationRowForSpan,allocationRowKey,beatRowCounts} from "./shot_units.mjs";

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../schemas");
const ROOT = path.resolve(DIR, "../..");
const GRAPH_SCHEMA = JSON.parse(fs.readFileSync(path.join(DIR, "RenderGraphV2.schema.json"), "utf8"));
const LOCK_SCHEMA = JSON.parse(fs.readFileSync(path.join(DIR, "StoryboardLockV2.schema.json"), "utf8"));
const CLOSURE_SCHEMA = JSON.parse(fs.readFileSync(path.join(DIR, "AssetClosureV1.schema.json"), "utf8"));
const HASH = /^[a-f0-9]{64}$/;
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
}
export const renderGraphHash = value => crypto.createHash("sha256").update(canonical(value)).digest("hex");
const schemaErrors = (value, schema) => validateSchema(value, schema);
function validGeometry(value) {
  return isObject(value) && Number.isFinite(value.width) && value.width > 0 && Number.isFinite(value.height) && value.height > 0;
}

function validateCensus(census) {
  if (!isObject(census) || census.status !== "ready" || !Array.isArray(census.allocations) || !census.allocations.length ||
      census.allocations.some(row => row?.status !== "ready") || !HASH.test(census.censusHash || "")) throw new TypeError("census must be current and ready with every allocation ready");
  const payload = {...census}; delete payload.censusHash; delete payload.generatedAt;
  if (renderGraphHash(payload) !== census.censusHash) throw new TypeError("census content hash is stale");
  return census.allocations;
}

function audioCues(audio, allocation) {
  const plans = Array.isArray(audio) ? audio : isObject(audio) && audio.schemaVersion ? [audio] :
    isObject(audio) ? [audio.music, audio.sfx].filter(Boolean) : [];
  if (!plans.length) throw new TypeError("audio must contain MusicPlanV2 and/or SfxPlanV2");
  const allocationHash = renderGraphHash(allocation), ids = new Set(), cues = [];
  for (const plan of plans) {
    if (!isObject(plan) || !["MusicPlanV2", "SfxPlanV2"].includes(plan.schemaVersion) || plan.allocationHash !== allocationHash || !Array.isArray(plan.cues)) throw new TypeError("audio plan is malformed or stale for allocation");
    for (const cue of plan.cues) {
      if (!isObject(cue) || !isText(cue.cueId) || ids.has(cue.cueId) || !Number.isInteger(cue.wordStartMs) || !Number.isInteger(cue.wordEndMs) ||
          cue.wordStartMs < 0 || cue.wordEndMs <= cue.wordStartMs || cue.startSec !== cue.wordStartMs / 1000 || cue.endSec !== cue.wordEndMs / 1000) throw new TypeError("audio cue is invalid, duplicated, or not word-timed");
      ids.add(cue.cueId);
      if (cue.candidateId !== null && (!HASH.test(cue.sourceHash || "") || !HASH.test(cue.rightsReceipt || "") || !isObject(cue.provenance))) throw new TypeError("audio cue lacks source hash or rights receipt");
      cues.push(cue);
    }
  }
  return cues.sort((a, b) => a.wordStartMs - b.wordStartMs || a.cueId.localeCompare(b.cueId));
}

function compileParts({allocation, overlays, audio, assets, capabilitySnapshot, root = ROOT}) {
  if (!isObject(allocation) || allocation.schemaVersion !== "StoryboardAllocationV1" || !isText(allocation.episodeId) || !isText(allocation.allocationId) || !Array.isArray(allocation.beats) || !allocation.beats.length) throw new TypeError("allocation must be StoryboardAllocationV1");
  if (!isObject(overlays) || overlays.schemaVersion !== "OverlayResolutionV1" || overlays.episodeId !== allocation.episodeId || !Array.isArray(overlays.overlays)) throw new TypeError("overlays must be current OverlayResolutionV1");
  if (overlays.baseAllocationHash !== renderGraphHash(allocation)) throw new TypeError("overlay baseAllocationHash is stale");
  if (!Array.isArray(assets) || !assets.length) throw new TypeError("assets must be a non-empty list");
  if (!isObject(capabilitySnapshot) || capabilitySnapshot.schemaVersion !== "CapabilitySnapshotV1" || !HASH.test(capabilitySnapshot.registryHash || "") || !Array.isArray(capabilitySnapshot.treatments)) throw new TypeError("capabilitySnapshot is malformed");
  const topKeys = ["schemaVersion", "registryHash", "engineCommit", "profileId", "treatments"];
  if (Object.keys(capabilitySnapshot).some(key => !topKeys.includes(key)) || topKeys.some(key => capabilitySnapshot[key] === undefined) ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(capabilitySnapshot.engineCommit || "") || !isText(capabilitySnapshot.profileId) || !capabilitySnapshot.treatments.length) throw new TypeError("capabilitySnapshot has missing, extra, or malformed fields");
  const registry = loadTreatmentRegistry(root);
  if (computeRegistryHash(JSON.parse(fs.readFileSync(registry.file, "utf8"))) !== capabilitySnapshot.registryHash) throw new TypeError("capabilitySnapshot is stale for the current treatment registry");
  const capabilities = new Map(capabilitySnapshot.treatments.map(row => [row.id, row]));
  if (capabilities.size !== capabilitySnapshot.treatments.length) throw new TypeError("capability snapshot contains duplicate treatment IDs");
  let priorId = "";
  for (const row of capabilitySnapshot.treatments) {
    const keys = ["id", "status", "qualificationRefs", "requiredDataKinds", "rendererDependencies", "fallbackTreatmentIds"];
    if (!isObject(row) || Object.keys(row).some(key => !keys.includes(key)) || keys.some(key => row[key] === undefined) ||
        !isText(row.id) || row.id <= priorId || !["enabled", "qualified", "blocked", "deprecated"].includes(row.status) ||
        !Array.isArray(row.qualificationRefs) || row.qualificationRefs.some(ref => !HASH.test(ref)) ||
        !(row.requiredDataKinds === null || Array.isArray(row.requiredDataKinds) && row.requiredDataKinds.every(isText)) ||
        !(row.rendererDependencies === null || Array.isArray(row.rendererDependencies) && row.rendererDependencies.every(dep => isObject(dep) && isText(dep.rendererId) && HASH.test(dep.manifestHash || ""))) ||
        !Array.isArray(row.fallbackTreatmentIds) || row.fallbackTreatmentIds.some(id => !isText(id))) throw new TypeError("capabilitySnapshot treatment row is malformed");
    priorId = row.id;
  }
  const registeredTreatments = new Map(registry.treatments.map(row => [row.id, row]));
  const assetMap = new Map(), assetByCandidate = new Map();
  for (const row of assets) {
    if (!isObject(row) || !isText(row.assetId) || assetMap.has(row.assetId) || !HASH.test(row.sourceHash || "") || !HASH.test(row.rightsReceipt || "")) throw new TypeError("asset rows require unique assetId, sourceHash, and rightsReceipt");
    assetMap.set(row.assetId, row);
    const candidateId = row.candidateId || row.selectedCandidateId || null;
    if (candidateId) { if (assetByCandidate.has(candidateId) && assetByCandidate.get(candidateId).assetId !== row.assetId) throw new TypeError(`candidate ${candidateId} maps to conflicting materialized assets`); assetByCandidate.set(candidateId, row); }
  }
  const beats = new Map(), rowCounts = beatRowCounts(allocation.beats);
  for (const beat of allocation.beats) {
    if (!isObject(beat) || !isText(beat.beatId) || beats.has(allocationRowKey(beat)) || !isText(beat.candidateId) || !isText(beat.treatmentId) ||
        !Number.isInteger(beat.wordStartMs) || !Number.isInteger(beat.wordEndMs) || beat.wordStartMs < 0 || beat.wordEndMs <= beat.wordStartMs) throw new TypeError("allocation contains an invalid or duplicate beat");
    const capability = capabilities.get(beat.treatmentId);
    if (!capability || capability.status !== "qualified") throw new TypeError("treatment " + beat.treatmentId + " is absent or unqualified");
    const registered = registeredTreatments.get(beat.treatmentId);
    if (!registered) throw new TypeError("treatment " + beat.treatmentId + " is absent from the current treatment registry");
    if (!Array.isArray(beat.parameterOptions)) throw new TypeError("beat " + beat.beatId + " has no treatment parameter list");
    const parameters = {};
    for (const option of beat.parameterOptions) {
      if (!isObject(option) || !isText(option.name) || Object.hasOwn(parameters, option.name)) throw new TypeError("invalid or duplicate treatment parameter on " + beat.beatId);
      parameters[option.name] = option.value;
    }
    const parameterErrors = validateTreatmentParams(registered, parameters);
    if (parameterErrors.length) throw new TypeError("invalid treatment parameters for " + beat.beatId + ": " + parameterErrors.join("; "));
    beats.set(allocationRowKey(beat), {beat, capability, parameters});
  }
  for (const overlay of overlays.overlays) {
    const baseRow = allocationRowForSpan(allocation.beats, overlay?.beatId, overlay?.wordStartMs, overlay?.wordEndMs), base = baseRow ? beats.get(allocationRowKey(baseRow)) : undefined;
    if (!isObject(overlay) || !isText(overlay.optionId) || !base || !isText(overlay.selectedCandidateId) ||
        capabilities.get(overlay.treatmentId)?.status !== "qualified") throw new TypeError("overlay has a dangling beat/candidate key or unqualified treatment");
    if (overlay.requiresTracking && (!HASH.test(overlay.sourceMediaHash || "") || !isObject(overlay.trackingResult) || !isObject(overlay.transformMapping))) throw new TypeError("tracked overlay lacks current tracking or geometry evidence");
  }
  const cues = audioCues(audio, allocation);
  const nodes = [], refs = new Map(), rights = new Map(), renderer = new Map();
  for (const {beat, capability, parameters} of beats.values()) {
    const asset = assetByCandidate.get(beat.candidateId) || assetMap.get(beat.candidateId);
    if (!asset) throw new TypeError("beat " + beat.beatId + " refers to missing asset " + beat.candidateId);
    if (!validGeometry(asset.geometry)) throw new TypeError("asset " + asset.assetId + " has a geometry gap");
    const paramsHash = renderGraphHash(parameters);
    nodes.push({nodeId: "node-" + renderGraphHash(rowCounts.get(beat.beatId) > 1 ? {beatId: beat.beatId, assetId: asset.assetId, treatmentId: beat.treatmentId, wordStartMs: beat.wordStartMs} : {beatId: beat.beatId, assetId: asset.assetId, treatmentId: beat.treatmentId}).slice(0, 24),
      kind: "visual", beatId: beat.beatId, assetId: asset.assetId, treatmentId: beat.treatmentId,
      wordStartMs: beat.wordStartMs, wordEndMs: beat.wordEndMs, startSec: beat.wordStartMs / 1000, endSec: beat.wordEndMs / 1000,
      sourceHash: asset.sourceHash, rightsReceipt: asset.rightsReceipt, treatmentParameters: parameters, treatmentParametersHash: paramsHash,
      geometry: asset.geometry ?? null, rendererDependencies: capability.rendererDependencies || []});
    refs.set(asset.assetId, {assetId: asset.assetId, sourceHash: asset.sourceHash, rightsReceipt: asset.rightsReceipt});
    rights.set(asset.assetId, {assetId: asset.assetId, receiptHash: asset.rightsReceipt});
    for (const dep of capability.rendererDependencies || []) renderer.set(dep.rendererId, dep);
  }
  for (const overlay of overlays.overlays) {
    const base = allocationRowForSpan(allocation.beats, overlay.beatId, overlay.wordStartMs, overlay.wordEndMs), selectedCandidateId = overlay.selectedCandidateId, asset = assetByCandidate.get(selectedCandidateId) || assetMap.get(selectedCandidateId), capability = capabilities.get(overlay.treatmentId);
    if (!asset || (overlay.sourceMediaHash && overlay.sourceMediaHash !== asset.sourceHash)) throw new TypeError("overlay " + overlay.optionId + " source hash does not match its selected asset");
    const parameters = {
      kind: overlay.kind, requiresTracking: overlay.requiresTracking, transformMapping: overlay.transformMapping,
      trackingResult: overlay.trackingResult, confidence: overlay.confidence, coverage: overlay.coverage,
      density: overlay.density, cooldownGroup: overlay.cooldownGroup,
    };
    nodes.push({nodeId: "node-" + renderGraphHash({optionId: overlay.optionId, assetId: asset.assetId, treatmentId: overlay.treatmentId}).slice(0, 24),
      kind: "visual", beatId: overlay.beatId, assetId: asset.assetId, treatmentId: overlay.treatmentId,
      wordStartMs: overlay.wordStartMs, wordEndMs: overlay.wordEndMs, startSec: overlay.wordStartMs / 1000, endSec: overlay.wordEndMs / 1000,
      sourceHash: asset.sourceHash, rightsReceipt: asset.rightsReceipt, treatmentParameters: parameters, treatmentParametersHash: renderGraphHash(parameters),
      geometry: asset.geometry, rendererDependencies: capability.rendererDependencies || []});
    for (const dep of capability.rendererDependencies || []) renderer.set(dep.rendererId, dep);
  }
  for (const cue of cues) {
    if (cue.candidateId === null) continue;
    const asset = assetByCandidate.get(cue.candidateId) || assetMap.get(cue.candidateId);
    if (!asset || asset.sourceHash !== cue.sourceHash || asset.rightsReceipt !== cue.rightsReceipt) throw new TypeError("audio cue " + cue.cueId + " has a missing or stale asset/rights foreign key");
    const parameters = {fadeInMs: cue.fadeInMs, fadeOutMs: cue.fadeOutMs, levelDb: cue.levelDb, silencePolicy: cue.silencePolicy};
    nodes.push({nodeId: "node-" + renderGraphHash({cueId: cue.cueId, sourceHash: cue.sourceHash}).slice(0, 24), kind: cue.kind, beatId: cue.eventId,
      assetId: asset.assetId, treatmentId: null, wordStartMs: cue.wordStartMs, wordEndMs: cue.wordEndMs, startSec: cue.startSec, endSec: cue.endSec,
      sourceHash: asset.sourceHash, rightsReceipt: asset.rightsReceipt, treatmentParameters: parameters, treatmentParametersHash: renderGraphHash(parameters),
      geometry: null, rendererDependencies: []});
    refs.set(asset.assetId, {assetId: asset.assetId, sourceHash: asset.sourceHash, rightsReceipt: asset.rightsReceipt});
    rights.set(asset.assetId, {assetId: asset.assetId, receiptHash: asset.rightsReceipt});
  }
  nodes.sort((a, b) => a.startSec - b.startSec || a.nodeId.localeCompare(b.nodeId));
  const edges = nodes.slice(1).map((row, index) => ({from: nodes[index].nodeId, to: row.nodeId, kind: "timeline"}));
  return {nodes, edges, refs: [...refs.values()].sort((a, b) => a.assetId.localeCompare(b.assetId)),
    rights: [...rights.values()].sort((a, b) => a.assetId.localeCompare(b.assetId)),
    renderer: [...renderer.values()].sort((a, b) => a.rendererId.localeCompare(b.rendererId)), cues,
    sourceHashes: {allocation: renderGraphHash(allocation), overlays: renderGraphHash(overlays), audio: renderGraphHash(audio), assets: renderGraphHash(assets), capabilitySnapshot: renderGraphHash(capabilitySnapshot)}};
}

export function buildAssetClosure(graph) {
  if (!isObject(graph) || graph.schemaVersion !== "RenderGraphV2" || graph.closed !== true) throw new TypeError("closed RenderGraphV2 is required");
  const graphResult = validateRenderGraph(graph);
  if (!graphResult.ok) throw new TypeError("cannot close invalid render graph: " + graphResult.errors.join("; "));
  const closure = {schemaVersion: "AssetClosureV1", graphHash: graph.graphHash, assetRefs: structuredClone(graph.assetRefs),
    rightsReceipts: structuredClone(graph.rightsReceipts), rendererDependencies: structuredClone(graph.rendererDependencies), closed: true};
  closure.closureHash = renderGraphHash(closure);
  const errors = schemaErrors(closure, CLOSURE_SCHEMA);
  if (errors.length) throw new TypeError("asset closure schema validation failed: " + errors.join("; "));
  return closure;
}

export function validateRenderGraph(graph, context = {}) {
  const errors = schemaErrors(graph, GRAPH_SCHEMA);
  if (graph?.schemaVersion !== "RenderGraphV2") errors.push("schemaVersion must be RenderGraphV2");
  if (graph?.closed !== true) errors.push("render graph is not closed");
  if (!HASH.test(graph?.graphHash || "")) errors.push("graphHash is missing or malformed");
  else { const payload = {...graph}; delete payload.graphHash; if (renderGraphHash(payload) !== graph.graphHash) errors.push("graphHash does not match content"); }
  const ids = new Set((graph?.nodes || []).map(row => row.nodeId));
  if(ids.size!==(graph?.nodes||[]).length)errors.push("graph contains duplicate node IDs");
  for (const edge of graph?.edges || []) if (!ids.has(edge.from) || !ids.has(edge.to)) errors.push("dangling edge " + edge.from + " -> " + edge.to);
  const assets = new Map((graph?.assetRefs || []).map(row => [row.assetId, row]));
  if(assets.size!==(graph?.assetRefs||[]).length)errors.push("graph contains duplicate or conflicting asset IDs");
  const receipts = new Map((graph?.rightsReceipts || []).map(row => [row.assetId, row.receiptHash]));
  const beatIds = new Set((graph?.foreignKeys || []).filter(row => row.kind === "beat").map(row => row.id));
  for (const node of graph?.nodes || []) {
    const asset = assets.get(node.assetId);
    if (!asset) errors.push("node " + node.nodeId + " refers to absent asset");
    else if (asset.sourceHash !== node.sourceHash || asset.rightsReceipt !== node.rightsReceipt) errors.push("node " + node.nodeId + " source/rights reference is stale");
    if (receipts.get(node.assetId) !== node.rightsReceipt) errors.push("node " + node.nodeId + " has no matching rights receipt");
    if (!beatIds.has(node.beatId)) errors.push("node " + node.nodeId + " refers to an absent beat");
    if (node.wordEndMs <= node.wordStartMs || node.startSec !== node.wordStartMs / 1000 || node.endSec !== node.wordEndMs / 1000) errors.push("node " + node.nodeId + " has inconsistent word timing");
    if (renderGraphHash(node.treatmentParameters) !== node.treatmentParametersHash) errors.push("node " + node.nodeId + " treatment parameter hash is stale");
  }
  if (context.capabilitySnapshot) {
    if (!isObject(context.capabilitySnapshot) || !Array.isArray(context.capabilitySnapshot.treatments)) errors.push("capability snapshot is malformed");
    else {
      if (renderGraphHash(context.capabilitySnapshot) !== graph?.sourceHashes?.capabilitySnapshot) errors.push("capability snapshot is stale");
      if (context.capabilitySnapshot.registryHash !== graph?.capabilitySnapshotHash) errors.push("capability registry hash is stale");
      const caps = new Map(context.capabilitySnapshot.treatments.map(row => [row.id, row]));
      for (const node of graph?.nodes || []) if (node.treatmentId && caps.get(node.treatmentId)?.status !== "qualified") errors.push("node " + node.nodeId + " has unqualified treatment");
    }
  }
  if (context.inputs) {
    try {
      const parts = compileParts({...context.inputs, capabilitySnapshot: context.capabilitySnapshot || context.inputs.capabilitySnapshot, root: context.root || ROOT});
      if (renderGraphHash(parts.sourceHashes) !== renderGraphHash(graph.sourceHashes)) errors.push("graph source hashes are stale");
      if (renderGraphHash(parts.nodes) !== renderGraphHash(graph.nodes)) errors.push("graph nodes differ from the canonical selected sources, rights, treatments, or timing");
      if (renderGraphHash(parts.refs) !== renderGraphHash(graph.assetRefs)||renderGraphHash(parts.rights) !== renderGraphHash(graph.rightsReceipts)) errors.push("graph source or rights closure differs from canonical materializations");
    } catch (error) { errors.push(error.message); }
  }
  return {ok: errors.length === 0, errors};
}

export function compileRenderGraph({lock, allocation, overlays, audio, assets, capabilitySnapshot, root = ROOT} = {}) {
  const lockErrors = schemaErrors(lock, LOCK_SCHEMA);
  if (lockErrors.length) throw new TypeError("storyboard lock schema validation failed: " + lockErrors.join("; "));
  const parts = compileParts({allocation, overlays, audio, assets, capabilitySnapshot, root});
  const lockPayload = {...lock}; delete lockPayload.lockHash;
  if (!HASH.test(lock.lockHash || "") || renderGraphHash(lockPayload) !== lock.lockHash) throw new TypeError("storyboard lock hash does not match its content");
  if (lock.episodeId !== allocation.episodeId || lock.sourceHashes?.allocation !== parts.sourceHashes.allocation ||
      lock.sourceHashes?.overlays !== parts.sourceHashes.overlays || lock.sourceHashes?.audio !== parts.sourceHashes.audio ||
      lock.sourceHashes?.assets !== parts.sourceHashes.assets || lock.sourceHashes?.capabilitySnapshot !== parts.sourceHashes.capabilitySnapshot ||
      lock.capabilitySnapshotHash !== capabilitySnapshot.registryHash) throw new TypeError("storyboard lock is stale for current inputs");
  const foreignKeys = [
    ...allocation.beats.map(row => ({kind: "beat", id: row.beatId, ref: row.candidateId})),
    ...assets.filter(row=>row.candidateId).map(row=>({kind:"candidate-asset",id:row.candidateId,ref:row.assetId})),
    ...overlays.overlays.map(row => ({kind: "overlay", id: row.optionId, ref: row.beatId})),
    ...parts.cues.map(row => ({kind: "audio-cue", id: row.cueId, ref: row.eventId})),
  ].sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
  const graph = {schemaVersion: "RenderGraphV2", episodeId: allocation.episodeId, lockHash: lock.lockHash, sourceHashes: parts.sourceHashes,
    capabilitySnapshotHash: capabilitySnapshot.registryHash, foreignKeys,
    wordTiming: parts.nodes.map(row => ({nodeId: row.nodeId, wordStartMs: row.wordStartMs, wordEndMs: row.wordEndMs, startSec: row.startSec, endSec: row.endSec})),
    nodes: parts.nodes, edges: parts.edges, assetRefs: parts.refs, rightsReceipts: parts.rights, rendererDependencies: parts.renderer, closed: true};
  graph.graphHash = renderGraphHash(graph);
  const checked = validateRenderGraph(graph, {inputs: {allocation, overlays, audio, assets, capabilitySnapshot}, capabilitySnapshot, root});
  if (!checked.ok) throw new TypeError("compiled render graph rejected: " + checked.errors.join("; "));
  return graph;
}
