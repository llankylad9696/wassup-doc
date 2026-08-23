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

const readJson=(file,fallback=null)=>{try{return JSON.parse(fs.readFileSync(file,"utf8"));}catch{return fallback;}};
const atomic=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(value,null,2)}\n`);fs.renameSync(temp,file);};
const shaFile=file=>fs.existsSync(file)?crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"):null;
const ageSeconds=(value,now)=>{const parsed=Date.parse(value||0);return Number.isFinite(parsed)?Math.max(0,(now.getTime()-parsed)/1000):Number.POSITIVE_INFINITY;};

export function loadMaintenancePolicy(root=process.cwd()){
  const file=path.join(root,"build/config/maintenance_policy.json"), policy=readJson(file);
  if(!policy||policy.schemaVersion!==1||!policy.domains)throw new Error("maintenance_policy.json is missing or invalid");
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
  return spawnSync(process.execPath,[cli.bin,...args],{cwd:root,shell:false,encoding:"utf8",timeout:180000,maxBuffer:32*1024*1024});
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
function resultDiagnostic(result){
  const status=result?.status===null||result?.status===undefined?"null":String(result.status), signal=result?.signal||"none", stderr=boundedDiagnostic(result?.stderr)||"<empty>";
  return `status=${status} signal=${signal} stderr=${stderr}`;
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

export function inspectSkills({root=process.cwd(),runHyperframes=hyperframes}={}){
  let result=runHyperframes(root,["skills","check","--json"]);
  if(retryableEmptySkillsCheck(result))result=runHyperframes(root,["skills","check","--json"]);
  const doc=parseJsonStdout(result,"HyperFrames skills check"), summary=doc.summary||{}, staleCount=Number(summary.outdated||0)+Number(summary.missing||0)+Number(summary.removed||0)+Number(summary.coreMissing||0);
  return{ok:staleCount===0,stale:staleCount>0,exitCode:result.status,summary,version:doc._meta?.version||null,latestVersion:doc._meta?.latestVersion||null,packageUpdateAvailable:doc._meta?.updateAvailable===true,location:doc.location||null,skills:doc.skills||[]};
}

function syncRequiredSkillRoots({sourceLocation}){
  if(!sourceLocation||!fs.existsSync(sourceLocation))return[];
  const required=["hyperframes","hyperframes-core","hyperframes-animation","hyperframes-keyframes","hyperframes-creative","media-use","hyperframes-cli","hyperframes-registry"], homes=[path.join(os.homedir(),".agents","skills"),path.join(os.homedir(),".codex","skills"),path.join(os.homedir(),".claude","skills")], changed=[];
  for(const skill of required){
    const source=path.join(sourceLocation,skill);if(!fs.existsSync(source))continue;
    for(const targetRoot of homes){const target=path.join(targetRoot,skill);if(path.resolve(target)===path.resolve(source))continue;fs.mkdirSync(targetRoot,{recursive:true});fs.cpSync(source,target,{recursive:true,force:true});changed.push(target);}
  }
  return changed;
}

export function refreshSkills({root=process.cwd(),runHyperframes=hyperframes,syncRoots=syncRequiredSkillRoots}={}){
  const before=inspectSkills({root,runHyperframes});
  if(!before.stale)return{refreshed:false,before,after:before,syncedRoots:[]};
  const update=runHyperframes(root,["skills","update","--json"]);
  if(update.status!==0)throw new Error(`HyperFrames skills update failed: ${(update.stderr||update.stdout||`exit ${update.status}`).trim()}`);
  const updated=parseJsonStdout(update,"HyperFrames skills update"), sourceLocation=updated.location||before.location||null, syncedRoots=syncRoots({sourceLocation});
  const after=inspectSkills({root,runHyperframes});
  if(after.stale)throw new Error("HyperFrames skills remained stale/missing after update");
  return{refreshed:true,before,after,syncedRoots:syncedRoots.map(String)};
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
  return{skills,providerDocs:docs,llmCapabilities:llm,openCodeGo:openCode,providerLimits};
}

export async function ensureMaintenance({root=process.cwd(),now=new Date(),policy=loadMaintenancePolicy(root),runHyperframes=hyperframes,probeProviders=refreshProviderDocs,refreshLlm=refreshLlmCapabilities,refreshWorkers=refreshModelCatalog,refreshLimits=refreshProviderLimits,sweepProviderSearchCache=sweepExpiredProviderSearchCache,inspectGate=inspectGateIntegrity}={}){
  if(process.env.PRODUCTION_AGENT==="user")throw new Error("maintenance refuses inherited PRODUCTION_AGENT=user authority");
  const gateBefore=inspectGate(root);if(!gateBefore.ok)throw new Error(`maintenance requires a clean gate baseline: ${gateBefore.reason||"gate not ready"}`);
  const initial=inspectMaintenance({root,now,policy,runHyperframes}), actions=[], d=policy.domains;
  if(initial.skills.stale){const value=refreshSkills({root,runHyperframes});atomic(path.join(root,d.skills.stampFile),{schemaVersion:1,checkedAt:now.toISOString(),status:"current",version:value.after.version,latestVersion:value.after.latestVersion,summary:value.after.summary});actions.push({domain:"skills",action:"refreshed",summary:value.after.summary});}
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
  const cachePolicy=d.providerSearchCache||{};
  const cacheSweep=sweepProviderSearchCache({
    root,
    now,
    ttlMs: Math.max(0, Number(cachePolicy.ttlSeconds ?? 86400) * 1000),
    maxDeletes: boundedInteger(cachePolicy.maxDeletesPerStartup, 100),
    maxScans: boundedInteger(cachePolicy.maxScansPerStartup, 1000),
  });
  actions.push({domain:"providerSearchCache",action:"swept",scanned:cacheSweep.scanned,expired:cacheSweep.expired,deleted:cacheSweep.deleted,bounded:cacheSweep.bounded});
  const gateAfter=inspectGate(root);if(!gateAfter.ok)throw new Error(`maintenance changed protected control-plane bytes: ${gateAfter.reason||"gate drift"}`);
  const final=inspectMaintenance({root,now,policy,runHyperframes}), failed=Object.entries(final).filter(([key,value])=>key==="skills"?value.stale:value.fresh===false);
  if(failed.length)throw new Error(`maintenance validation failed: ${failed.map(([key])=>key).join(", ")}`);
  const status={schemaVersion:1,status:"PASS",checkedAt:now.toISOString(),actions,domains:final,gateCommit:gateAfter.manifest?.commit||null};atomic(path.join(root,policy.statusFile),status);return status;
}
