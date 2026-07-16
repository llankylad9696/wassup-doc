import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {readJson,sha256File} from "./files.mjs";

export const hashObject=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const posix=value=>String(value).replaceAll("\\","/");
export const rel=(root,file)=>posix(path.relative(root,file));

export function episodeArg(root,args=process.argv.slice(2)){
  const explicit=args.find(value=>/^DOC\d{3}$/i.test(value));
  if(explicit)return explicit.toUpperCase();
  try{return String(readJson(path.join(root,"build","production_mode.json")).episode||"").toUpperCase();}catch{return "";}
}

export function chapterManifest(root,episode){
  const file=path.join(root,"production","CHAPTERS.json");
  if(!fs.existsSync(file))throw new Error("production/CHAPTERS.json is missing; author the locked documentary chapter boundaries before audit");
  const doc=readJson(file),errors=[];
  if(doc.episode!==episode)errors.push(`chapter manifest episode ${doc.episode||"missing"} does not match ${episode}`);
  if(doc.width!==3840||doc.height!==2160)errors.push("documentary delivery chapters must be 3840x2160");
  if(!Number.isInteger(doc.fps)||doc.fps<24||doc.fps>60)errors.push("fps must be an integer from 24 to 60");
  if(!Array.isArray(doc.chapters)||!doc.chapters.length)errors.push("at least one chapter is required");
  let cursor=0;const ids=new Set();
  for(const [index,ch] of (doc.chapters||[]).entries()){
    if(!/^[A-Za-z0-9_-]+$/.test(ch.id||"")||ids.has(ch.id))errors.push(`chapter ${index+1} has an invalid or duplicate id`);else ids.add(ch.id);
    if(!Number.isFinite(ch.start)||!Number.isFinite(ch.end)||ch.end<=ch.start)errors.push(`${ch.id||index}: invalid start/end`);
    if(Math.abs(Number(ch.start)-cursor)>0.05)errors.push(`${ch.id||index}: chapters must be contiguous; expected start ${cursor}`);
    cursor=Number(ch.end);
    const expected=`videos/${episode}/chapters/${ch.id}`;
    if(posix(ch.directory)!==expected)errors.push(`${ch.id||index}: directory must be ${expected}`);
    const dir=path.resolve(root,ch.directory||"");
    if(!dir.startsWith(path.resolve(root)+path.sep)||!fs.existsSync(path.join(dir,"index.html")))errors.push(`${ch.id||index}: materialized HyperFrames index.html is missing`);
  }
  if(errors.length)throw new Error(`CHAPTER MANIFEST FAIL:\n- ${errors.join("\n- ")}`);
  return {file,doc,duration:cursor};
}

function sourceFiles(root,manifest,storyboard){
  const files=[manifest.file,path.join(root,"production","SCENES.json"),path.join(root,"production","storyboard","lock.json")];
  for(const scene of storyboard.scenes||[])for(const media of scene.media||[])for(const value of [media.file,media.designSpec,media.promptPacket,media.treatmentInputs?.foregroundFile,media.treatmentInputs?.backgroundFile,...(media.treatmentInputs?.files||[])])if(value)files.push(path.resolve(root,value));
  for(const ch of manifest.doc.chapters||[]){
    const dir=path.resolve(root,ch.directory);
    const walk=current=>{for(const entry of fs.readdirSync(current,{withFileTypes:true})){const file=path.join(current,entry.name);if(entry.isSymbolicLink())continue;if(entry.isDirectory()){if(!["node_modules","dist","build"].includes(entry.name))walk(file);}else if(entry.isFile()&&!/^(?:render\.mp4|render_provenance\.json)$/i.test(entry.name))files.push(file);}};
    walk(dir);
  }
  return [...new Set(files.map(file=>path.resolve(file)))].sort();
}

export function productionFingerprint(root,manifest,storyboard){
  const bindings={};
  for(const file of sourceFiles(root,manifest,storyboard)){
    if(!file.startsWith(path.resolve(root)+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())throw new Error(`fingerprint input missing or outside project: ${file}`);
    bindings[rel(root,file)]=sha256File(file);
  }
  return {bindings,fingerprint:hashObject(bindings)};
}

export function probeMedia(file){
  const result=spawnSync("ffprobe",["-v","error","-show_entries","format=duration,format_name:stream=index,codec_type,codec_name,width,height,r_frame_rate","-of","json",file],{encoding:"utf8",windowsHide:true,shell:false});
  if(result.status!==0)throw new Error(`ffprobe rejected ${file}: ${String(result.stderr||"").slice(-500)}`);
  const info=JSON.parse(result.stdout),video=(info.streams||[]).find(stream=>stream.codec_type==="video"),audio=(info.streams||[]).find(stream=>stream.codec_type==="audio"),duration=Number(info.format?.duration||0);
  return {duration,video,audio,format:info.format};
}

export function requireFreshAudit(root,episode,manifest,storyboard){
  const file=path.join(root,"build","documentary_audit_pass.json");
  if(!fs.existsSync(file))throw new Error("documentary audit pass is missing");
  const pass=readJson(file),current=productionFingerprint(root,manifest,storyboard);
  if(pass.episode!==episode||pass.productionFingerprint!==current.fingerprint||pass.manifestSha256!==sha256File(manifest.file))throw new Error("documentary audit pass is stale or belongs to different production inputs");
  return {file,pass,current};
}

export function requireDocumentaryHandoff(root,episode,toolName){
  const grantFile=path.join(root,"build","documentary_handoff_authorization.json"),token=process.env.DOCUMENTARY_HANDOFF_TOKEN||"";
  if(!fs.existsSync(grantFile)||!token)throw new Error(`${toolName} is user-orchestrator-only; run npm run run:episode -- ${episode}`);
  const grant=readJson(grantFile),actual=crypto.createHash("sha256").update(token).digest("hex"),parentRunId=String(process.env.PARENT_STAGE_RUN_ID||"");
  if(grant.episode!==episode||grant.tokenHash!==actual||grant.parentStageRunId!==parentRunId||Date.now()>Number(grant.expiresAtMs||0))throw new Error(`${toolName} handoff authorization is invalid, expired, or not bound to this parent run`);
  let journal=null;try{journal=readJson(path.join(root,"build","stage_journal.json"));}catch{}
  const parent=journal?.active?.[parentRunId],age=parent?Date.now()-Date.parse(parent.updatedAt||parent.startedAt||0):Infinity,command=(parent?.command||[]).map(value=>path.basename(String(value)));
  if(!parent||age>120000||!command.includes("run_documentary.mjs"))throw new Error(`${toolName} requires a fresh active run_documentary.mjs parent stage`);
  return grant;
}

export function writeAtomicJson(file,value){
  fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=`${file}.${process.pid}.tmp`;fs.writeFileSync(tmp,`${JSON.stringify(value,null,2)}\n`,{flag:"wx"});fs.renameSync(tmp,file);
}
