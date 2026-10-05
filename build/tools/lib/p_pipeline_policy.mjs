import {sha256Hex,canonicalizeForHash} from "./stage_input_fingerprint.mjs";
import {validateProductionLunaPolicy,lunaPolicyHash} from "./p_luna_routes.mjs";

export function buildPipelinePolicy({routing}={}) {
  const policy={schemaVersion:"PipelinePolicyV1",pipelineId:"p00-p13-v1",gateMode:"enforce",reasoningEffort:"medium",paidApiBudgetUsd:0,allowedDecisionModels:["claude-opus-5-5","gpt-6-luna"],maxStageConcurrency:1,maxProviderConcurrency:1,maxTransportAttempts:3,maxWideningRounds:2,maxEditorialRepairs:2,maxRenderAttempts:2,wordAlignmentOnly:true,retainFinalVideo:true};
  if(routing?.editorialModelOptions){const tasks=Object.fromEntries(routing.editorialModelOptions.tasks.map(name=>[name,routing.tasks[name]]));const group=routing.editorialModelOptions;policy.editorialModelOptions={group,taskSpecs:tasks,policyHash:sha256Hex(canonicalizeForHash({group,taskSpecs:tasks}))};}
  const lunaCheck=validateProductionLunaPolicy(routing);if(!lunaCheck.ok)throw new Error(lunaCheck.reason);
  policy.productionLunaTransport={group:lunaCheck.group,taskSpecs:lunaCheck.taskSpecs,policyHash:lunaPolicyHash(lunaCheck)};
  return policy;
}
