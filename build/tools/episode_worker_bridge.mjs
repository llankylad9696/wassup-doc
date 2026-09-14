#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { createReviewPacket, runAgentSpaceModelTask, runModelTask } from "./lib/model_worker_pool.mjs";
import { executeOpenCodeWorker } from "./lib/opencode_worker_executor.mjs";
import { executeAgentSpaceWorker } from "./lib/agent_space_worker_executor.mjs";
import { build1ExecutionMetadata, isBuild1Scoped, isDeterministicWork, resolveWorkerModel, validateBuild1Task } from "./lib/build1_sol_authority.mjs";
import { normalizeWorkerPromptVersion } from "./lib/worker_prompt_identity.mjs";

const args=process.argv.slice(2), value=n=>{const i=args.indexOf(n);return i<0?null:args[i+1]}, taskFile=value("--task"), output=value("--output");
if(!taskFile||!output) throw new Error("episode_worker_bridge requires --task and --output");
const task=JSON.parse(fs.readFileSync(taskFile,"utf8"));
const root=process.cwd(), workerPolicy=JSON.parse(fs.readFileSync(path.join(root,"build/config/worker_orchestration.json"),"utf8"));
const digest=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const build1Scoped=isBuild1Scoped(task), build1Deterministic=build1Scoped&&isDeterministicWork(task), build1Worker=resolveWorkerModel(task.build1WorkerModel||task.workerModel||task.worker||task.model), build1InputHashes=Object.fromEntries((task.inputEvidence||[]).map(row=>[String(row?.path||"").replaceAll("\\","/"),row?.sha256]).filter(([key,value])=>key&&value));
const build1Check=build1Scoped ? validateBuild1Task({root,task,expectedInputHashes:build1InputHashes,workerModel:build1Worker,requireWorker:!build1Deterministic}) : null;
if(build1Scoped && !build1Check.ok){
  fs.mkdirSync(path.dirname(output),{recursive:true});
  fs.writeFileSync(output,`${JSON.stringify({ok:false,classification:"build1-authority-invalid",code:build1Check.code||"BUILD1_AUTHORITY_INVALID",error:build1Check.reason||"Build-1 authority rejected",build1Authority:build1Check.authority||task.build1Authority||null,build1:build1ExecutionMetadata({authority:build1Check.authority||task.build1Authority||null,workerModel:build1Worker}),providerCalls:0,networkRequests:0,infrastructureWrites:[]},null,2)}\n`);
  process.exitCode=2;
} else if(build1Scoped && build1Deterministic){
  fs.mkdirSync(path.dirname(output),{recursive:true});
  fs.writeFileSync(output,`${JSON.stringify({ok:true,deterministic:true,modelCalls:0,build1AuthorityRequired:false,build1:build1ExecutionMetadata({authority:null,workerModel:null}),providerCalls:0,networkRequests:0,infrastructureWrites:[]},null,2)}\n`);
} else {
const runtimeSnapshot=()=>{const out=new Map(),add=file=>{if(fs.existsSync(file)&&fs.statSync(file).isFile())out.set(path.relative(root,file).replaceAll("\\","/"),digest(file));},walk=dir=>{if(!fs.existsSync(dir))return;for(const ent of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,ent.name);if(ent.isDirectory())walk(file);else if(ent.isFile())add(file);}};add(path.join(root,workerPolicy.stateFile));add(path.join(root,workerPolicy.rateLimitStateFile));walk(path.join(root,workerPolicy.cacheRoot));return out;};
const infrastructureBefore=runtimeSnapshot();
const prompt=`You are a bounded episode-artifact worker. Return ONLY JSON with this exact shape: {"runId":string,"episode":string,"stage":string,"workflowStep":string,"inputEvidence":array,"artifacts":[{"path":string,"content":string}]}. Produce complete contents for every declared artifact path. Use only the supplied authoritative inputs and evidence. Never return paths outside allowedArtifacts, commands, patches, gate changes, or filesystem instructions. If evidence is insufficient, return {"refusal":"..."}.\nTASK:\n${JSON.stringify(task)}`;
const director=workerPolicy.director||{}, requestedModel=task.model?.adapter==="opencode-go"?task.model.model:null;
const workerTask={taskId:task.runId,role:task.kind,risk:/review|qa|triage/i.test(task.kind+task.workflowStep)?"high":"normal",modality:"text",dependencies:[],requiredCapabilities:["text"],allowedModelClasses:build1Scoped?["luna"]:["bulk-cheap","stronger-cheap"],dynamicPool:build1Scoped?false:director.freeModelDiscovery?.enabled===true,allowPaidCatalogModels:build1Scoped?false:director.freeModelDiscovery?.allowPaidCatalogModels===true,allowIncludedSubscription:director.freeModelDiscovery?.allowIncludedSubscriptionModels!==false,preferredModels:build1Scoped?[build1Worker]:(requestedModel?[requestedModel]:(director.preferredModels||[])),preferredFamilies:director.fallbackFamilies||["mimo","deepseek"],preferZeroCost:director.preferZeroCost===true,excludedModels:director.freeModelDiscovery?.excludedModels||[],outputSchema:{type:"object",required:["runId","episode","stage","workflowStep","inputEvidence","artifacts"]},promptVersion:normalizeWorkerPromptVersion(task.promptVersion),inputHashes:build1InputHashes,...(build1Scoped?{provider:"agent-space",buildScope:"Build-1",build1AuthorityRequired:true,build1Authority:task.build1Authority||task.authority||null,executionOnly:true,localSolForbidden:true}: {})};
// Review packets are transport-only evidence copies.  Keeping them under the job directory made
// the supervisor correctly treat the bridge's own packet as an unauthorized episode mutation.
// Use the isolated system packet root, just as the Phase 3.5 worker bridge does.
const packet=createReviewPacket({root:process.cwd(),task:workerTask,auditFindings:task.artifactContract,packetRoot:path.join(os.tmpdir(),"episode-review-packets")});
let result={ok:false}, workerTelemetry=null;
try {
  const callModel=async({model,metadata})=>{const execution=build1Scoped
    ? await executeAgentSpaceWorker({root:process.cwd(),model,prompt,maxOutputTokens:Math.min(6000,Number(task.model?.maxTokens||4000))})
    : await executeOpenCodeWorker({root:process.cwd(),model,metadata,prompt,maxTokens:Math.min(6000,Number(task.model?.maxTokens||4000))});
    workerTelemetry={provider:execution.provider|| (build1Scoped?"agent-space":"opencode-go"),model:execution.model||model,apiStyle:execution.apiStyle||metadata?.apiStyle||null,endpoint:execution.endpoint||null,requestId:execution.requestId||null,discoveryRequestId:execution.discoveryRequestId||null,networkRequests:execution.networkRequests||null,usage:execution.usage||null};
    const parsed=JSON.parse(String(execution.value).trim()); if(parsed.refusal) throw new Error(parsed.refusal); return parsed;};
  const r=build1Scoped
    ? await runAgentSpaceModelTask({root:process.cwd(),task:workerTask,callModel})
    : await runModelTask({root:process.cwd(),task:workerTask,callModel});
  if(r.ok && r.agreement!==false){const proposal=r.results?.[0]?.value||r.value; result={ok:true,proposal,model:r.results?.[0]?.model||r.model||null,selectedModels:(r.selected||r.results||[]).map(x=>x.model).filter(Boolean),agreement:r.agreement===true||r.selected?.length===1,provider:r.provider|| (build1Scoped?"agent-space":"opencode-go")};}
  else if(r.status==="worker-disagreement"){result={ok:false,status:r.status,error:r.reason||"independent worker results disagree",classification:"worker-disagreement",selectedModels:(r.selected||[]).map(x=>x.model).filter(Boolean)};}
  else result={ok:false,status:r.status,error:r.error||r.reason,nextEligibleAt:r.nextEligibleAt||null,provider:r.provider|| (build1Scoped?"agent-space":"opencode-go"),classification:r.status==="deferred-rate-limit"?"provider-deferred":"nonretryable"};
} catch(error){ result={ok:false,error:String(error.message||error),classification:"nonretryable"}; }
const infrastructureAfter=runtimeSnapshot(), infrastructureWrites=[...new Set([...infrastructureBefore.keys(),...infrastructureAfter.keys()])].filter(rel=>infrastructureBefore.get(rel)!==infrastructureAfter.get(rel)).sort().map(rel=>({path:rel,beforeSha256:infrastructureBefore.get(rel)||null,afterSha256:infrastructureAfter.get(rel)||null}));
result.infrastructureWrites=infrastructureWrites;
if(workerTelemetry) result.workerTelemetry=workerTelemetry;
if(build1Scoped) result.build1=build1ExecutionMetadata({authority:build1Check.authority,workerModel:build1Worker});
fs.mkdirSync(path.dirname(output),{recursive:true}); fs.writeFileSync(output,`${JSON.stringify(result,null,2)}\n`);
}
