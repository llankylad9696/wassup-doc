#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { createReviewPacket, runModelTask } from "./lib/model_worker_pool.mjs";
import { executeOpenCodeWorker } from "./lib/opencode_worker_executor.mjs";
import { resolveLaneEpisodeAuthority } from "./lib/episode_arbitration.mjs";
import {flagValue} from "./lib/files.mjs";

const args=process.argv.slice(2), value=n=>flagValue(args,n,null), taskFile=value("--task"), output=value("--output");
if(!taskFile||!output) throw new Error("episode_worker_bridge requires --task and --output");
const task=JSON.parse(fs.readFileSync(taskFile,"utf8"));
const root=process.cwd(), workerPolicy=JSON.parse(fs.readFileSync(path.join(root,"build/config/worker_orchestration.json"),"utf8"));
try { resolveLaneEpisodeAuthority(root,task); }
catch (error) {
  const episode=String(task.episode||"").toUpperCase();
  fs.mkdirSync(path.dirname(output),{recursive:true});
  fs.writeFileSync(output,`${JSON.stringify({ok:false,classification:"engine-not-ready",error:`episode lane arbitration refused startup: ${error.message}`,runId:task.runId||null,episode,stage:task.stage||null,workflowStep:task.workflowStep||null},null,2)}\n`);
  console.error(`episode lane arbitration refused startup: ${error.message}`);
  process.exit(1);
}
const digest=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const runtimeSnapshot=()=>{const out=new Map(),add=file=>{if(fs.existsSync(file)&&fs.statSync(file).isFile())out.set(path.relative(root,file).replaceAll("\\","/"),digest(file));},walk=dir=>{if(!fs.existsSync(dir))return;for(const ent of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,ent.name);if(ent.isDirectory())walk(file);else if(ent.isFile())add(file);}};add(path.join(root,workerPolicy.stateFile));add(path.join(root,workerPolicy.rateLimitStateFile));walk(path.join(root,workerPolicy.cacheRoot));return out;};
const infrastructureBefore=runtimeSnapshot();
const prompt=`You are a bounded episode-artifact worker. Return ONLY JSON with this exact shape: {"runId":string,"episode":string,"stage":string,"workflowStep":string,"inputEvidence":array,"artifacts":[{"path":string,"content":string}]}. Produce complete contents for every declared artifact path. Use only the supplied authoritative inputs and evidence. Never return paths outside allowedArtifacts, commands, patches, gate changes, or filesystem instructions. If evidence is insufficient, return {"refusal":"..."}.\nTASK:\n${JSON.stringify(task)}`;
const director=workerPolicy.director||{}, requestedModel=task.model?.adapter==="opencode-go"?task.model.model:null;
const workerTask={taskId:task.runId,role:task.kind,risk:/review|qa|triage/i.test(task.kind+task.workflowStep)?"high":"normal",modality:"text",dependencies:[],requiredCapabilities:["text"],allowedModelClasses:["bulk-cheap","stronger-cheap"],dynamicPool:director.freeModelDiscovery?.enabled===true,allowPaidCatalogModels:director.freeModelDiscovery?.allowPaidCatalogModels===true,allowIncludedSubscription:director.freeModelDiscovery?.allowIncludedSubscriptionModels!==false,preferredModels:requestedModel?[requestedModel]:(director.preferredModels||[]),preferredFamilies:director.fallbackFamilies||["mimo","deepseek"],preferZeroCost:director.preferZeroCost===true,excludedModels:director.freeModelDiscovery?.excludedModels||[],outputSchema:{type:"object",required:["runId","episode","stage","workflowStep","inputEvidence","artifacts"]},promptVersion:"episode-artifact-v2",inputHashes:Object.fromEntries((task.inputEvidence||[]).map(x=>[x.path,x.sha256]))};
// Review packets are transport-only evidence copies.  Keeping them under the job directory made
// the supervisor correctly treat the bridge's own packet as an unauthorized episode mutation.
// Use the isolated system packet root, just as the Phase 3.5 worker bridge does.
const packet=createReviewPacket({root:process.cwd(),task:workerTask,auditFindings:task.artifactContract,packetRoot:path.join(os.tmpdir(),"episode-review-packets")});
let result={ok:false};
try {
  const r=await runModelTask({root:process.cwd(),task:workerTask,callModel:async({model,metadata})=>{const raw=(await executeOpenCodeWorker({root:process.cwd(),model,metadata,prompt,maxTokens:Math.min(6000,Number(task.model?.maxTokens||4000))})).value; const parsed=JSON.parse(String(raw).trim()); if(parsed.refusal) throw new Error(parsed.refusal); return parsed;}});
  if(r.ok && r.agreement!==false){const proposal=r.results?.[0]?.value; result={ok:true,proposal,model:r.results?.[0]?.model||null,selectedModels:(r.selected||r.results||[]).map(x=>x.model).filter(Boolean),agreement:r.agreement===true||r.selected?.length===1};}
  else if(r.status==="worker-disagreement"){result={ok:false,status:r.status,error:r.reason||"independent worker results disagree",classification:"worker-disagreement",selectedModels:(r.selected||[]).map(x=>x.model).filter(Boolean)};}
  else result={ok:false,status:r.status,error:r.error||r.reason,nextEligibleAt:r.nextEligibleAt||null,classification:r.status==="deferred-rate-limit"?"provider-deferred":"nonretryable"};
} catch(error){ result={ok:false,error:String(error.message||error),classification:"nonretryable"}; }
const infrastructureAfter=runtimeSnapshot(), infrastructureWrites=[...new Set([...infrastructureBefore.keys(),...infrastructureAfter.keys()])].filter(rel=>infrastructureBefore.get(rel)!==infrastructureAfter.get(rel)).sort().map(rel=>({path:rel,beforeSha256:infrastructureBefore.get(rel)||null,afterSha256:infrastructureAfter.get(rel)||null}));
result.infrastructureWrites=infrastructureWrites;
fs.mkdirSync(path.dirname(output),{recursive:true}); fs.writeFileSync(output,`${JSON.stringify(result,null,2)}\n`);
