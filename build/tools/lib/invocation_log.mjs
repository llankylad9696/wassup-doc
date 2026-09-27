import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {redactPersistedSecrets,redactSecretText} from "./secret_redaction.mjs";

const LOG_PATH=()=>path.join(process.cwd(),"build","tool_invocation_log.json");
const sleep=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);
const redact=value=>redactSecretText(String(value||"")).replace(/([?&](?:api[_-]?key|key|token|access[_-]?token|client[_-]?secret|wskey)=)[^&\s]+/gi,"$1[REDACTED]").replace(/\b(?:sk[_-][A-Za-z0-9_-]{12,}|eyJ[A-Za-z0-9._-]{24,})\b/g,"[REDACTED]");
const digest=value=>crypto.createHash("sha256").update(typeof value==="string"?value:JSON.stringify(value)).digest("hex");
const payload=entry=>{const copy={...entry};delete copy.entryHash;return copy;};
const seal=entry=>({...entry,entryHash:digest(payload(entry))});

// Windows security scanners and short-lived readers can transiently deny an atomic
// replace even when the writer lock is held. Retry only those transport-level rename
// errors for a bounded window; permanent failures still surface and the temp file is
// intentionally retained for diagnosis/recovery.
export function renameWithRetry(temp,file,{attempts=20,delayMs=75,rename=fs.renameSync,sleepFn=sleep}={}){
  const limit=Math.max(1,Number(attempts)||1);
  for(let attempt=1;attempt<=limit;attempt++){
    try{return rename(temp,file);}
    catch(error){
      const transient=["EPERM","EACCES","EBUSY"].includes(error?.code);
      if(!transient||attempt>=limit)throw error;
      sleepFn(Math.max(0,Number(delayMs)||0));
    }
  }
}

function validateChain(log){
  if(!Array.isArray(log))throw new Error("tool invocation ledger has an unsupported shape");
  const start=log.findIndex(entry=>entry?.tool==="__ledger_chain_start__");if(start<0)return {legacy:true,start:-1,lastHash:null};
  if(log[start].prefixSha256!==digest(JSON.stringify(log.slice(0,start))))throw new Error("tool invocation ledger legacy-prefix seal is invalid");
  let previous=null;for(let i=start;i<log.length;i++){const entry=log[i];if(entry.prevHash!==previous||entry.entryHash!==digest(payload(entry)))throw new Error(`tool invocation ledger hash chain is invalid at entry ${i}`);previous=entry.entryHash;}
  return {legacy:false,start,lastHash:previous};
}

function mutate(fn){
  const file=LOG_PATH(),lock=`${file}.lock`;fs.mkdirSync(path.dirname(file),{recursive:true});let fd=null;
  for(let attempt=0;attempt<400;attempt++){try{fd=fs.openSync(lock,"wx");fs.writeSync(fd,JSON.stringify({pid:process.pid,acquiredAt:new Date().toISOString()}));fs.fsyncSync(fd);break;}catch(error){if(fd!=null){try{fs.closeSync(fd);}catch{}fd=null;try{fs.rmSync(lock,{force:true});}catch{}}if(error.code!=="EEXIST")throw error;sleep(25);}}
  if(fd==null)throw new Error("tool invocation ledger lock timeout");
  try{
    let log=[];if(fs.existsSync(file))log=JSON.parse(fs.readFileSync(file,"utf8"));let state=validateChain(log);
    if(state.legacy){const start=seal({tool:"__ledger_chain_start__",prefixSha256:digest(JSON.stringify(log)),startedAt:new Date().toISOString(),finishedAt:new Date().toISOString(),exitCode:0,prevHash:null,outputSummary:"Legacy ledger prefix sealed; all subsequent entries are hash chained."});log.push(start);state={legacy:false,start:log.length-1,lastHash:start.entryHash};}
    const beforeLen=log.length;log=fn(log,state)||log;
    // P2e fix (2026-07-27): re-running the full O(n) validateChain() here on every single
    // invocation made one episode's worth of tool calls O(n^2) overall (log grows to hundreds of
    // entries during a real run). fn() only ever appends -- verify just the newly appended tail
    // entries link correctly to the already-validated prefix, instead of re-walking everything.
    let previous=state.lastHash;
    for(let i=beforeLen;i<log.length;i++){const entry=log[i];if(entry.prevHash!==previous||entry.entryHash!==digest(payload(entry)))throw new Error(`tool invocation ledger hash chain is invalid at entry ${i}`);previous=entry.entryHash;}
    // Random suffix, not the pid alone (2026-08-06): a run killed between write and rename leaves
    // <file>.<pid>.tmp behind, and the next process the OS hands that recycled pid dies on an
    // unhandled EEXIST from "wx" -- permanently unable to write the ledger, which every gated tool
    // treats as a hard failure. "wx" stays; only the name is made unique per attempt.
    const temp=`${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(log,null,2)}\n`,{flag:"wx"});renameWithRetry(temp,file);
  }finally{try{fs.closeSync(fd);}catch{}fs.rmSync(lock,{force:true});}
}

export function verifyInvocationLedger(file=LOG_PATH()){const log=JSON.parse(fs.readFileSync(file,"utf8")),state=validateChain(log);if(state.legacy)throw new Error("tool invocation ledger has not been sealed into the mandatory hash chain");return {entries:log.length,chainStart:state.start,lastHash:state.lastHash};}

export function logInvocation({tool,args,exitCode,outputSummary,metadata=null}){
  mutate((log,state)=>{const entry=seal({tool,args_summary:redact(Array.isArray(args)?args.join(" "):args).slice(0,300),startedAt:globalThis.__invocationStartedAt||new Date().toISOString(),finishedAt:new Date().toISOString(),exitCode:typeof exitCode==="number"?exitCode:(process.exitCode??0),outputSummary:redact(outputSummary).slice(0,500),...(metadata&&typeof metadata==="object"?{metadata:redactPersistedSecrets(metadata)}:{}),prevHash:state.lastHash});log.push(entry);return log;});
}

export function autoLogInvocation(tool,args){
  globalThis.__invocationStartedAt=new Date().toISOString();let logged=false,summary="";
  const finish=({tool:finalTool=tool,args:finalArgs=args,exitCode=process.exitCode??0,outputSummary=summary}={})=>{
    if(logged)return false;
    logInvocation({tool:finalTool,args:finalArgs,exitCode,outputSummary});
    logged=true;
    return true;
  };
  process.on("uncaughtExceptionMonitor",error=>{summary=`uncaught: ${error?.message||error}`;});
  process.on("unhandledRejection",reason=>{summary=`unhandled rejection: ${reason?.message||reason}`;process.exitCode=1;});
  process.on("exit",code=>{if(logged)return;try{finish({exitCode:code,outputSummary:summary});}catch(error){console.error(`(invocation_log) HARD FAIL: ${error.message}`);process.exitCode=1;}});
  return finish;
}
