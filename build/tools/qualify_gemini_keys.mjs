#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import crypto from "node:crypto";
import {loadGeminiKeys} from "./lib/gemini_key_loader.mjs";
import {createGeminiAdmission} from "./lib/gemini_admission.mjs";
import {buildQualificationMatrix,runQualificationCell,writeQualificationMatrix} from "./lib/gemini_qualification.mjs";
import {loadEnv} from "./lib/env.mjs";

const ROOT=process.cwd();
const args=process.argv.slice(2); const arg=(name)=>{const i=args.indexOf(name);return i<0?"":args[i+1];};
const timeoutMs=Math.max(1000,Math.min(30000,Number(arg("--timeout-ms")||15000)));
const config=JSON.parse(fs.readFileSync(path.join(ROOT,"build/config/provider_rate_limits.json"),"utf8"));
const env={...loadEnv(ROOT),...process.env};
const keys=loadGeminiKeys({env,config});
if(!keys.length){console.error(JSON.stringify({ok:false,errorClass:"credentials-required",keyLabels:[]}));process.exit(75);}
const evidencePath=path.join(ROOT,config.qualificationEvidencePath||"build/qualification/gemini_evidence_v1.json");
let matrix=null; try {const prior=JSON.parse(fs.readFileSync(evidencePath,"utf8"));if(prior?.artifact==="GeminiQualificationMatrixV1")matrix=prior;} catch {}
if(!matrix) matrix=buildQualificationMatrix({config,keys});
const admission=createGeminiAdmission({root:ROOT,config});
const models=Object.keys(config.publishedLimits||{}).filter(model=>!config.zeroQuotaModels?.includes(model));
const safeBody=(body)=>{
  const message=String(body?.error?.message||"").replace(/AIza[\w-]{20,}/g,"[redacted]").slice(0,500);
  const details=Array.isArray(body?.error?.details)?body.error.details:[];
  const quota=details.find(row=>row?.metadata?.quota_metric||row?.metadata?.quota_location)?.metadata||{};
  return {message:message||null,quotaMetric:quota.quota_metric||null,quotaLocation:quota.quota_location||null,quotaLimit:quota.quota_limit||null};
};
async function probe({key,model}){
  const fingerprint=key.fingerprint; const label=key.label; const projectId=key.projectId;
  const embedding=/^gemini-embedding-/.test(model);
  const operation=embedding?"embedContent":"generateContent";
  const estimate=8; const reservation=admission.reserve({requestId:`qualification:${fingerprint}:${model}:${crypto.randomUUID()}`,task:"qualification-tiny-payload",model,candidates:[{projectId,keyFingerprint:fingerprint,keyLabel:label}],inputTokens:estimate,maxOutputTokens:embedding?0:8,priority:"qualification"});
  admission.markDispatched({reservationId:reservation.reservationId});
  const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),timeoutMs);const started=Date.now();
  try{
    const base=String(env.GEMINI_BASE_URL||"https://generativelanguage.googleapis.com").replace(/\/$/,"");
    const url=`${base}/v1beta/models/${encodeURIComponent(model)}:${operation}`;
    const body=embedding?{content:{parts:[{text:"qualification probe"}]}}:{contents:[{parts:[{text:"Reply with the single word OK."}]}],generationConfig:{maxOutputTokens:8,responseMimeType:"text/plain"}};
    const response=await fetch(url,{method:"POST",headers:{"x-goog-api-key":key.value,"content-type":"application/json"},body:JSON.stringify(body),signal:controller.signal});
    const payload=await response.json().catch(()=>({}));const elapsed=Date.now()-started;
    const requestId=response.headers.get("x-goog-request-id")||response.headers.get("x-request-id")||null;
    if(!response.ok){const safe=safeBody(payload);const retryAfter=response.headers.get("retry-after");const retryAfterMs=retryAfter&&Number.isFinite(Number(retryAfter))?Number(retryAfter)*1000:null;
      if(response.status===429||response.status===403&&safe.quotaMetric) admission.record429({reservationId:reservation.reservationId,status:response.status,quotaMetric:safe.quotaMetric,quotaScope:safe.quotaLocation||"model",retryAfterMs,retryAfterRaw:retryAfter,providerRequestId:requestId,bodySanitized:JSON.stringify(safe)});
      else admission.reconcile({reservationId:reservation.reservationId,outcome:"failure"});
      return {ok:false,statusCode:response.status,status:response.status===401?"INVALID_KEY":response.status===404?"UNAVAILABLE_MODEL":"UNAVAILABLE",validKey:response.status===401?false:null,latencyMs:elapsed,providerRequestId:requestId,quotaMetric:safe.quotaMetric,quotaScope:safe.quotaLocation,retryAfterMs,retryDetails:{header:retryAfter||null},sanitizedBody:JSON.stringify(safe),source:"live-tiny-payload"};
    }
    const usage=payload.usageMetadata||{};const inputTokens=Number(usage.promptTokenCount||estimate);const outputTokens=embedding?0:Number(usage.candidatesTokenCount||8);
    admission.reconcile({reservationId:reservation.reservationId,outcome:"success",actualInputTokens:inputTokens,actualOutputTokens:outputTokens,actualMediaTokens:0,providerRequestId:requestId,latencyMs:elapsed});
    return {ok:true,available:true,validKey:true,latencyMs:elapsed,providerRequestId:requestId,source:"live-tiny-payload",usage:{inputTokens,outputTokens}};
  }catch(error){
    admission.reconcile({reservationId:reservation.reservationId,outcome:"uncertain"});
    return {ok:false,status:0,statusLabel:"DEFERRED",validKey:null,latencyMs:Date.now()-started,errorClass:error?.name||"network-error",source:"live-tiny-payload"};
  }finally{clearTimeout(timer);}
}

for(const key of keys){for(const model of models){await runQualificationCell({matrix,key,model,probe});}}
const file=writeQualificationMatrix({root:ROOT,file:config.qualificationEvidencePath,matrix});
console.log(JSON.stringify({ok:true,file:path.relative(ROOT,file),keyLabels:keys.map(key=>key.label),models:models.length,cells:matrix.cells.length,pending:matrix.cells.filter(cell=>!["QUALIFIED","AVAILABLE","INVALID_KEY","UNAVAILABLE_MODEL"].includes(cell.status)).length}));
