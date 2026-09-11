import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {PROFILE_PACK_ACCEPTANCE_KIND,PROFILE_PACK_ACCEPTANCE_RELATIVE,verifyProfilePackCanaryAcceptance} from "./profile_pack_acceptance.mjs";
import {PROFILE_PACK_RECEIPT,validateProfilePackReceipt} from "./profile_pack.mjs";
import {loadCompletedProductionJobs,readProductionEngineIdentity,validateProductionProofJob} from "./production_proof.mjs";
import {HOST_START_ACCEPTANCE_FILE,verifyHostStartAcceptanceReceipt} from "./host_start_continuity.mjs";

export const ARCHIVE_ATLAS_CHANNEL="Archive Atlas";
export const ARCHIVE_ATLAS_EPISODE="EP777";
export const ARCHIVE_ATLAS_ACCEPTANCE_KIND="archive-atlas-ep777-portability";
export const ARCHIVE_ATLAS_ACCEPTANCE_RELATIVE="build/runtime/acceptance/build1-goal/archive-atlas-ep777.json";
const COMMIT_RE=/^[a-f0-9]{40}$/i,SHA256_RE=/^[a-f0-9]{64}$/i;
const sha=v=>crypto.createHash("sha256").update(v).digest("hex"),readJson=f=>JSON.parse(fs.readFileSync(f,"utf8").replace(/^\uFEFF/,""));
function workspaceIdentity(value){
 const resolved=path.resolve(String(value||""));
 let real=resolved;
 try{real=fs.realpathSync.native(resolved);}catch{}
 return process.platform==="win32"?real.toLowerCase():real;
}
export function currentGitHead(root){const r=spawnSync("git",["-c",`safe.directory=${path.resolve(root)}`,"-C",root,"rev-parse","HEAD"],{encoding:"utf8",windowsHide:true,shell:false}),h=r.status===0?String(r.stdout||"").trim().toLowerCase():null;return COMMIT_RE.test(String(h||""))?h:null;}
function evidenceOk(root,item){const rel=String(item?.path||""),want=String(item?.sha256||"").toLowerCase();if(!rel||path.isAbsolute(rel)||rel.split(/[\\/]+/).includes("..")||!SHA256_RE.test(want))return false;const f=path.join(root,...rel.split(/[\\/]+/));return fs.existsSync(f)&&fs.statSync(f).isFile()&&sha(fs.readFileSync(f))===want;}
function completedJobFile(root,jobId){const parent=path.join(root,"production","completed"),out=[];if(!fs.existsSync(parent))return null;for(const e of fs.readdirSync(parent,{withFileTypes:true})){const f=path.join(parent,e.name,"job.json");try{if(e.isDirectory()&&fs.existsSync(f)&&readJson(f)?.jobId===jobId)out.push(f);}catch{}}return out.length===1?out[0]:null;}
function readAcceptance(root){try{return readJson(path.join(root,...ARCHIVE_ATLAS_ACCEPTANCE_RELATIVE.split("/")));}catch{return null;}}
function verifiedHostStartPrerequisite(root,head){
 const file=path.join(root,HOST_START_ACCEPTANCE_FILE);let doc=null;try{doc=readJson(file);}catch{return{ok:false,failures:["genuine host-start acceptance is missing"],acceptedAt:null};}
 const failures=[];if(doc?.schemaVersion!==1||doc?.status!=="PASS"||doc?.kind!=="host-start-continuity-proof"||String(doc?.gitHead||"").toLowerCase()!==String(head||"").toLowerCase())failures.push("genuine host-start acceptance is malformed, stale, or foreign");
 const acceptedAt=String(doc?.acceptedAt||"");if(!Number.isFinite(Date.parse(acceptedAt)))failures.push("genuine host-start acceptance time is missing or invalid");
 if(!failures.length){const checked=verifyHostStartAcceptanceReceipt(root,{doc,head});if(!checked?.ok)failures.push(...(checked?.failures||["genuine host-start acceptance could not be revalidated"]));}
 return{ok:failures.length===0,failures,acceptedAt:failures.length?null:acceptedAt};
}
export function archiveCompletedAfterNotBefore(completedAt,notBefore){const completedMs=Date.parse(String(completedAt||"")),notBeforeMs=Date.parse(String(notBefore||""));return Number.isFinite(completedMs)&&Number.isFinite(notBeforeMs)&&completedMs>notBeforeMs;}

export function verifyArchiveAtlasPortabilityAcceptance(canonicalRoot,{doc=null,head=null,notBefore=null}={}){
 const failures=[],canonicalHead=String(head||currentGitHead(canonicalRoot)||"").toLowerCase(),receipt=doc||readAcceptance(canonicalRoot);
 if(!receipt||receipt.schemaVersion!==1||receipt.status!=="PASS"||receipt.kind!==ARCHIVE_ATLAS_ACCEPTANCE_KIND)failures.push("Archive Atlas portability receipt is missing or malformed");
 if(!COMMIT_RE.test(canonicalHead)||String(receipt?.gitHead||"").toLowerCase()!==canonicalHead)failures.push("Archive Atlas portability receipt is not bound to current exact HEAD");
 if(receipt?.channelName!==ARCHIVE_ATLAS_CHANNEL||receipt?.episode!==ARCHIVE_ATLAS_EPISODE)failures.push("Archive Atlas portability receipt has foreign channel/episode identity");
 const hostStart=verifiedHostStartPrerequisite(canonicalRoot,canonicalHead);if(!hostStart.ok)failures.push(...hostStart.failures);
 const verifiedNotBefore=hostStart.acceptedAt; if(notBefore&&String(notBefore)!==String(verifiedNotBefore||""))failures.push("Archive Atlas portability prerequisite time does not match verified host-start acceptance");
 const archiveRoot=receipt?.archiveWorkspace?path.resolve(receipt.archiveWorkspace):null;
 if(!archiveRoot||workspaceIdentity(archiveRoot)===workspaceIdentity(canonicalRoot)||!fs.existsSync(archiveRoot)||!fs.statSync(archiveRoot).isDirectory())failures.push("Archive Atlas portability requires a separate existing workspace");
 if(failures.length)return{ok:false,failures,receipt};
 if(currentGitHead(archiveRoot)!==canonicalHead)failures.push("Archive Atlas workspace is not on current exact HEAD");
 const engine=readProductionEngineIdentity(archiveRoot);if(engine?.manifestAligned!==true||engine?.manifestCommit!==canonicalHead)failures.push("Archive Atlas protected engine is stale or unaligned");
 const profile=validateProfilePackReceipt(archiveRoot);if(!profile.ok)failures.push(...profile.errors);else if(profile.receipt.channelName!==ARCHIVE_ATLAS_CHANNEL)failures.push("Archive Atlas workspace inherited foreign/Grocery ProfilePack identity");
 const paFile=path.join(archiveRoot,...PROFILE_PACK_ACCEPTANCE_RELATIVE.split("/"));let pa=null;try{pa=readJson(paFile);}catch{failures.push("Archive Atlas ProfilePack canary acceptance is missing");}
 if(pa){if(pa.schemaVersion!==1||pa.status!=="PASS"||pa.kind!==PROFILE_PACK_ACCEPTANCE_KIND||String(pa.gitHead||"").toLowerCase()!==canonicalHead)failures.push("Archive Atlas ProfilePack canary receipt is stale or malformed");if(!Array.isArray(pa.checks)||!pa.checks.length||pa.checks.some(x=>x?.status!=="PASS")||!Array.isArray(pa.evidence)||!pa.evidence.length||pa.evidence.some(x=>!evidenceOk(archiveRoot,x)))failures.push("Archive Atlas ProfilePack canary evidence is stale or malformed");const c=verifyProfilePackCanaryAcceptance(archiveRoot,{doc:pa,head:canonicalHead});if(!c.ok)failures.push(...c.failures);}
 const jobId=String(receipt.qualifyingJob?.jobId||""),jobFile=completedJobFile(archiveRoot,jobId),job=jobFile?readJson(jobFile):null,proof=job?validateProductionProofJob(job):null;
 if(!proof?.ok)failures.push("Archive Atlas acceptance is not bound to one valid completed production proof");else{if(String(proof.episode).toUpperCase()!==ARCHIVE_ATLAS_EPISODE||proof.proof?.context?.channel!==ARCHIVE_ATLAS_CHANNEL)failures.push("Archive Atlas completed proof has foreign channel/episode identity");if(proof.engineCommit!==canonicalHead||proof.engineFingerprint!==engine?.universalFilesSha256)failures.push("Archive Atlas completed proof is stale for current protected engine");if(pa?.qualifyingJob?.jobId!==jobId||String(pa?.qualifyingJob?.episode||"").toUpperCase()!==ARCHIVE_ATLAS_EPISODE)failures.push("Archive Atlas handoff does not match live ProfilePack canary job"); if(!archiveCompletedAfterNotBefore(proof.completedAt,verifiedNotBefore))failures.push("Archive Atlas EP777 production proof did not complete strictly after verified host-start acceptance");}
 const prFile=path.join(archiveRoot,...PROFILE_PACK_RECEIPT.split("/")),actual={profilePackAcceptanceSha256:fs.existsSync(paFile)?sha(fs.readFileSync(paFile)):null,profilePackReceiptSha256:fs.existsSync(prFile)?sha(fs.readFileSync(prFile)):null,completedJobSha256:jobFile?sha(fs.readFileSync(jobFile)):null};
 for(const [k,v] of Object.entries(actual))if(!SHA256_RE.test(String(receipt.bindings?.[k]||""))||receipt.bindings[k]!==v)failures.push(`Archive Atlas binding is stale: ${k}`);
 return{ok:failures.length===0,failures,receipt,archiveRoot,qualifyingJob:job||null};
}

export function writeArchiveAtlasPortabilityAcceptance({canonicalRoot=process.cwd(),archiveWorkspace,now=()=>new Date().toISOString()}={}){
 const head=currentGitHead(canonicalRoot),archiveRoot=path.resolve(String(archiveWorkspace||""));if(!head||!archiveWorkspace||workspaceIdentity(archiveRoot)===workspaceIdentity(canonicalRoot)||currentGitHead(archiveRoot)!==head)throw new Error("Archive Atlas workspace must exist as a separate workspace on current canonical HEAD");
 const profile=validateProfilePackReceipt(archiveRoot);if(!profile.ok||profile.receipt.channelName!==ARCHIVE_ATLAS_CHANNEL)throw new Error("Archive Atlas workspace requires a valid Archive Atlas ProfilePack");
 const paFile=path.join(archiveRoot,...PROFILE_PACK_ACCEPTANCE_RELATIVE.split("/"));if(!fs.existsSync(paFile))throw new Error("Archive Atlas ProfilePack canary acceptance is missing");const pa=readJson(paFile),checked=verifyProfilePackCanaryAcceptance(archiveRoot,{doc:pa,head});if(!checked.ok)throw new Error(checked.failures.join("; "));
 const qs=(checked.live?.qualifyingJobs||[]).filter(x=>String(x.episode).toUpperCase()===ARCHIVE_ATLAS_EPISODE&&String(x.engineCommit).toLowerCase()===head);if(qs.length!==1)throw new Error(`Archive Atlas acceptance requires exactly one current EP777 qualifying job; found ${qs.length}`);const q=qs[0],jobFile=completedJobFile(archiveRoot,q.jobId),prFile=path.join(archiveRoot,...PROFILE_PACK_RECEIPT.split("/"));
 const receipt={schemaVersion:1,status:"PASS",kind:ARCHIVE_ATLAS_ACCEPTANCE_KIND,gitHead:head,channelName:ARCHIVE_ATLAS_CHANNEL,episode:ARCHIVE_ATLAS_EPISODE,archiveWorkspace:archiveRoot,qualifyingJob:q,bindings:{profilePackAcceptanceSha256:sha(fs.readFileSync(paFile)),profilePackReceiptSha256:sha(fs.readFileSync(prFile)),completedJobSha256:sha(fs.readFileSync(jobFile))},acceptedAt:now(),truthBoundary:"Final Build-1 portability acceptance requires a separate fresh Archive Atlas EP777 real S0-S30 ProfilePack canary on the exact current protected engine; Grocery inheritance, stale HEADs and synthetic evidence never qualify."};
 const v=verifyArchiveAtlasPortabilityAcceptance(canonicalRoot,{doc:receipt,head});if(!v.ok)throw new Error(v.failures.join("; "));const out=path.join(canonicalRoot,...ARCHIVE_ATLAS_ACCEPTANCE_RELATIVE.split("/"));fs.mkdirSync(path.dirname(out),{recursive:true});const tmp=`${out}.${process.pid}.tmp`;fs.writeFileSync(tmp,`${JSON.stringify(receipt,null,2)}\n`);fs.renameSync(tmp,out);return{ok:true,receipt,file:ARCHIVE_ATLAS_ACCEPTANCE_RELATIVE};
}
