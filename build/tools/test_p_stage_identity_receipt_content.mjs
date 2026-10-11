// A rerun of a completed stage that produces identical outputs must not change the next stage's input identity
// (2026-10-11: P00 reruns rewrote receipts/P00.json with new attempt ids, P01's identity changed inside the same run,
// and P01/P02 blocked on a non-retryable STALE_CHECKPOINT). A real output change must still change it.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {computePStageInputIdentity} from "./lib/stage_retry_store.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("p-identity-receipt-");
try {
  const episodeId = `EP${900}`, receiptFile = path.join(root, `build/runtime/pipeline/${episodeId}/receipts/P00.json`);
  fs.mkdirSync(path.dirname(receiptFile), {recursive: true});
  const receipt = (stageRunId, sha) => ({stageId: "P00", stageRunId, completedAt: new Date().toISOString(),
    outputs: [{role: "policy", sha256: `sha256:${sha.repeat(64)}`}, {role: "inputs", sha256: `sha256:${"b".repeat(64)}`}]});
  const job = {jobId: "fixture-job", episode: episodeId, revision: 1, pipelineId: "p00-p13-v1", inputs: {}};
  const identity = () => computePStageInputIdentity({root, episodeId, stageId: "P01", job});
  fs.writeFileSync(receiptFile, JSON.stringify(receipt("run-a", "a")));
  const first = identity();
  fs.writeFileSync(receiptFile, JSON.stringify({...receipt("run-b", "a"), attempt: 2}, null, 2));
  assert.equal(identity(), first, "identical outputs in a rewritten receipt keep the downstream identity");
  fs.writeFileSync(receiptFile, JSON.stringify(receipt("run-c", "c")));
  assert.notEqual(identity(), first, "a changed upstream output changes the downstream identity");
  fs.writeFileSync(receiptFile, "{not json");
  const unreadable = identity();
  fs.writeFileSync(receiptFile, "{still not json");
  assert.notEqual(identity(), unreadable, "an unreadable receipt falls back to its bytes (fail closed)");
  console.log("test_p_stage_identity_receipt_content: PASS");
} finally {
  removeTempDirSafe(root);
}
