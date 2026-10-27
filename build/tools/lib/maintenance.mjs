// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli (skills check|update --json; doctor --json) ; skills/hyperframes-registry/SKILL.md
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { inspectGateIntegrity } from "./gate_integrity.mjs";
import { refreshModelCatalog, loadModelCatalog } from "./model_worker_pool.mjs";
import { refreshProviderLimits, providerLimitsStatus } from "../refresh_provider_limits.mjs";
import { run as refreshProviderDocs } from "../refresh_provider_docs.mjs";
import { run as refreshLlmCapabilities } from "../refresh_capabilities.mjs";
import { sweepExpiredProviderSearchCache } from "./provider_clients.mjs";
import {sweepSharedProviderCache} from "./shared_provider_cache.mjs";
import { resolveEngineRoot } from "./env.mjs";
import { checkHyperFramesRegistry, inspectHyperFramesRegistryWatch } from "./hyperframes_registry_watch.mjs";
import {capabilityFingerprint, capabilityLeasePolicy, readCapabilityLease, writeCapabilityLease} from "./capability_lease.mjs";
import {readJson as readStreamJson, renameWithRetry} from "./files.mjs";
import {jobWorkOrderFile} from "./job_store.mjs";

const readJson=(file,fallback=null)=>{try{return readStreamJson(file);}catch{return fallback;}};
const atomic=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(value,null,2)}\n`);renameWithRetry(temp,file,{removeSourceOnFailure:true});};
const shaFile=file=>fs.existsSync(file)?crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"):null;
const ageSeconds=(value,now)=>{const parsed=Date.parse(value||0);return Number.isFinite(parsed)?Math.max(0,(now.getTime()-parsed)/1000):Number.POSITIVE_INFINITY;};

export function loadMaintenancePolicy(root=process.cwd()){
  const file=path.join(root,"build/config/maintenance_policy.json"), policy=readJson(file);
  if(!policy||policy.schemaVersion!==1||!policy.domains||!policy.domains.hyperframesRegistry)throw new Error("maintenance_policy.json is missing or invalid; daily HyperFrames registry watch is required");
  capabilityLeasePolicy(root);
  return policy;
}

function hyperframesInstall(root){
  const project=readJson(path.join(root,"package.json"),{}), expected=project?.devDependencies?.hyperframes, packageFile=path.join(root,"node_modules","hyperframes","package.json"), installed=readJson(packageFile);
  if(!expected||!installed?.version||installed.version!==expected)throw new Error(`HyperFrames package pin mismatch: pin=${expected||"MISSING"} installed=${installed?.version||"MISSING"}`);
  const binSpec=typeof installed.bin==="string"?installed.bin:installed.bin?.hyperframes||Object.values(installed.bin||{})[0];
  if(!binSpec)throw new Error("Pinned HyperFrames package has no CLI bin entry");
  const bin=path.resolve(path.dirname(packageFile),binSpec);if(!fs.existsSync(bin))throw new Error(`Pinned HyperFrames CLI is missing: ${bin}`);
  return{version:installed.version,bin};
}

function hyperframes(root,args){
  const cli=hyperframesInstall(root);
  const cwd=args[0]==="skills"?resolveEngineRoot(root):root;
  // `skills update` clones the HyperFrames GitHub repository: allow a slow clone to finish (180 s killed one
  // mid-transfer on 2026-09-26 and blocked preflight); other subcommands keep the short bound.
  const timeout=args[0]==="skills"&&args[1]==="update"?600000:180000;
  return spawnSync(process.execPath,[cli.bin,...args],{cwd,shell:false,encoding:"utf8",timeout,maxBuffer:32*1024*1024,stdio:["ignore","pipe","pipe"],env:hyperframesEnv()});
}

// `hyperframes skills update` installs through npx (2026-10-27 maintenance: "npx not found. Install Node.js and retry." when the
// caller's PATH lacked the Node directory). npx ships beside the running node, so that directory leads PATH for every CLI child.
export function hyperframesEnv(env=process.env,execPath=process.execPath){
  const key=Object.keys(env).find(name=>name.toUpperCase()==="PATH")||"PATH", nodeDir=path.dirname(execPath);
  const parts=String(env[key]||"").split(path.delimiter).filter(Boolean);
  return{...env,[key]:[nodeDir,...parts.filter(part=>path.resolve(part)!==path.resolve(nodeDir))].join(path.delimiter)};
}

const RETRYABLE_SKILLS_TRANSPORT_CODES=new Set(["ETIMEDOUT","ECONNRESET","ECONNREFUSED","EHOSTUNREACH","ENETUNREACH","EAI_AGAIN"]);
function retryableSkillsUpdateFailure(result){
  if(RETRYABLE_SKILLS_TRANSPORT_CODES.has(result?.error?.code))return true;
  if(result?.status===null&&Boolean(result?.signal))return true;
  return result?.status!==0&&/network (?:timeout|unreachable)|connection reset|connection refused|temporary failure in name resolution|could not resolve host|timed out/i.test(`${result?.stderr||""}\n${result?.stdout||""}`);
}

function firstEmbeddedJson(raw){
  for(let start=0;start<raw.length;start++){
    const opener=raw[start];if(opener!=="{"&&opener!=="[")continue;
    const stack=[];let quoted=false,escaped=false;
    for(let index=start;index<raw.length;index++){
      const ch=raw[index];
      if(quoted){if(escaped){escaped=false;continue;}if(ch==="\\"){escaped=true;continue;}if(ch==='"')quoted=false;continue;}
      if(ch==='"'){quoted=true;continue;}
      if(ch==="{"||ch==="["){stack.push(ch);continue;}
      if(ch!=="}"&&ch!=="]")continue;
      const expected=ch==="}"?"{":"[";if(stack.at(-1)!==expected)break;stack.pop();
      if(stack.length===0){try{return JSON.parse(raw.slice(start,index+1));}catch{break;}}
    }
  }
  return null;
}

const boundedDiagnostic=value=>String(value||"").trim().slice(0,2000);
const boundedInteger=(value,fallback)=>Number.isInteger(Number(value))&&Number(value)>=0?Number(value):fallback;
const validBatchHash=value=>/^[a-f0-9]{64}$/i.test(String(value||""));
const mediaBatchToken=value=>crypto.createHash("sha256").update(String(value||"")).digest("hex").slice(0,24);
function resultDiagnostic(result){
  const status=result?.status===null||result?.status===undefined?"null":String(result.status), signal=result?.signal||"none", stderr=boundedDiagnostic(result?.stderr)||"<empty>";
  return `status=${status} signal=${signal} stderr=${stderr}`;
}

function activeBatchHashes(root){
  const hashes=[];
  const add=value=>{if(validBatchHash(value))hashes.push(String(value).toLowerCase());};
  add(readJson(path.join(root,"assets","history","_review","candidates.json"))?.batchHash);
  const jobsRoot=path.join(root,"production","jobs");
  if(!fs.existsSync(jobsRoot))return hashes;
  let jobEntries=[];
  try{jobEntries=fs.readdirSync(jobsRoot,{withFileTypes:true}).filter(entry=>entry.isDirectory()).sort((a,b)=>a.name.localeCompare(b.name));}catch{return hashes;}
  for(const entry of jobEntries){
    const job=readJson(path.join(jobsRoot,entry.name,"job.json"));
    if(!job?.jobId)continue;
    const status=String(job?.state?.status||"").toLowerCase();
    if(!["running","claimed","active","in-progress","in_progress"].includes(status))continue;
    const orders=readJson(jobWorkOrderFile(root,job.jobId));
    for(const order of Object.values(orders?.orders||{})){
      if(order?.claimedBy||["running","claimed","active","in-progress","in_progress"].includes(String(order?.status||"").toLowerCase()))add(order.batchHash);
    }
  }
  return hashes;
}

export {activeBatchHashes};

// REVIEW CACHE MAINTENANCE (2026-08-23): materialized source/review objects are disposable
// derivatives, not S15 evidence. Keep cleanup at the batch-directory boundary so a stale
// partial object cannot be mistaken for a current candidate artifact. The caller supplies the
// current/active full batch hashes; without a trusted hash this deliberately does nothing.
export function sweepExpiredMediaReviewCache({
  root=process.cwd(),
  now=Date.now(),
  ttlMs=86_400_000,
  maxDirs=1,
  maxBytes=2*1024*1024*1024,
  maxScans=64,
  maxFilesPerDir=20_000,
  preserveBatchHashes=activeBatchHashes(root),
}={}){
  const projectRoot=path.resolve(root), cacheDir=path.resolve(projectRoot,"build","runtime","media-cache","review");
  const expectedParent=path.join(projectRoot,"build","runtime","media-cache");
  if(path.dirname(cacheDir)!==expectedParent)throw new Error("media-review cache path escaped project root");
  const currentMs=now instanceof Date?now.getTime():Number(now);
  if(!Number.isFinite(currentMs)||!Number.isFinite(ttlMs)||ttlMs<0)throw new Error("media-review cache sweep requires finite now and non-negative ttlMs");
  if(!Number.isInteger(maxDirs)||maxDirs<0||!Number.isInteger(maxScans)||maxScans<0||!Number.isInteger(maxFilesPerDir)||maxFilesPerDir<0||!Number.isFinite(maxBytes)||maxBytes<0)throw new Error("media-review cache sweep bounds are invalid");
  const preserve=new Set((Array.isArray(preserveBatchHashes)?preserveBatchHashes:[]).filter(validBatchHash).map(mediaBatchToken));
  const result={directory:cacheDir,scanned:0,expired:0,deleted:0,deletedBytes:0,skipped:0,preserved:preserve.size,bounded:false,reason:null};
  if(preserve.size===0){result.reason="no-trusted-batch";return result;}
  if(!fs.existsSync(cacheDir))return result;
  const cacheStat=fs.lstatSync(cacheDir);
  if(!cacheStat.isDirectory()||cacheStat.isSymbolicLink())throw new Error("media-review cache path is not a real directory");
  const entries=fs.readdirSync(cacheDir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name));
  const inspectDirectory=(directory,byteLimit)=>{
    let bytes=0,files=0,temporary=false,unsafe=false;
    const stack=[directory];
    while(stack.length){
      const current=stack.pop();
      for(const entry of fs.readdirSync(current,{withFileTypes:true})){
        const file=path.join(current,entry.name);
        if(entry.isSymbolicLink()){unsafe=true;continue;}
        if(entry.isDirectory()){stack.push(file);continue;}
        if(!entry.isFile())continue;
        files+=1;if(files>maxFilesPerDir)return{ok:false,bytes,fileCount:files,temporary,unsafe,reason:"file-bound"};
        if(entry.name.includes(".tmp"))temporary=true;
        try{bytes+=fs.statSync(file).size;}catch{unsafe=true;continue;}
        if(bytes>byteLimit)return{ok:false,bytes,fileCount:files,temporary,unsafe,reason:"byte-bound"};
      }
    }
    return{ok:!temporary&&!unsafe,bytes,fileCount:files,temporary,unsafe,reason:temporary?"temporary-object":unsafe?"unsafe-entry":null};
  };
  for(const entry of entries){
    if(result.scanned>=maxScans){result.bounded=true;break;}
    result.scanned+=1;
    if(!entry.isDirectory()||entry.isSymbolicLink()||!/^[a-f0-9]{24}$/.test(entry.name)){result.skipped+=1;continue;}
    if(preserve.has(entry.name)){result.skipped+=1;continue;}
    const directory=path.resolve(cacheDir,entry.name), relative=path.relative(cacheDir,directory);
    if(!relative||relative.startsWith(".."+path.sep)||path.isAbsolute(relative)||path.dirname(directory)!==cacheDir){result.skipped+=1;continue;}
    let stat;try{stat=fs.lstatSync(directory);}catch{result.skipped+=1;continue;}
    if(!stat.isDirectory()||stat.isSymbolicLink()||currentMs-stat.mtimeMs<=ttlMs){result.skipped+=1;continue;}
    result.expired+=1;
    if(result.deleted>=maxDirs){result.bounded=true;continue;}
    const remainingBytes=Math.max(0,maxBytes-result.deletedBytes), inspected=inspectDirectory(directory,remainingBytes);
    if(!inspected.ok){result.skipped+=1;if(inspected.reason==="byte-bound"||inspected.reason==="file-bound")result.bounded=true;continue;}
    try{fs.rmSync(directory,{recursive:true,force:true});result.deleted+=1;result.deletedBytes+=inspected.bytes;}catch(error){if(error?.code!=="ENOENT")result.skipped+=1;}
  }
  if(result.scanned<entries.length&&result.scanned>=maxScans)result.bounded=true;
  if(result.deleted>=maxDirs&&entries.some(entry=>entry.isDirectory()&&!entry.isSymbolicLink()))result.bounded=true;
  return result;
}

function parseJsonStdout(result,label){
  if(result?.status===null&&result.error)throw new Error(`${label} launch failed: ${result.error.message}`);
  const raw=String(result?.stdout||"").replace(/^\uFEFF/,"").trim();
  if(!raw)throw new Error(`${label} returned empty stdout (${resultDiagnostic(result)})`);
  try{return JSON.parse(raw);}
  catch(error){const embedded=firstEmbeddedJson(raw);if(embedded!==null)return embedded;throw new Error(`${label} returned unreadable JSON: ${error.message} (${resultDiagnostic(result)})`);}
}

function retryableEmptySkillsCheck(result){
  return !result?.error&&(result?.status===0||result?.status===1)&&!result?.signal&&!String(result?.stdout||"").trim()&&!String(result?.stderr||"").trim();
}

// Skills the pipeline depends on. Upstream may publish new optional skills (e.g. figma,
// talking-head-recut) that `skills update` does not install; a missing OPTIONAL skill is reported,
// never treated as a stale toolchain. Missing required/core skills still fail closed.
// W744 (2026-10-25): upstream folded hyperframes-core/-animation/-keyframes/-creative (and nine workflow skills) into the published
// set; requiring them kept a removed skill "required" forever.
const REQUIRED_HYPERFRAMES_SKILLS=["hyperframes","media-use","hyperframes-cli","hyperframes-registry"];

export function inspectSkills({root=process.cwd(),runHyperframes=hyperframes}={}){
  let result=runHyperframes(root,["skills","check","--json"]);
  if(retryableEmptySkillsCheck(result))result=runHyperframes(root,["skills","check","--json"]);
  const doc=parseJsonStdout(result,"HyperFrames skills check"), summary=doc.summary||{}, skills=Array.isArray(doc.skills)?doc.skills:[], missingRequired=skills.filter(skill=>skill.status==="missing"&&REQUIRED_HYPERFRAMES_SKILLS.includes(skill.name)).length, optionalMissing=skills.filter(skill=>skill.status==="missing"&&!REQUIRED_HYPERFRAMES_SKILLS.includes(skill.name)).map(skill=>skill.name), staleCount=Number(summary.outdated||0)+(Array.isArray(doc.skills)?missingRequired:Number(summary.missing||0))+Number(summary.removed||0)+Number(summary.coreMissing||0);
  return{ok:staleCount===0,stale:staleCount>0,exitCode:result.status,summary,version:doc._meta?.version||null,latestVersion:doc._meta?.latestVersion||null,packageUpdateAvailable:doc._meta?.updateAvailable===true,location:doc.location||null,skills,optionalMissing};
}

// W744: the repo's project copies (.agents/skills, linked from .claude/skills by junctions) follow the refreshed global set too, and a
// skill removed upstream is removed there. Never through a link: a link is only unlinked; a real folder is replaced or removed only
// when nothing inside it is a link (rmSync does not follow links; the check keeps a link-holding folder for a person to review).
const isLink=file=>{try{return fs.lstatSync(file).isSymbolicLink();}catch{return false;}};
function holdsLink(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const child=path.join(dir,entry.name);if(entry.isSymbolicLink()||isLink(child))return true;if(entry.isDirectory()&&holdsLink(child))return true;}return false;}
export function syncProjectSkillCopies({root,sourceLocation,published=[],removed=[]}={}){
  const project=path.join(root,".agents","skills"),links=path.join(root,".claude","skills"),changed=[],kept=[];
  if(!sourceLocation||!fs.existsSync(sourceLocation)||!fs.existsSync(project)||isLink(project))return{changed,kept};
  for(const skill of published){
    const source=path.join(sourceLocation,skill),target=path.join(project,skill);
    if(!fs.existsSync(source)||path.resolve(source)===path.resolve(target))continue;
    if(fs.existsSync(target)){if(isLink(target)||holdsLink(target)){kept.push(target);continue;}fs.rmSync(target,{recursive:true,force:true});}
    fs.cpSync(source,target,{recursive:true,force:true,verbatimSymlinks:true});changed.push(target);
  }
  for(const skill of removed){
    const link=path.join(links,skill);if(isLink(link)){fs.unlinkSync(link);changed.push(link);}
    const target=path.join(project,skill);if(!fs.existsSync(target))continue;
    if(isLink(target)){fs.unlinkSync(target);changed.push(target);continue;}
    if(holdsLink(target)){kept.push(target);continue;}
    fs.rmSync(target,{recursive:true,force:true});changed.push(target);
  }
  return{changed,kept};
}
function syncRequiredSkillRoots({sourceLocation}){
  if(!sourceLocation||!fs.existsSync(sourceLocation))return[];
  const required=REQUIRED_HYPERFRAMES_SKILLS, homes=[path.join(os.homedir(),".agents","skills"),path.join(os.homedir(),".codex","skills"),path.join(os.homedir(),".claude","skills")], changed=[];
  for(const skill of required){
    const source=path.join(sourceLocation,skill);if(!fs.existsSync(source))continue;
    for(const targetRoot of homes){const target=path.join(targetRoot,skill);if(path.resolve(target)===path.resolve(source)||isLink(target))continue;fs.mkdirSync(targetRoot,{recursive:true});fs.cpSync(source,target,{recursive:true,force:true});changed.push(target);}
  }
  return changed;
}

// A failed skills refresh is tolerated only while the last verified-current stamp is inside the grace window
// and no core skill is missing.
export function skillsRefreshFailureWithinGrace({stamp,now=new Date(),graceHours=24,summary={}}={}){
  const verifiedAt=Date.parse(stamp?.checkedAt||""),graceMs=Math.max(0,Number(graceHours??24))*3600000;
  return stamp?.status==="current"&&Number.isFinite(verifiedAt)&&now.getTime()-verifiedAt<graceMs&&Number(summary?.coreMissing||0)===0;
}

export function refreshSkills({root=process.cwd(),runHyperframes=hyperframes,syncRoots=syncRequiredSkillRoots}={}){
  const before=inspectSkills({root,runHyperframes});
  const names=(doc,status)=>(doc.skills||[]).filter(skill=>status.includes(skill.status)).map(skill=>skill.name);
  if(!before.stale){const project=syncProjectSkillCopies({root,sourceLocation:before.location,published:names(before,["current"])});return{refreshed:false,before,after:before,syncedRoots:project.changed,keptForReview:project.kept};}
  let update=runHyperframes(root,["skills","update","--json"]);
  if(update.status!==0&&retryableSkillsUpdateFailure(update))update=runHyperframes(root,["skills","update","--json"]);
  if(update.status!==0)throw new Error(`HyperFrames skills update failed: ${(update.stderr||update.stdout||`exit ${update.status}`).trim().slice(-600)}`);
  const updated=parseJsonStdout(update,"HyperFrames skills update"), sourceLocation=updated.location||before.location||null, syncedRoots=syncRoots({sourceLocation});
  const after=inspectSkills({root,runHyperframes});
  if(after.stale)throw new Error("HyperFrames skills remained stale/missing after update");
  const project=syncProjectSkillCopies({root,sourceLocation,published:names(after,["current"]),removed:names(before,["removed"])});
  return{refreshed:true,before,after,syncedRoots:[...syncedRoots.map(String),...project.changed],keptForReview:project.kept};
}

function freshRuntime(file,{dateField,maxAgeSeconds,sourceHash,now}){
  const doc=readJson(file);if(!doc)return{fresh:false,reason:"missing",doc:null};
  if(sourceHash&&doc.sourceHash!==sourceHash)return{fresh:false,reason:"source-changed",doc};
  const age=ageSeconds(doc[dateField],now);return{fresh:Number.isFinite(age)&&age<=maxAgeSeconds,reason:age<=maxAgeSeconds?"fresh":"stale",ageSeconds:age,doc};
}

export function inspectMaintenance({root=process.cwd(),now=new Date(),policy=loadMaintenancePolicy(root),runHyperframes=hyperframes}={}){
  const d=policy.domains, docsSource=path.join(root,d.providerDocs.sourceFile), llmSource=path.join(root,d.llmCapabilities.sourceFile), worker=loadModelCatalog(root), limits=providerLimitsStatus({root,now});
  const skills=inspectSkills({root,runHyperframes});
  const docs=freshRuntime(path.join(root,d.providerDocs.statusFile),{dateField:"verifiedAt",maxAgeSeconds:d.providerDocs.maxAgeSeconds,sourceHash:shaFile(docsSource),now});
  const llm=freshRuntime(path.join(root,d.llmCapabilities.statusFile),{dateField:"checkedAt",maxAgeSeconds:d.llmCapabilities.maxAgeSeconds,sourceHash:shaFile(llmSource),now});
  const workerAge=ageSeconds(worker.refreshedAt,now), openCode={fresh:worker.authoritative===true&&worker.stale!==true&&workerAge<=d.openCodeGo.maxAgeSeconds,ageSeconds:workerAge,authoritative:worker.authoritative===true,stale:worker.stale===true,models:(worker.models||[]).length};
  const providerLimits={fresh:limits.stale===false,stale:limits.stale!==false,refreshedAt:limits.refreshedAt||null};
  const hyperframesRegistry=inspectHyperFramesRegistryWatch({root,now,policy});
  return{skills,providerDocs:docs,llmCapabilities:llm,openCodeGo:openCode,providerLimits,hyperframesRegistry};
}

export async function ensureMaintenance({root=process.cwd(),now=new Date(),policy=loadMaintenancePolicy(root),runHyperframes=hyperframes,probeProviders=refreshProviderDocs,refreshLlm=refreshLlmCapabilities,refreshWorkers=refreshModelCatalog,refreshLimits=refreshProviderLimits,sweepProviderSearchCache=sweepExpiredProviderSearchCache,sweepMediaReviewCache=sweepExpiredMediaReviewCache,checkRegistry=checkHyperFramesRegistry,inspectGate=inspectGateIntegrity,fingerprintCapabilities=capabilityFingerprint,loadCapabilityLease=readCapabilityLease,saveCapabilityLease=writeCapabilityLease}={}){
  if(process.env.PRODUCTION_AGENT==="user")throw new Error("maintenance refuses inherited PRODUCTION_AGENT=user authority");
  const gateBefore=inspectGate(root);if(!gateBefore.ok)throw new Error(`maintenance requires a clean gate baseline: ${gateBefore.reason||"gate not ready"}`);
  const d=policy.domains, leasePolicy=policy.leases;
  if(leasePolicy?.schemaVersion!==1||!Number.isSafeInteger(leasePolicy.capabilityTtlSeconds)||leasePolicy.capabilityTtlSeconds<=0)throw new Error("maintenance capability lease policy is missing or malformed");
  const fingerprint=fingerprintCapabilities({root}).fingerprint;
  const cached=loadCapabilityLease(root,"startup-maintenance",fingerprint,now);
  if(cached.status==="current"&&(cached.lease.result.status!=="PASS"||!cached.lease.result.statusReport||cached.lease.result.statusReport.status!=="PASS"))throw new Error("startup-maintenance lease result is malformed; refusing cached result");
  if(cached.status==="current"){
    const cachePolicy=d.providerSearchCache||{},mediaCachePolicy=d.mediaReviewCache||{};
    const cacheSweep=sweepProviderSearchCache({root,now,ttlMs:Math.max(0,Number(cachePolicy.ttlSeconds??86400)*1000),maxDeletes:boundedInteger(cachePolicy.maxDeletesPerStartup,100),maxScans:boundedInteger(cachePolicy.maxScansPerStartup,1000)});
    const sharedCacheSweep=sweepSharedProviderCache({root,now,maxAgeMs:Number(cachePolicy.sharedRepositoryCache?.maxAgeSeconds||2592000)*1000,minAgeMs:Math.min(Number(cachePolicy.ttlSeconds??86400),...Object.values(cachePolicy.classTtlSeconds||{}).map(Number))*1000,maxDeletes:boundedInteger(cachePolicy.maxDeletesPerStartup,100),maxScans:boundedInteger(cachePolicy.maxScansPerStartup,1000)});
    const mediaCacheSweep=sweepMediaReviewCache({root,now,ttlMs:Math.max(0,Number(mediaCachePolicy.ttlSeconds??86400)*1000),maxDirs:boundedInteger(mediaCachePolicy.maxDirsPerStartup,1),maxBytes:Math.max(0,Number(mediaCachePolicy.maxBytesPerStartup??(2*1024*1024*1024))),maxScans:boundedInteger(mediaCachePolicy.maxScansPerStartup,64),maxFilesPerDir:boundedInteger(mediaCachePolicy.maxFilesPerDir,20_000)});
    const status={...structuredClone(cached.lease.result.statusReport),checkedAt:now.toISOString(),lease:{status:"reused",expiresAt:cached.lease.expiresAt},cacheSweep:{scanned:cacheSweep.scanned,deleted:cacheSweep.deleted},sharedCacheSweep,mediaCacheSweep:{scanned:mediaCacheSweep.scanned,deleted:mediaCacheSweep.deleted}};
    atomic(path.join(root,policy.statusFile),status);
    return status;
  }
  const initial=inspectMaintenance({root,now,policy,runHyperframes}), actions=[];
  if(initial.skills.stale){
    // The refresh clones GitHub; a hung/rate-limited clone must not stop production when the required skills
    // are installed and were verified current recently (grace, default 24 h). Real staleness past the grace,
    // or a missing core skill, still fails closed.
    let value=null,refreshError=null;
    try{value=refreshSkills({root,runHyperframes});}catch(error){refreshError=error;}
    if(value){atomic(path.join(root,d.skills.stampFile),{schemaVersion:1,checkedAt:now.toISOString(),status:"current",version:value.after.version,latestVersion:value.after.latestVersion,summary:value.after.summary});actions.push({domain:"skills",action:"refreshed",summary:value.after.summary});}
    else{
      const stamp=readJson(path.join(root,d.skills.stampFile));
      const withinGrace=skillsRefreshFailureWithinGrace({stamp,now,graceHours:d.skills.refreshFailureGraceHours,summary:initial.skills.summary});
      if(!withinGrace)throw refreshError;
      actions.push({domain:"skills",action:"refresh-deferred",lastVerifiedAt:stamp.checkedAt,reason:String(refreshError?.message||refreshError).replace(/[[0-9;?]*[A-Za-z]/g,"").slice(-300)});
    }
  }
  else atomic(path.join(root,d.skills.stampFile),{schemaVersion:1,checkedAt:now.toISOString(),status:"current",version:initial.skills.version,latestVersion:initial.skills.latestVersion,summary:initial.skills.summary});
  if(!initial.providerDocs.fresh){
    const result=await probeProviders({root});
    if(result===false||result?.ok===false)throw new Error("provider live verification failed");
    atomic(path.join(root,d.providerDocs.statusFile),{schemaVersion:1,verifiedAt:now.toISOString(),sourceHash:shaFile(path.join(root,d.providerDocs.sourceFile)),method:"registered-provider-live-contract-probe"});actions.push({domain:"providerDocs",action:"refreshed"});
  }
  if(!initial.llmCapabilities.fresh){
    await refreshLlm({root,dryRun:false});
    // refresh_capabilities writes the full model/pricing/deferred document. Preserve that payload
    // and only stamp maintenance metadata; replacing it with a tiny status object discarded the
    // live rates and made every subsequent spend entry look unpriced.
    const capabilityFile=path.join(root,d.llmCapabilities.statusFile), current=readJson(capabilityFile,{})||{};
    atomic(capabilityFile,{...current,schemaVersion:1,checkedAt:now.toISOString(),sourceHash:shaFile(path.join(root,d.llmCapabilities.sourceFile)),method:"routed-model-live-probe"});
    actions.push({domain:"llmCapabilities",action:"refreshed",status:current.status||"PASS",deferred:current.deferred||[]});
  }
  if(!initial.openCodeGo.fresh){const catalog=await refreshWorkers({root});if(catalog.authoritative!==true||catalog.stale===true)throw new Error(`OpenCode Go catalog refresh failed: ${catalog.refreshError||"not authoritative"}`);actions.push({domain:"openCodeGo",action:"refreshed",models:(catalog.models||[]).length});}
  if(!initial.providerLimits.fresh){const catalog=await refreshLimits({root,now});if(catalog.stale===true)throw new Error(`provider-limit catalog refresh failed: ${catalog.refreshError||"stale"}`);actions.push({domain:"providerLimits",action:"refreshed"});}
  if(!initial.hyperframesRegistry.fresh){const result=checkRegistry({root,now,policy,runHyperFrames:runHyperframes});actions.push({domain:"hyperframesRegistry",action:result.status==="deferred"?"deferred":"checked",discovered:result.discovered||0,removed:result.removed||0,indexCount:result.indexCount||0,nextEligibleAt:result.nextEligibleAt||null});}
  const cachePolicy=d.providerSearchCache||{};
  const cacheSweep=sweepProviderSearchCache({
    root,
    now,
    ttlMs: Math.max(0, Number(cachePolicy.ttlSeconds ?? 86400) * 1000),
    maxDeletes: boundedInteger(cachePolicy.maxDeletesPerStartup, 100),
    maxScans: boundedInteger(cachePolicy.maxScansPerStartup, 1000),
  });
  const sharedCacheSweep=sweepSharedProviderCache({root,now,maxAgeMs:Number(cachePolicy.sharedRepositoryCache?.maxAgeSeconds||2592000)*1000,minAgeMs:Math.min(Number(cachePolicy.ttlSeconds??86400),...Object.values(cachePolicy.classTtlSeconds||{}).map(Number))*1000,maxDeletes:boundedInteger(cachePolicy.maxDeletesPerStartup,100),maxScans:boundedInteger(cachePolicy.maxScansPerStartup,1000)});
  actions.push({domain:"providerSearchCache",action:"swept",scanned:cacheSweep.scanned,expired:cacheSweep.expired,deleted:cacheSweep.deleted,bounded:cacheSweep.bounded});
  actions.push({domain:"sharedProviderSearchCache",action:"swept",...sharedCacheSweep});
  const mediaCachePolicy=d.mediaReviewCache||{};
  const mediaCacheSweep=sweepMediaReviewCache({
    root,
    now,
    ttlMs:Math.max(0,Number(mediaCachePolicy.ttlSeconds??86400)*1000),
    maxDirs:boundedInteger(mediaCachePolicy.maxDirsPerStartup,1),
    maxBytes:Math.max(0,Number(mediaCachePolicy.maxBytesPerStartup??(2*1024*1024*1024))),
    maxScans:boundedInteger(mediaCachePolicy.maxScansPerStartup,64),
    maxFilesPerDir:boundedInteger(mediaCachePolicy.maxFilesPerDir,20_000),
    preserveBatchHashes:activeBatchHashes(root),
  });
  actions.push({domain:"mediaReviewCache",action:"swept",scanned:mediaCacheSweep.scanned,expired:mediaCacheSweep.expired,deleted:mediaCacheSweep.deleted,deletedBytes:mediaCacheSweep.deletedBytes,preserved:mediaCacheSweep.preserved,bounded:mediaCacheSweep.bounded,reason:mediaCacheSweep.reason||null});
  const gateAfter=inspectGate(root);if(!gateAfter.ok)throw new Error(`maintenance changed protected control-plane bytes: ${gateAfter.reason||"gate drift"}`);
  const final=inspectMaintenance({root,now,policy,runHyperframes}), failed=Object.entries(final).filter(([key,value])=>key==="skills"?value.stale:value.fresh===false);
  if(failed.length)throw new Error(`maintenance validation failed: ${failed.map(([key])=>key).join(", ")}`);
  const status={schemaVersion:1,status:"PASS",checkedAt:now.toISOString(),actions,domains:final,gateCommit:gateAfter.manifest?.commit||null,lease:{status:"probed"}};
  if(fingerprintCapabilities({root}).fingerprint!==fingerprint)throw new Error("startup-maintenance dependencies changed during refresh; refusing to lease stale results");
  saveCapabilityLease(root,"startup-maintenance",fingerprint,{status:"PASS",statusReport:{...status,lease:undefined}},leasePolicy.capabilityTtlSeconds,now);
  atomic(path.join(root,policy.statusFile),status);return status;
}
