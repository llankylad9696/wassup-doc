import {completeTransparentImageWorkOrder, transparentImageWorkOrderPlan, syncTransparentImageWorkOrders} from "./image_work_orders.mjs";

function requestsFromResolutions(resolutions, workOrderInputs) {
  if (!Array.isArray(resolutions)) throw new TypeError("P08 image work orders require the current resolution list");
  const selected = resolutions.filter(row => row?.selectedGeneratedResidualId);
  return selected.map(row => {
    if (row.terminalCode !== "RESOLVED") throw new TypeError(`P08 generated residual ${row.selectedGeneratedResidualId} is not a resolved selection`);
    const input = workOrderInputs?.[row.selectedGeneratedResidualId];
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError(`P08 generated residual ${row.selectedGeneratedResidualId} has no transparent-image packet and output binding`);
    if (typeof input.packetFile !== "string" || !input.packetFile.trim() || typeof input.artifactFile !== "string" || !input.artifactFile.trim()) {
      throw new TypeError(`P08 generated residual ${row.selectedGeneratedResidualId} requires packetFile and artifactFile`);
    }
    return {
      packetFile: input.packetFile,
      artifactFile: input.artifactFile,
      inputHashes: input.inputHashes || {},
      dependencies: input.dependencies || [],
      attemptPolicy: input.attemptPolicy || {maxAttempts: 1},
    };
  });
}

/** P08 adapter for resolved generation residuals; missing packet bindings fail closed. */
export function planP08TransparentImageWorkOrders({context, resolutions, workOrderInputs = {}} = {}) {
  if (!context?.root || !context?.episode || !context?.jobId) throw new TypeError("P08 image work orders require current root, episode, and job identity");
  return transparentImageWorkOrderPlan({
    root: context.root,
    episode: context.episode,
    stage: "P08",
    jobId: context.jobId,
    requests: requestsFromResolutions(resolutions, workOrderInputs),
  });
}

export function syncP08TransparentImageWorkOrders({context, resolutions, workOrderInputs = {}} = {}) {
  if (!context?.root || !context?.episode || !context?.jobId) throw new TypeError("P08 image work orders require current root, episode, and job identity");
  return syncTransparentImageWorkOrders({
    root: context.root,
    episode: context.episode,
    stage: "P08",
    jobId: context.jobId,
    requests: requestsFromResolutions(resolutions, workOrderInputs),
  });
}

export function completeP08TransparentImageWorkOrder(input = {}) {
  return completeTransparentImageWorkOrder(input);
}

