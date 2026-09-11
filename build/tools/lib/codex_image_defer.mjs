import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const clean=value=>String(value??"").trim();
const readState=file=>{try{return JSON.parse(fs.readFileSync(file,"utf8"));}catch{return {schemaVersion:2,defers:[]};}};
const atomic=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(value,null,2)}\n`,{flag:"wx"});fs.renameSync(temp,file);};

export function codexPacketIdentity(packet={}){
  return crypto.createHash("sha256").update(JSON.stringify({episode:clean(packet.episode),beatId:clean(packet.beatId),generationRoute:clean(packet.generationRoute),prompt:clean(packet.prompt),target:packet.target||null})).digest("hex");
}

function retryPolicy(value={}){
  const cooldownSeconds=Number(value.cooldownSeconds),maxDefersPerWindow=Number(value.maxDefersPerWindow),windowSeconds=Number(value.windowSeconds);
  if(!Number.isInteger(cooldownSeconds)||cooldownSeconds<60||!Number.isInteger(maxDefersPerWindow)||maxDefersPerWindow<1||!Number.isInteger(windowSeconds)||windowSeconds<cooldownSeconds)throw new Error("Codex image retry policy is invalid");
  return {cooldownSeconds,maxDefersPerWindow,windowSeconds};
}

export function deferCodexGeneration({root=process.cwd(),packet,reason,nextEligibleAt=null,threadId=null,policy={cooldownSeconds:900,maxDefersPerWindow:3,windowSeconds:3600},now=Date.now()}={}){
  const retry=retryPolicy(policy),file=path.join(root,"build/runtime/codex_image_defers.json"),packetSha256=codexPacketIdentity(packet),state=readState(file);
  if(!Array.isArray(state.defers))state.defers=[];
  const recent=state.defers.filter(x=>x.packetSha256===packetSha256&&Number.isFinite(Date.parse(x.createdAt))&&Date.parse(x.createdAt)>now-retry.windowSeconds*1000);
  const earliest=recent.map(x=>Date.parse(x.createdAt)).filter(Number.isFinite).sort((a,b)=>a-b)[0];
  const boundedDelay=recent.length>=retry.maxDefersPerWindow&&Number.isFinite(earliest)?Math.max(retry.cooldownSeconds*1000,earliest+retry.windowSeconds*1000-now):retry.cooldownSeconds*1000;
  const eligible=nextEligibleAt?Date.parse(nextEligibleAt):now+boundedDelay;
  if(!Number.isFinite(eligible)||eligible<=now)throw new Error("Codex image defer requires a future eligibility time");
  const row={episode:packet?.episode,beatId:packet?.beatId,packetSha256,reason:clean(reason)||"materialization-deferred",nextEligibleAt:new Date(eligible).toISOString(),threadId,createdAt:new Date(now).toISOString(),attemptInWindow:recent.length+1};
  state.schemaVersion=2;state.defers.push(row);atomic(file,state);return row;
}

export function activeCodexDefer({root=process.cwd(),packet,now=Date.now()}={}){
  const identity=codexPacketIdentity(packet),state=readState(path.join(root,"build/runtime/codex_image_defers.json"));
  return (state.defers||[]).filter(x=>x.packetSha256===identity&&Number.isFinite(Date.parse(x.nextEligibleAt))&&Date.parse(x.nextEligibleAt)>now).sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt))[0]||null;
}
