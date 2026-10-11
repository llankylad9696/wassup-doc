import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {RecoveryState} from "./recovery_resolver.mjs";
import {loadExecutionMap} from "../execution_map.mjs";
import {validate as validateSchema} from "./schema_check.mjs";
import {validateArtifactManifest} from "./artifact_manifest.mjs";
import {validatePStage} from "./p_stage_gates_eager.mjs";
import {assessP00Currency} from "./p00_context.mjs";
import {pStageDependencyErrors} from "./p_stage_runtime.mjs";
import {verifyModelCallReuseSync} from "./model_call_reuse.mjs";
import {canonicalizeForHash,sha256Hex} from "./stage_input_fingerprint.mjs";
import {VALIDATE_ONCE_CEILING_MS} from "./validate_once_policy.mjs";

const read=file=>JSON.parse(fs.readFileSync(file,"utf8"));
const hash=file=>`sha256:${crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")}`;
const schema=name=>JSON.parse(fs.readFileSync(new URL(`../../schemas/${name}.schema.json`,import.meta.url),"utf8"));
const MODULE_ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../../..");
const RECOVERY_MEMO_VERSION="p-recovery-memo-v1";
const RECOVERY_MEMO_STAGES=new Set(["P00","P01","P02","P03","P04","P05"]);
const RECOVERY_MEMO_MAX_ENTRIES=128;
const recoveryMemo=new Map();

class MemoIneligibleError extends Error {
  constructor(message, cause=null, missing=false) {
    super(message);
    this.name="MemoIneligibleError";
    this.code="MEMO_INELIGIBLE";
    this.memoMissing=missing;
    if(cause)this.cause=cause;
  }
}

function memoRelative(relative) {
  if(typeof relative!=="string"||!relative||relative.includes("\0")||path.posix.isAbsolute(relative)||path.win32.isAbsolute(relative)||/^[a-z]:/i.test(relative))
    throw new MemoIneligibleError("memo path is not a strict project-relative path");
  const parts=relative.split(/[\\/]/);
  if(parts.some(part=>!part||part==="."||part===".."))throw new MemoIneligibleError("memo path contains an empty, dot, or parent segment");
  return parts.join("/");
}

function normalizedStat(stat, {file=false}={}) {
  if(typeof stat.dev!=="bigint"||typeof stat.ino!=="bigint"||typeof stat.mode!=="bigint"||stat.ino===0n)
    throw new MemoIneligibleError("memo filesystem identity is unsupported");
  const result={dev:String(stat.dev),ino:String(stat.ino),mode:String(stat.mode)};
  if(file){
    if(typeof stat.size!=="bigint"||typeof stat.mtimeNs!=="bigint"||typeof stat.ctimeNs!=="bigint")
      throw new MemoIneligibleError("memo nanosecond file metadata is unavailable");
    result.size=String(stat.size);result.mtimeNs=String(stat.mtimeNs);result.ctimeNs=String(stat.ctimeNs);
  }
  return result;
}

// Keep directory timestamps in the source census so unchanged directory
// metadata can be compared without canonicalizing every nested stat object.
function normalizedDirectoryStat(stat) {
  const result=normalizedStat(stat);
  if(typeof stat.mtimeNs!=="bigint"||typeof stat.ctimeNs!=="bigint")throw new MemoIneligibleError("memo directory timestamps are unavailable");
  result.mtimeNs=String(stat.mtimeNs);result.ctimeNs=String(stat.ctimeNs);
  return result;
}

function memoLstat(file) {
  try{return fs.lstatSync(file,{bigint:true});}
  catch(error){if(error?.code==="ENOENT")throw new MemoIneligibleError("memo path is missing",error,true);throw new MemoIneligibleError("memo path cannot be inspected",error);}
}

function memoRoot(root) {
  const base=path.resolve(root),stat=memoLstat(base);
  if(stat.isSymbolicLink()||!stat.isDirectory())throw new MemoIneligibleError("memo project root is not a real directory");
  return {base,identity:normalizedStat(stat)};
}

function memoFileState(root, relative) {
  const normalized=memoRelative(relative),{base}=memoRoot(root),target=path.resolve(base,...normalized.split("/"));
  const rel=path.relative(base,target),segments=rel.split(path.sep);
  if(!rel||path.isAbsolute(rel)||segments.some(part=>!part||part==="."||part===".."))throw new MemoIneligibleError("memo path escapes project root");
  const ancestors=[];let current=base;
  const rootStat=memoLstat(current);
  if(rootStat.isSymbolicLink()||!rootStat.isDirectory())throw new MemoIneligibleError("memo project root is not a real directory");
  ancestors.push({path:"",...normalizedStat(rootStat)});
  for(let index=0;index<segments.length-1;index+=1){
    current=path.join(current,segments[index]);const stat=memoLstat(current);
    if(stat.isSymbolicLink()||!stat.isDirectory())throw new MemoIneligibleError("memo ancestor is not a link-safe directory");
    ancestors.push({path:segments.slice(0,index+1).join("/"),...normalizedStat(stat)});
  }
  const fileStat=memoLstat(target);
  if(fileStat.isSymbolicLink()||!fileStat.isFile())throw new MemoIneligibleError("memo target is not a regular file");
  const fileIdentity=normalizedStat(fileStat,{file:true});
  let descriptor;
  try{descriptor=fs.openSync(target,"r");const opened=fs.fstatSync(descriptor,{bigint:true});if(!opened.isFile()||canonicalizeForHash(normalizedStat(opened,{file:true}))!==canonicalizeForHash(fileIdentity))throw new MemoIneligibleError("memo file changed while it was opened");}
  catch(error){if(error instanceof MemoIneligibleError)throw error;throw new MemoIneligibleError("memo target is unreadable",error);}
  finally{if(descriptor!==undefined)try{fs.closeSync(descriptor);}catch{}}
  for(const ancestor of ancestors){const file=ancestor.path?path.join(base,...ancestor.path.split("/")):base,stat=memoLstat(file);if(stat.isSymbolicLink()||!stat.isDirectory()||canonicalizeForHash(normalizedStat(stat))!==canonicalizeForHash({dev:ancestor.dev,ino:ancestor.ino,mode:ancestor.mode}))throw new MemoIneligibleError("memo ancestor changed during inspection");}
  return {path:normalized,ancestors,file:fileIdentity};
}

function memoDirectoryIdentity(root, relative) {
  const normalized=relative===""?"":memoRelative(relative),{base}=memoRoot(root),target=normalized?path.resolve(base,...normalized.split("/")):base;
  const rel=path.relative(base,target),segments=rel?rel.split(path.sep):[],ancestors=[];let current=base;
  const rootStat=memoLstat(current);if(rootStat.isSymbolicLink()||!rootStat.isDirectory())throw new MemoIneligibleError("memo project root is not a real directory");
  ancestors.push({path:"",...normalizedDirectoryStat(rootStat)});
  for(let index=0;index<segments.length;index+=1){current=path.join(current,segments[index]);const stat=memoLstat(current);if(stat.isSymbolicLink()||!stat.isDirectory())throw new MemoIneligibleError("memo directory path is unsafe");ancestors.push({path:segments.slice(0,index+1).join("/"),...normalizedDirectoryStat(stat)});}
  return {path:normalized,ancestors};
}

function memoFileOrAbsentState(root, relative) {
  const normalized=memoRelative(relative);
  try{return {path:normalized,exists:true,state:memoFileState(root,normalized)};}
  catch(error){
    if(!error.memoMissing)throw error;
    const parts=normalized.split("/");
    while(parts.length){parts.pop();const candidate=parts.join("/");try{return {path:normalized,exists:false,nearestParent:memoDirectoryIdentity(root,candidate)};}catch(parentError){if(!parentError.memoMissing)throw parentError;}}
    return {path:normalized,exists:false,nearestParent:memoDirectoryIdentity(root,"")};
  }
}

const treeStateCache=new Map();
const TREE_STATE_CACHE_MAX_ENTRIES=64;
const treeStateCacheKey=(root,relative,allFiles)=>`${path.resolve(root)}\0${relative}\0${allFiles?"all":"source"}`;

function memoTreeState(root, relative, {allFiles=false}={}) {
  const cacheKey=treeStateCacheKey(root,relative,allFiles),cached=treeStateCache.get(cacheKey);
  if(cached&&memoTreeMatches(root,cached,{allFiles}))return cached;
  const normalized=memoRelative(relative),rootState=memoDirectoryIdentity(root,normalized),base=path.resolve(root,...normalized.split("/")),entries=[];
  const walk=(directory,relativeDirectory)=>{
    const names=fs.readdirSync(directory).sort((left,right)=>left<right?-1:left>right?1:0);
    for(const name of names){
      if(!name||name==="."||name===".."||name.includes("/")||name.includes("\\")||name.includes("\0"))throw new MemoIneligibleError("memo tree contains an unsafe entry name");
      const child=path.join(directory,name),childRelative=`${relativeDirectory}/${name}`,stat=memoLstat(child);
      if(stat.isSymbolicLink())throw new MemoIneligibleError("memo tree contains a link or reparse point");
      if(stat.isDirectory()){
        entries.push({path:childRelative,type:"directory",identity:normalizedDirectoryStat(stat)});walk(child,childRelative);
      }else if(stat.isFile()){
        const includeState=allFiles||/\.(?:js|mjs|cjs|json)$/i.test(name);
        entries.push({path:childRelative,type:"file",...(includeState?{state:memoFileState(root,childRelative)}:{})});
      }else throw new MemoIneligibleError("memo tree contains a non-regular entry");
    }
  };
  walk(base,normalized);
  entries.sort((left,right)=>left.path<right.path?-1:left.path>right.path?1:0);
  const result={root:normalized,rootState,entries};treeStateCache.set(cacheKey,result);
  while(treeStateCache.size>TREE_STATE_CACHE_MAX_ENTRIES)treeStateCache.delete(treeStateCache.keys().next().value);
  return result;
}

function memoTreeMatches(root, expected, {allFiles=false}={}) {
  try{
    const mismatch=()=>{treeStateCache.delete(treeStateCacheKey(root,expected.root,allFiles));return false;};
    const currentRoot=memoDirectoryIdentity(root,expected.root);
    const sameStat=(a,b)=>Boolean(a&&b&&a.dev===b.dev&&a.ino===b.ino&&a.mode===b.mode&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs);
    if(!sameStat(currentRoot.ancestors.at(-1),expected.rootState.ancestors.at(-1)))return mismatch();
    // Enumerate names once per directory to catch additions/removals even when
    // filesystem timestamps are restored, then stat known entries directly to
    // catch content and metadata mutations without a recursive lstat walk.
    const childrenByDirectory=new Map([[expected.root,[]]]);
    for(const row of expected.entries){const parent=row.path.slice(0,row.path.lastIndexOf("/"));const name=row.path.slice(row.path.lastIndexOf("/")+1);const list=childrenByDirectory.get(parent)||[];list.push(name);childrenByDirectory.set(parent,list);if(row.type==="directory"&&!childrenByDirectory.has(row.path))childrenByDirectory.set(row.path,[]);}
    for(const [relativeDirectory,expectedNames] of childrenByDirectory){
      const directory=path.resolve(root,...relativeDirectory.split("/")),names=fs.readdirSync(directory).sort((a,b)=>a.localeCompare(b)),sortedExpected=expectedNames.slice().sort((a,b)=>a.localeCompare(b));
      if(names.length!==sortedExpected.length||names.some((name,index)=>name!==sortedExpected[index]))return mismatch();
    }
    for(const row of expected.entries){
      const stat=memoLstat(path.resolve(root,...row.path.split("/")));
      if(row.type==="directory"){
        if(stat.isSymbolicLink()||!stat.isDirectory()||!sameStat(normalizedDirectoryStat(stat),row.identity))return mismatch();
      }else{
        if(stat.isSymbolicLink()||!stat.isFile())return mismatch();
        const includeState=allFiles||/\.(?:js|mjs|cjs|json)$/i.test(path.posix.basename(row.path));
        if(includeState&&(!row.state||!sameStat(normalizedStat(stat,{file:true}),row.state.file)))return mismatch();
      }
    }
    return true;
  }catch{treeStateCache.delete(treeStateCacheKey(root,expected.root,allFiles));return false;}
}

function readMemoBytes(root, relative) {
  const before=memoFileState(root,relative),file=path.resolve(root,...before.path.split("/"));
  let bytes;try{bytes=fs.readFileSync(file);}catch(error){throw new MemoIneligibleError("memo file cannot be read",error);}
  const after=memoFileState(root,relative);
  if(canonicalizeForHash(before)!==canonicalizeForHash(after))throw new MemoIneligibleError("memo file changed while it was read");
  return {bytes,state:after};
}

function readMemoJson(root, relative) {
  const readResult=readMemoBytes(root,relative);
  return {value:JSON.parse(readResult.bytes.toString("utf8")),state:readResult.state,bytes:readResult.bytes};
}

function receiptOutputFootprint(receipt) {
  if(!Array.isArray(receipt?.outputs))throw new MemoIneligibleError("receipt output collection is malformed");
  return receipt.outputs.map(output=>{
    if(!output||typeof output!=="object"||Array.isArray(output))throw new MemoIneligibleError("receipt output row is malformed");
    return {...output};
  });
}

function verifiedOutputPayloads(root, receipt) {
  const payloads=[];
  for(const output of receiptOutputFootprint(receipt)){
    const target=readMemoBytes(root,output.path),manifestBytes=readMemoBytes(root,output.manifestPath);
    const digest=`sha256:${crypto.createHash("sha256").update(target.bytes).digest("hex")}`,manifestDigest=`sha256:${crypto.createHash("sha256").update(manifestBytes.bytes).digest("hex")}`;
    if(digest!==output.sha256||manifestDigest!==output.manifestHash)throw new MemoIneligibleError("receipt output or manifest changed before memo validation");
    const manifest=JSON.parse(manifestBytes.bytes.toString("utf8")),checked=validateArtifactManifest(manifest);
    if(!checked.ok||manifest.contentHash!==output.sha256||manifest.runId!==receipt.runId||manifest.payloadSchema?.name!==output.payloadSchema)throw new MemoIneligibleError("receipt output manifest is not verified for memo preparation");
    payloads.push({...output,payload:JSON.parse(target.bytes.toString("utf8"))});
  }
  return payloads;
}

function addPath(paths, relative) {
  const normalized=memoRelative(relative);paths.push(normalized);return normalized;
}

function buildStageFootprint({root,episode,stage,receipt,previousReceipt,verifiedOutputs,p00Currency}) {
  const paths=[`build/runtime/pipeline/${episode}/receipts/${stage.id}.json`],references=[];
  for(const output of receiptOutputFootprint(receipt)){addPath(paths,output.path);addPath(paths,output.manifestPath);}
  const byRole=(rows,role)=>rows.find(row=>row.role===role)?.payload;
  const sourceJson=(relative,refs=[])=>{
    const normalized=addPath(paths,relative),parsed=readMemoJson(root,normalized),targetPaths=[];
    for(const item of refs)targetPaths.push(addPath(paths,item));
    references.push({source:normalized,paths:[...new Set(targetPaths)].sort()});
    return parsed.value;
  };
  if(stage.id==="P00"){
    const inputs=byRole(verifiedOutputs,"input-set"),boundary=byRole(verifiedOutputs,"retained-boundary");
    if(!inputs||!Array.isArray(inputs.files)||!boundary||!Array.isArray(boundary.artifacts))throw new MemoIneligibleError("P00 memo output collections are malformed");
    for(const row of inputs.files){if(!row||typeof row.path!=="string")throw new MemoIneligibleError("P00 input-set path is malformed");addPath(paths,row.path);}
    for(const row of boundary.artifacts){if(row?.availability==="present"){if(typeof row.path!=="string")throw new MemoIneligibleError("P00 retained artifact path is malformed");addPath(paths,row.path);}}
    addPath(paths,"build/config/llm_routing.json");
  }else if(stage.id==="P01"){
    const p00Relative=`build/runtime/pipeline/${episode}/receipts/P00.json`;
    const p00=sourceJson(p00Relative,[]);
    if(canonicalizeForHash(p00)!==canonicalizeForHash(previousReceipt)||!Array.isArray(p00.outputs))throw new MemoIneligibleError("P01 P00 receipt differs from its validated predecessor");
    const row=p00.outputs.find(item=>item.role==="retained-boundary");
    if(!row?.path)throw new MemoIneligibleError("P01 retained boundary output is missing");
    const boundary=verifiedOutputPayloads(root,p00).find(item=>item.role==="retained-boundary")?.payload;
    if(!boundary||!Array.isArray(boundary.artifacts))throw new MemoIneligibleError("P01 retained boundary payload is malformed");
    addPath(paths,row.path);
    const narration=boundary.artifacts.filter(item=>item.legacyStageId==="S06"&&typeof item.role==="string"&&item.role.includes("narration"));
    for(const item of narration){if(typeof item.path!=="string")throw new MemoIneligibleError("P01 retained narration path is malformed");addPath(paths,item.path);}
    references[0].paths=[row.path,...narration.map(item=>item.path)].map(item=>memoRelative(item)).sort();
  }else if(stage.id==="P02"){
    const packagePath=`scripts/${episode}/script_package.v2.json`,episodeIntake=`build/intake/${episode}.json`,currentBinding="build/intake/current_input_binding.json",transcript=`videos/${episode}/build/transcript/audio.json`;
    addPath(paths,packagePath);
    const intake=sourceJson(episodeIntake),current=sourceJson(currentBinding),audio=sourceJson(transcript);
    const binding=byRole(verifiedOutputs,"alignment-binding");
    const audioPaths=[binding?.audioInput?.audioPath,intake?.inputs?.audio?.file,current?.audio?.path].filter(value=>typeof value==="string");
    if(!binding?.audioInput||audioPaths.length!==3)throw new MemoIneligibleError("P02 retained audio path references are incomplete");
    for(const audioPath of audioPaths)addPath(paths,audioPath);
    for(const source of references.slice(-3))source.paths=[...new Set(audioPaths)].sort();
    if(!audio||typeof audio!=="object")throw new MemoIneligibleError("P02 transcript audio input is malformed");
  }else if(stage.id==="P03"){
    addPath(paths,`scripts/${episode}/script_package.v2.json`);
    addPath(paths,`videos/${episode}/build/transcript/narration_alignment.v1.json`);
    addPath(paths,"build/intelligence/channel_profile.json");
    const inputHashes=p00Currency?.context?.inputHashes;
    if(!inputHashes||typeof inputHashes!=="object"||Array.isArray(inputHashes))throw new MemoIneligibleError("P03 verified P00 input hash set is malformed");
    for(const relative of Object.keys(inputHashes))if(relative!=="job-input-descriptor")addPath(paths,relative);
  }else if(stage.id==="P04"){
    const p03Relative=`build/runtime/pipeline/${episode}/receipts/P03.json`,p03=sourceJson(p03Relative,[]);
    if(canonicalizeForHash(p03)!==canonicalizeForHash(previousReceipt)||!Array.isArray(p03.outputs))throw new MemoIneligibleError("P04 P03 receipt differs from its validated predecessor");
    const opportunities=p03.outputs.find(item=>item.role==="opportunities");
    if(!opportunities?.path)throw new MemoIneligibleError("P04 opportunities output is missing");
    addPath(paths,opportunities.path);
    const registry=sourceJson("build/config/data_source_registry.json");
    if(!Array.isArray(registry?.sources))throw new MemoIneligibleError("P04 data source registry sources are malformed");
    const contractPaths=[];
    for(const row of registry.sources)if(row?.enabled===true&&row.contractRef){if(typeof row.contractRef.file!=="string")throw new MemoIneligibleError("P04 enabled data source contract reference is malformed");contractPaths.push(memoRelative(row.contractRef.file));}
    for(const contract of contractPaths)addPath(paths,contract);
    references.at(-1).paths=[...new Set(contractPaths)].sort();
    references[0].paths=[opportunities.path];
  }
  const uniquePaths=[...new Set(paths)].sort();
  const fileStates=uniquePaths.map(relative=>memoFileState(root,relative));
  return {paths:uniquePaths,references:references.map(row=>({source:row.source,paths:[...row.paths]})).sort((a,b)=>a.source<b.source?-1:a.source>b.source?1:0),fileStates};
}

function stageReceiptPath(episode,stage) {return `build/runtime/pipeline/${episode}/receipts/${stage.id}.json`;}

export function verifyReceiptModelCallReuse({root=process.cwd(),episode,receipt}={}) {
  const results=[];
  for(const [index,row] of (Array.isArray(receipt?.modelCalls)?receipt.modelCalls:[]).entries()) {
    if(!row||!Object.hasOwn(row,"reusedFrom"))continue;
    const checked=verifyModelCallReuseSync({root,episode,reusedFrom:row.reusedFrom});
    results.push({index,reusedFrom:row.reusedFrom,ok:checked.ok,errors:checked.errors});
  }
  return {results,errors:results.flatMap(row=>row.errors.map(error=>`modelCalls[${row.index}].reusedFrom: ${error}`))};
}

// W456C stable content identity helpers (reuse-ledger evidence). The in-process memo keeps its full-input identity:
// replacing it let source/schema/non-output input changes reuse stale passes (2026-10-10 preship).
export function pRecoveryMemoEligibility({stageId,identityComplete,footprintVerified}={}) {return RECOVERY_MEMO_STAGES.has(stageId)&&identityComplete===true&&footprintVerified===true;}
const stableProjection=value=>Array.isArray(value)?value.map(stableProjection):value&&typeof value==="object"?Object.fromEntries(Object.entries(value).filter(([key,item])=>!(/^(?:runId|stageRunId|receiptBytes|receiptHash|createdAt|completedAt|updatedAt|timestamp|startedAt|finishedAt|absolutePath|tempPath)$/i.test(key))&&!(typeof item==="string"&&(path.isAbsolute(item)||path.win32.isAbsolute(item)))).map(([key,item])=>[key,stableProjection(item)])):value;
function readStageReuseLedger(file){try{const rows=fs.readFileSync(file,"utf8").split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));if(rows.some(row=>!row||row.step!=="p-stage-receipt"||typeof row.unitId!=="string"||!/^sha256:[0-9a-f]{64}$/.test(row.identitySha256||"")||!['hit','miss','ran','refused'].includes(row.outcome)))throw new Error("invalid stage reuse ledger");return rows;}catch(error){if(error.code==="ENOENT")return [];throw error;}}
const REUSE_STAGE_FILES={P00:["p00_bind_qualify.mjs"],P01:["p01_script_evidence.mjs"],P02:["p02_narration_alignment.mjs"],P03:["p03_requirements.mjs"],P04:["p04_discovery.mjs"],P05:["p05_checks.mjs"],P06:["p06_inventory_gate.mjs"],P07:["p07_allocate.mjs","p07_base_allocation.mjs","p07_overlay_resolution.mjs"],P08:["p08_gap_resolution.mjs"],P09:["p09_audio_plan.mjs"],P10:["p10_lock_compile.mjs"],P11:["p11_render_chapters.mjs"],P12:["p12_delivery.mjs"],P13:["p13_finalize.mjs"]};
function pRecoveryContentIdentity(receipt,verified){const rows=verified.map(row=>({role:row.role,sha256:`sha256:${crypto.createHash("sha256").update(canonicalizeForHash(stableProjection(row.payload))).digest("hex")}`})).sort((a,b)=>a.role.localeCompare(b.role));return `sha256:${crypto.createHash("sha256").update(canonicalizeForHash({stageId:receipt.stageId,outputs:rows})).digest("hex")}`;}
function pRecoveryReuseIdentity({root,receipt,previousReceipt=null}={}){
  try{
    const stageId=receipt?.stageId,outputs=receipt?.outputs;if(!/^P(?:0[0-9]|1[0-3])$/.test(stageId)||!Array.isArray(outputs)||!outputs.length)throw new Error("stage receipt identity is incomplete");
    const verified=verifiedOutputPayloads(root,receipt),payloadByRole=new Map(verified.map(row=>[row.role,row.payload]));
    const codeReadSet={};for(const relative of [...REUSE_STAGE_FILES[stageId].map(name=>`build/tools/${name}`),"build/tools/lib/p_stage_runtime.mjs","build/tools/lib/p_stage_gates.mjs",`build/tools/lib/p_stage_gates/${stageId}.mjs`,"build/tools/lib/p00_context.mjs"]){let file=path.join(root,...relative.split("/"));if(!fs.existsSync(file))file=path.join(MODULE_ROOT,...relative.split("/"));if(!fs.existsSync(file))throw new Error("stage code read set is incomplete");codeReadSet[relative]=hash(file);}
    const inputHashes=receipt.inputHashes;if(!inputHashes||typeof inputHashes!=="object"||Array.isArray(inputHashes))throw new Error("recorded stage input read set is incomplete");
    const outputContent=Object.fromEntries(outputs.map(row=>{if(typeof row?.role!=="string"||!/^sha256:[0-9a-f]{64}$/.test(row.sha256||""))throw new Error("stage output content identity is untraceable");const payload=payloadByRole.get(row.role);if(!payload)throw new Error("stage output trace is incomplete");return [row.role,`sha256:${crypto.createHash("sha256").update(canonicalizeForHash(stableProjection(payload))).digest("hex")}`];}).sort(([a],[b])=>a.localeCompare(b)));
    let upstreamArtifactContent=null;if(stageId!=="P00"){const dep=receipt.dependencies?.[0];if(!dep?.contentIdentity)throw new Error("upstream artifact content identity is incomplete");upstreamArtifactContent=previousReceipt?pRecoveryContentIdentity(previousReceipt,verifiedOutputPayloads(root,previousReceipt)):dep.contentIdentity;}
    const runConfig=payloadByRole.get("run-config")||null;
    const components={stageCodeReadSet:codeReadSet,configReadSet:Object.fromEntries(Object.entries(inputHashes).filter(([name])=>/^build\/config\/|^production\/.*POLICY|EXECUTION_MAP|gate_manifest/i.test(name)).sort(([a],[b])=>a.localeCompare(b))),upstreamArtifactContent,currentInputContent:inputHashes,routePolicy:{policyHash:runConfig?.policyHash||null,providerContractHashes:runConfig?.providerContractHashes||{},routeInputs:Object.fromEntries(Object.entries(inputHashes).filter(([name])=>/routing|provider|qualification|policy/i.test(name)).sort(([a],[b])=>a.localeCompare(b)))},outputContent};
    if(stageId==="P00"){const needed=["run-config","policy","capability-snapshot","retained-boundary","input-set"];if(needed.some(role=>!outputContent[role]))throw new Error("P00 retained/profile/capability/policy/job-input trace is incomplete");components.p00Binding={runConfig:outputContent["run-config"],policy:outputContent.policy,capability:outputContent["capability-snapshot"],retainedBoundary:outputContent["retained-boundary"],jobInputSet:outputContent["input-set"]};}
    const componentDigests=Object.fromEntries(Object.entries(components).sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>[key,crypto.createHash("sha256").update(canonicalizeForHash(value)).digest("hex")]));
    return {complete:true,identitySha256:crypto.createHash("sha256").update(canonicalizeForHash(componentDigests)).digest("hex"),componentDigests};
  }catch{return {complete:false,identitySha256:null,componentDigests:{}};}
}
function recoveryMemoIdentity({root,episode,jobId,runId,stage,receipt,receiptBytesHash,receiptState,common,footprint,modelCallReuseVerification=null,stored=null}) {
  try{
    if(!common?.eligible||!common.identity)return null;
    const currentReceiptState=memoFileState(root,stageReceiptPath(episode,stage));
    if(!receiptState||canonicalizeForHash(currentReceiptState)!==canonicalizeForHash(receiptState))return null;
    let activeFootprint=footprint;
    if(stored){
      const previousStates=new Map(stored.footprint.fileStates.map(row=>[row.path,row]));
      for(const reference of stored.footprint.references){
        const expected=previousStates.get(reference.source),current=memoFileState(root,reference.source);
        if(!expected||canonicalizeForHash(current)!==canonicalizeForHash(expected))return null;
      }
      const fileStates=stored.footprint.paths.map(relative=>memoFileState(root,relative));
      activeFootprint={...stored.footprint,fileStates};
    }else if(footprint){
      const fileStates=footprint.paths.map(relative=>memoFileState(root,relative));
      activeFootprint={...footprint,fileStates};
    }else return null;
    const scope={root:path.resolve(root),moduleRoot:MODULE_ROOT,episode,jobId,runId,stageId:stage.id};
    const value={version:RECOVERY_MEMO_VERSION,scope,receiptBytesHash,receiptState:currentReceiptState,activeMap:common.activeMap,pointer:common.pointer,p00ContextHash:common.p00ContextHash,common:common.value,outputs:receiptOutputFootprint(receipt),modelCallReuseVerification,footprint:{references:activeFootprint.references,files:activeFootprint.fileStates}};
    return {value,identity:canonicalizeForHash(value),footprint:activeFootprint};
  }catch{return null;}
}

function captureCommonGuard({root,episode,jobId,runId,activeMap,pointer,pointerBytesHash,p00Currency,baseline=null}) {
  const context=p00Currency?.context;
  if(p00Currency?.ok!==true||typeof context?.contextHash!=="string"||!context.contextHash)return {eligible:false,identity:null};
  try{
    const resolvedRoot=path.resolve(root),moduleRoot=MODULE_ROOT,pointerRelative=`build/runtime/pipeline/${episode}/current.json`;
    const pointerRead=readMemoBytes(root,pointerRelative),currentPointer=JSON.parse(pointerRead.bytes.toString("utf8"));
    if(pointerBytesHash&&`sha256:${crypto.createHash("sha256").update(pointerRead.bytes).digest("hex")}`!==pointerBytesHash)return {eligible:false,identity:null};
    if(canonicalizeForHash(currentPointer)!==canonicalizeForHash(pointer))return {eligible:false,identity:null};
    const p00Path=`build/runtime/pipeline/${episode}/receipts/P00.json`,p00Bytes=readMemoBytes(root,p00Path);
    const p00ReceiptHash=`sha256:${crypto.createHash("sha256").update(p00Bytes.bytes).digest("hex")}`;
    const adoption=memoFileOrAbsentState(root,"build/runtime/engine_release_adoption.json");
    const rebind=memoFileOrAbsentState(root,`build/runtime/pipeline/${episode}/runs/${runId}/engine_rebinds.jsonl`);
    const routing=memoFileState(root,"build/config/llm_routing.json");
    if(baseline&&(!memoTreeMatches(moduleRoot,baseline.tools)||!memoTreeMatches(moduleRoot,baseline.moduleSchemas,{allFiles:true})||resolvedRoot!==moduleRoot&& !memoTreeMatches(root,baseline.projectSchemas,{allFiles:true})))throw new MemoIneligibleError("memo common source tree changed during validation");
    const tools=baseline?.tools||memoTreeState(moduleRoot,"build/tools");
    const moduleSchemas=baseline?.moduleSchemas||memoTreeState(moduleRoot,"build/schemas",{allFiles:true});
    const projectSchemas=resolvedRoot===moduleRoot?null:(baseline?.projectSchemas||memoTreeState(root,"build/schemas",{allFiles:true}));
    const value={projectRoot:resolvedRoot,moduleRoot,episode,jobId,runId,activeMap:canonicalizeForHash(activeMap),pointer:canonicalizeForHash(currentPointer),pointerState:pointerRead.state,p00ContextHash:context.contextHash,p00ReceiptHash,p00ReceiptState:p00Bytes.state,adoption,rebind,routing,tools,moduleSchemas,projectSchemas};
    return {eligible:adoption.exists===true,identity:canonicalizeForHash(value),value,activeMap:value.activeMap,pointer:value.pointer,p00ContextHash:value.p00ContextHash,options:{root,episode,jobId,runId,activeMap,pointer,pointerBytesHash,p00Currency}};
  }catch{return {eligible:false,identity:null};}
}

function sameCommonGuard(previous, current) {return Boolean(previous?.eligible&&current?.eligible&&previous.identity===current.identity);}

function validatePStageReceiptBody({root,episode,jobId,runId,stage,receipt,validateGate=validatePStage}, initialErrors=[]) {
  const errors=[...initialErrors],outputs=[];
  for(const output of receipt?.outputs||[])try{
    const target=path.resolve(root,output.path),manifestPath=path.resolve(root,output.manifestPath),base=path.resolve(root);
    if(!target.startsWith(`${base}${path.sep}`)||!manifestPath.startsWith(`${base}${path.sep}`))throw new Error("output path escapes project root");
    if(hash(target)!==output.sha256)throw new Error(`output hash mismatch:${output.role}`);
    if(hash(manifestPath)!==output.manifestHash)throw new Error(`manifest hash mismatch:${output.role}`);
    const manifest=read(manifestPath),checked=validateArtifactManifest(manifest);
    if(!checked.ok||manifest.contentHash!==output.sha256||manifest.runId!==runId||manifest.payloadSchema?.name!==output.payloadSchema)throw new Error(`manifest invalid:${output.role}`);
    outputs.push({...output,payload:read(target)});
  }catch(error){errors.push(error.message);}
  if(!errors.length){
    const gate=validateGate({root,episode,jobId,runId,stageId:stage.id,stageRunId:receipt.stageRunId,phase:"resume",outputs});
    if(!gate.ok)errors.push(...gate.errors.map(message=>`gate ${stage.id}: ${message}`));
    else {
      const bound=gateValidationHash(stage.id,receipt.outputs);
      if(receipt.gate.validationHash!==bound)errors.push("stage gate validation hash does not match current outputs");
    }
  }
  return errors;
}

function scopeKey({root,episode,jobId,runId,stage}) {return canonicalizeForHash({root:path.resolve(root),moduleRoot:MODULE_ROOT,episode,jobId,runId,stageId:stage.id});}

function runMemoizedBody(args, prefixErrors, memo) {
  const key=scopeKey(args);
  if(prefixErrors.length){recoveryMemo.delete(key);return validatePStageReceiptBody(args,prefixErrors);}
  if(!memo?.enabled){recoveryMemo.delete(key);return validatePStageReceiptBody(args);}
  let common;
  try{common=memo.getCommon();}catch{common=null;}
  if(!common?.eligible){recoveryMemo.delete(key);return validatePStageReceiptBody(args);}
  try{if(canonicalizeForHash(memoFileState(args.root,stageReceiptPath(args.episode,args.stage)))!==canonicalizeForHash(memo.receiptState)){recoveryMemo.delete(key);return ["receipt changed while it was read"];}}
  catch{recoveryMemo.delete(key);return ["receipt changed while it was read"];}
  const cached=recoveryMemo.get(key),now=Number(memo.now);
  const clockRollback=Boolean(cached&&Number.isFinite(now)&&Number.isFinite(cached.validatedAt)&&now<cached.validatedAt);
  if(cached&&Number.isFinite(now)&&Number.isFinite(cached.validatedAt)&&now>=cached.validatedAt&&now-cached.validatedAt<VALIDATE_ONCE_CEILING_MS){
    const identity=recoveryMemoIdentity({...args,receiptBytesHash:memo.receiptBytesHash,receiptState:memo.receiptState,common,modelCallReuseVerification:memo.modelCallReuseVerification,stored:cached});
    if(cached.success===true&&identity&&identity.identity===cached.identity)return [];
  }
  recoveryMemo.delete(key);
  if(!Number.isFinite(now))return validatePStageReceiptBody(args);
  let verifiedOutputs,footprint,identity;
  try{
    verifiedOutputs=verifiedOutputPayloads(args.root,args.receipt);
    footprint=buildStageFootprint({...args,verifiedOutputs,p00Currency:memo.p00Currency});
    identity=recoveryMemoIdentity({...args,receiptBytesHash:memo.receiptBytesHash,receiptState:memo.receiptState,common,footprint,modelCallReuseVerification:memo.modelCallReuseVerification});
  }catch{identity=null;}
  if(!identity)return validatePStageReceiptBody(args);
  let errors;
  try{errors=validatePStageReceiptBody(args);}catch(error){recoveryMemo.delete(key);throw error;}
  if(errors.length){recoveryMemo.delete(key);return errors;}
  let postCommon,postIdentity;
  try{
    postCommon=captureCommonGuard({...common.options,baseline:common.value});
    const afterFootprint={...footprint,fileStates:footprint.paths.map(relative=>memoFileState(args.root,relative))};
    postIdentity=recoveryMemoIdentity({...args,receiptBytesHash:memo.receiptBytesHash,receiptState:memo.receiptState,common:postCommon,footprint:afterFootprint,modelCallReuseVerification:memo.modelCallReuseVerification});
  }catch{postCommon=null;postIdentity=null;}
  if(!sameCommonGuard(common,postCommon)||!postIdentity||postIdentity.identity!==identity.identity){
    if(!sameCommonGuard(common,postCommon)){common.eligible=false;common.identity=null;}
    // A guard change during validation only means this result must not be memoized; it is not evidence that the stage
    // is stale. Returning a stale error made the frontier flap (P03 -> P00/P01/P02 between 20 s probes while autopilot
    // wrote the channel) and re-ran completed stages until P01/P02 hit STALE_CHECKPOINT (2026-10-11). Re-validate the
    // current bytes without the memo, exactly as when no memo identity is available.
    recoveryMemo.delete(key);return validatePStageReceiptBody(args);
  }
  if(clockRollback)return errors;
  recoveryMemo.set(key,{identity:identity.identity,footprint:identity.footprint,validatedAt:now,success:true});
  while(recoveryMemo.size>RECOVERY_MEMO_MAX_ENTRIES)recoveryMemo.delete(recoveryMemo.keys().next().value);
  return errors;
}

function validatePStageReceipt(args, memo=null) {
  const {episode,jobId,runId,stage,receipt,previousReceipt,previousReceiptHash,requireReceiptHash=false}=args;
  const prefixErrors=validateSchema(receipt,schema("PipelineStageReceiptV1"));
  if(receipt?.episodeId!==episode||receipt?.jobId!==jobId||receipt?.runId!==runId||receipt?.stageId!==stage.id)prefixErrors.push("receipt identity mismatch");
  if(receipt?.gate?.id!==`${stage.id.toLowerCase()}-gate-v1`||receipt?.gate?.status!=="PASS"||!receipt?.gate?.validationHash)prefixErrors.push("stage gate binding is invalid");
  prefixErrors.push(...pStageDependencyErrors({receipt,previousReceipt,previousReceiptHash,requireReceiptHash}));
  const modelCallReuseVerification=verifyReceiptModelCallReuse({root:args.root,episode,receipt});
  prefixErrors.push(...modelCallReuseVerification.errors);
  if(memo)memo.modelCallReuseVerification=modelCallReuseVerification.results;
  if(memo?.enabled&&RECOVERY_MEMO_STAGES.has(args.stage.id))return runMemoizedBody(args,prefixErrors,memo);
  if(memo)recoveryMemo.delete(scopeKey(args));
  if(prefixErrors.length)recoveryMemo.delete(scopeKey(args));
  return validatePStageReceiptBody(args,prefixErrors);
}

function gateValidationHash(stageId,outputs){
  return sha256Hex(canonicalizeForHash({stageId,outputs,errors:[]}));
}

export function resolvePRecovery({root=process.cwd(),episode,job,map=null,now=Date.now()}={}, {assessCurrency=assessP00Currency,validateGate=validatePStage}={}){
  const activeMap=map||loadExecutionMap(root);if(activeMap.pipelineId!=="p00-p13-v1")throw new Error("P recovery requires the active P00-P13 map");
  const ep=String(episode||job?.episode||"").toUpperCase();if(!/^EP\d{3}$/.test(ep))throw new Error("P recovery requires a canonical episode identity");
  const base=path.join(root,"build/runtime/pipeline",ep),pointerFile=path.join(base,"current.json");let pointer=null,pointerBytes=null,pointerBytesHash=null;
  try{pointerBytes=fs.readFileSync(pointerFile);pointer=JSON.parse(pointerBytes.toString("utf8"));pointerBytesHash=`sha256:${crypto.createHash("sha256").update(pointerBytes).digest("hex")}`;}catch{}
  const p00Currency=pointer?.runId?assessCurrency({root,episode:ep,runId:pointer.runId}):null;
  const closedFile=path.join(base,"receipts","P13.json");
  if(fs.existsSync(closedFile)){
    try{
      const receipt=read(closedFile),previousFile=path.join(base,"receipts","P12.json"),previousBytes=fs.readFileSync(previousFile),previousReceipt=JSON.parse(previousBytes.toString("utf8")),previousReceiptHash=sha256Hex(previousBytes);
      const previousErrors=validateSchema(previousReceipt,schema("PipelineStageReceiptV1"));
      if(previousReceipt?.stageId!=="P12"||previousReceipt?.episodeId!==receipt.episodeId||previousReceipt?.jobId!==receipt.jobId||previousReceipt?.runId!==receipt.runId)previousErrors.push("closed stage dependency predecessor identity is missing or stale");
      const stage=activeMap.stages.find(row=>row.id==="P13");
      const issues=[...(p00Currency&&!p00Currency.ok?[...p00Currency.errors]:[]),...previousErrors,...validatePStageReceipt({root,episode:ep,jobId:receipt.jobId,runId:receipt.runId,stage,receipt,previousReceipt,previousReceiptHash,requireReceiptHash:true,validateGate})];
      if(!pointer||pointer.episodeId!==ep||pointer.jobId!==receipt.jobId||pointer.runId!==receipt.runId||!stage)throw new Error("closed P13 pointer identity is stale");
      if(issues.length)throw new Error(issues.join("; "));
      const states=activeMap.stages.map(row=>({id:row.id,name:row.name,state:RecoveryState.COMPLETED_VALID,receiptPath:path.relative(root,path.join(base,"receipts",`${row.id}.json`)).replaceAll("\\","/"),errors:[]}));
      return {pipelineId:activeMap.pipelineId,episode:ep,runId:receipt.runId,states,firstRequired:null,lastValidCompleted:states.at(-1),blocker:null,checkedAt:new Date(now).toISOString(),closedRun:true};
    }catch(error){
      return {pipelineId:activeMap.pipelineId,episode:ep,runId:pointer?.runId||null,states:activeMap.stages.map((row,index)=>({id:row.id,name:row.name,state:index===13?RecoveryState.COMPLETED_STALE:RecoveryState.COMPLETED_VALID,receiptPath:null,errors:index===13?[String(error.message||error)]:[]})),firstRequired:{id:"P13",state:RecoveryState.COMPLETED_STALE,errors:[String(error.message||error)]},lastValidCompleted:null,blocker:String(error.message||error),checkedAt:new Date(now).toISOString(),closedRun:false};
    }
  }
  let commonGuardReady=false,commonGuard=null;
  const commonOptions={root,episode:ep,jobId:pointer?.jobId||null,runId:pointer?.runId||null,activeMap,pointer,pointerBytesHash,p00Currency};
  const getCommonGuard=()=>{if(!commonGuardReady){commonGuard=captureCommonGuard(commonOptions);commonGuardReady=true;}return commonGuard;};
  const states=[];let previousReceipt=null,previousReceiptHash=null;
  for(const stage of activeMap.stages){
    const predecessor=previousReceipt,predecessorHash=previousReceiptHash;
    previousReceipt=null;previousReceiptHash=null;
    const receiptFile=path.join(base,"receipts",`${stage.id}.json`),receiptRelative=`build/runtime/pipeline/${ep}/receipts/${stage.id}.json`;let state=RecoveryState.NOT_STARTED,receipt=null,errors=[],receiptBytesHash=null,receiptStableForMemo=false,receiptStateAfter=null;
    try{
      let receiptStateBefore=null,receiptStateAfter=null;
      try{receiptStateBefore=memoFileState(root,receiptRelative);}catch{}
      const receiptBytes=fs.readFileSync(receiptFile);receiptBytesHash=sha256Hex(receiptBytes);receipt=JSON.parse(receiptBytes.toString("utf8"));
      try{receiptStateAfter=memoFileState(root,receiptRelative);receiptStableForMemo=Boolean(receiptStateBefore&&canonicalizeForHash(receiptStateBefore)===canonicalizeForHash(receiptStateAfter));}catch{}
      if(Boolean(receiptStateBefore)!==Boolean(receiptStateAfter)||receiptStateBefore&&receiptStateAfter&&!receiptStableForMemo)throw new Error("receipt changed while it was read");
      if(!pointer||pointer.episodeId!==ep||pointer.jobId!==receipt.jobId||pointer.runId!==receipt.runId||pointer.runConfigPath!==path.relative(root,path.join(base,"runs",receipt.runId,"run_config.json")).replaceAll("\\","/"))throw new Error("pipeline pointer and receipt identity differ");
      if(stage.id==="P00"){
        const config=receipt.outputs?.find(row=>row.role==="run-config");
        if(!config||pointer.runConfigPath!==config.path||pointer.runConfigHash!==config.sha256)throw new Error("P00 pointer does not bind the committed RunConfigV1 output");
      }
      const validatorArgs={root,episode:ep,jobId:receipt.jobId,runId:receipt.runId,stage,receipt,previousReceipt:predecessor,previousReceiptHash:predecessorHash,validateGate};
      const currencyErrors=[...(p00Currency&&!p00Currency.ok?[...p00Currency.errors]:[])];
      const memo={
        enabled:RECOVERY_MEMO_STAGES.has(stage.id)&&p00Currency?.ok===true&&receiptStableForMemo,
        now,p00Currency,receiptBytesHash,receiptState:receiptStateAfter,
        getCommon:getCommonGuard,
      };
      const issues=[...currencyErrors,...validatePStageReceipt(validatorArgs,memo)];
      if(issues.length)throw new Error(issues.join("; "));
      state=RecoveryState.COMPLETED_VALID;previousReceipt=receipt;previousReceiptHash=receiptBytesHash;
    }catch(error){if(fs.existsSync(receiptFile)){state=RecoveryState.COMPLETED_STALE;errors=[String(error.message||error)];}}
    states.push({id:stage.id,name:stage.name,state,receiptPath:receipt?path.relative(root,receiptFile).replaceAll("\\","/"):null,errors});
  }
  let firstRequired=states.find(row=>row.state!==RecoveryState.COMPLETED_VALID)||null;
  return {pipelineId:activeMap.pipelineId,episode:ep,runId:pointer?.runId||null,states,firstRequired,lastValidCompleted:[...states].reverse().find(row=>row.state===RecoveryState.COMPLETED_VALID)||null,blocker:firstRequired?.errors?.[0]||null,checkedAt:new Date(now).toISOString()};
}

export function pStageInvocation({stage,episode,job}={}){
  if(!/^P(?:0[0-9]|1[0-3])$/.test(String(stage?.id||""))||stage.script!==stage.id.toLowerCase()||!/^EP\d{3}$/.test(String(episode||""))||typeof job!=="string"||!job.startsWith("production/jobs/")||job.split("/").some(part=>!part||part==="."||part===".."))throw new TypeError("P invocation requires a declared stage, episode, and supervisor job path");
  return {packageScript:stage.id.toLowerCase(),args:["--episode",episode,"--job",job],displayCommand:`npm.cmd run ${stage.id.toLowerCase()} -- --episode ${episode} --job ${job}`};
}
