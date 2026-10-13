import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {validate as validateSchema} from "../schema_check.mjs";
import {validateEditorialModelOptions,policyHash as editorialPolicyHash} from "../p_editorial_options.mjs";
import {loadChannelTargetLock} from "../p00_context.mjs";
import {schema,digest,contained,readJson,byRole,result} from "../p_stage_gate_common.mjs";

export function validateP00({context,outputs=[],phase="post"}={}) {
  const errors=[];
  if(phase==="pre")return result(errors);
  for(const [role,name] of [["run-config","RunConfigV1"],["input-set","PipelineInputSetV1"],["policy","PipelinePolicyV1"],["capability-snapshot","CapabilitySnapshotV1"],["retained-boundary","RetainedBoundaryV1"],["readiness","PReadinessV1"]]){
    const value=byRole(outputs,role);if(!value){errors.push(`P00 output ${role} is missing`);continue;}errors.push(...validateSchema(value,schema(name)).map(issue=>`${role}: ${issue}`));
  }
  const run=byRole(outputs,"run-config"),inputs=byRole(outputs,"input-set"),policy=byRole(outputs,"policy"),capability=byRole(outputs,"capability-snapshot"),boundary=byRole(outputs,"retained-boundary"),readiness=byRole(outputs,"readiness");
  if(run&&run.runId!==context.runId)errors.push("P00 RunConfigV1 runId is stale");
  if(run&&(!/^[0-9a-f]{64}$/.test(String(run.adoptedEngineTreeHash||""))||JSON.stringify(run.inputHashes)!==JSON.stringify(context.runConfig?.inputHashes)))errors.push("P00 RunConfigV1 frozen identity is incomplete or inconsistent");
  if(policy&&(policy.pipelineId!=="p00-p13-v1"||policy.gateMode!=="enforce"||policy.paidApiBudgetUsd!==0))errors.push("P00 policy must enforce the current zero-paid pipeline");
  try { loadChannelTargetLock({root:context.root,profile:context.profile}); }
  catch(error) { errors.push(`${error.code || "CHANNEL_TARGETS_LOCK_MISMATCH"}: ${error.message}`); }
  if(policy?.editorialModelOptions){try{const routing=readJson(contained(context.root,"build/config/llm_routing.json")),check=validateEditorialModelOptions(routing),group=routing.editorialModelOptions,taskSpecs=Object.fromEntries(group.tasks.map(name=>[name,routing.tasks[name]]));if(!check.ok||policy.editorialModelOptions.policyHash!==editorialPolicyHash(routing)||JSON.stringify(policy.editorialModelOptions.group)!==JSON.stringify(group)||JSON.stringify(policy.editorialModelOptions.taskSpecs)!==JSON.stringify(taskSpecs))errors.push("P00 editorial model option freeze differs from the current validated routing policy");}catch{errors.push("P00 editorial model option freeze cannot be validated against current routing");}}
  if(inputs&&(inputs.episodeId!==context.episode||inputs.jobId!==context.jobId))errors.push("P00 input set owner is stale");
  if(inputs){const roles=new Set();for(const file of inputs.files||[]){if(roles.has(file.role))errors.push(`P00 input role is duplicated: ${file.role}`);roles.add(file.role);try{const target=contained(context.root,file.path);if(!fs.lstatSync(target).isFile()||fs.lstatSync(target).isSymbolicLink())throw new Error();if(digest(target)!==file.sha256||fs.statSync(target).size!==file.bytes)errors.push(`P00 frozen input changed: ${file.role}`);}catch{errors.push(`P00 input is missing or unsafe: ${file.role}`);}}}
  if(boundary){if(boundary.episodeId!==context.episode||boundary.sourceJobId!==context.jobId)errors.push("P00 retained boundary owner is stale");const roles=new Set();for(const item of boundary.artifacts||[]){if(roles.has(item.role))errors.push(`P00 retained role is duplicated: ${item.role}`);roles.add(item.role);if(item.availability==="present"){try{const file=contained(context.root,item.path);if(!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink()||digest(file)!==item.sha256||fs.statSync(file).size!==item.bytes)errors.push(`retained artifact bytes changed: ${item.role}`);}catch{errors.push(`retained artifact is missing or unsafe: ${item.role}`);}}else if((boundary.requiredRoles||[]).includes(item.role))errors.push(`required retained artifact is absent: ${item.role}`);}}
  if(boundary?.availability!=="COMPLETE")errors.push("P00 requires a complete retained boundary");
  if(!capability||capability.profileId!==context.profile?.profileId||capability.engineCommit!==context.runConfig.engineCommit)errors.push("P00 capability snapshot binding is stale");
  if(readiness&&(readiness.status!=="PASS"||readiness.episodeId!==context.episode||readiness.runId!==context.runId||readiness.profileHash!==context.runConfig.profileHash||readiness.capabilityHash!==context.runConfig.capabilitySnapshotHash||readiness.routePolicyHash!==context.runConfig.policyHash||readiness.engineGateHash!==(context.runConfig.inputHashes?.["build/gate_manifest.json"]||context.runConfig.engineCommit)||readiness.inputSetHash!==`sha256:${crypto.createHash("sha256").update(JSON.stringify(inputs)).digest("hex")}`))errors.push("P00 readiness is missing or stale");
  return result(errors);
}
