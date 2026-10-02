import {computeWorkUnitKey} from "./work_unit_key.mjs";
import {openCheckpointStore} from "./checkpoint_store.mjs";

export function renderNodeKey(input = {}) {
  if (typeof input.nodeId !== "string" || !input.nodeId.trim()) throw new TypeError("renderNodeKey requires nodeId");
  return computeWorkUnitKey({
    runId: input.runId,
    stageId: input.stageId || "render",
    unitType: "render-node",
    unitId: input.nodeId,
    producerVersion: input.producerVersion || "render-frontier-v1",
    inputHashes: input.inputHashes,
  });
}

export function openRenderFrontier({root, runId, nodes} = {}) {
  if (!Array.isArray(nodes)) throw new TypeError("render frontier nodes must be an array");
  const store = openCheckpointStore({root, runId});
  const work = nodes.map(node => ({...node, workUnitId: renderNodeKey({...node, runId})}));
  const byId = new Map(work.map(node => [node.nodeId, node]));
  if (byId.size !== work.length) throw new TypeError("render frontier node IDs must be unique");
  function nextRenderNode() {
    for (const node of work) {
      const dependencies = Array.isArray(node.dependsOn) ? node.dependsOn : [];
      if (dependencies.some(id => !byId.has(id))) throw new Error(`render node ${node.nodeId} has an unknown dependency`);
      if (dependencies.some(id => store.readCheckpoint(byId.get(id).workUnitId)?.status !== "completed")) continue;
      const checkpoint = store.readCheckpoint(node.workUnitId);
      if (checkpoint?.status === "completed" || checkpoint?.status === "terminal") continue;
      return {...node, checkpoint};
    }
    return null;
  }
  function recordRenderNode(nodeId, record) {
    const node = byId.get(nodeId);
    if (!node) throw new TypeError(`unknown render node: ${nodeId}`);
    return store.writeCheckpoint(node.workUnitId, {...record, runId, workUnitId: node.workUnitId});
  }
  function resumeRenderFrontier() {
    const next = nextRenderNode();
    return {next, completedNodeIds: work.filter(node => store.readCheckpoint(node.workUnitId)?.status === "completed").map(node => node.nodeId)};
  }
  return Object.freeze({store, nodes: work, nextRenderNode, recordRenderNode, resumeRenderFrontier});
}
