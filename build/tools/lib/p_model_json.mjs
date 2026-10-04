import {createHash} from "node:crypto";
import {extractJsonPayload} from "./claude_local_client.mjs";
import {redactSecretText,redactPersistedSecrets} from "./secret_redaction.mjs";

const object=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
function redactedText(value,root){
  let text=redactSecretText(value,{root});
  text=text.replace(/(["']?(?:api[_-]?key|access[_-]?token|authorization|bearer|cookie|password|secret|credential)["']?\s*:\s*["'])(.*?)(["'])/gi,"$1[REDACTED]$3")
    .replace(/(https?:\/\/)[^/@\s]+:[^/@\s]+@/gi,"$1[REDACTED]@")
    .replace(/([?&](?:key|token|secret|password|credential)=)[^&#\s]*/gi,"$1[REDACTED]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,"Bearer [REDACTED]");
  text=redactPersistedSecrets(text,{root});
  return text;
}
function rootBoundary(text){
  const source=text.replace(/^\s*```(?:json)?\s*/i,"").replace(/\s*```\s*$/i,"");
  const start=source.search(/[\[{]/);if(start<0)return {ok:false,unfinished:false};
  const stack=[];let quoted=false,escape=false,end=-1;
  for(let i=start;i<source.length;i++){
    const c=source[i];if(quoted){if(escape)escape=false;else if(c==="\\")escape=true;else if(c==='"')quoted=false;continue;}
    if(c==='"'){quoted=true;continue;}
    if(c==="{"||c==="[")stack.push(c);
    else if(c==="}"||c==="]") {const top=stack.pop();if(top!== (c==="}"?"{":"["))return {ok:false,unfinished:false};if(!stack.length){end=i;break;}}
  }
  if(end<0)return {ok:false,unfinished:true};
  const tail=source.slice(end+1);if(/[\[{]/.test(tail))return {ok:false,unfinished:false};
  return {ok:true,source:source.slice(start,end+1)};
}
function diag(raw,root,taskName,finishStatus,errorClass){
  const safe=redactedText(raw,root),clean=safe.replace(/[\x00-\x1f\x7f]/g," ").replace(/\s+/g," ");
  const head=clean.slice(0,120),tail=clean.length>120?clean.slice(-120):"";
  return {taskName,rawLengthChars:String(raw).length,rawLengthBytes:Buffer.byteLength(String(raw)),finishStatus:finishStatus??null,errorClass,head,tail};
}
export function projectPModelDiagnostic(error){return error?.diagnostic&&typeof error.diagnostic==="object"?{...error.diagnostic}:null;}
export function parsePModelJson(result,{root,taskName="unknown"}={}){
  const envelope=typeof result==="string"?{text:result}:result;
  const failure=envelope&&typeof envelope==="object"&&(envelope.errorClass||envelope.error||["failed","rejected-before-dispatch","non-authoritative"].includes(envelope.completionStatus)||["failed","error","incomplete","cancelled","canceled","length","max_tokens"].includes(String(envelope.finishReason||envelope.finish_reason||"").toLowerCase()));
  const raw=typeof envelope?.text==="string"?envelope.text:typeof envelope?.choices?.[0]?.message?.content==="string"?envelope.choices[0].message.content:"";
  const finishStatus=envelope?.finishReason??envelope?.finish_reason??envelope?.completionStatus??null;
  if(failure){const safeReason=redactedText(envelope.error?.message||envelope.reason||envelope.errorClass||"provider completion failed",root).replace(/[\x00-\x1f\x7f]/g," ").replace(/\s+/g," ").slice(0,600);const error=Object.assign(new Error(safeReason),{code:envelope.code||envelope.normalizedCode||envelope.errorClass||"PROVIDER_FAILURE",errorClass:envelope.errorClass||"provider-failure",normalizedCode:envelope.normalizedCode,action:envelope.action,retryable:envelope.retryable,usage:envelope.usage,nextEligibleAt:envelope.nextEligibleAt,diagnostic:diag(raw,root,taskName,finishStatus,envelope.errorClass||"provider-failure")});throw error;}
  const finish=String(envelope?.finishReason??envelope?.finish_reason??"").toLowerCase();
  const truncated=["length","max_tokens","incomplete","cancelled","canceled","timeout","truncated"].includes(finish)||["incomplete","non-authoritative","cancelled","canceled"].includes(String(envelope?.completionStatus||"").toLowerCase());
  const fail=(errorClass,code="SCHEMA_MISMATCH")=>{const d=diag(raw,root,taskName,finishStatus,errorClass);const excerpt=` head=${JSON.stringify(d.head)} tail=${JSON.stringify(d.tail)}`;const error=Object.assign(new Error(`${taskName}: ${errorClass}; rawLengthChars=${d.rawLengthChars}; rawLengthBytes=${d.rawLengthBytes}; finishStatus=${String(d.finishStatus||"unavailable")}.${excerpt}`.slice(0,600)),{code,errorClass,diagnostic:d});throw error;};
  if(truncated)fail("truncated-completion");
  if(!raw.trim())fail("invalid-structured-completion");
  let extracted,value;
  try{extracted=extractJsonPayload(raw);const boundary=rootBoundary(raw);if(!boundary.ok||boundary.source!==extracted)fail(boundary.unfinished?"truncated-completion":"invalid-structured-completion");value=JSON.parse(extracted);}catch(error){if(error?.diagnostic)throw error;fail("invalid-structured-completion");}
  if(!object(value))fail("invalid-structured-completion");
  return {value,text:JSON.stringify(value),rawResponseHash:`sha256:${createHash("sha256").update(raw).digest("hex")}`,normalizedResponseHash:`sha256:${createHash("sha256").update(JSON.stringify(value)).digest("hex")}`};
}
