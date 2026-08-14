#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createReviewPacket, runModelTask } from "./lib/model_worker_pool.mjs";
import { executeOpenCodeWorker } from "./lib/opencode_worker_executor.mjs";

const args=process.argv.slice(2), value=n=>{const i=args.indexOf(n);return i<0?null:args[i+1]}, taskFile=value("--task"), output=value("--output");
if(!taskFile||!output) throw new Error("episode_worker_bridge requires --task and --output");
const task=JSON.parse(fs.readFileSync(taskFile,"utf8"));
const prompt=`You are a bounded episode-artifact worker. Return ONLY JSON with this exact shape: {"runId":string,"episode":string,"stage":string,"workflowStep":string,"inputEvidence":array,"artifacts":[{"path":string,"content":string}]}. Produce complete contents for every declared artifact path. Use only the supplied authoritative inputs and evidence. Never return paths outside allowedArtifacts, commands, patches, gate changes, or filesystem instructions. If evidence is insufficient, return {"refusal":"..."}.\nTASK:\n${JSON.stringify(task)}`;
const workerTask={taskId:task.runId,role:task.kind,risk:/review|qa|triage/i.test(task.kind+task.workflowStep)?"high":"normal",modality:"text",dependencies:[],requiredCapabilities:["text"],allowedModelClasses:["bulk-cheap","stronger-cheap"],preferredFamilies:["deepseek","mimo"],outputSchema:{type:"object",required:["runId","episode","stage","workflowStep","inputEvidence","artifacts"]},promptVersion:"episode-artifact-v1",inputHashes:Object.fromEntries((task.inputEvidence||[]).map(x=>[x.path,x.sha256]))};
// Review packets are transport-only evidence copies.  Keeping them under the job directory made
// the supervisor correctly treat the bridge's own packet as an unauthorized episode mutation.
// Use the isolated system packet root, just as the Phase 3.5 worker bridge does.
const packet=createReviewPacket({root:process.cwd(),task:workerTask,auditFindings:task.artifactContract,packetRoot:path.join(os.tmpdir(),"episode-review-packets")});
let result={ok:false};
try {
  const r=await runModelTask({root:process.cwd(),task:workerTask,callModel:async({model,metadata})=>{const raw=(await executeOpenCodeWorker({root:process.cwd(),model,metadata,prompt,maxTokens:Math.min(6000,Number(task.model?.maxTokens||4000))})).value; const parsed=JSON.parse(String(raw).trim()); if(parsed.refusal) throw new Error(parsed.refusal); return parsed;}});
  if(r.ok){const proposal=r.results?.[0]?.value; result={ok:true,proposal,model:r.results?.[0]?.model||null};}
  else result={ok:false,status:r.status,error:r.error||r.reason,nextEligibleAt:r.nextEligibleAt||null,classification:r.status==="deferred-rate-limit"?"provider-deferred":"nonretryable"};
} catch(error){ result={ok:false,error:String(error.message||error),classification:"nonretryable"}; }
fs.mkdirSync(path.dirname(output),{recursive:true}); fs.writeFileSync(output,`${JSON.stringify(result,null,2)}\n`);
