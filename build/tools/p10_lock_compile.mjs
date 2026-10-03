import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {renameWithRetry} from "./lib/files.mjs";
import {buildAssetClosure, compileRenderGraph, renderGraphHash, validateRenderGraph} from "./lib/render_graph.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LOCK_SCHEMA = JSON.parse(fs.readFileSync(path.join(ROOT, "build/schemas/StoryboardLockV2.schema.json"), "utf8"));
const HASH = /^[a-f0-9]{64}$/;
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

function censusRows(census) {
  if (!isObject(census) || census.schemaVersion !== 3 || census.status !== "ready" || !Array.isArray(census.allocations) ||
      !census.allocations.length || census.allocations.some(row => row?.status !== "ready") || !HASH.test(census.censusHash || "")) {
    throw new TypeError("census must be schema-v3 ready and every allocation must be ready");
  }
  const payload = {...census}; delete payload.censusHash; delete payload.generatedAt;
  if (crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex") !== census.censusHash) throw new TypeError("census content hash is stale");
  for (const field of ["plan", "registry", "contracts", "providerPreflight", "providerDocsAudit"]) {
    if (typeof census[field] !== "string" || !HASH.test(census[field + "Sha256"] || "")) throw new TypeError("census " + field + " binding is missing");
  }
  return census.allocations;
}

function assetsFromCensus(census) {
  return censusRows(census).map(row => {
    const assetId = row.candidateId || row.allocationId;
    const sourceHash = row.selectedFileSha256 || row.fileSha256 || row.contentHash || row.sourceHash;
    const rightsReceipt = row.rightsReceipt || row.rightsHash || row.rightsEvidenceHash;
    if (typeof assetId !== "string" || !assetId || !HASH.test(sourceHash || "") || !HASH.test(rightsReceipt || "")) {
      throw new TypeError("census allocation " + (row.allocationId || "(unknown)") + " lacks asset ID, source hash, or rights receipt");
    }
    return {assetId, sourceHash, rightsReceipt, geometry: row.geometry || row.mediaGeometry || null, allocationId: row.allocationId};
  });
}

export function lockAndCompileStoryboard({allocation, overlays, audio, census, capabilitySnapshot, root = ROOT} = {}) {
  const rows = censusRows(census);
  if (!isObject(allocation) || !Array.isArray(allocation.beats) || allocation.episodeId !== census.episode) throw new TypeError("allocation episode identity does not match census");
  if (!isObject(capabilitySnapshot) || capabilitySnapshot.schemaVersion !== "CapabilitySnapshotV1" || !Array.isArray(capabilitySnapshot.treatments) || !HASH.test(capabilitySnapshot.registryHash || "")) throw new TypeError("capabilitySnapshot is malformed or absent");
  const assets = assetsFromCensus(census);
  const censusBeatIds = new Set(rows.map(row => row.beatId).filter(Boolean));
  const censusAllocationIds = new Set(rows.map(row => row.allocationId).filter(Boolean));
  for (const beat of allocation.beats) {
    if (!censusBeatIds.has(beat.beatId) && !censusAllocationIds.has(beat.beatId)) throw new TypeError("allocation beat " + beat.beatId + " is absent from census");
  }
  const sourceHashes = {allocation: renderGraphHash(allocation), overlays: renderGraphHash(overlays), audio: renderGraphHash(audio),
    census: renderGraphHash(census), assets: renderGraphHash(assets), capabilitySnapshot: renderGraphHash(capabilitySnapshot)};
  const parameterRows = allocation.beats.map(row => {
    const parameters = Object.fromEntries((row.parameterOptions || []).map(option => [option.name, option.value]));
    return {beatId: row.beatId, treatmentId: row.treatmentId, parameters, parametersHash: renderGraphHash(parameters)};
  }).sort((a, b) => a.beatId.localeCompare(b.beatId));
  const lock = {
    schemaVersion: "StoryboardLockV2", episodeId: allocation.episodeId,
    lockId: "lock-v2-" + renderGraphHash(sourceHashes).slice(0, 24), sourceHashes,
    capabilitySnapshotHash: capabilitySnapshot.registryHash,
    foreignKeys: allocation.beats.map(row => ({kind: "beat", id: row.beatId, ref: row.candidateId})).sort((a, b) => a.id.localeCompare(b.id)),
    wordTiming: allocation.beats.map(row => ({eventId: row.beatId, wordStartMs: row.wordStartMs, wordEndMs: row.wordEndMs,
      startSec: row.wordStartMs / 1000, endSec: row.wordEndMs / 1000})).sort((a, b) => a.wordStartMs - b.wordStartMs || a.eventId.localeCompare(b.eventId)),
    treatmentParameters: parameterRows,
    rightsReceipts: assets.map(row => ({assetId: row.assetId, receiptHash: row.rightsReceipt})).sort((a, b) => a.assetId.localeCompare(b.assetId)),
    rendererDependencies: [...new Map(capabilitySnapshot.treatments.flatMap(row => row.rendererDependencies || []).map(row => [row.rendererId, row])).values()].sort((a, b) => a.rendererId.localeCompare(b.rendererId)),
    assetRefs: assets.map(({assetId, sourceHash, rightsReceipt}) => ({assetId, sourceHash, rightsReceipt})).sort((a, b) => a.assetId.localeCompare(b.assetId)),
    closed: true,
  };
  lock.lockHash = renderGraphHash(lock);
  const errors = validateSchema(lock, LOCK_SCHEMA);
  if (errors.length) throw new TypeError("storyboard lock schema validation failed: " + errors.join("; "));
  const renderGraph = compileRenderGraph({lock, allocation, overlays, audio, assets, capabilitySnapshot, root});
  return {lock, renderGraph, assetClosure: buildAssetClosure(renderGraph)};
}

export function writeRenderInputAtomic({root = ROOT, renderGraph, assetClosure} = {}) {
  if (!isObject(renderGraph) || renderGraph.schemaVersion !== "RenderGraphV2" || renderGraph.closed !== true ||
      !isObject(assetClosure) || assetClosure.graphHash !== renderGraph.graphHash) throw new TypeError("a closed render graph and matching closure are required");
  const verifiedClosure = buildAssetClosure(renderGraph);
  if (renderGraphHash(verifiedClosure) !== renderGraphHash(assetClosure)) throw new TypeError("asset closure is stale or hand-edited");
  const absoluteRoot = path.resolve(root), target = path.join(absoluteRoot, "build", "render_graph.json"), closureTarget = path.join(absoluteRoot, "build", "asset_closure.json");
  if (!target.startsWith(absoluteRoot + path.sep) || !closureTarget.startsWith(absoluteRoot + path.sep)) throw new TypeError("render graph output must remain inside root");
  fs.mkdirSync(path.dirname(target), {recursive: true});
  const temp = target + "." + process.pid + "." + crypto.randomUUID() + ".tmp", closureTemp = closureTarget + "." + process.pid + "." + crypto.randomUUID() + ".tmp";
  try {
    const graphResult = validateRenderGraph(renderGraph);
    const closureErrors = validateSchema(assetClosure, JSON.parse(fs.readFileSync(path.join(ROOT, "build/schemas/AssetClosureV1.schema.json"), "utf8")));
    if (!graphResult.ok || closureErrors.length) throw new TypeError(`render graph publication rejected: ${[...graphResult.errors, ...closureErrors].join("; ")}`);
    fs.writeFileSync(temp, JSON.stringify(renderGraph, null, 2) + "\n", {flag: "wx"});
    fs.writeFileSync(closureTemp, JSON.stringify(assetClosure, null, 2) + "\n", {flag: "wx"});
    renameWithRetry(closureTemp, closureTarget, {removeSourceOnFailure: true});
    renameWithRetry(temp, target, {removeSourceOnFailure: true});
  } catch (error) {
    fs.rmSync(temp, {force: true});
    fs.rmSync(closureTemp, {force: true});
    throw error;
  }
  return target;
}
