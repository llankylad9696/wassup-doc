#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { createReviewPacket, runModelTask } from "./lib/model_worker_pool.mjs";
import { executeOpenCodeWorker } from "./lib/opencode_worker_executor.mjs";

const args=process.argv.slice(2), value=name=>{const i=args.indexOf(name);return i<0?null:args[i+1]}, root=process.cwd();
const input=value("--findings"), output=value("--output"), mode=value("--mode")||"plan";
if(!input||!output) throw new Error("phase35_worker_bridge requires --findings and --output");
const findings=JSON.parse(fs.readFileSync(input,"utf8")), workerPolicy=JSON.parse(fs.readFileSync(path.join(root,"build/config/worker_orchestration.json"),"utf8")); fs.mkdirSync(path.join(os.tmpdir(),"phase35-review-packets"),{recursive:true});
const director=workerPolicy.director||{}, task={taskId:`phase35-${mode}-${Date.now()}`,role:mode==="review"?"adversarial-diff-review":"repair-plan",risk:"high",modality:"text",inputHashes:{findings:requireHash(input)},dependencies:[],requiredCapabilities:["text"],allowedModelClasses:["bulk-cheap","stronger-cheap"],engineering:true,dynamicPool:director.freeModelDiscovery?.enabled===true,preferZeroCost:director.preferZeroCost===true,allowPaidCatalogModels:director.freeModelDiscovery?.allowPaidCatalogModels===true,allowIncludedSubscription:director.freeModelDiscovery?.allowIncludedSubscriptionModels!==false,excludedModels:director.freeModelDiscovery?.excludedModels||[],freeOnly:director.freeOnly===true,preferredFamilies:director.fallbackFamilies||["mimo","deepseek"],preferredModels:director.preferredModels||[],outputSchema:{type:"object",required:["findings","recommendation"]},promptVersion:"phase35-worker-v2"};
const packet=createReviewPacket({root,task,auditFindings:findings,packetRoot:path.join(os.tmpdir(),"phase35-review-packets")});
let result={schemaVersion:1,ok:true,mode,usedModel:null,selectedModels:[],packet:packet.dir,findings:[],recommendation:"No Ox or qualified catalog worker was available; retain the existing isolated specialist path.",orchestration:{role:director.role||"primary-build-orchestrator",canonicalWriter:director.canonicalWriter===true,writesCanonicalCheckout:director.writesCanonicalCheckout===true,directRepairDefault:director.directRepairDefault===true,delegatesTo:director.delegatesTo||["dynamic-opencode-catalog-workers","luna-xhigh-specialist"],freeOnly:director.freeOnly===true,preferZeroCost:director.preferZeroCost===true,dynamicPool:director.freeModelDiscovery||null},degraded:true};
if(process.env.PHASE35_DISABLE_OPENCODE!=="1"){
  const packetJson=fs.readFileSync(packet.taskFile,"utf8");
  const prompt=`You are Ox Alpha Free, the primary engineering director. Review this isolated task packet and return ONLY a JSON object with findings (array of concrete defects) and recommendation (bounded repair/review guidance). This packet is read-only; do not claim to have edited files. Direct source repair happens only through the canonical Ox writer boundary after explicit validation and delegated engineering authority.

The current OpenCode catalog may contain other zero-cost models. When one is relevant, record a finding with kind "free-model-candidate", its exact catalog model id, observed capabilities and API style, and the focused qualification needed. Treat catalog presence as a candidate only: do not call it qualified, authorized, or production-ready. Ox is the preferred director; any Luna/Terra work remains a separately delegated isolated repair task.

TASK PACKET (task.json):
${packetJson}`;
  const taskResult=await runModelTask({root,task,callModel:async({model,metadata})=>parseWorkerJson((await executeOpenCodeWorker({root,model,metadata,prompt})).value)});
  if(taskResult.ok && taskResult.agreement!==false){const value=taskResult.results?.[0]?.value||{};result={...result,...value,usedModel:taskResult.results?.[0]?.model||null,selectedModels:(taskResult.selected||taskResult.results||[]).map(x=>x.model).filter(Boolean),agreement:taskResult.agreement===true||taskResult.selected?.length===1,degraded:false};}
  else if(taskResult.status==="worker-disagreement") result={...result,ok:false,status:taskResult.status,reason:taskResult.reason||"independent worker results disagree",selectedModels:(taskResult.selected||[]).map(x=>x.model).filter(Boolean),degraded:true};
  else if(String(taskResult.status||"").startsWith("deferred")){result={...result,ok:false,status:taskResult.status,nextEligibleAt:taskResult.nextEligibleAt||null,provider:taskResult.provider||"opencode-go",reason:taskResult.reason||"provider rate limit",degraded:true};}
  else if(taskResult.error) result.error=taskResult.error;
}
fs.writeFileSync(output,`${JSON.stringify(sanitize(result),null,2)}\n`);
function requireHash(file){return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");}
function sanitize(value){if(Array.isArray(value))return value.map(sanitize);if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,/api[_-]?key|authorization|cookie|access[_-]?token|password|secret/i.test(k)?"[REDACTED]":sanitize(v)]));if(typeof value!=="string")return value;return value.replace(/(api[_-]?key|authorization|cookie|access[_-]?token|password|secret)(\s*[:=]\s*|\s+)([^\s,;}]*)/gi,"$1=[REDACTED]").replace(/Bearer\s+[^\s,;}]*/gi,"Bearer [REDACTED]");}

function parseWorkerJson(value){if(value&&typeof value==="object"&&!Array.isArray(value))return value;let parsed;try{parsed=JSON.parse(String(value||"").trim());}catch{throw new Error("OpenCode Go worker returned invalid JSON");}if(!parsed||typeof parsed!=="object"||Array.isArray(parsed)||!Array.isArray(parsed.findings)||typeof parsed.recommendation!=="string")throw new Error("OpenCode Go worker response does not match the required findings/recommendation object");return parsed;}
