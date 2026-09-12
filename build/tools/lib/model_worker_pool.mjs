import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadEnv, credential } from "./env.mjs";
import { requestJson } from "./http.mjs";
import { fallbackEligibility, loadLimitState, observeProviderResponse, recordLimitObservation, matchingObservations, canonicalScopeKey, reapExpiredReservations, reserveQuota, releaseQuota, saveLimitState, sanitizeSerialized } from "./provider_rate_limits.mjs";
import { assertInside } from "./files.mjs";

const sha=v=>crypto.createHash("sha256").update(typeof v==="string"?v:JSON.stringify(v)).digest("hex");
const readJson=(f,d)=>{try{return JSON.parse(fs.readFileSync(f,"utf8"));}catch{return d;}};
const atomic=(f,v)=>{fs.mkdirSync(path.dirname(f),{recursive:true});const t=`${f}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(t,JSON.stringify(v,null,2)+"\n");fs.renameSync(t,f);};
const safeId=v=>String(v).replace(/[^a-z0-9._-]+/gi,"_").slice(0,120), now=()=>Date.now();
export function loadWorkerPolicy(root=process.cwd()){return readJson(path.join(root,"build/config/worker_orchestration.json"),null)||(()=>{throw new Error("worker_orchestration.json is missing");})();}
export function modelFamily(id){return String(id||"").toLowerCase().replace(/^opencode-go\//,"").split(/[-.]/)[0];}
export function isLocalOnlyModel(modelId,policy=loadWorkerPolicy()){
  const raw=String(modelId||"").replace(/^opencode-go\//i,"").toLowerCase();
  const family=modelFamily(raw);
  const localFamilies=(policy.routing?.localOnlyFamilies||[]).map(value=>String(value).toLowerCase());
  return localFamilies.includes(family)||/(?:^|[-./])gpt-5\.6-luna(?:$|[-./])/i.test(raw);
}
export function normalizeModelId(v){const id=String(v||"").trim().replace(/^`|`$/g,"");if(!id||/secret|token|key|cookie|oauth|bearer/i.test(id))return null;return id.startsWith("opencode-go/")?id:`opencode-go/${id}`;}
export function parseDiscoveredModels(raw){const found=new Set();const visit=v=>{if(Array.isArray(v))return v.forEach(visit);if(v&&typeof v==="object")return Object.entries(v).forEach(([k,x])=>{if(/model|id|name/i.test(k)&&typeof x==="string"){const m=normalizeModelId(x);if(m)found.add(m);}else visit(x);});if(typeof v==="string")String(v).split(/\r?\n|,|\s+/).forEach(x=>{const m=normalizeModelId(x);if(m&&/opencode-go\//.test(m))found.add(m);});};try{visit(JSON.parse(String(raw)));}catch{visit(String(raw));}return [...found].sort();}
export function parseDiscoveredModelMetadata(raw){const out=[],seen=new Set(),visit=v=>{if(Array.isArray(v))return v.forEach(visit);if(!v||typeof v!=="object")return;const id=normalizeModelId(v.id||v.model||v.name);if(id&&!seen.has(id)&&(v.inputCost!=null||v.input_cost!=null||v.outputCost!=null||v.output_cost!=null||v.capabilities||v.context||v.contextWindow)){seen.add(id);out.push(normalizeModelMetadata({...v,id}));}Object.values(v).forEach(visit);};try{visit(JSON.parse(String(raw)));}catch{}return out.filter(Boolean);}
export function inferOpenCodeGoApiStyle(modelId,entry={}){const npm=String(entry?.provider?.npm||entry?.npm||"").toLowerCase(),raw=String(modelId||"").replace(/^opencode-go\//,"").toLowerCase();if(npm.includes("anthropic"))return"messages";if(npm.includes("openai-compatible"))return"chat-completions";if(raw==="ox-alpha-free")return"chat-completions";if(/^(?:minimax-m(?:2\.5|2\.7|3)|qwen3\.(?:6|7)-(?:max|plus))$/.test(raw))return"messages";if(/^(?:grok-|glm-|kimi-|deepseek-|mimo-|hy3$)/.test(raw))return"chat-completions";return null;}
function capabilityList(entry={}){const caps=new Set(Array.isArray(entry.capabilities)?entry.capabilities:[]),input=entry.modalities?.input||[];if(input.includes("text")||!input.length)caps.add("text");if(entry.reasoning)caps.add("reasoning");if(entry.tool_call)caps.add("tool-call");if(entry.structured_output)caps.add("structured-output");if(entry.attachment)caps.add("attachment");for(const modality of input)if(modality!=="text")caps.add(modality);return [...caps].sort();}
export function normalizeModelMetadata(entry,discoveredAt=new Date().toISOString()){const id=normalizeModelId(typeof entry==="string"?entry:entry?.id||entry?.name||entry?.model);if(!id)return null;const cost=entry?.cost||{},limit=entry?.limit||{},apiStyle=entry?.apiStyle||inferOpenCodeGoApiStyle(id,entry);return{id,provider:"opencode-go",inputCost:entry?.inputCost??entry?.input_cost??cost.input??null,outputCost:entry?.outputCost??entry?.output_cost??cost.output??null,cacheReadCost:entry?.cacheReadCost??entry?.cache_read_cost??cost.cache_read??null,cacheWriteCost:entry?.cacheWriteCost??entry?.cache_write_cost??cost.cache_write??null,costUnit:entry?.costUnit||(entry?.cost?"usd-per-million-tokens":null),billingClass:entry?.billingClass??entry?.billing_class??null,includedSubscription:entry?.includedSubscription??entry?.included_subscription??false,context:entry?.context??entry?.contextWindow??limit.context??null,maxInputTokens:entry?.maxInputTokens??limit.input??null,maxOutputTokens:entry?.maxOutputTokens??limit.output??null,capabilities:capabilityList(entry),apiStyle,discoveredAt:entry?.discoveredAt||discoveredAt,source:entry?.source||"opencode-go-v1-models+models.dev"};}
function availableModelIds(doc){const rows=Array.isArray(doc?.data)?doc.data:Array.isArray(doc)?doc:[];return [...new Set(rows.map(row=>normalizeModelId(row?.id||row?.model||row?.name)).filter(Boolean))].sort();}
export async function discoverOpenCodeGo({root=process.cwd(),policy=loadWorkerPolicy(root),requestJsonImpl=requestJson,envLoader=loadEnv}={}){try{const env=envLoader(root),key=credential(env,"OPENCODE_API_KEY");if(!key)return{ok:false,models:[],error:"OPENCODE_API_KEY is missing or PENDING"};const base=String(policy.discovery?.apiBaseUrl||"").replace(/\/$/,"");if(!/^https:\/\/opencode\.ai\/zen\/go\/v1$/i.test(base))return{ok:false,models:[],error:"OpenCode Go API base URL is missing or unexpected"};const timeout=Number(policy.discovery?.requestTimeoutMs||20000),availability=await requestJsonImpl(`${base}/models`,{headers:{authorization:`Bearer ${key}`}},timeout,1),ids=availableModelIds(availability);if(!ids.length)return{ok:false,models:[],error:"OpenCode Go /v1/models returned no models"};const metadataDoc=await requestJsonImpl(policy.discovery.metadataUrl,{},timeout,3),provider=metadataDoc?.["opencode-go"]||{},providerModels=provider.models||{},discoveredAt=new Date().toISOString(),missing=[],models=ids.map(id=>{const raw=id.replace(/^opencode-go\//,"");const row=providerModels[raw];if(!row){missing.push(id);return normalizeModelMetadata({id,discoveredAt,source:"opencode-go-v1-models"},discoveredAt);}return normalizeModelMetadata({...row,id,discoveredAt,source:"opencode-go-v1-models+models.dev"},discoveredAt);}).filter(Boolean);return{ok:true,models,discoveredAt,metadataComplete:missing.length===0,metadataMissingModelIds:missing};}catch(error){return{ok:false,models:[],error:String(sanitizeSerialized(error?.message||error||"OpenCode Go discovery failed"))};}}
export async function refreshModelCatalog({root=process.cwd(),discover=discoverOpenCodeGo,requestJsonImpl}={}){const p=loadWorkerPolicy(root),file=path.join(root,p.discovery.cacheFile),r=await discover({root,policy:p,requestJsonImpl});if(!r.ok){const previous=readJson(file,{schemaVersion:1,provider:"opencode-go",authoritative:false,models:[],modelMetadata:[]}),metadata=(previous.modelMetadata||[]).map(x=>normalizeModelMetadata(x)).filter(Boolean),catalog={...previous,models:metadata.map(x=>x.id||x),modelMetadata:metadata,stale:true,refreshError:String(sanitizeSerialized(r.error||"OpenCode Go discovery failed"))};atomic(file,catalog);return catalog;}const metadata=(r.models||[]).map(x=>normalizeModelMetadata(x)).filter(Boolean),catalog={schemaVersion:1,provider:"opencode-go",authoritative:true,refreshedAt:r.discoveredAt||new Date().toISOString(),stale:false,models:metadata.map(x=>x.id),modelMetadata:metadata,metadataComplete:r.metadataComplete!==false,metadataMissingModelIds:r.metadataMissingModelIds||[],refreshError:null,error:null};atomic(file,catalog);return catalog;}
export function loadModelCatalog(root=process.cwd()){const p=loadWorkerPolicy(root);return readJson(path.join(root,p.discovery.cacheFile),{schemaVersion:1,provider:"opencode-go",authoritative:false,models:[]});}
export function combinedUsdPerMillion(metadata){if(!metadata)return null;const input=Number(metadata.inputCost),output=Number(metadata.outputCost);if(!Number.isFinite(input)||!Number.isFinite(output))return null;if(metadata.costUnit==="usd-per-million-tokens")return input+output;if(metadata.costUnit==="usd-per-token")return(input+output)*1_000_000;return null;}
export function modelClass(modelId,policy=loadWorkerPolicy(),metadata=null){const id=typeof modelId==="string"?modelId:modelId?.id,f=modelFamily(id),hasProtocol=metadata?.apiStyle||inferOpenCodeGoApiStyle(id,metadata||{});if(!hasProtocol)return"unclassified";if(isLocalOnlyModel(id,policy))return"unclassified";const cost=combinedUsdPerMillion(metadata);if(cost!=null&&cost<=Number(policy.routing.bulkCheapMaxCombinedUsdPerMillion??1))return"bulk-cheap";if(cost==null&&(policy.routing.legacyCheapModelPatterns||[]).some(p=>id.toLowerCase().includes(p))&&/deepseek-v4-flash|mimo-v2/i.test(id))return"bulk-cheap";if(cost!=null&&cost<=Number(policy.routing.strongerCheapMaxCombinedUsdPerMillion??5)&&policy.routing.strongerFamilies.includes(f))return"stronger-cheap";return"unclassified";}
export function taskFingerprint(task,modelIdentity=null){return sha({role:task.role,inputHashes:task.inputHashes||{},promptVersion:task.promptVersion,outputSchema:task.outputSchema,model:modelIdentity||undefined});}
function validate(t){for(const f of ["taskId","role","risk","modality","dependencies","requiredCapabilities","outputSchema","promptVersion"])if(t[f]===undefined)throw new Error(`worker task missing ${f}`);return t;}
function policyState(root,p){return readJson(path.join(root,p.stateFile),{schemaVersion:1,models:{},taskFailures:{}});}
function qualificationState(root,p){return readJson(path.join(root,p.qualificationFile||"build/runtime/opencode_go_qualification.json"),{schemaVersion:1,models:{}});}
function saveState(root,p,s){atomic(path.join(root,p.stateFile),s);}
function cacheFile(root,p,fp){return path.join(root,p.cacheRoot,`${fp}.json`);}
function usable(file,t){const v=readJson(file,null);return v&&v.ok===true&&JSON.stringify(v.inputHashes||{})===JSON.stringify(t.inputHashes||{})&&v.promptVersion===t.promptVersion&&JSON.stringify(v.outputSchema)===JSON.stringify(t.outputSchema);}
export function createReviewPacket({root=process.cwd(),task,sourceFiles=[],snippets=[],auditFindings=null,packetRoot}={}){validate(task);const p=loadWorkerPolicy(root),parent=packetRoot||path.join(root,p.reviewPacketRoot);fs.mkdirSync(parent,{recursive:true});const dir=fs.mkdtempSync(path.join(parent,`${safeId(task.taskId)}-`));const files=[];for(const rel of sourceFiles){let src;try{src=assertInside(root,path.resolve(root,rel));}catch(error){if(/Path escapes project root/.test(String(error?.message||"")))throw new Error(`unsafe or missing review input: ${rel}`);throw error;}if(!fs.existsSync(src))throw new Error(`unsafe or missing review input: ${rel}`);const dest=path.join(dir,"source",rel);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(src,dest);files.push({path:rel,hash:sha(fs.readFileSync(src))});}fs.writeFileSync(path.join(dir,"task.json"),JSON.stringify({task,auditFindings,files},null,2)+"\n");return{dir,taskFile:path.join(dir,"task.json"),files};}
function catalogCostClass(meta={}){const input=meta.inputCost,output=meta.outputCost;if(input===0&&output===0)return"zero-cost";if(input==null||output==null)return"unknown-cost";return"paid";}
function isIncludedSubscriptionModel(meta={}){return meta.includedSubscription===true||meta.billingClass==="included"||meta.billingClass==="subscription"||meta.costClass==="included";}
export function modelCatalogCurrent(catalog,policy=loadWorkerPolicy(),at=now()){
  if(catalog?.authoritative!==true||catalog?.stale===true)return false;
  const maxAgeMs=Math.max(0,Number(policy.discovery?.refreshMaxAgeSeconds||0))*1000;
  if(!maxAgeMs)return true;
  const refreshedAt=Date.parse(String(catalog?.refreshedAt||""));
  return Number.isFinite(refreshedAt)&&refreshedAt<=at&&at-refreshedAt<=maxAgeMs;
}
function qualificationBoundToCatalog(qualificationDoc,catalog){
  const ref=qualificationDoc?.catalogRef;
  return ref?.authoritative===true&&ref?.stale!==true&&Boolean(ref?.refreshedAt)&&String(ref.refreshedAt)===String(catalog?.refreshedAt||"");
}
export function selectWorkers({root=process.cwd(),task}={}){validate(task);const p=loadWorkerPolicy(root),c=loadModelCatalog(root),s=policyState(root,p),q=qualificationState(root,p),limits=loadLimitState(root,p.rateLimitStateFile),allowed=task.allowedModelClasses||["bulk-cheap","stronger-cheap","luna"],preferred=task.preferredFamilies||p.routing.defaultBulkFamilies,preferredModels=(task.preferredModels||[]).map(normalizeModelId).filter(Boolean),required=new Set(task.requiredCapabilities||[]),excluded=new Set([...(p.routing?.excludedModels||[]),...(p.routing?.dynamicPool?.excludedModels||[]),...(task.excludedModels||[])].map(normalizeModelId).filter(Boolean)),dynamicPool=task.dynamicPool===true||task.engineering===true,requireQualification=task.requireQualification===true||(dynamicPool&&p.routing?.dynamicPool?.qualificationRequired===true),catalogReady=!requireQualification||modelCatalogCurrent(c,p),qualificationCurrent=!requireQualification||qualificationBoundToCatalog(q,c),preferZeroCost=task.preferZeroCost===true||p.routing?.dynamicPool?.preferZeroCost===true,allowPaid=task.allowPaidCatalogModels===true||(dynamicPool&&p.routing?.dynamicPool?.allowPaidCatalogModels===true),allowIncluded=task.allowIncludedSubscription!==false&&((dynamicPool&&p.routing?.dynamicPool?.allowIncludedSubscription!==false)||task.allowIncludedSubscription===true),candidates=[],metadata=new Map((c.modelMetadata||[]).map(x=>[x.id,x]));for(const meta0 of c.models||[]){const meta=typeof meta0==="string"?(metadata.get(meta0)||normalizeModelMetadata(meta0)):meta,model=meta.id,cls=modelClass(model,p,meta),row=s.models[model]||{},qualification=q.models?.[model]||{},capabilities=new Set(meta.capabilities||[]),capable=[...required].every(cap=>capabilities.has(cap)),cost=combinedUsdPerMillion(meta),costClass=catalogCostClass(meta),freeOnly=task.freeOnly===true,allowedCost=!dynamicPool||costClass==="zero-cost"||(allowIncluded&&isIncludedSubscriptionModel(meta))||(allowPaid&&costClass==="paid"),healthy=row.contractHealthy!==false&&row.admissibilityStatus!=="unhealthy",qualified=!requireQualification||qualificationCurrent&&qualification.status==="qualified";const blocked=matchingObservations(limits,{provider:"opencode-go",scope:task.scope||"account-subscription",scopeIdHash:task.scopeIdHash,model,endpoint:task.endpoint||"*"}).some(x=>x.eligibleAt&&Date.parse(x.eligibleAt)>now());if(!catalogReady||isLocalOnlyModel(model,p)||excluded.has(model)||!allowed.includes(cls)||!capable||!qualified||!healthy||freeOnly&&cost!==0||!allowedCost||row.cooldownUntil>now()||blocked)continue;const modelIndex=preferredModels.indexOf(model),ai=preferred.indexOf(modelFamily(model));candidates.push({model,class:cls,family:modelFamily(model),metadata:meta,classRank:p.classes[cls]?.rank||99,costClass,costUsdPerMillion:cost??Number.POSITIVE_INFINITY,zeroCostRank:preferZeroCost&&costClass==="zero-cost"?0:1,affinity:modelIndex>=0?modelIndex:(preferredModels.length?100+Math.max(0,ai):ai<0?50:ai),successRate:row.successRate||0});}candidates.sort((a,b)=>a.classRank-b.classRank||a.zeroCostRank-b.zeroCostRank||a.affinity-b.affinity||a.costUsdPerMillion-b.costUsdPerMillion||b.successRate-a.successRate||a.model.localeCompare(b.model));const count=task.risk==="high"||task.risk==="ambiguous"?Math.min(p.routing.highRiskIndependentWorkers,candidates.length):1;return{catalog:c,selected:candidates.slice(0,count),candidates,reason:candidates.length?"capability-cost-availability-history":!catalogReady?"catalog-stale-or-not-authoritative":requireQualification&&!qualificationCurrent?"qualification-catalog-mismatch":"no-qualified-capable-available-worker"};}
function outputAdmissible(value,schema={}){if(schema?.type==="object"&&(!value||typeof value!=="object"||Array.isArray(value)))return false;return(schema?.required||[]).every(key=>value&&Object.prototype.hasOwnProperty.call(value,key));}
export async function runModelTask({root=process.cwd(),task,callModel,deterministic,force=false}={}) {
  validate(task);
  if (typeof deterministic === "function") {
    const value = await deterministic(task);
    if (value !== undefined) return {ok:true,deterministic:true,value,modelCalls:0};
  }
  const p=loadWorkerPolicy(root), s=policyState(root,p), base=taskFingerprint(task), dynamicPoolTask=task.dynamicPool===true||task.engineering===true;
  if (!force && !dynamicPoolTask && s.taskFailures?.[base]) return {ok:false,degraded:true,error:"unchanged failed request is not retried"};
  const sel=selectWorkers({root,task});
  const selected=sel.selected.filter(pick=>force||!dynamicPoolTask||!s.taskFailures?.[taskFingerprint(task,pick.model)]);
  if (!selected.length) return {ok:false,degraded:true,error:"OpenCode Go unavailable or no capable model is available",reason:sel.reason};
  const results=[],failures=[];
  for (const pick of selected) {
    const file=cacheFile(root,p,taskFingerprint(task,pick.model));
    if (!force && usable(file,task)) { results.push({...readJson(file,null),cacheHit:true,model:pick.model}); continue; }
    const row=s.models[pick.model] ||= {calls:0,failures:0,rateLimits:0,successRate:0,transportSuccesses:0,transportFailures:0,admissibleResponses:0,admissibilityFailures:0,admissibilityStatus:"unknown",contractHealthy:true};
    let reservations=[];
    try {
      const limits=loadLimitState(root,p.rateLimitStateFile); reapExpiredReservations(limits);
      const observations=matchingObservations(limits,{provider:"opencode-go",scope:task.scope||"account-subscription",scopeIdHash:task.scopeIdHash,scopeId:task.scopeId,model:pick.model,endpoint:task.endpoint||"*"});
      const candidates=observations.length?observations:[{scope:"account-subscription",scopeIdHash:null,model:"*",endpoint:"*"}];
      for (const observed of candidates) {
        const key=canonicalScopeKey(observed);
        for (const kind of ["requests","tokens","concurrency"]) {
          const dim=observed.dimensions?.find(x=>x.kind===kind), amount=kind==="tokens"?Number(task.estimatedTokens||task.estimatedTokensPerTask||0):1;
          if (!dim || amount<=0 && kind==="tokens") continue;
          const reservation=reserveQuota(limits,{scopeKey:key,kind,amount:amount||1});
          if (!reservation) {
            for (const held of reservations) releaseQuota(limits,held.reservationId);
            saveLimitState(root,limits,p.rateLimitStateFile);
            failures.push({ok:false,status:"deferred-rate-limit",provider:"opencode-go",model:pick.model,reason:kind+" quota reservation unavailable",nextEligibleAt:observed.eligibleAt||null});
            reservations=[];
            break;
          }
          reservations.push(reservation);
        }
        if (failures.at(-1)?.model===pick.model && failures.at(-1)?.status==="deferred-rate-limit") break;
      }
      if (failures.at(-1)?.model===pick.model && failures.at(-1)?.status==="deferred-rate-limit") continue;
      saveLimitState(root,limits,p.rateLimitStateFile);
      const value=await callModel({model:pick.model,metadata:pick.metadata,task});
      row.transportSuccesses=(row.transportSuccesses||0)+1;
      if (!outputAdmissible(value,task.outputSchema)) {
        row.calls++; row.failures++; row.admissibilityFailures=(row.admissibilityFailures||0)+1;
        const contractFailureThreshold=Math.max(1,Number(p.routing?.dynamicPool?.contractFailureThreshold||3));
        row.admissibilityStatus=row.admissibilityFailures>=contractFailureThreshold?"unhealthy":"degraded"; row.contractHealthy=row.admissibilityFailures<contractFailureThreshold;
        saveState(root,p,s);
        failures.push({ok:false,status:row.contractHealthy?"provider-contract-invalid":"provider-contract-unhealthy",provider:"opencode-go",model:pick.model,reason:"worker response failed the declared output schema"});
        continue;
      }
      row.admissibleResponses=(row.admissibleResponses||0)+1; row.admissibilityStatus="healthy"; row.contractHealthy=true;
      const out={ok:true,value,model:pick.model,inputHashes:task.inputHashes||{},promptVersion:task.promptVersion,outputSchema:task.outputSchema,modelCalls:1};
      atomic(file,out); results.push(out); row.calls++; row.successRate=(row.successRate||0)*.8+.2; saveState(root,p,s);
    } catch(error) {
      row.calls++; row.failures++; row.transportFailures=(row.transportFailures||0)+1;
      const status=error.status||error.statusCode||(/429|rate.?limit|quota/i.test(String(error.message))?429:undefined), provider="opencode-go";
      const observation=observeProviderResponse({provider,model:pick.model,endpoint:task.endpoint,scope:task.scope||"account-subscription",scopeId:task.scopeId,headers:error.headers||{},body:error.body,status,message:error.message});
      if (observation?.retryable) {
        row.rateLimits++;
        const e=observation.eligibleAt?{eligibleAt:observation.eligibleAt,source:observation.source,providerResetAt:null}:{...fallbackEligibility(row.rateLimits,now(),p.routing)};
        if (e.terminal) {
          const key=dynamicPoolTask?taskFingerprint(task,pick.model):base;
          s.taskFailures[key]={error:"retry-budget-exhausted",attemptCount:row.rateLimits,diagnostic:{provider,model:pick.model,attempt:row.rateLimits}};
          failures.push({ok:false,status:"retry-budget-exhausted",terminal:true,nextEligibleAt:null,provider,model:pick.model,reason:"fallback retry budget exhausted"});
          saveState(root,p,s);
          continue;
        }
        recordLimitObservation(root,{...observation,...e},{file:p.rateLimitStateFile});
        failures.push({ok:false,status:"deferred-rate-limit",nextEligibleAt:e.eligibleAt,provider,model:pick.model,reason:observation.classification});
        saveState(root,p,s);
        continue;
      }
      const key=dynamicPoolTask?taskFingerprint(task,pick.model):base;
      s.taskFailures[key]={error:String(error.message)};
      failures.push({ok:false,error:String(error.message),provider,model:pick.model});
      saveState(root,p,s);
    } finally {
      if (reservations.length) { const limits=loadLimitState(root,p.rateLimitStateFile); for (const reservation of reservations) releaseQuota(limits,reservation.reservationId); saveLimitState(root,limits,p.rateLimitStateFile); }
    }
  }
  saveState(root,p,s);
  const agreement=results.length<=1||results.every(x=>JSON.stringify(x.value)===JSON.stringify(results[0].value));
  const agreementRequired=selected.length>1&&(task.agreementRequired===true||task.risk==="high"||task.risk==="ambiguous");
  if (results.length===selected.length && agreementRequired && !agreement) return {ok:false,status:"worker-disagreement",results,selected,failures,agreement:false,reason:"independent worker results disagree; no result was reduced arbitrarily",escalate:true};
  if (results.length===selected.length) return {ok:true,results,selected,failures,agreement,escalate:false};
  const first=failures[0]||{status:"worker-quorum-unmet",reason:"not every selected worker produced an admissible result"};
  return {ok:false,status:results.length?"worker-quorum-unmet":first.status||"worker-failed",results,selected,failures,agreement,provider:first.provider,model:first.model,nextEligibleAt:first.nextEligibleAt||null,error:first.error||first.reason||"selected worker lanes did not produce an admissible result",escalate:true};
}

// Build-1 workers use Agent.Space's client-native Responses route.  Keep this lane
// separate from the historical OpenCode catalog: Agent.Space model IDs are exact
// discovery IDs (for example `gpt-5.6-luna`), not `opencode-go/*` aliases, and the
// existing OpenCode Luna refusal remains intentional.
export async function runAgentSpaceModelTask({root=process.cwd(),task,callModel,deterministic,force=false}={}) {
  validate(task);
  if (typeof deterministic === "function") {
    const value = await deterministic(task);
    if (value !== undefined) return {ok:true,deterministic:true,value,modelCalls:0};
  }
  const p=loadWorkerPolicy(root), s=policyState(root,p), requested=task.preferredModels?.[0]||task.workerModel||task.model?.model||task.model;
  const model=String(requested||"").trim();
  const base=taskFingerprint(task,`agent-space:${model}`), dynamicPoolTask=task.dynamicPool===true||task.engineering===true;
  if (!model || /\//.test(model) || /^(?:opencode-go|local|native|agent-space)[:/]/i.test(model)) return {ok:false,status:"provider-contract-invalid",provider:"agent-space",model:model||null,error:"Agent.Space requires an exact discovered model id without a provider prefix"};
  if (!force && !dynamicPoolTask && s.taskFailures?.[base]) return {ok:false,degraded:true,error:"unchanged failed request is not retried",provider:"agent-space",model};
  const file=cacheFile(root,p,base);
  if (!force && usable(file,task)) return {...readJson(file,null),cacheHit:true,provider:"agent-space",model};
  const stateKey=`agent-space/${model}`;
  const row=s.models[stateKey] ||= {calls:0,failures:0,rateLimits:0,successRate:0,transportSuccesses:0,transportFailures:0,admissibleResponses:0,admissibilityFailures:0,admissibilityStatus:"unknown",contractHealthy:true};
  let reservations=[];
  try {
    const limits=loadLimitState(root,p.rateLimitStateFile); reapExpiredReservations(limits);
    const observations=matchingObservations(limits,{provider:"agent-space",scope:task.scope||"account-subscription",scopeIdHash:task.scopeIdHash,scopeId:task.scopeId,model,endpoint:task.endpoint||"https://api.agent.space/v1/responses"});
    for (const observed of observations) {
      const key=canonicalScopeKey(observed);
      for (const kind of ["requests","tokens","concurrency"]) {
        const dim=observed.dimensions?.find(x=>x.kind===kind), amount=kind==="tokens"?Number(task.estimatedTokens||task.estimatedTokensPerTask||0):1;
        if (!dim || amount<=0 && kind==="tokens") continue;
        const reservation=reserveQuota(limits,{scopeKey:key,kind,amount:amount||1});
        if (!reservation) {
          for (const held of reservations) releaseQuota(limits,held.reservationId);
          saveLimitState(root,limits,p.rateLimitStateFile);
          return {ok:false,status:"deferred-rate-limit",provider:"agent-space",model,reason:`${kind} quota reservation unavailable`,nextEligibleAt:observed.eligibleAt||null};
        }
        reservations.push(reservation);
      }
    }
    saveLimitState(root,limits,p.rateLimitStateFile);
    const value=await callModel({model,metadata:{id:model,provider:"agent-space",apiStyle:"responses",capabilities:["text"]},task});
    row.transportSuccesses=(row.transportSuccesses||0)+1;
    if (!outputAdmissible(value,task.outputSchema)) {
      row.calls++; row.failures++; row.admissibilityFailures=(row.admissibilityFailures||0)+1;
      const threshold=Math.max(1,Number(p.routing?.dynamicPool?.contractFailureThreshold||3));
      row.admissibilityStatus=row.admissibilityFailures>=threshold?"unhealthy":"degraded"; row.contractHealthy=row.admissibilityFailures<threshold;
      saveState(root,p,s);
      return {ok:false,status:row.contractHealthy?"provider-contract-invalid":"provider-contract-unhealthy",provider:"agent-space",model,reason:"Agent.Space worker response failed the declared output schema"};
    }
    row.admissibleResponses=(row.admissibleResponses||0)+1; row.admissibilityStatus="healthy"; row.contractHealthy=true;
    const out={ok:true,value,model,inputHashes:task.inputHashes||{},promptVersion:task.promptVersion,outputSchema:task.outputSchema,modelCalls:1,provider:"agent-space",apiStyle:"responses"};
    atomic(file,out); row.calls++; row.successRate=(row.successRate||0)*.8+.2; saveState(root,p,s);
    return out;
  } catch(error) {
    row.calls++; row.failures++; row.transportFailures=(row.transportFailures||0)+1;
    const status=error.status||error.statusCode||(/429|rate.?limit|quota/i.test(String(error.message))?429:undefined), provider="agent-space";
    const observation=observeProviderResponse({provider,model,endpoint:task.endpoint||"https://api.agent.space/v1/responses",scope:task.scope||"account-subscription",scopeId:task.scopeId,headers:error.headers||{},body:error.body||error.responseBody,status,message:error.message});
    if (observation?.retryable) {
      row.rateLimits++;
      const e=observation.eligibleAt?{eligibleAt:observation.eligibleAt,source:observation.source,providerResetAt:null}:{...fallbackEligibility(row.rateLimits,now(),p.routing)};
      if (e.terminal) {
        s.taskFailures[base]={error:"retry-budget-exhausted",attemptCount:row.rateLimits,diagnostic:{provider,model,attempt:row.rateLimits}};
        saveState(root,p,s);
        return {ok:false,status:"retry-budget-exhausted",terminal:true,nextEligibleAt:null,provider,model,reason:"fallback retry budget exhausted"};
      }
      recordLimitObservation(root,{...observation,...e},{file:p.rateLimitStateFile});
      saveState(root,p,s);
      return {ok:false,status:"deferred-rate-limit",nextEligibleAt:e.eligibleAt,provider,model,reason:observation.classification};
    }
    s.taskFailures[base]={error:String(error.message||error)}; saveState(root,p,s);
    return {ok:false,status:"worker-failed",provider,model,error:String(error.message||error)};
  } finally {
    if (reservations.length) { const limits=loadLimitState(root,p.rateLimitStateFile); for (const reservation of reservations) releaseQuota(limits,reservation.reservationId); saveLimitState(root,limits,p.rateLimitStateFile); }
  }
}
export function createWorkerPoolStatus(root=process.cwd()){const p=loadWorkerPolicy(root),c=loadModelCatalog(root),s=policyState(root,p),dir=path.join(root,p.cacheRoot),metadata=new Map((c.modelMetadata||[]).map(x=>[x.id,x]));return sanitizeSerialized({discoveredModelIds:c.models||[],authoritative:c.authoritative===true,stale:c.stale===true,catalogCurrent:modelCatalogCurrent(c,p),refreshedAt:c.refreshedAt||null,metadataComplete:c.metadataComplete!==false,metadataMissingModelIds:c.metadataMissingModelIds||[],refreshError:c.refreshError||null,models:(c.models||[]).map(x=>{const m=typeof x==="string"?(metadata.get(x)||normalizeModelMetadata(x)):x;return{model:m.id,class:modelClass(m.id,p,m),inputCost:m.inputCost,outputCost:m.outputCost,costUnit:m.costUnit,apiStyle:m.apiStyle,enabled:modelClass(m.id,p,m)!=="unclassified",cooldownUntil:s.models?.[m.id]?.cooldownUntil||null};}),cacheStats:{entries:fs.existsSync(dir)?fs.readdirSync(dir).filter(x=>x.endsWith(".json")).length:0},concurrencyPolicy:p.routing.maxParallelByResource});}
