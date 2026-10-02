import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {candidateBatchPoolBinding, candidateBatchSemanticBinding, computeBatchHash} from "./batch_hash.mjs";
import {readJson as readStreamJson, sha256File, writeJson} from "./files.mjs";
import {EMPTY_PLACEMENT_HASH, FLOW_IDS, hashCanonical} from "./media_flow_identity.mjs";
import {restoreS14ProgressAnnotations} from "./candidate_batch_integrity.mjs";
import {redactPersistedSecrets, redactSecretText} from "./secret_redaction.mjs";

const SHA256 = /^[a-f0-9]{64}$/;
const CONSUMER_ORDER = Object.freeze(["S13", "S14", "S15"]);
const POOL_SLICE_STAGE_ROUTES = new Set(["media:shortlist:stream", "history:strips:stream", "media:review:llm:stream"]);
const cmp = (left, right) => left < right ? -1 : left > right ? 1 : 0;

/** Keep stage-journal singleton guards per sealed slice while preserving each route's base identity. */
export function poolSliceJournalStageName(stage, {route, args = [], sliceKey = ""} = {}) {
  if (!POOL_SLICE_STAGE_ROUTES.has(String(route || "")) || !args.includes("--pool-slice")) return String(stage || "");
  if (!SHA256.test(String(sliceKey || ""))) throw new Error("pool slice stage identity requires its sealed slice key");
  return `${String(stage || "")}:${String(sliceKey).toLowerCase()}`;
}

/** Convert S13 pool provenance rows into the candidate-ID list required by S14 --strips. */
export function poolSliceShortlistCandidateIds(rows, allocationId = "") {
  if (!Array.isArray(rows)) throw new TypeError(`pool slice shortlist for ${allocationId} must be an array`);
  const ids = rows.map(row => typeof row === "string" ? row : row?.candidateId);
  if (ids.some(id => typeof id !== "string" || !id)) throw new Error(`pool slice shortlist for ${allocationId} contains a malformed candidate identity`);
  return ids;
}

/** Schedule S13-S15 without blocking S12; stage-journal writes stay serialized. */
export function createPoolSliceConsumerQueue({consume, onResult, maxConcurrent = 1} = {}) {
  if (typeof consume !== "function" || typeof onResult !== "function") throw new TypeError("pool slice queue requires consume and onResult functions");
  const concurrency = Math.max(1, Math.min(8, Number.isInteger(maxConcurrent) ? maxConcurrent : 1));
  const queued = [];
  const active = new Set();
  let idleWaiters = [];
  const pump = () => {
    while (active.size < concurrency && queued.length) {
      const {value, resolve} = queued.shift();
      const task = Promise.resolve().then(async () => {
        let consumed;
        try { consumed = await consume(value); }
        catch (error) { consumed = {ok: false, error: String(error?.message || error)}; }
        try {
          const result = await onResult(value, consumed);
          resolve(result === undefined ? consumed : result);
        } catch (error) {
          resolve({ok: false, error: String(error?.message || error)});
        }
      }).finally(() => {
        active.delete(task);
        pump();
        if (active.size === 0 && queued.length === 0) {
          for (const resolve of idleWaiters) resolve();
          idleWaiters = [];
        }
      });
      active.add(task);
    }
  };
  return {
    enqueue(value) { return new Promise(resolve => { queued.push({value, resolve}); pump(); }); },
    drain() { return active.size === 0 && queued.length === 0 ? Promise.resolve() : new Promise(resolve => idleWaiters.push(resolve)); },
  };
}

function readJson(file) {
  try { return readStreamJson(file); }
  catch { return null; }
}

function fileSha256(file) {
  return fs.existsSync(file) ? sha256File(file) : null;
}

export function readPoolStreamingPolicy(root = process.cwd()) {
  const file = path.join(root, "build", "runtime", "pool_streaming.json");
  if (!fs.existsSync(file)) return {enabled: true, fallback: "batch", reason: null};
  const value = readJson(file);
  if (!value || value.schemaVersion !== 1 || typeof value.s12ToS15StreamingEnabled !== "boolean") {
    return {enabled: false, fallback: "batch", reason: "pool streaming config missing or invalid"};
  }
  return {enabled: value.s12ToS15StreamingEnabled, fallback: "batch", reason: null};
}

export function poolSliceReviewCallback(policy, callback) {
  if (policy?.enabled !== true) return null;
  if (typeof callback !== "function") throw new TypeError("enabled pool streaming requires a slice review callback");
  return callback;
}

export function poolSliceStreamDirectory(root, episode, inputIdentitySha256) {
  const normalizedEpisode = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(normalizedEpisode) || !SHA256.test(String(inputIdentitySha256 || "")))
    throw new Error("pool slice stream requires the current episode and input identity");
  return path.join(root, "build", "runtime", "episode-media", normalizedEpisode, "pool-slices", inputIdentitySha256);
}

export function poolStreamReviewDirectory(root, episode, inputIdentitySha256, sliceKey) {
  if (!SHA256.test(String(sliceKey || ""))) throw new Error("pool stream slice key is malformed");
  return path.join(poolSliceStreamDirectory(root, episode, inputIdentitySha256), sliceKey, "review");
}

export function resolvePoolStreamReviewDirectory(root, episode, environment = process.env) {
  const configured = String(environment.POOL_STREAM_REVIEW_DIR || "").trim();
  const identity = String(environment.POOL_STREAM_INPUT_IDENTITY || "");
  const sliceKey = String(environment.POOL_STREAM_SLICE_KEY || "");
  if (!configured && !identity && !sliceKey) return null;
  const expected = path.resolve(poolStreamReviewDirectory(root, episode, identity, sliceKey));
  const actual = path.resolve(configured);
  if (actual !== expected) throw new Error("pool stream review directory does not match its sealed slice identity");
  return actual;
}

export function validateSealedPoolSlice(seal, {episode, plan} = {}) {
  if (!seal || seal.schemaVersion !== 1 || seal.kind !== "pool-harvest-sealed-slice.v1" || !Array.isArray(seal.candidates) || !Array.isArray(seal.slices))
    throw new Error("pool stream consumer requires a sealed S12 slice");
  const {sealSha256, ...body} = seal;
  if (!SHA256.test(String(sealSha256 || "")) || hashCanonical(body) !== sealSha256)
    throw new Error("pool stream sealed slice hash is stale");
  if (!/^EP\d{3}$/i.test(String(episode || "")) || String(plan?.episode || "").toUpperCase() !== String(episode).toUpperCase() || !SHA256.test(String(seal.inputIdentitySha256 || "")) ||
      !SHA256.test(String(seal.sliceKey || "")) ||
      !plan?.coverageEntities?.some(entity => entity.entityId === seal.entityId))
    throw new Error("pool stream sealed slice does not match the current S09 plan");
  if (!SHA256.test(String(seal.rightsSnapshotSha256 || "")) || !SHA256.test(String(seal.poolHash || "")))
    throw new Error("pool stream sealed slice is missing rights or pool identity");
  return true;
}

/** Build an isolated, hash-bound candidate view for one sealed pool slice. */
export function buildPoolSliceCandidateBatch({seal, plan, producerAgent, producerRunId, planContentSha256} = {}) {
  validateSealedPoolSlice(seal, {episode: plan?.episode, plan});
  if (!Array.isArray(plan?.items) || !plan.items.length) throw new Error("pool stream slice requires the current S09 allocation plan");
  const candidatesByAllocation = new Map();
  for (const candidate of seal.candidates) {
    if (!candidate || typeof candidate.id !== "string" || !SHA256.test(String(candidate.contentSha256 || "")) || !Array.isArray(candidate.allocationAliases))
      throw new Error("pool stream slice contains an invalid candidate identity");
    let placed = false;
    for (const alias of candidate.allocationAliases) {
      if (String(alias.coverageEntityId || "") !== String(seal.entityId || "")) continue;
      const target = candidatesByAllocation.get(String(alias.allocationId || "")) || [];
      candidatesByAllocation.set(String(alias.allocationId || ""), target);
      if (!target.some(row => row.id === candidate.id)) target.push(structuredClone(candidate));
      placed = true;
    }
    if (!placed) throw new Error("pool stream candidate has no allocation alias for its sealed coverage entity");
  }
  const items = {};
  for (const source of plan.items) {
    const allocationId = String(source.allocationId);
    const candidates = (candidatesByAllocation.get(allocationId) || []).sort((a, b) => cmp(a.id, b.id));
    if (!candidates.length) continue;
    const aliases = new Map();
    for (const candidate of candidates) for (const alias of candidate.allocationAliases || []) {
      if (alias.coverageEntityId !== seal.entityId) continue;
      aliases.set(hashCanonical(alias), alias);
    }
    items[source.name] = {
      ...structuredClone(source),
      episode: plan.episode,
      candidates,
      allocationAliases: [...aliases.entries()].sort(([a], [b]) => cmp(a, b)).map(([, row]) => structuredClone(row)),
      queries: [],
      expectedProviders: [],
      providersAttempted: [],
      unavailableProviders: [],
    };
  }
  const batch = {
    schemaVersion: 2,
    episode: plan.episode,
    producerAgent: String(producerAgent || "pool-stream-consumer"),
    producerRunId: String(producerRunId || ""),
    plan: "build/media_plan.json",
    planSha256: plan.sourcePlanSha256,
    planContentSha256: String(planContentSha256 || ""),
    flowId: FLOW_IDS.POOL_FIRST,
    flowIdentitySha256: plan.flowIdentitySha256,
    sourcePlanSha256: plan.sourcePlanSha256,
    sourceLedgerSha256: plan.sourceLedgerSha256,
    coverageProjectionVersion: plan.coverageProjectionVersion,
    coverageEntitiesSha256: plan.coverageEntitiesSha256,
    poolHash: seal.poolHash,
    rightsSnapshotSha256: seal.rightsSnapshotSha256,
    placementHash: EMPTY_PLACEMENT_HASH,
    providerPassMatrix: [{providerId: String(seal.providerId), passId: String(seal.passId), status: "complete", requests: []}],
    poolBatchComplete: true,
    poolSlices: structuredClone(seal.slices),
    overflowGaps: structuredClone(seal.overflowGaps || []),
    generatedAt: new Date(0).toISOString(),
    items,
    providerFailures: [],
  };
  batch.batchHash = computeBatchHash(batch);
  candidateBatchPoolBinding(batch);
  batch.candidateIdentityBinding = candidateBatchSemanticBinding(batch);
  return batch;
}

/** Run slice stages once each; durable per-slice checkpoints make a supervisor restart resumable. */
export async function consumePoolSlice({root = process.cwd(), episode, seal, plan, reviewDirectory, producerAgent, producerRunId, planContentSha256, runStage} = {}) {
  if (typeof runStage !== "function") throw new TypeError("pool stream consumers require a stage runner");
  validateSealedPoolSlice(seal, {episode, plan});
  const expectedReviewDirectory = poolStreamReviewDirectory(root, episode, seal.inputIdentitySha256, seal.sliceKey);
  if (path.resolve(reviewDirectory || "") !== path.resolve(expectedReviewDirectory)) throw new Error("pool stream consumer received a foreign review directory");
  if (!seal.candidates.length) return {ok: true, empty: true, consumerOrder: [...CONSUMER_ORDER]};
  const batch = redactPersistedSecrets(buildPoolSliceCandidateBatch({seal, plan, producerAgent, producerRunId, planContentSha256}), {root});
  batch.batchHash = computeBatchHash(batch);
  batch.candidateIdentityBinding = candidateBatchSemanticBinding(batch);
  fs.mkdirSync(expectedReviewDirectory, {recursive: true});
  const candidatesFile = path.join(expectedReviewDirectory, "candidates.json");
  const identityFile = path.join(expectedReviewDirectory, "candidate_identity.json");
  const existingBatch = readJson(candidatesFile);
  const existingIdentity = readJson(identityFile);
  let identityMatches = false;
  try { identityMatches = Boolean(existingBatch && existingIdentity && hashCanonical(existingIdentity) === hashCanonical(candidateBatchSemanticBinding(existingBatch))); } catch {}
  if (!existingBatch || existingBatch.batchHash !== batch.batchHash || computeBatchHash(existingBatch) !== batch.batchHash || !identityMatches) {
    writeJson(candidatesFile, batch);
    writeJson(identityFile, batch.candidateIdentityBinding);
  }
  const stateFile = path.join(path.dirname(expectedReviewDirectory), "consumer_state.json");
  const prior = readJson(stateFile);
  const state = prior?.schemaVersion === 1 && prior.sealSha256 === seal.sealSha256 && prior.batchHash === batch.batchHash
    ? prior
    : {schemaVersion: 1, kind: "pool-slice-consumer-state.v1", episode, inputIdentitySha256: seal.inputIdentitySha256, sliceKey: seal.sliceKey, sealSha256: seal.sealSha256, batchHash: batch.batchHash, steps: {}};
  state.steps ||= {};
  const routes = {
    S13: {script: "media:shortlist:stream", args: ["--episode", episode], outputs: ["pool_index.json", "pool_overflow.json", "shortlist.json"]},
    S14: {script: "history:strips:stream", args: ["--episode", episode], outputs: ["candidates.json"]},
    S15: {script: "media:review:llm:stream", args: ["--episode", episode], outputs: ["selections.json"]},
  };
  for (const stage of CONSUMER_ORDER) {
    const route = routes[stage], saved = state.steps?.[stage];
    const currentOutputs = route.outputs.map(relative => path.join(expectedReviewDirectory, relative));
    let reusable = saved?.status === "complete" && saved.outputs?.length === currentOutputs.length;
    if (reusable) for (let index = 0; index < currentOutputs.length; index += 1) {
      const recorded = saved.outputs[index];
      if (!fs.existsSync(currentOutputs[index]) || recorded?.path !== path.relative(root, currentOutputs[index]).replaceAll("\\", "/") || recorded.sha256 !== fileSha256(currentOutputs[index])) reusable = false;
    }
    if (reusable) continue;
    for (const later of CONSUMER_ORDER.slice(CONSUMER_ORDER.indexOf(stage))) delete state.steps[later];
    try {
      const result = await runStage(stage, {script: route.script, args: route.args, reviewDirectory: expectedReviewDirectory, seal, batch});
      if (result?.ok !== true) throw new Error(String(result?.error || `${stage} stream consumer failed`));
      const outputs = currentOutputs.map((file, index) => {
        if (!fs.existsSync(file)) throw new Error(`${stage} stream consumer did not write ${route.outputs[index]}`);
        return {path: path.relative(root, file).replaceAll("\\", "/"), sha256: null};
      });
      for (const output of outputs) output.sha256 = fileSha256(path.join(root, output.path));
      state.steps[stage] = {status: "complete", outputs, completedAt: new Date().toISOString()};
      writeJson(stateFile, state);
    } catch (error) {
      state.steps[stage] = {status: "failed", failure: redactSecretText(String(error?.message || error), {root}).slice(0, 500), failedAt: new Date().toISOString()};
      writeJson(stateFile, state);
      return {ok: false, fallback: "batch", failedStage: stage, error: state.steps[stage].failure, stateFile};
    }
  }
  state.status = "complete";
  state.completedAt = new Date().toISOString();
  writeJson(stateFile, state);
  return {ok: true, stateFile, batchHash: batch.batchHash, consumerOrder: [...CONSUMER_ORDER]};
}

function isInside(parent, candidate) {
  const relative = path.relative(path.resolve(parent), path.resolve(candidate));
  return relative !== "" && !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative);
}

/** Carry only verified S14 annotations from complete slice consumers into the final S12 batch. */
export function mergePoolSliceS14Annotations({root = process.cwd(), episode, inputIdentitySha256, batch, slices = []} = {}) {
  if (!batch || batch.episode !== episode || batch.batchHash !== computeBatchHash(batch)) throw new Error("pool slice annotation merge requires the exact complete S12 batch");
  const output = structuredClone(batch);
  const mediaRoot = path.resolve(root, "build", "runtime", "episode-media", String(episode).toUpperCase());
  let reusedCandidates = 0;
  const ordered = [...slices].filter(row => row?.reviewStatus === "s13-s15-stream-consumed").sort((a, b) => cmp(a.sliceKey, b.sliceKey));
  const already = new Map();
  for (const row of ordered) {
    try {
      if (!SHA256.test(String(row.sliceKey || "")) || !SHA256.test(String(row.sourceSealSha256 || "")) || !SHA256.test(String(row.artifactSha256 || ""))) continue;
      const reviewDirectory = poolStreamReviewDirectory(root, episode, inputIdentitySha256, row.sliceKey);
      const stateFile = path.join(path.dirname(reviewDirectory), "consumer_state.json");
      const miniCandidatesFile = path.join(reviewDirectory, "candidates.json");
      const miniIdentityFile = path.join(reviewDirectory, "candidate_identity.json");
      const shortlistFile = path.join(reviewDirectory, "shortlist.json");
      const selectionsFile = path.join(reviewDirectory, "selections.json");
      const artifactFile = path.resolve(root, row.artifactPath || "");
      if (!isInside(path.dirname(path.dirname(reviewDirectory)), artifactFile)) continue;
      if (!fs.existsSync(artifactFile) || fileSha256(artifactFile) !== row.artifactSha256) continue;
      const streamArtifact = readJson(artifactFile);
      if (streamArtifact?.kind !== "pool-slice-stream-artifact.v1" || streamArtifact.sourceSealSha256 !== row.sourceSealSha256 || streamArtifact.payloadSha256 !== row.payloadSha256 || hashCanonical(streamArtifact.payload) !== row.payloadSha256) continue;
      const mini = readJson(miniCandidatesFile), identity = readJson(miniIdentityFile), shortlist = readJson(shortlistFile), selections = readJson(selectionsFile), state = readJson(stateFile);
      if (!mini || mini.episode !== episode || mini.batchHash !== computeBatchHash(mini) || !identity || hashCanonical(identity) !== hashCanonical(candidateBatchSemanticBinding(mini)) ||
          shortlist?.batchHash !== mini.batchHash || selections?.batchHash !== mini.batchHash || state?.status !== "complete" || state?.sealSha256 !== row.sourceSealSha256 || state?.batchHash !== mini.batchHash) continue;
      let outputsCurrent = true;
      for (const step of ["S13", "S14", "S15"]) {
        const saved = state.steps?.[step];
        if (saved?.status !== "complete" || !Array.isArray(saved.outputs)) { outputsCurrent = false; break; }
        for (const savedOutput of saved.outputs) {
          const outputFile = path.resolve(root, savedOutput.path || "");
          if (!isInside(reviewDirectory, outputFile) || !fs.existsSync(outputFile) || fileSha256(outputFile) !== savedOutput.sha256) { outputsCurrent = false; break; }
        }
        if (!outputsCurrent) break;
      }
      if (!outputsCurrent) continue;
      for (const [name, miniRecord] of Object.entries(mini.items || {})) {
        const targetRecord = output.items?.[name];
        if (!targetRecord || targetRecord.allocationId !== miniRecord.allocationId) continue;
        for (const annotated of miniRecord.candidates || []) {
          const target = (targetRecord.candidates || []).find(candidate => candidate.id === annotated.id && candidate.contentSha256 === annotated.contentSha256 && candidate.rightsEvidenceSha256 === annotated.rightsEvidenceSha256);
          if (!target || !annotated.reviewEvidence || annotated.reviewEvidence.batchHash !== mini.batchHash || annotated.reviewEvidence.candidateId !== annotated.id) continue;
          const artifactField = target.mediaType === "video" ? "localStrip" : target.mediaType === "audio" ? "localWaveform" : target.mediaType === "model3d" ? "localTurntableContactSheet" : "localPreview";
          const artifactPath = path.resolve(root, annotated[artifactField] || "");
          if (!isInside(mediaRoot, artifactPath) || !fs.existsSync(artifactPath) || fileSha256(artifactPath) !== annotated.reviewEvidence.artifactSha256) continue;
          if (annotated.localReviewMedia) {
            const mediaPath = path.resolve(root, annotated.localReviewMedia);
            if (!isInside(mediaRoot, mediaPath) || !fs.existsSync(mediaPath) || (annotated.reviewEvidence.mediaSha256 && fileSha256(mediaPath) !== annotated.reviewEvidence.mediaSha256)) continue;
          }
          const key = `${name}\0${annotated.id}`;
          const priorHash = already.get(key);
          if (priorHash && priorHash !== annotated.reviewEvidence.artifactSha256) continue;
          restoreS14ProgressAnnotations(target, annotated);
          target.reviewEvidence.batchHash = batch.batchHash;
          already.set(key, target.reviewEvidence.artifactSha256);
          reusedCandidates += priorHash ? 0 : 1;
        }
      }
    } catch { /* an invalid/partial slice cache is inert; canonical S14 rematerializes it */ }
  }
  return {batch: output, reusedCandidates};
}
