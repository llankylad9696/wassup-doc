import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const AUTOPILOT_WATCH_FENCE_RELATIVE = path.join("build","runtime","autopilot_watch","owner.json");
export const AUTOPILOT_WATCH_FENCE_GUARD_RELATIVE = path.join("build","runtime","autopilot_watch.lock");
export const AUTOPILOT_WATCH_FENCE_HEARTBEAT_MS = 15_000;
export const AUTOPILOT_WATCH_FENCE_STALE_MS = 90_000;
const SHA40=/^[a-f0-9]{40}$/i, SHA256=/^[a-f0-9]{64}$/i, TOKEN=/^[A-Za-z0-9._-]{16,160}$/, BOOT=/^[A-Za-z0-9._:-]{3,160}$/;
const safeJson=file=>JSON.parse(fs.readFileSync(file,"utf8").replace(/^\uFEFF/,""));
const atomicJson=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(tmp,`${JSON.stringify(value,null,2)}\n`);fs.renameSync(tmp,file);};
const aliveDefault=pid=>{if(!Number.isInteger(Number(pid))||Number(pid)<=0)return false;try{process.kill(Number(pid),0);return true;}catch(error){return error?.code==="EPERM";}};
const sleep=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);
const ms=value=>{const n=Date.parse(String(value||""));return Number.isFinite(n)?n:null;};

function paths(root){return {owner:path.join(root,AUTOPILOT_WATCH_FENCE_RELATIVE),guard:path.join(root,AUTOPILOT_WATCH_FENCE_GUARD_RELATIVE)};}
function withGuard(root,callback,{nowMs=Date.now(),processAlive=aliveDefault,timeoutMs=500}={}){
  const {guard}=paths(root);fs.mkdirSync(path.dirname(guard),{recursive:true});const token=crypto.randomUUID(),deadline=Date.now()+Math.max(0,Number(timeoutMs||0));
  while(true){
    try{
      const fd=fs.openSync(guard,"wx");try{fs.writeFileSync(fd,`${JSON.stringify({schemaVersion:1,token,pid:process.pid,acquiredAt:new Date(nowMs).toISOString()})}\n`);}finally{fs.closeSync(fd);}
      break;
    }catch(error){
      if(error?.code!=="EEXIST")throw error;
      let stale=false;try{const row=safeJson(guard),at=ms(row?.acquiredAt);stale=!processAlive(row?.pid)||!Number.isFinite(at)||nowMs-at>30_000;}catch{stale=true;}
      if(stale){const tomb=`${guard}.stale.${crypto.randomUUID()}`;try{fs.renameSync(guard,tomb);fs.rmSync(tomb,{force:true});continue;}catch(renameError){if(!["ENOENT","EEXIST","EPERM","EACCES"].includes(renameError?.code))throw renameError;}}
      if(Date.now()>=deadline)return {acquired:false,value:null};sleep(5);
    }
  }
  try{return {acquired:true,value:callback(paths(root))};}
  finally{try{const row=safeJson(guard);if(row?.token===token&&Number(row?.pid)===process.pid)fs.rmSync(guard,{force:true});}catch{}}
}

export function inspectAutopilotWatchFence(root,{hostBootId,nowMs=Date.now(),processAlive=aliveDefault}={}){
  if(!BOOT.test(String(hostBootId||"")))return {present:false,live:false,stale:false,malformed:true,owner:null,reason:"current-boot-id-invalid"};
  const {owner}=paths(root);if(!fs.existsSync(owner))return {present:false,live:false,stale:true,owner:null,reason:"absent"};
  let row;try{row=safeJson(owner);}catch(error){return {present:true,live:false,stale:false,malformed:true,owner:null,reason:`malformed: ${error.message}`};}
  const heartbeatMs=ms(row?.heartbeatAt),ownerAlive=processAlive(row?.ownerPid),watcherAlive=row?.watcherPid?processAlive(row.watcherPid):true;
  const identity=TOKEN.test(String(row?.token||""))&&SHA256.test(String(row?.workspaceId||""))&&SHA40.test(String(row?.gitHead||""))&&BOOT.test(String(row?.hostBootId||""))&&Number.isInteger(Number(row?.ownerPid))&&Number(row.ownerPid)>0&&["AtLogOn","Deadman","Manual"].includes(row?.launchKind);
  const sameBoot=identity&&String(row.hostBootId)===String(hostBootId),fresh=Number.isFinite(heartbeatMs)&&nowMs>=heartbeatMs&&nowMs-heartbeatMs<=AUTOPILOT_WATCH_FENCE_STALE_MS;
  const live=Boolean(identity&&sameBoot&&fresh&&ownerAlive&&watcherAlive);
  const reason=live?"live":!identity?"malformed-owner":!sameBoot?"boot-generation-mismatch":!fresh?"stale-heartbeat":!ownerAlive?"owner-dead":"watcher-dead";
  return {present:true,live,stale:identity&&!live,malformed:!identity,owner:row,heartbeatMs,heartbeatAt:Number.isFinite(heartbeatMs)?new Date(heartbeatMs).toISOString():null,ownerAlive,watcherAlive,sameBoot,reason};
}

export function claimAutopilotWatchFence(root,{workspaceId,gitHead,hostBootId,launchKind,ownerPid,nowMs=Date.now(),processAlive=aliveDefault,token=crypto.randomUUID(),allowTakeover=false}={}){
  if(!SHA256.test(String(workspaceId||""))||!SHA40.test(String(gitHead||""))||!BOOT.test(String(hostBootId||""))||!["AtLogOn","Deadman","Manual"].includes(launchKind)||!Number.isInteger(Number(ownerPid))||Number(ownerPid)<=0||!TOKEN.test(String(token||"")))throw new Error("autopilot watch fence claim identity is malformed");
  const guarded=withGuard(root,({owner})=>{
    const current=inspectAutopilotWatchFence(root,{hostBootId,nowMs,processAlive});
    if(current.malformed)return {acquired:false,reason:"malformed-watch-fence",current};
    if(current.live)return {acquired:false,reason:"live-watch-fence",current};
    if(current.present&&!allowTakeover)return {acquired:false,reason:"stale-watch-fence-requires-authorized-takeover",current};
    const row={schemaVersion:1,kind:"autopilot-watch-fence",token:String(token),workspaceId:String(workspaceId).toLowerCase(),gitHead:String(gitHead).toLowerCase(),hostBootId:String(hostBootId),launchKind,ownerPid:Number(ownerPid),watcherPid:null,acquiredAt:new Date(nowMs).toISOString(),heartbeatAt:new Date(nowMs).toISOString(),reclaimed:current.present||undefined,priorToken:current.present?current.owner?.token||null:undefined};
    atomicJson(owner,row);return {acquired:true,reason:current.present?"stale-watch-fence-reclaimed":"watch-fence-created",owner:row,prior:current.present?current:null};
  },{nowMs,processAlive});
  return guarded.acquired?guarded.value:{acquired:false,reason:"watch-fence-arbitration-busy"};
}

export function heartbeatAutopilotWatchFence(root,{token,watcherPid=process.pid,hostBootId,gitHead,integrityGuard,nowMs=Date.now(),processAlive=aliveDefault}={}){
  if(!TOKEN.test(String(token||""))||!Number.isInteger(Number(watcherPid))||Number(watcherPid)<=0||!BOOT.test(String(hostBootId||""))||!SHA40.test(String(gitHead||"")))return {ok:false,reason:"watch-fence-heartbeat-identity-invalid"};
  if(typeof integrityGuard!=="function")return {ok:false,reason:"watch-fence-integrity-guard-required"};
  const guarded=withGuard(root,({owner})=>{
    let integrity;try{integrity=integrityGuard();}catch(error){return {ok:false,reason:"watch-fence-integrity-revalidation-failed",detail:error?.message||String(error)};}
    if(integrity?.ok!==true)return {ok:false,reason:"watch-fence-integrity-revalidation-failed",detail:integrity?.reason||"protected/source integrity is not current"};
    if(String(integrity.head||"").toLowerCase()!==String(gitHead).toLowerCase())return {ok:false,reason:"watch-fence-integrity-head-mismatch",integrityHead:integrity?.head||null};
    let row;try{row=safeJson(owner);}catch{return {ok:false,reason:"watch-fence-owner-unavailable"};}
    if(row?.token!==token)return {ok:false,reason:"watch-fence-generation-lost",owner:row};
    if(String(row.hostBootId||"")!==String(hostBootId))return {ok:false,reason:"watch-fence-boot-generation-mismatch",owner:row};
    if(row.watcherPid&&Number(row.watcherPid)!==Number(watcherPid))return {ok:false,reason:"watch-fence-watcher-pid-mismatch",owner:row};
    if(String(row.gitHead||"").toLowerCase()!==String(gitHead).toLowerCase())return {ok:false,reason:"watch-fence-head-mismatch",owner:row};
    const next={...row,watcherPid:Number(watcherPid),heartbeatAt:new Date(nowMs).toISOString()};atomicJson(owner,next);return {ok:true,owner:next};
  },{nowMs,processAlive});
  return guarded.acquired?guarded.value:{ok:false,reason:"watch-fence-arbitration-busy"};
}

export function releaseAutopilotWatchFence(root,{token,nowMs=Date.now(),processAlive=aliveDefault}={}){
  if(!TOKEN.test(String(token||"")))return {released:false,reason:"watch-fence-release-identity-invalid"};
  const guarded=withGuard(root,({owner})=>{let row;try{row=safeJson(owner);}catch{return {released:false,reason:"watch-fence-owner-unavailable"};}if(row?.token!==token)return {released:false,reason:"watch-fence-generation-lost",owner:row};fs.rmSync(owner,{force:true});return {released:true,reason:"watch-fence-released"};},{nowMs,processAlive});
  return guarded.acquired?guarded.value:{released:false,reason:"watch-fence-arbitration-busy"};
}
