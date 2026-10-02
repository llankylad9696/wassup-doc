import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";
import {redactPersistedSecrets,redactSecretText} from "./secret_redaction.mjs";

const LOG_PATH=()=>path.join(process.cwd(),"build","tool_invocation_log.json");
const DEFAULT_SEGMENT_BYTES=32*1024*1024;
const CHAIN_START="__ledger_chain_start__";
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

function segmentDir(file){return path.join(path.dirname(file),`${path.basename(file,".json")}.segments`);}
function segmentName(seq){return `${String(seq).padStart(8,"0")}.json`;}
function relativeSegmentPath(file,segment){return path.relative(path.dirname(file),segment).replaceAll("\\","/");}
function segmentFiles(file){
  const dir=segmentDir(file);if(!fs.existsSync(dir))return [];
  const names=fs.readdirSync(dir);
  const files=names.map(name=>{
    const match=/^(\d{8})\.json$/.exec(name);if(!match)throw new Error(`tool invocation ledger has an unexpected segment file: ${name}`);
    const full=path.join(dir,name);if(!fs.statSync(full).isFile())throw new Error(`tool invocation ledger segment is not a file: ${name}`);
    return {seq:Number(match[1]),path:full};
  }).sort((a,b)=>a.seq-b.seq);
  for(let i=0;i<files.length;i++)if(files[i].seq!==i+1)throw new Error("tool invocation ledger segment sequence has a gap");
  return files;
}
function validatePreviousSegment(ref){
  if(!ref||typeof ref!=="object"||Array.isArray(ref)||typeof ref.path!=="string"||!ref.path||!/^[a-f0-9]{64}$/.test(ref.sha256||"")||!(ref.lastEntryHash===null||/^[a-f0-9]{64}$/.test(ref.lastEntryHash||""))||!Number.isSafeInteger(ref.entryCount)||ref.entryCount<1)
    throw new Error("tool invocation ledger previous-segment reference is invalid");
}
function sameReference(actual,expected){
  return actual?.path===expected.path&&actual?.sha256===expected.sha256&&actual?.lastEntryHash===expected.lastEntryHash&&actual?.entryCount===expected.entryCount;
}
function metadataFor(file,state){return {path:relativeSegmentPath(file,state.path),sha256:state.fileSha256,lastEntryHash:state.lastHash,entryCount:state.entries};}

function createLedgerValidator(onEntry){
  const prefixHash=crypto.createHash("sha256");prefixHash.update("[");
  let prefixCount=0,prefixSha256=null,start=-1,chainStart=null,previous=null,entries=0;
  function accept(entry){
    const index=entries++;
    if(!entry||typeof entry!=="object"||Array.isArray(entry))throw new Error("tool invocation ledger has an unsupported entry");
    if(start<0&&entry.tool===CHAIN_START){
      prefixHash.update("]");prefixSha256=prefixHash.digest("hex");
      if(Object.hasOwn(entry,"prefixSha256")&&entry.prefixSha256!==prefixSha256)throw new Error("tool invocation ledger legacy-prefix seal is invalid");
      if(prefixCount>0&&!Object.hasOwn(entry,"prefixSha256"))throw new Error("tool invocation ledger legacy prefix has no seal");
      const ref=entry.previousSegment??null;if(ref)validatePreviousSegment(ref);
      const expectedPrevious=ref?.lastEntryHash??null;
      if(entry.prevHash!==expectedPrevious||entry.entryHash!==digest(payload(entry)))throw new Error(`tool invocation ledger hash chain is invalid at entry ${index}`);
      start=index;chainStart=entry;previous=entry.entryHash;
    }else if(start<0){
      if(prefixCount++)prefixHash.update(",");
      prefixHash.update(JSON.stringify(entry));
    }else{
      if(entry.tool===CHAIN_START||entry.prevHash!==previous||entry.entryHash!==digest(payload(entry)))throw new Error(`tool invocation ledger hash chain is invalid at entry ${index}`);
      previous=entry.entryHash;
    }
    onEntry?.(entry,index);
  }
  return {
    accept,
    finish(){
      if(start<0){prefixHash.update("]");prefixSha256=prefixHash.digest("hex");}
      return {legacy:start<0,start,lastHash:previous,entries,chainStart,prefixSha256};
    },
  };
}

class JsonArrayScanner{
  constructor(onEntry){
    this.onEntry=onEntry;this.arrayStarted=false;this.arrayEnded=false;this.inItem=false;this.afterComma=false;
    this.itemParts=[];this.curly=0;this.square=0;this.inString=false;this.escape=false;this.count=0;
  }
  push(text,final=false){
    let i=0;
    while(i<text.length){
      if(this.arrayEnded){if(!/\s/.test(text[i]))throw new Error("tool invocation ledger has trailing data");i++;continue;}
      if(!this.arrayStarted){if(/\s/.test(text[i])){i++;continue;}if(text[i]!=="[")throw new Error("tool invocation ledger has an unsupported shape");this.arrayStarted=true;i++;continue;}
      if(!this.inItem){
        if(/\s/.test(text[i])){i++;continue;}
        if(text[i]==="]"){if(this.afterComma)throw new Error("tool invocation ledger has an empty array item");this.arrayEnded=true;i++;continue;}
        this.inItem=true;this.afterComma=false;this.itemParts=[];this.curly=0;this.square=0;this.inString=false;this.escape=false;
      }
      const partStart=i;
      for(;i<text.length;i++){
        const c=text[i];
        if(this.inString){
          if(this.escape)this.escape=false;else if(c==="\\")this.escape=true;else if(c==='"')this.inString=false;
          continue;
        }
        if(c==='"'){this.inString=true;continue;}
        if(c==="{"){this.curly++;continue;}
        if(c==="}"){if(this.curly<1)throw new Error("tool invocation ledger has malformed JSON");this.curly--;continue;}
        if(c==="["){this.square++;continue;}
        if(c==="]"){
          if(this.square>0){this.square--;continue;}
          if(this.curly!==0)throw new Error("tool invocation ledger has malformed JSON");
          this.itemParts.push(text.slice(partStart,i));this.finishItem();this.inItem=false;this.arrayEnded=true;i++;break;
        }
        if(c===","&&this.curly===0&&this.square===0){
          this.itemParts.push(text.slice(partStart,i));this.finishItem();this.inItem=false;this.afterComma=true;i++;break;
        }
      }
      if(this.inItem&&i===text.length)this.itemParts.push(text.slice(partStart));
    }
    if(final&&(!this.arrayStarted||!this.arrayEnded||this.inItem))throw new Error("tool invocation ledger has malformed JSON");
  }
  finishItem(){
    let entry;try{entry=JSON.parse(this.itemParts.join("").trim());}catch{throw new Error("tool invocation ledger has malformed JSON");}
    this.count++;this.onEntry(entry);this.itemParts=[];
  }
}

function scanLedger(file,onEntry){
  const fd=fs.openSync(file,"r"),buffer=Buffer.allocUnsafe(1024*1024),decoder=new StringDecoder("utf8"),fileHash=crypto.createHash("sha256"),validator=createLedgerValidator(onEntry),scanner=new JsonArrayScanner(entry=>validator.accept(entry));
  try{
    while(true){const n=fs.readSync(fd,buffer,0,buffer.length,null);if(!n)break;const chunk=buffer.subarray(0,n);fileHash.update(chunk);scanner.push(decoder.write(chunk));}
    scanner.push(decoder.end(),true);
    const state=validator.finish();if(state.entries!==scanner.count)throw new Error("tool invocation ledger entry count is inconsistent");
    return {...state,fileSha256:fileHash.digest("hex")};
  }finally{fs.closeSync(fd);}
}

function validateArray(log){
  if(!Array.isArray(log))throw new Error("tool invocation ledger has an unsupported shape");
  const validator=createLedgerValidator();for(const entry of log)validator.accept(entry);return validator.finish();
}
function startEntry(previousSegment=null){
  const at=new Date().toISOString();
  return seal({tool:CHAIN_START,...(previousSegment?{previousSegment}:{}),...(previousSegment?{}:{prefixSha256:digest("[]")}),startedAt:at,finishedAt:at,exitCode:0,prevHash:previousSegment?.lastEntryHash??null,outputSummary:previousSegment?"Hash chain continues from the previous sealed segment.":"Invocation ledger hash chain started."});
}
function compactWrite(file,log){
  const temp=`${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(temp,`${JSON.stringify(log)}\n`,{flag:"wx"});renameWithRetry(temp,file);
}
function createActive(file,previousSegment=null){
  fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,`${JSON.stringify([startEntry(previousSegment)])}\n`,{flag:"wx"});
}
function withLock(file,fn){
  const lock=`${file}.lock`;fs.mkdirSync(path.dirname(file),{recursive:true});let fd=null;
  for(let attempt=0;attempt<400;attempt++){try{fd=fs.openSync(lock,"wx");fs.writeSync(fd,JSON.stringify({pid:process.pid,acquiredAt:new Date().toISOString()}));fs.fsyncSync(fd);break;}catch(error){if(fd!=null){try{fs.closeSync(fd);}catch{}fd=null;try{fs.rmSync(lock,{force:true});}catch{}}if(error.code!=="EEXIST")throw error;sleep(25);}}
  if(fd==null)throw new Error("tool invocation ledger lock timeout");
  try{return fn();}finally{try{fs.closeSync(fd);}catch{}fs.rmSync(lock,{force:true});}
}
function ensureActive(file){
  if(fs.existsSync(file))return;
  const segments=segmentFiles(file);if(!segments.length)return;
  const verified=verifySegments(file,segments);createActive(file,verified.at(-1));
}
function validateDirectoryAgainstActive(file,state,segments){
  const ref=state.chainStart?.previousSegment??null;
  if(!segments.length){if(ref)throw new Error("tool invocation ledger active segment references a missing sealed segment");return;}
  if(!ref||state.legacy||state.start!==0)throw new Error("tool invocation ledger active segment does not link to the sealed segments");
  const latest=segments.at(-1);if(path.resolve(path.dirname(file),ref.path)!==path.resolve(latest.path))throw new Error("tool invocation ledger active segment references the wrong sealed segment");
}
function rotateActive(file,scanned=null){
  if(!fs.existsSync(file))return null;
  const state=scanned||scanLedger(file);if(state.entries===0)return null;
  const segments=segmentFiles(file);validateDirectoryAgainstActive(file,state,segments);
  const seq=segments.length+1,dir=segmentDir(file),target=path.join(dir,segmentName(seq));
  fs.mkdirSync(dir,{recursive:true});
  const previousSegment={path:relativeSegmentPath(file,target),sha256:state.fileSha256,lastEntryHash:state.lastHash,entryCount:state.entries};
  renameWithRetry(file,target);
  try{createActive(file,previousSegment);}catch(error){
    // A killed process can leave the active path absent after its sealed rename. The next
    // writer reconstructs the chain start from the verified newest segment.
    throw error;
  }
  return {...previousSegment,bytes:fs.statSync(target).size};
}
function segmentState(file,item){return {...scanLedger(item.path),path:item.path,seq:item.seq};}
function verifySegments(file,segments){
  const verified=[];
  for(let i=0;i<segments.length;i++){
    const state=segmentState(file,segments[i]);
    if(i===0){if(state.chainStart?.previousSegment)throw new Error("tool invocation ledger first segment has an unexpected predecessor");}
    else{
      if(state.legacy||state.start!==0||!state.chainStart?.previousSegment)throw new Error(`tool invocation ledger segment ${segments[i].seq} has no chain start`);
      const expected=verified[i-1];if(!sameReference(state.chainStart.previousSegment,expected))throw new Error(`tool invocation ledger segment ${segments[i].seq} does not link to its predecessor`);
    }
    verified.push(metadataFor(file,state));
  }
  return verified;
}
function segmentThreshold(){
  const raw=process.env.TOOL_INVOCATION_LOG_SEGMENT_BYTES;if(raw==null||raw==="")return DEFAULT_SEGMENT_BYTES;
  const value=Number(raw);if(!Number.isSafeInteger(value)||value<1)throw new Error("TOOL_INVOCATION_LOG_SEGMENT_BYTES must be a positive integer");return value;
}
function shouldRotate(state){return state.legacy?state.entries>0:state.entries>(state.start>=0?state.start+1:0);}

export function rotateInvocationLedger(file=LOG_PATH()){
  return withLock(file,()=>rotateActive(file));
}

export function verifyInvocationLedger(file=LOG_PATH()){
  if(!fs.existsSync(file))throw new Error("tool invocation ledger is missing");
  const active=scanLedger(file),segments=segmentFiles(file),verified=verifySegments(file,segments);
  if(active.legacy)throw new Error("tool invocation ledger has not been sealed into the mandatory hash chain");
  if(segments.length){
    if(active.start!==0||!active.chainStart?.previousSegment||!sameReference(active.chainStart.previousSegment,verified.at(-1)))throw new Error("tool invocation ledger active segment does not link to the sealed segments");
  }else if(active.chainStart?.previousSegment)throw new Error("tool invocation ledger references a missing sealed segment");
  return {entries:verified.reduce((count,segment)=>count+segment.entryCount,active.entries),activeEntries:active.entries,chainStart:active.start,lastHash:active.lastHash,segments:segments.length};
}

// Search the active ledger first, then sealed files newest-first. Within a file,
// retain its last matching entry because entries are appended in chronological order.
export function findInvocationMatches(predicates,file=LOG_PATH()){
  if(!Array.isArray(predicates)||predicates.some(predicate=>typeof predicate!=="function"))throw new TypeError("invocation predicates must be functions");
  const matches=predicates.map(()=>null),files=[file,...segmentFiles(file).slice().reverse().map(segment=>segment.path)];
  for(const candidate of files){
    if(!fs.existsSync(candidate))continue;
    const latest=predicates.map(()=>null);
    scanLedger(candidate,entry=>{for(let i=0;i<predicates.length;i++)if(!matches[i]&&predicates[i](entry))latest[i]=entry;});
    for(let i=0;i<matches.length;i++)if(!matches[i]&&latest[i])matches[i]=latest[i];
    if(matches.every(Boolean))break;
  }
  return matches;
}
export function findInvocation(predicate,file=LOG_PATH()){
  if(typeof predicate!=="function")throw new TypeError("invocation predicate must be a function");
  return findInvocationMatches([predicate],file)[0];
}

function mutate(fn){
  const file=LOG_PATH();return withLock(file,()=>{
    ensureActive(file);
    if(fs.existsSync(file)&&fs.statSync(file).size>segmentThreshold()){
      const scanned=scanLedger(file);if(shouldRotate(scanned))rotateActive(file,scanned);
    }
    let log=[];
    if(fs.existsSync(file))log=JSON.parse(fs.readFileSync(file,"utf8"));
    let state=validateArray(log);
    validateDirectoryAgainstActive(file,state,segmentFiles(file));
    if(state.legacy){
      const at=new Date().toISOString();log.push(seal({tool:CHAIN_START,prefixSha256:state.prefixSha256,startedAt:at,finishedAt:at,exitCode:0,prevHash:null,outputSummary:"Legacy ledger prefix sealed; all subsequent entries are hash chained."}));
      state=validateArray(log);
    }else if(!log.length){log=[startEntry()];state=validateArray(log);}
    const beforeLen=log.length;log=fn(log,state)||log;
    let previous=state.lastHash;
    for(let i=beforeLen;i<log.length;i++){const entry=log[i];if(entry.prevHash!==previous||entry.entryHash!==digest(payload(entry)))throw new Error(`tool invocation ledger hash chain is invalid at entry ${i}`);previous=entry.entryHash;}
    compactWrite(file,log);
    if(fs.statSync(file).size>segmentThreshold()){
      const scanned=scanLedger(file);if(shouldRotate(scanned))rotateActive(file,scanned);
    }
  });
}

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

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(process.argv.includes("--rotate")){
    try{const result=rotateInvocationLedger();console.log(result?`Rotated ${result.entryCount} ledger entries to ${result.path} (${result.bytes} bytes).`:"Invocation ledger is absent or empty; nothing rotated.");}
    catch(error){console.error(`Invocation ledger rotation failed: ${error.message}`);process.exitCode=1;}
  }else{console.error("Usage: node build/tools/lib/invocation_log.mjs --rotate");process.exitCode=2;}
}
