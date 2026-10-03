import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {openCheckpointStore} from "./lib/checkpoint_store.mjs";
import {allocationKey, candidateCheckKey, openProviderFrontier, queryPageKey} from "./lib/provider_frontier.mjs";
import {openRenderFrontier, renderNodeKey} from "./lib/render_frontier.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const hash = value => `sha256:${crypto.createHash("sha256").update(value).digest("hex")}`;
const runId = `run-v1-${"d".repeat(64)}`;
const root = makeTestTempDir("idempotency-");
const inputHashes = {plan: hash("plan-v1"), source: hash("source-v1")};
const base = {runId, inputHashes};

try {
  const page = { ...base, queryVariantId: "query-a", pageKey: "cursor-a" };
  assert.equal(queryPageKey(page), queryPageKey({...page}));
  assert.notEqual(queryPageKey(page), queryPageKey({...page, inputHashes: {...inputHashes, source: hash("source-v2")}}));
  assert.equal(candidateCheckKey({...base, candidateId: "candidate-a", checkId: "technical-v1"}), candidateCheckKey({...base, candidateId: "candidate-a", checkId: "technical-v1"}));
  assert.notEqual(candidateCheckKey({...base, candidateId: "candidate-a", checkId: "technical-v1"}), candidateCheckKey({...base, candidateId: "candidate-a", checkId: "technical-v2"}));
  assert.equal(allocationKey({...base, allocationId: "beat-a"}), allocationKey({...base, allocationId: "beat-a"}));
  assert.notEqual(allocationKey({...base, allocationId: "beat-a"}), allocationKey({...base, allocationId: "beat-b"}));

  const provider = openProviderFrontier({root, runId});
  const pageRecord = {runId, inputHashes, status: "completed", attempt: 1, retryClass: "none", outputManifestHash: hash("page-output")};
  provider.recordPage(page, pageRecord);
  const page2 = {...page, pageKey: "cursor-b"};
  assert.equal(provider.nextPageWork([page, page2]).pageKey, "cursor-b");
  assert.equal(provider.resumeFrontier([page, page2]).completedCount, 1);

  const renderNodes = [
    {nodeId: "root-node", inputHashes, dependsOn: []},
    {nodeId: "child-node", inputHashes, dependsOn: ["root-node"]},
  ];
  assert.equal(renderNodeKey({...base, nodeId: "root-node"}), renderNodeKey({...base, nodeId: "root-node"}));
  assert.notEqual(renderNodeKey({...base, nodeId: "root-node"}), renderNodeKey({...base, nodeId: "root-node", inputHashes: {...inputHashes, plan: hash("plan-v2")}}));
  const render = openRenderFrontier({root, runId, nodes: renderNodes});
  assert.equal(render.nextRenderNode().nodeId, "root-node");
  const rootNode = render.nodes[0];
  render.recordRenderNode(rootNode.nodeId, {runId, inputHashes, status: "completed", attempt: 1, retryClass: "none", outputManifestHash: hash("render-root")});
  assert.equal(render.resumeRenderFrontier().next.nodeId, "child-node");
  assert.deepEqual(render.resumeRenderFrontier().completedNodeIds, ["root-node"]);

  const emptyStore = openCheckpointStore({root, runId});
  assert.equal(emptyStore.readCheckpoint(queryPageKey({...page, pageKey: "never-run"})), null);
  console.log("IDEMPOTENCY KEYS PASS: stable page/candidate/allocation/render identities and first-incomplete crash resume");
} finally {
  removeTempDirSafe(root);
}
