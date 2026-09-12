#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { createReviewPacket, runAgentSpaceModelTask, runModelTask } from "./lib/model_worker_pool.mjs";
import { executeOpenCodeWorker } from "./lib/opencode_worker_executor.mjs";
import { executeAgentSpaceWorker } from "./lib/agent_space_worker_executor.mjs";
import { redactSecrets } from "./lib/secret_redaction.mjs";
import { build1ExecutionMetadata, isBuild1Scoped, isDeterministicWork, resolveWorkerModel, validateBuild1Task } from "./lib/build1_sol_authority.mjs";

const args=process.argv.slice(2), value=name=>{const i=args.indexOf(name);return i<0?null:args[i+1]}, root=process.cwd();
const input=value("--findings"), output=value("--output"), mode=value("--mode")||"plan";
if(!input||!output) throw new Error("phase35_worker_bridge requires --findings and --output");
const findings=JSON.parse(fs.readFileSync(input,"utf8")), workerPolicy=JSON.parse(fs.readFileSync(path.join(root,"build/config/worker_orchestration.json"),"utf8")); fs.mkdirSync(path.join(os.tmpdir(),"phase35-review-packets"),{recursive:true});
const build1Scoped=isBuild1Scoped(findings), build1Deterministic=build1Scoped&&isDeterministicWork(findings), build1Worker=resolveWorkerModel(findings.build1WorkerModel||findings.workerModel||findings.worker||findings.model)||workerPolicy.build1Authority?.allowedWorkers?.find(model=>model==="gpt-5.6-luna")||null, build1Authority=findings.build1Authority||findings.authority||null;
const director=workerPolicy.director||{}, task={taskId:`phase35-${mode}-${Date.now()}`,role:mode==="review"?"adversarial-diff-review":"repair-plan",risk:"high",modality:"text",inputHashes:{findings:requireHash(input)},dependencies:[],requiredCapabilities:["text"],allowedModelClasses:build1Scoped?["luna"]:["bulk-cheap","stronger-cheap"],engineering:!build1Scoped,dynamicPool:build1Scoped?false:director.freeModelDiscovery?.enabled===true,preferZeroCost:director.preferZeroCost===true,allowPaidCatalogModels:build1Scoped?false:director.freeModelDiscovery?.allowPaidCatalogModels===true,allowIncludedSubscription:director.freeModelDiscovery?.allowIncludedSubscriptionModels!==false,excludedModels:director.freeModelDiscovery?.excludedModels||[],freeOnly:director.freeOnly===true,preferredFamilies:director.fallbackFamilies||["mimo","deepseek"],preferredModels:build1Scoped?[build1Worker]:(director.preferredModels||[]),outputSchema:{type:"object",required:["findings","recommendation"]},promptVersion:"phase35-worker-v2",...(build1Scoped?{provider:"agent-space",buildScope:"Build-1",build1AuthorityRequired:true,build1Authority,executionOnly:true,localSolForbidden:true}: {})};
const build1ValidationTask = build1Scoped ? {...findings, buildScope:"Build-1", build1AuthorityRequired:true, build1Authority, ...(findings.inputHashes ? {inputHashes:findings.inputHashes} : {})} : null;
const build1Check=build1Scoped ? validateBuild1Task({root,task:build1ValidationTask,authority:build1Authority,workerModel:build1Worker,requireWorker:!build1Deterministic}) : null;
if(build1Scoped && !build1Check.ok){
  fs.writeFileSync(output,`${JSON.stringify({schemaVersion:1,ok:false,mode,status:"build1-authority-invalid",classification:"build1-authority-invalid",code:build1Check.code||"BUILD1_AUTHORITY_INVALID",reason:build1Check.reason||"Build-1 authority rejected",build1Authority:build1Check.authority||build1Authority,build1:build1ExecutionMetadata({authority:build1Check.authority||build1Authority,workerModel:build1Worker}),providerCalls:0,networkRequests:0},null,2)}\n`);
  process.exitCode=2;
} else if(build1Scoped && build1Deterministic){
  fs.writeFileSync(output,`${JSON.stringify({schemaVersion:1,ok:true,mode,status:"deterministic-local",deterministic:true,modelCalls:0,build1AuthorityRequired:false,build1:build1ExecutionMetadata({authority:null,workerModel:null}),providerCalls:0,networkRequests:0},null,2)}\n`);
} else {
const packet=createReviewPacket({root,task,auditFindings:findings,packetRoot:path.join(os.tmpdir(),"phase35-review-packets")});
let result={schemaVersion:1,ok:true,mode,usedModel:null,selectedModels:[],packet:packet.dir,findings:[],recommendation:build1Scoped?"No Luna/Luna-xhigh worker was available; retain the existing isolated specialist path.":"No Ox or qualified catalog worker was available; retain the existing isolated specialist path.",orchestration:{role:build1Scoped?"build1-astra-authorized-worker":"primary-build-orchestrator",canonicalWriter:build1Scoped?false:director.canonicalWriter===true,writesCanonicalCheckout:false,directRepairDefault:build1Scoped?false:director.directRepairDefault===true,delegatesTo:build1Scoped?["luna","luna-xhigh"]:(director.delegatesTo||["dynamic-opencode-catalog-workers","luna-xhigh-specialist"]),freeOnly:director.freeOnly===true,preferZeroCost:director.preferZeroCost===true,dynamicPool:director.freeModelDiscovery||null},degraded:true};
// The legacy test switch only suppresses the OpenCode lane.  A scoped Build-1
// order must still use its explicit Agent.Space worker rather than silently
// returning a degraded no-worker result.
if(process.env.PHASE35_DISABLE_OPENCODE!=="1" || build1Scoped){
  const packetJson=fs.readFileSync(packet.taskFile,"utf8");
  const prompt=build1Scoped?`You are a Luna/Luna-xhigh Build-1 execution worker operating only under the current externally signed Astra authority. Review this isolated task packet and return ONLY a JSON object with findings (array of concrete defects) and recommendation (bounded repair/review guidance). This packet is read-only; do not claim to have edited files. Native/local Sol and fallback workers are forbidden.

TASK PACKET (task.json):
${fs.readFileSync(packet.taskFile,"utf8")}`:`You are Ox Alpha Free, the primary engineering director. Review this isolated task packet and return ONLY a JSON object with findings (array of concrete defects) and recommendation (bounded repair/review guidance). This packet is read-only; do not claim to have edited files. Direct source repair happens only through the canonical Ox writer boundary after explicit validation and delegated engineering authority.

The current OpenCode catalog may contain other zero-cost models. When one is relevant, record a finding with kind "free-model-candidate", its exact catalog model id, observed capabilities and API style, and the focused qualification needed. Treat catalog presence as a candidate only: do not call it qualified, authorized, or production-ready. Ox is the preferred director; any Luna/Terra work remains a separately delegated isolated repair task.

TASK PACKET (task.json):
${packetJson}`;
  let workerTelemetry=null;
  const callModel=async({model,metadata})=>{const execution=build1Scoped
    ? await executeAgentSpaceWorker({root,model,prompt,maxOutputTokens:6000})
    : await executeOpenCodeWorker({root,model,metadata,prompt});
    workerTelemetry={provider:execution.provider||(build1Scoped?"agent-space":"opencode-go"),model:execution.model||model,apiStyle:execution.apiStyle||metadata?.apiStyle||null,endpoint:execution.endpoint||null,requestId:execution.requestId||null,discoveryRequestId:execution.discoveryRequestId||null,networkRequests:execution.networkRequests||null,usage:execution.usage||null};
    return parseWorkerJson(execution.value);};
  const taskResult=build1Scoped
    ? await runAgentSpaceModelTask({root,task,callModel})
    : await runModelTask({root,task,callModel});
  if(taskResult.ok && taskResult.agreement!==false){const value=taskResult.results?.[0]?.value||taskResult.value||{};result={...result,...value,usedModel:taskResult.results?.[0]?.model||taskResult.model||null,selectedModels:(taskResult.selected||taskResult.results||[]).map(x=>x.model).filter(Boolean),agreement:taskResult.agreement===true||taskResult.selected?.length===1,provider:taskResult.provider|| (build1Scoped?"agent-space":"opencode-go"),degraded:false,workerTelemetry};}
  else if(taskResult.status==="worker-disagreement") result={...result,ok:false,status:taskResult.status,reason:taskResult.reason||"independent worker results disagree",selectedModels:(taskResult.selected||[]).map(x=>x.model).filter(Boolean),degraded:true};
  else if(String(taskResult.status||"").startsWith("deferred")){result={...result,ok:false,status:taskResult.status,nextEligibleAt:taskResult.nextEligibleAt||null,provider:taskResult.provider|| (build1Scoped?"agent-space":"opencode-go"),reason:taskResult.reason||"provider rate limit",degraded:true,workerTelemetry};}
  else if(taskResult.error) result=build1Scoped
    ? {...result,ok:false,status:taskResult.status||"worker-failed",provider:taskResult.provider||"agent-space",reason:taskResult.error,workerTelemetry}
    : {...result,error:taskResult.error};
}
if(build1Scoped) result.build1=build1ExecutionMetadata({authority:build1Check.authority,workerModel:build1Worker});
fs.writeFileSync(output,`${JSON.stringify(redactSecrets(result),null,2)}\n`);
}
function requireHash(file){return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");}

function parseWorkerJson(value){if(value&&typeof value==="object"&&!Array.isArray(value))return value;let parsed;try{parsed=JSON.parse(String(value||"").trim());}catch{throw new Error("OpenCode Go worker returned invalid JSON");}if(!parsed||typeof parsed!=="object"||Array.isArray(parsed)||!Array.isArray(parsed.findings)||typeof parsed.recommendation!=="string")throw new Error("OpenCode Go worker response does not match the required findings/recommendation object");return parsed;}
