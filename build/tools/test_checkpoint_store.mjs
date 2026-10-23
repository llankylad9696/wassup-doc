import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {openCheckpointStore, CHECKPOINT_MAX_ATTEMPTS} from "./lib/checkpoint_store.mjs";
import {computeWorkUnitKey} from "./lib/work_unit_key.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("checkpoint-store-");
const hash = value => `sha256:${crypto.createHash("sha256").update(value).digest("hex")}`;
const runId = `run-v1-${"a".repeat(64)}`;
const inputHashes = {script: hash("script-v1")};
const workUnitId = computeWorkUnitKey({runId, stageId: "S12", unitType: "query-page", unitId: "q/page-1", producerVersion: "test-v1", inputHashes});
const store = openCheckpointStore({root, runId});
const initial = {runId, workUnitId, inputHashes, status: "running", attempt: 1, retryClass: "transport"};

try {
  assert.equal(store.readCheckpoint(workUnitId), null);
  assert.deepEqual(store.writeCheckpoint(workUnitId, initial), initial);
  assert.deepEqual(store.writeCheckpoint(workUnitId, initial), initial);
  const complete = store.completeCheckpoint(workUnitId, hash("manifest"));
  assert.equal(complete.status, "completed");
  assert.deepEqual(store.recoverCheckpoint(workUnitId), {status: "completed", action: "DO_NOT_REPLAY", checkpoint: complete});
  assert.deepEqual(store.completeCheckpoint(workUnitId, hash("manifest")), complete);
  assert.throws(() => store.completeCheckpoint(workUnitId, hash("different")), /STALE_CHECKPOINT/);
  assert.equal(store.readCheckpoint(`work-v1-${"b".repeat(64)}`), null);

  const retryId = computeWorkUnitKey({runId, stageId: "S12", unitType: "candidate-check", unitId: "candidate-1", producerVersion: "test-v1", inputHashes});
  store.writeCheckpoint(retryId, {...initial, workUnitId: retryId});
  const recovered = store.recoverCheckpoint(retryId);
  assert.equal(recovered.status, "pending");
  assert.equal(recovered.action, "RETRY");
  assert.equal(recovered.checkpoint.attempt, 2);
  store.writeCheckpoint(retryId, {...recovered.checkpoint, status: "running"});
  store.writeCheckpoint(retryId, {...recovered.checkpoint, status: "running", attempt: CHECKPOINT_MAX_ATTEMPTS});
  const exhausted = store.recoverCheckpoint(retryId);
  assert.equal(exhausted.status, "terminal");
  assert.equal(exhausted.action, "DO_NOT_REPLAY");

  assert.deepEqual(store.recoverCheckpoint(`work-v1-${"c".repeat(64)}`), {status: "STALE_CHECKPOINT", action: "REOPEN_CHECKPOINT", checkpoint: null});
  const stageKey = computeWorkUnitKey({runId, stageId: "P11", unitType: "chapter", unitId: "one", producerVersion: "test-v1", inputHashes});
  const stageStore = openCheckpointStore({root, runId, stageId: "P11"});
  assert.equal(stageStore.writeCheckpoint(stageKey, {...initial, workUnitId: stageKey}).stageId, "P11");
  assert.equal(stageStore.readCheckpoint(stageKey).stageId, "P11");
  assert.throws(() => openCheckpointStore({root, runId, stageId: "P10"}).readCheckpoint(stageKey), /STALE_CHECKPOINT/);
  const saved = fs.readFileSync(path.join(root, "build", "runtime", "checkpoints", runId, `${workUnitId}.json`), "utf8");
  assert.match(saved, /outputManifestHash/);
  assert.doesNotMatch(saved, /media bytes|sourceUrl|secret/i);
  // Provider pages are keyed as P04 work so later stages reuse them: a stage-bound P05 store refuses a P04-stamped record, a
  // stage-neutral store (what dispatchProviderSearch now gives the shared frontier) reads it (EP001 P05 2026-10-22 23:30Z).
  const pageId = computeWorkUnitKey({runId, stageId: "P04", unitType: "provider-page", unitId: "shared/page-1", producerVersion: "test-v1", inputHashes});
  openCheckpointStore({root, runId, stageId: "P04"}).writeCheckpoint(pageId, {runId, workUnitId: pageId, inputHashes, status: "running", attempt: 1, retryClass: "transport"});
  assert.throws(() => openCheckpointStore({root, runId, stageId: "P05"}).readCheckpoint(pageId), /stored checkpoint stage differs/);
  assert.equal(openCheckpointStore({root, runId}).readCheckpoint(pageId).stageId, "P04");
  const adapters = fs.readFileSync(new URL("./lib/p_media_adapters.mjs", import.meta.url), "utf8");
  assert.equal((adapters.match(/checkpointStore:context\.checkpointStore/g) || []).length, 0, "every provider-frontier entry uses frontierCheckpointStore");
  const {frontierCheckpointStore} = await import("./lib/p_media_adapters.mjs");
  const neutral = await frontierCheckpointStore({root, runId, checkpointStore: openCheckpointStore({root, runId, stageId: "P05"})});
  assert.equal(neutral.stageId, null);
  assert.equal(neutral.readCheckpoint(pageId).stageId, "P04");
  console.log("CHECKPOINT STORE PASS: atomic persistence, stable completion reuse, stale rejection, bounded retry, and terminal recovery");
} finally {
  removeTempDirSafe(root);
}
