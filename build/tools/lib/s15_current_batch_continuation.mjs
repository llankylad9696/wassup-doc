import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import {computeBatchHash} from "./batch_hash.mjs";
import {s15ExactCanonicalSha256, s15ExactParentAssignmentSha256} from "./s15_exact_assignment_merge.mjs";
import {ensureWorkOrders, makeWorkOrder} from "./work_orders.mjs";
import {assertInside} from "./files.mjs";

/**
 * Provider-free continuation identity for a completed source successor whose parent
 * selection checkpoint has moved on.  The source successor is historical input only;
 * it is never rewritten or rebound.  This boundary seals the actual current candidate,
 * selection and parent-snapshot bytes so the restored-residual supervisor can continue
 * from the state that exists now rather than replaying the old source frontier.
 */
export const S15_CURRENT_BATCH_CONTINUATION_SCHEMA_VERSION = 1;
export const S15_CURRENT_BATCH_CONTINUATION_KIND = "s15-current-batch-restored-residual-continuation-v1";
export const S15_CURRENT_BATCH_CONTINUATION_PURPOSE = "restored-residual";

const SHA256 = /^[a-f0-9]{64}$/i;
const text = value => String(value ?? "").trim();
const lower = value => text(value).toLowerCase();
const canonical = value => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
};
const digest = value => crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const fileSha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function fail(message) {
  throw new Error(`s15 current-batch continuation: ${message}`);
}

function inside(root, relativePath) {
  if (!text(relativePath)) fail(`path is foreign: ${relativePath}`);
  try {
    const target=assertInside(root,path.resolve(root,text(relativePath).replaceAll("\\", "/")));
    if(target===path.resolve(root)) fail(`path is foreign: ${relativePath}`);
    return target;
  } catch { fail(`path is foreign: ${relativePath}`); }
}

function relative(root, file) {
  return path.relative(root, file).replaceAll("\\", "/");
}

function readJson(root, relativePath, label) {
  const file = inside(root, relativePath);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) fail(`${label} is missing`);
  try {
    const raw = fs.readFileSync(file, "utf8");
    return {file, path: relative(root, file), sha256: fileSha(file), value: JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw)};
  } catch (error) {
    fail(`${label} is unreadable: ${error.message}`);
  }
}

function assertHash(value, label) {
  if (!SHA256.test(text(value))) fail(`${label} is not a sha256`);
  return lower(value);
}

function validateSourceManifest({root, sourceManifest, sourceManifestPath, sourceManifestSha256}) {
  const episode = text(sourceManifest?.episode).toUpperCase();
  if (!/^EP\d{3,}$/.test(episode) || sourceManifest?.schemaVersion !== 2 || sourceManifest.kind !== "s15-exact-deficiency-successor" || sourceManifest.sourceOnly !== true ||
      sourceManifest.status !== "source-activated" || sourceManifest.stage !== "S15" ||
      sourceManifest.execution?.newOnlyFrontierStatus !== "solver-complete" || sourceManifest.transmission?.opened !== false ||
      Number(sourceManifest.transmission?.providerCalls || 0) !== 0 || Number(sourceManifest.transmission?.networkRequests || 0) !== 0 ||
      !new RegExp(`^S15R-${episode}-[A-Za-z0-9._:-]{8,200}$`).test(text(sourceManifest.recoveryId)))
    fail("completed source successor is not a closed solver-complete generation");
  const sourceSha = fileSha(sourceManifestPath);
  if (sourceManifestSha256 && sourceSha !== lower(sourceManifestSha256)) fail("completed source successor bytes drifted");
  const sourceBatch = assertHash(sourceManifest.current?.batchHash || sourceManifest.execution?.resultingBatchHash, "source successor batch hash");
  const sourceFrontier = assertHash(sourceManifest.frontierDigest, "source successor frontier digest");
  const sourceToken = text(sourceManifest.recoveryToken);
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(sourceToken)) fail("completed source successor recovery token is malformed");
  return {sourceSha, sourceBatch, sourceFrontier, sourceToken, episode};
}

function snapshotProjection(snapshot) {
  return {
    episode: text(snapshot.episode),
    historicalBatchHash: lower(snapshot.historicalBatchHash),
    manifestSha256: lower(snapshot.parentManifest?.sha256),
    historicalProvisionalEdges: snapshot.historicalProvisionalEdges,
    parentResidual: snapshot.parentResidual,
  };
}

function chooseSnapshot({root, snapshotPath, batchHash, episode}) {
  if (snapshotPath) {
    const selected = readJson(root, snapshotPath, "parent assignment snapshot");
    if (lower(selected.value.currentBatchHash) !== batchHash) fail("parent assignment snapshot belongs to another batch");
    return selected;
  }
  const directory = path.dirname(inside(root, "assets/history/_review/candidates.json"));
  const rows = fs.readdirSync(directory)
    .filter(name => /^s15_parent_assignment_snapshot\.v\d+\.json$/i.test(name))
    .map(name => {
      const version = Number(name.match(/\.v(\d+)\.json$/i)?.[1] || 0);
      try {
        const selected = readJson(root, relative(root, path.join(directory, name)), "parent assignment snapshot");
        return selected.value?.kind === "s15-parent-assignment-snapshot-v1" && Number(selected.value?.schemaVersion) === 1 &&
          selected.value?.episode === episode && lower(selected.value?.currentBatchHash) === batchHash
          ? {...selected, version} : null;
      } catch { return null; }
    })
    .filter(Boolean)
    .sort((a, b) => b.version - a.version || a.path.localeCompare(b.path));
  if (!rows.length) fail("no current-batch parent assignment snapshot is available");
  return rows[0];
}

function collectDeclaredEpisodes(value, output = []) {
  if (!value || typeof value !== "object") return output;
  if (Array.isArray(value)) {
    for (const entry of value) collectDeclaredEpisodes(entry, output);
    return output;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (key.toLowerCase() === "episode") output.push(text(entry).toUpperCase());
    collectDeclaredEpisodes(entry, output);
  }
  return output;
}

function validateCurrentState({root, sourceManifest, candidatesPath, selectionsPath, snapshotPath}) {
  const candidates = readJson(root, candidatesPath, "current candidates");
  const selections = readJson(root, selectionsPath, "current selections");
  const batchHash = assertHash(candidates.value?.batchHash, "current candidate batch hash");
  if (computeBatchHash(candidates.value).toLowerCase() !== batchHash) fail("current candidate batch hash does not reproduce its bytes");
  const episode = text(sourceManifest?.episode).toUpperCase();
  if (text(candidates.value?.episode).toUpperCase() !== episode) fail("current state is foreign to the completed source episode");
  const declaredSelectionEpisodes = collectDeclaredEpisodes(selections.value);
  if (declaredSelectionEpisodes.some(selectionEpisode => selectionEpisode !== episode))
    fail("current selections are foreign to the completed source episode");
  const selectionBatchBindings = [selections.value?.batchHash, selections.value?.assignmentState?.candidateBatchHash];
  if (selectionBatchBindings.some(binding => !text(binding) || lower(binding) !== batchHash))
    fail("current selections are foreign to the candidate batch");
  const sourceBatch = assertHash(sourceManifest.current?.batchHash || sourceManifest.execution?.resultingBatchHash, "source successor batch hash");
  if (sourceBatch !== batchHash) fail("current candidate batch differs from completed source successor batch");
  const snapshot = chooseSnapshot({root, snapshotPath, batchHash, episode});
  const snapshotValue = snapshot.value;
  if (snapshotValue?.kind !== "s15-parent-assignment-snapshot-v1" || Number(snapshotValue?.schemaVersion) !== 1 ||
      snapshotValue?.episode !== episode || snapshotValue?.stage !== "S15" || lower(snapshotValue.currentBatchHash) !== batchHash)
    fail("parent assignment snapshot is malformed or foreign");
  const snapshotParentSha = assertHash(snapshotValue.parentAssignmentSha256, "parent snapshot assignment hash");
  if (s15ExactCanonicalSha256(snapshotProjection(snapshotValue)).toLowerCase() !== snapshotParentSha)
    fail("parent assignment snapshot projection hash is stale");
  const selectionParentSha = s15ExactParentAssignmentSha256(selections.value).toLowerCase();
  return {
    batchHash,
    candidates,
    selections,
    snapshot,
    episode,
    selectionParentSha,
    snapshotParentSha,
  };
}

function writeAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const bytes = `${JSON.stringify(canonical(value), null, 2)}\n`;
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, bytes);
  fs.renameSync(temporary, file);
  return {path: file, sha256: digestBytes(bytes)};
}

function digestBytes(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function validateExisting({root, file, expected}) {
  const existing = readJson(root, relative(root, file), "fresh current-batch continuation");
  const value = existing.value;
  const identity = {
    episode: value?.episode,
    sourceManifestSha256: value?.source?.manifestSha256,
    batchHash: value?.current?.batchHash,
    candidatesSha256: value?.current?.candidatesSha256,
    selectionsSha256: value?.current?.selectionsSha256,
    selectionParentAssignmentSha256: value?.current?.parentAssignmentSha256,
    snapshotPath: value?.current?.parentAssignmentSnapshotPath,
    snapshotSha256: value?.current?.parentAssignmentSnapshotSha256,
    snapshotParentAssignmentSha256: value?.current?.parentAssignmentSnapshotParentAssignmentSha256,
  };
  if (value?.kind !== S15_CURRENT_BATCH_CONTINUATION_KIND || value?.schemaVersion !== S15_CURRENT_BATCH_CONTINUATION_SCHEMA_VERSION ||
      value?.status !== "prepared" || value?.episode !== expected.episode || value?.stage !== "S15" ||
      value?.transmission?.opened !== false || Number(value?.transmission?.providerCalls || 0) !== 0 || Number(value?.transmission?.networkRequests || 0) !== 0 ||
      JSON.stringify(identity) !== JSON.stringify(expected)) fail("existing fresh continuation is foreign or drifted");
  return {manifest: value, manifestPath: existing.path, manifestSha256: existing.sha256, idempotent: true};
}

/**
 * Create (or reopen idempotently) one fresh, provider-free current-batch continuation.
 * The only durable write is the new continuation manifest and, when `jobId` is supplied,
 * its single typed reconcile work order.  No source/review/provider order is synthesized.
 */
export function prepareS15CurrentBatchContinuation({
  root = process.cwd(),
  sourceManifestPath,
  sourceManifestSha256 = null,
  candidatesPath = "assets/history/_review/candidates.json",
  selectionsPath = "assets/history/_review/selections.json",
  snapshotPath = null,
  outputPath = null,
  jobId = null,
  recoveryToken = null,
  now = () => new Date().toISOString(),
} = {}) {
  if (!text(sourceManifestPath)) fail("completed source successor manifest path is required");
  const source = readJson(root, sourceManifestPath, "completed source successor");
  const sourceIdentity = validateSourceManifest({root, sourceManifest: source.value, sourceManifestPath: source.file, sourceManifestSha256});
  const current = validateCurrentState({root, sourceManifest: source.value, candidatesPath, selectionsPath, snapshotPath});
  const snapshotPathValue = current.snapshot.path;
  const expectedIdentity = {
    episode: current.episode,
    sourceManifestSha256: sourceIdentity.sourceSha,
    batchHash: current.batchHash,
    candidatesSha256: current.candidates.sha256,
    selectionsSha256: current.selections.sha256,
    selectionParentAssignmentSha256: current.selectionParentSha,
    snapshotPath: snapshotPathValue,
    snapshotSha256: current.snapshot.sha256,
    snapshotParentAssignmentSha256: current.snapshotParentSha,
  };
  const identityDigest = digest({
    kind: S15_CURRENT_BATCH_CONTINUATION_KIND,
    source: {manifestPath: source.path, manifestSha256: sourceIdentity.sourceSha, recoveryId: source.value.recoveryId, frontierDigest: sourceIdentity.sourceFrontier},
    current: expectedIdentity,
  });
  const recoveryId = `S15R-${current.episode}-${identityDigest.slice(0, 32)}`;
  const token = text(recoveryToken) || `s15-current-${identityDigest.slice(0, 48)}`;
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(token) || token === sourceIdentity.sourceToken) fail("fresh continuation token is malformed or reuses the source token");
  const frontierDigest = digest({kind: S15_CURRENT_BATCH_CONTINUATION_KIND, identityDigest, recoveryId, recoveryToken: token});
  const targetPath = outputPath || `assets/history/_review/s15_current_batch_continuation.${recoveryId}.json`;
  const target = inside(root, targetPath);
  if (fs.existsSync(target)) return validateExisting({root, file: target, expected: expectedIdentity});

  const order = jobId ? makeWorkOrder({
    root,
    episode: current.episode,
    stage: "S15",
    type: "RECONCILE_S15_CURRENT_BATCH_CONTINUATION",
    inputs: {
      batchHash: current.batchHash,
      recoveryId,
      recoveryToken: token,
      purpose: S15_CURRENT_BATCH_CONTINUATION_PURPOSE,
      frontierDigest,
      sourceSuccessorManifestPath: source.path,
      sourceSuccessorManifestSha256: sourceIdentity.sourceSha,
      sourceRecoveryId: source.value.recoveryId,
      sourceFrontierDigest: sourceIdentity.sourceFrontier,
      candidatesPath: current.candidates.path,
      candidatesSha256: current.candidates.sha256,
      selectionsPath: current.selections.path,
      selectionsSha256: current.selections.sha256,
      parentAssignmentSha256: current.selectionParentSha,
      parentAssignmentSnapshotPath: snapshotPathValue,
      parentAssignmentSnapshotSha256: current.snapshot.sha256,
      parentAssignmentSnapshotParentAssignmentSha256: current.snapshotParentSha,
      exactCurrentBatch: true,
      networkAllowed: false,
      transmissionOpened: false,
      providerCalls: 0,
      networkRequests: 0,
    },
    inputHashes: {
      [source.path]: sourceIdentity.sourceSha,
      [current.candidates.path]: current.candidates.sha256,
      [current.selections.path]: current.selections.sha256,
      [snapshotPathValue]: current.snapshot.sha256,
    },
    dependencies: [],
    allowedCapabilities: ["s15-restored-residual-reconciler"],
    completionContract: {
      validation: "s15-current-batch-continuation-v1",
      exactCurrentBatchRequired: true,
      sourceSuccessorImmutable: true,
      networkForbidden: true,
      providerCalls: 0,
      broadReplayForbidden: true,
    },
    attemptPolicy: {maxAttempts: 1},
  }) : null;
  const store = order
    ? ensureWorkOrders({root, episode: current.episode, jobId, activeBatchHash: current.batchHash, recoveryToken: token, orders: [order]})
    : null;
  const orderIds = order ? [order.id] : [];
  const orderDigest = orderIds.length ? digest(orderIds) : null;
  const manifest = {
    schemaVersion: S15_CURRENT_BATCH_CONTINUATION_SCHEMA_VERSION,
    kind: S15_CURRENT_BATCH_CONTINUATION_KIND,
    status: "prepared",
    episode: current.episode,
    stage: "S15",
    purpose: S15_CURRENT_BATCH_CONTINUATION_PURPOSE,
    recoveryId,
    recoveryToken: token,
    frontierDigest,
    source: {
      manifestPath: source.path,
      manifestSha256: sourceIdentity.sourceSha,
      recoveryId: source.value.recoveryId,
      frontierDigest: sourceIdentity.sourceFrontier,
      immutable: true,
    },
    current: {
      batchHash: current.batchHash,
      candidatesPath: current.candidates.path,
      candidatesSha256: current.candidates.sha256,
      selectionsPath: current.selections.path,
      selectionsSha256: current.selections.sha256,
      parentAssignmentSha256: current.selectionParentSha,
      parentAssignmentSnapshotPath: snapshotPathValue,
      parentAssignmentSnapshotSha256: current.snapshot.sha256,
      parentAssignmentSnapshotParentAssignmentSha256: current.snapshotParentSha,
    },
    scope: {
      exactCurrentBatch: true,
      broadReplayForbidden: true,
      adaptiveWidening: false,
      providerFree: true,
      sourceReplayForbidden: true,
    },
    workOrders: {
      path: jobId ? relative(root, path.join(root, "production", "jobs", jobId, "work_orders.json")) : null,
      ids: orderIds,
      orderCount: orderIds.length,
      orderDigest,
    },
    transmission: {opened: false, authorized: false, provider: null, providerCalls: 0, networkRequests: 0},
    createdAt: now(),
  };
  const written = writeAtomic(target, manifest);
  return {
    ok: true,
    status: "fresh-current-batch-continuation-ready",
    manifest,
    manifestPath: relative(root, target),
    manifestSha256: written.sha256,
    orderIds,
    orderDigest,
    store,
    providerCalls: 0,
    networkRequests: 0,
    transmissionOpened: false,
    idempotent: false,
  };
}
