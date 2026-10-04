import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {FIXTURE_RANGE_LABEL,assertFixtureEpisode} from "../lib/fixture_episode.mjs";
import {P_LUNA_TASKS,validateProductionLunaPolicy,lunaPolicyHash} from "../lib/p_luna_routes.mjs";

const digest=value=>`sha256:${crypto.createHash("sha256").update(typeof value==="string"?value:JSON.stringify(value)).digest("hex")}`;
const canonical=value=>JSON.stringify(value,(_,item)=>item&&typeof item==="object"&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
export function makeLunaReceipt({context,taskName,accountId="codex-a",transport="codex-exec",sessionId=`fixture-session-${crypto.randomUUID()}`,requestId=`fixture-request-${crypto.randomUUID()}`,responseId=`fixture-response-${crypto.randomUUID()}`,text="{}",requestedOutputTokens,providerOutputTokens,startedAt=new Date(0).toISOString(),completedAt=new Date(1).toISOString()}={}){
 const rule=P_LUNA_TASKS[taskName];if(!rule||context?.stageId!==rule.stageId||!context?.policy?.productionLunaTransport?.policyHash)throw new TypeError("receipt fixture needs current task, stage, and frozen Luna policy");
 const requested=requestedOutputTokens??({"p01-context-extract":16000,"p05-relevance":1500,"p07-independent-review":8000,"p09-independent-review":8000,"p12-independent-review":6000})[taskName],reserved=providerOutputTokens??requested+Math.ceil(requested*.35);
 const body={schemaVersion:1,taskName,stageId:rule.stageId,runId:context.runId,policyHash:context.policy.productionLunaTransport.policyHash,logicalUnitId:`fixture:${requestId}`,selectedModel:"gpt-6-luna",provider:"codex-subscription",transport,accountId,reasoningEffort:rule.reasoningEffort,returnedModel:"gpt-6-luna",modelEvidence:"provider-response",identitySource:"engine",sessionId,requestId,responseId,providerRequestId:null,providerResponseId:null,promptHash:digest(`prompt:${requestId}`),responseHash:digest(text),rawResponseHash:null,usage:{available:false},outputBudget:{requestedOutputTokens:requested,providerMaxOutputTokens:50000,providerOutputTokens:reserved,dispatchOutputTokens:reserved,reservedOutputTokens:reserved,reservedHeadroomTokens:reserved-requested,reservationControl:"max_tokens",reservationSupported:true,capacitySource:"fixture",capacityVerified:true,admitted:true},admissionEvidenceHash:null,startedAt,completedAt,attempts:[{accountId,provider:"codex-subscription",model:"gpt-6-luna",transport,status:"complete",code:null,startedAt,completedAt,eligibleAt:null,usage:{available:false}}]};
 return {...body,executionHash:digest(canonical(body))};
}
export function createLunaTransportFixture({taskName="p01-context-extract",base=process.cwd(),inputTokens=32,providerMaxOutputTokens=50000,contextWindow=100000,accountId="codex-a",transport="codex-exec",now=Date.now()}={}){
 const episode=assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]),specRule=P_LUNA_TASKS[taskName];if(!specRule)throw new TypeError("fixture task is outside the production Luna allowlist");
 fs.mkdirSync(path.join(base,".tmp"),{recursive:true});const root=fs.mkdtempSync(path.join(base,".tmp",`w368-luna-${crypto.randomUUID()}-`)),config=JSON.parse(fs.readFileSync(path.join(base,"build/config/llm_routing.json"),"utf8")),checked=validateProductionLunaPolicy(config);if(!checked.ok){fs.rmSync(root,{recursive:true,force:true});throw new Error(checked.reason);}
 fs.mkdirSync(path.join(root,"build/config"),{recursive:true});const configBytes=`${JSON.stringify(config)}\n`;fs.writeFileSync(path.join(root,"build/config/llm_routing.json"),configBytes);
 const runId=`run-v1-${"a".repeat(64)}`,policy={productionLunaTransport:{group:checked.group,taskSpecs:checked.taskSpecs,policyHash:lunaPolicyHash(checked)}};
 const capability=({model,transport:actualTransport,accountId:actualAccount})=>({model,transport:actualTransport,accountId:actualAccount,providerMaxOutputTokens,contextWindow,supportsOutputReservation:true,reservationControl:"max_tokens",reservationControlMapping:{adapter:"codex-text-native-v1",field:"max_tokens",implementationHash:digest("fixture-native-control-v1")},evidenceHash:digest(`capability:${actualAccount}:${actualTransport}`),expiresAt:new Date(now+60000).toISOString(),launcherHash:digest("fixture-launcher-v1")});
 const context={root,episode,runId,stageId:specRule.stageId,policy,runConfig:{inputHashes:{"build/config/llm_routing.json":digest(configBytes)}},services:{measureCodexInput:async request=>({inputTokens,source:"fixture-tokenizer",evidenceHash:digest(request)}),codexOutputCapability:async request=>capability(request),selectCodexAccounts:async()=>[{id:accountId,authenticated:true}],registeredAccountId:accountId}};
 return {
  root,episode,runId,config,context,policy,capability,
  taskSpec:name=>checked.taskSpecs[name],
  call:async request=>({text:'{"ok":true}',provider:"codex-subscription",transport,accountId,modelUsed:"gpt-6-luna",returnedModel:"gpt-6-luna",sessionId:`fixture-session-${crypto.randomUUID()}`,requestId:`fixture-request-${crypto.randomUUID()}`,responseId:`fixture-response-${crypto.randomUUID()}`,usage:{available:false},...request}),
  complete:async request=>({text:'{"ok":true}',provider:"codex-subscription",transport,accountId,model:"gpt-6-luna",sessionId:`fixture-session-${crypto.randomUUID()}`,requestId:`fixture-request-${crypto.randomUUID()}`,responseId:`fixture-response-${crypto.randomUUID()}`,usage:{available:false},...request}),
  cleanup(){const target=path.resolve(root),basePath=path.resolve(base);if(!target.startsWith(`${basePath}${path.sep}`)||!target.includes(`${path.sep}.tmp${path.sep}w368-luna-`))throw new Error("refusing to clean a fixture root outside the worktree temp area");fs.rmSync(target,{recursive:true,force:true});}
 };
}
