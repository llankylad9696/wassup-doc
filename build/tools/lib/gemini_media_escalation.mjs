import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {runLlmTask} from "./llm_client.mjs";
import {redactSecretText} from "./secret_redaction.mjs";

const MODEL="gemini-3.8-flash", TASK="gemini-media-escalator";
const SCHEMA={type:"object",additionalProperties:false,required:["verdict","reason"],properties:{verdict:{type:"string",enum:["PASS","FAIL","UNCERTAIN"]},reason:{type:"string"}}};
const canonical=v=>Array.isArray(v)?`[${v.map(canonical).join(",")}]`:v&&typeof v==="object"?`{${Object.keys(v).sort().map(k=>`${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`:JSON.stringify(v);
const sha=v=>crypto.createHash("sha256").update(v).digest("hex");
const expectedTask={provider:"gemini",model:MODEL,requiresVision:true,requiresAudio:true,maxTokens:48000,mayAccept:false,allowModelFallback:false,fallbackModels:[],googleRequestFormat:{mediaResolution:"MEDIA_RESOLUTION_HIGH",thinkingLevel:"high"},adapterContractVersion:"gemini-media-escalation-v1"};
const expectedPolicy={schemaVersion:1,id:"p09-p12-media-escalation-v1",task:TASK,provider:"gemini",model:MODEL,maxCallsPerEpisode:40,totalWallTimeMs:180000,triggerVerdicts:["FAIL","UNCERTAIN"]};

export function parseGeminiMediaEscalationAnswer(result){
  let answer;try{answer=JSON.parse(result?.text||"null");}catch{return null;}
  // runLlmTask validates Gemini's STOP completion, then normalizes its finish reason to "stop".
  if(!answer||Object.keys(answer).sort().join("|")!=="reason|verdict"||!["PASS","FAIL","UNCERTAIN"].includes(answer.verdict)||typeof answer.reason!=="string"||!answer.reason.trim()||answer.reason.length>2000||result.authoredBy?.provider!=="gemini"||result.authoredBy?.model!==MODEL||!(["STOP","stop"].includes(result.finishReason))||!result.responseId)return null;
  return answer;
}

export function validateGeminiMediaEscalationRoute(root){
  try{
    const routing=JSON.parse(fs.readFileSync(path.join(root,"build/config/llm_routing.json"),"utf8"));
    const group=routing.pMediaEscalation,task=routing.tasks?.[TASK];
    if(canonical(group)!==canonical(expectedPolicy)||canonical(task)!==canonical(expectedTask))throw new Error("mismatch");
    return {group,task,policyHash:sha(canonical({group,task}))};
  }catch{throw Object.assign(new Error("Gemini media escalation route differs from the approved model, format or cap"),{code:"route-config-invalid",preDispatch:true});}
}

export function validateGeminiMediaEscalationReceipt({root,receipt,scope,itemId,firstVerdict,firstReason="",media=[]}){
  try{
    const route=validateGeminiMediaEscalationRoute(root);
    if(!receipt||receipt.schemaVersion!==1||receipt.scope!==scope||receipt.itemId!==itemId||
      !["FAIL","UNCERTAIN"].includes(firstVerdict)||receipt.firstPass?.verdict!==firstVerdict||
      receipt.firstPass.reasonSha256!==sha(String(firstReason))||
      receipt.route?.provider!=="gemini"||receipt.route.model!==MODEL||receipt.route.requestFormat!=="googleRequestFormat"||receipt.route.policyHash!==route.policyHash||
      !receipt.requestId||!Array.isArray(receipt.media)||receipt.media.length!==media.length||
      receipt.media.some((row,i)=>row.partIndex!==i+1||row.mimeType!==media[i].mimeType||row.sha256!==media[i].sha256))return false;
    if(receipt.outcome==="unconfirmed")return receipt.verdict==="UNCERTAIN"||typeof receipt.code==="string"&&receipt.code.length>0;
    if(!["confirmed","overridden"].includes(receipt.outcome)||!["PASS","FAIL"].includes(receipt.verdict)||
      receipt.outcome!== (receipt.verdict===firstVerdict?"confirmed":"overridden")||
      !receipt.providerResponseId||!receipt.responseSha256||!Number.isFinite(Date.parse(receipt.completedAt||"")))return false;
    return true;
  }catch{return false;}
}

async function reserve(root,episode,requestId,limit,deadlineAt=Infinity){
  if(!/^[A-Za-z0-9_-]{1,80}$/.test(episode))throw new TypeError("episode identity is invalid");
  const dir=path.join(root,"build/runtime/media_escalation",episode),file=path.join(dir,"calls.json"),lock=`${file}.lock`;
  fs.mkdirSync(dir,{recursive:true});let held=false;
  for(let i=0;i<100&&Date.now()<deadlineAt;i++){try{fs.mkdirSync(lock);held=true;break;}catch(error){if(error.code!=="EEXIST")throw error;await new Promise(resolve=>setTimeout(resolve,Math.min(100,Math.max(1,deadlineAt-Date.now()))));}}
  if(!held)throw Object.assign(new Error("media escalation cap lock is unavailable"),{code:"ESCALATION_LEDGER_UNAVAILABLE"});
  try{
    const rows=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,"utf8")):[];
    if(!Array.isArray(rows)||rows.some(x=>typeof x?.requestId!=="string"||typeof x?.at!=="string"))throw new Error("media escalation ledger is malformed");
    // Reserve the worst-case physical attempts atomically. Unused slots stay consumed,
    // so a retrying provider can never exceed the episode ceiling.
    if(rows.length+3>limit)return false;
    for(let attemptSlot=1;attemptSlot<=3;attemptSlot++)rows.push({requestId,attemptSlot,at:new Date().toISOString()});
    const tmp=`${file}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(tmp,`${JSON.stringify(rows)}\n`,{flag:"wx"});fs.renameSync(tmp,file);return true;
  }finally{fs.rmdirSync(lock);}
}

/** Return unused retry slots only after a completed call reports its actual physical attempt count. */
export async function settleGeminiMediaEscalationReservation({root,episode,requestId,attempts,deadlineAt=Infinity}){
  if(!Number.isInteger(attempts)||attempts<1||attempts>3)return false;
  const file=path.join(root,"build/runtime/media_escalation",episode,"calls.json"),lock=`${file}.lock`;
  let held=false;
  for(let i=0;i<100&&Date.now()<deadlineAt;i++){try{fs.mkdirSync(lock);held=true;break;}catch(error){if(error.code!=="EEXIST")throw error;await new Promise(resolve=>setTimeout(resolve,Math.min(100,Math.max(1,deadlineAt-Date.now()))));}}
  if(!held)return false;
  try{
    const rows=JSON.parse(fs.readFileSync(file,"utf8"));
    if(!Array.isArray(rows)||rows.filter(row=>row.requestId===requestId).length!==3)return false;
    const remaining=rows.filter(row=>row.requestId!==requestId||row.attemptSlot<=attempts);
    const tmp=`${file}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(tmp,`${JSON.stringify(remaining)}\n`,{flag:"wx"});fs.renameSync(tmp,file);
    return true;
  }finally{fs.rmdirSync(lock);}
}

function finish(root,episode,value){
  if(value.receipt){const dir=path.join(root,"build/runtime/media_escalation",episode,"receipts");fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,`${value.receipt.requestId}.json`);fs.writeFileSync(file,`${canonical(value.receipt)}\n`,{flag:"wx"});}
  return value;
}

/** A second model judges the same bytes only for an uncertain or repair-triggering first verdict. */
// 3.8 Flash is ~20 RPD per key: when no slot opens within this bound the escalation is unconfirmed (first verdict stands, typed
// rate-limit-predicted with nextEligibleAt) instead of sleeping until the daily window reopens.
export const ESCALATION_MAX_DISPATCH_WAIT_MS=120_000;
export async function escalateGeminiMediaVerdict({root=process.cwd(),episode,scope,itemId,firstVerdict,firstReason="",media=[]}={}){
  const startedAt=Date.now();
  const route=validateGeminiMediaEscalationRoute(root);
  const deadlineAt=startedAt+route.group.totalWallTimeMs;
  if(!route.group.triggerVerdicts.includes(firstVerdict))return {effectiveVerdict:firstVerdict,outcome:"not-required",receipt:null};
  if(!Array.isArray(media)||!media.length||media.some(x=>!["image/jpeg","audio/wav"].includes(x.mimeType)||typeof x.base64!=="string"))throw new TypeError("escalation requires bound JPEG/WAV media");
  const requestId=crypto.randomUUID(),mediaIdentity=media.map((x,i)=>({partIndex:i+1,mimeType:x.mimeType,sha256:sha(Buffer.from(x.base64,"base64"))}));
  const base={schemaVersion:1,scope,itemId,firstPass:{verdict:firstVerdict,reasonSha256:sha(String(firstReason))},route:{provider:"gemini",model:MODEL,requestFormat:"googleRequestFormat",policyHash:route.policyHash},media:mediaIdentity,requestId};
  let admitted;
  try{admitted=await reserve(root,episode,requestId,route.group.maxCallsPerEpisode,deadlineAt);}
  catch(error){return finish(root,episode,{effectiveVerdict:firstVerdict,outcome:"unconfirmed",receipt:{...base,outcome:"unconfirmed",code:Date.now()>=deadlineAt?"MEDIA_WALL_TIMEOUT":error.code||"ESCALATION_LEDGER_UNAVAILABLE"}});}
  if(!admitted)return finish(root,episode,{effectiveVerdict:firstVerdict,outcome:"unconfirmed",receipt:{...base,outcome:"unconfirmed",code:"ESCALATION_CAP_REACHED"}});
  const systemText="Independently review the attached media. Judge only what is visible or audible; return the closed JSON verdict.";
  const userText=`Scope: ${scope}. Item: ${itemId}. First observer verdict: ${firstVerdict}. First observer concern: ${String(firstReason).slice(0,1000)}. Independently decide PASS, FAIL or UNCERTAIN. Explain the visible or audible evidence briefly.`;
  let result;
  try{result=await runLlmTask(root,TASK,{episode,transmissionPurpose:"media-review-escalation",maxDispatchWaitMs:ESCALATION_MAX_DISPATCH_WAIT_MS,maxTotalWallTimeMs:Math.max(1,route.group.totalWallTimeMs-(Date.now()-startedAt)),systemText,userText,media:media.map((x,i)=>({label:x.label||`Media ${i+1} (${x.mimeType})`,mimeType:x.mimeType,base64:x.base64})),jsonMode:true,responseJsonSchema:SCHEMA,disableCache:true});}
  catch(error){
    if(["route-config-invalid","resolved-provider-mismatch","SCHEMA_MISMATCH"].includes(error.code||error.errorClass))throw Object.assign(new Error("Gemini escalation route is invalid"),{code:"route-config-invalid"});
    return finish(root,episode,{effectiveVerdict:firstVerdict,outcome:"unconfirmed",receipt:{...base,outcome:"unconfirmed",code:error.code||error.errorClass||"ESCALATION_TRANSPORT_FAILURE",nextEligibleAt:error.nextEligibleAt||null}});
  }
  await settleGeminiMediaEscalationReservation({root,episode,requestId,attempts:result?.attempts,deadlineAt}).catch(()=>false);
  if(Date.now()>=deadlineAt)return finish(root,episode,{effectiveVerdict:firstVerdict,outcome:"unconfirmed",receipt:{...base,outcome:"unconfirmed",code:"MEDIA_WALL_TIMEOUT"}});
  if(result?.errorClass){
    if(["route-config-invalid","resolved-provider-mismatch","SCHEMA_MISMATCH"].includes(result.errorClass))throw Object.assign(new Error("Gemini escalation route is invalid"),{code:"route-config-invalid",reason:result.errorClass});
    return finish(root,episode,{effectiveVerdict:firstVerdict,outcome:"unconfirmed",receipt:{...base,outcome:"unconfirmed",code:result.errorClass,nextEligibleAt:result.nextEligibleAt||null}});
  }
  const answer=parseGeminiMediaEscalationAnswer(result);
  if(!answer)return finish(root,episode,{effectiveVerdict:firstVerdict,outcome:"unconfirmed",receipt:{...base,outcome:"unconfirmed",code:"ESCALATION_RESPONSE_INVALID"}});
  const reason=redactSecretText(answer.reason,{root}),outcome=answer.verdict==="UNCERTAIN"?"unconfirmed":answer.verdict===firstVerdict?"confirmed":"overridden";
  return finish(root,episode,{effectiveVerdict:outcome==="unconfirmed"?firstVerdict:answer.verdict,outcome,receipt:{...base,outcome,verdict:answer.verdict,reason,providerResponseId:result.responseId,responseSha256:sha(result.text),completedAt:new Date().toISOString()}});
}
