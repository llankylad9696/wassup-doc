import path from "node:path";
import {resolveApprovedProfile,assessP00Currency} from "./p00_context.mjs";

export function buildPGateContext({root,episode,jobId,runId,stageId,stageRunId,receipt,phase="post",context:sourceContext=null,outputs=[]}={}) {
  const base=sourceContext||{root:path.resolve(root),episode,jobId,runId,stageId,stageRunId,paths:{base:path.join(root,"build/runtime/pipeline",episode),receipts:path.join(root,"build/runtime/pipeline",episode,"receipts"),run:path.join(root,"build/runtime/pipeline",episode,"runs",runId)}};
  if(stageId==="P00"){
    const config=outputs.find(row=>row.role==="run-config")?.payload||base.runConfig;
    const policy=outputs.find(row=>row.role==="policy")?.payload||base.policy;
    const capabilitySnapshot=outputs.find(row=>row.role==="capability-snapshot")?.payload||base.capabilitySnapshot;
    const rootPath=path.resolve(root||base.root),inputSet=outputs.find(row=>row.role==="input-set")?.payload;
    let profile=base.profile||null;if(!profile&&inputSet?.profileId)profile=resolveApprovedProfile({root:rootPath,profileId:inputSet.profileId}).profile;
    return {...base,root:rootPath,episode,jobId,runId,stageId,stageRunId,runConfig:config,policy,capabilitySnapshot,profile,policyHash:config?.policyHash||null,capabilitySnapshotHash:config?.capabilitySnapshotHash||null,inputHashes:config?.inputHashes||{},adoptedEngineTreeHash:config?.adoptedEngineTreeHash||null,receipt,phase};
  }
  const assessment=assessP00Currency({root:root||base.root,episode:episode||base.episode,runId:runId||base.runId});
  if(!assessment.ok)throw Object.assign(new Error(`P00 context is stale: ${assessment.errors.join("; ")}`),{code:assessment.code||"STALE_CHECKPOINT"});
  const bound=assessment.context;
  return {...base,root:path.resolve(root||base.root),episode:episode||base.episode,jobId:jobId||base.jobId,runId:runId||base.runId,stageId:stageId||base.stageId,stageRunId:stageRunId||base.stageRunId,runConfig:bound.runConfig,policy:bound.policy,capabilitySnapshot:bound.capabilitySnapshot,profile:bound.profile,policyHash:bound.runConfig.policyHash,capabilitySnapshotHash:bound.runConfig.capabilitySnapshotHash,retainedBoundary:bound.retainedBoundary,inputHashes:bound.inputHashes,adoptedEngineTreeHash:bound.runConfig.adoptedEngineTreeHash,contextHash:bound.contextHash,receipt,phase};
}
