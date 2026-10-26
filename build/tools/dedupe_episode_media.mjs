#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {linkEpisodeMediaIntoRun} from "./lib/episode_media_cas.mjs";

const MEDIA_EXTENSIONS=new Set([".3g2",".3gp",".aac",".aif",".aiff",".avi",".avif",".bmp",".bin",".caf",".exr",".fbx",".flac",".gif",".glb",".gltf",".hdr",".heic",".heif",".jpg",".jpeg",".m4a",".m4v",".mkv",".mov",".mp3",".mp4",".mpeg",".mpg",".obj",".ogg",".opus",".pdf",".png",".stl",".svg",".tif",".tiff",".usdz",".wav",".webm",".webp",".woff2"]);
const sha256=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
const normalize=value=>String(value).replaceAll("\\","/").toLowerCase();
function fail(message){throw Object.assign(new Error(message),{code:"UNSAFE_MEDIA_PATH"});}
function inside(root,target){const base=path.resolve(root),file=path.resolve(target);return file!==base&&file.startsWith(`${base}${path.sep}`);}
function realInside(root,target,label){
  if(!inside(root,target))fail(`${label} is outside the episode _work tree`);
  const baseReal=fs.realpathSync(root),fileReal=fs.realpathSync(target),relative=path.relative(baseReal,fileReal);
  if(!relative||relative===".."||relative.startsWith(`..${path.sep}`)||path.isAbsolute(relative))fail(`${label} realpath is outside the episode _work tree`);
  return fileReal;
}
function assertNoReparsePath(root,target,label){
  const base=path.resolve(root),file=path.resolve(target);
  if(!inside(base,file))fail(`${label} is outside the episode _work tree`);
  let cursor=base;
  for(const part of path.relative(base,file).split(path.sep)){
    cursor=path.join(cursor,part);
    const stat=fs.lstatSync(cursor);
    if(stat.isSymbolicLink())fail(`${label} contains a reparse point`);
  }
  realInside(base,file,label);
}
function scanTree(root,directory,label){
  if(!fs.existsSync(directory))return [];
  realInside(root,directory,label);
  const files=[];
  const visit=current=>{
    const stat=fs.lstatSync(current);
    if(stat.isSymbolicLink())fail(`${label} contains a reparse point`);
    realInside(root,current,label);
    if(stat.isDirectory())for(const name of fs.readdirSync(current))visit(path.join(current,name));
    else if(stat.isFile())files.push(current);
    else fail(`${label} contains a non-file entry`);
  };
  visit(directory);
  return files;
}
function digestFile(file){
  const hash=crypto.createHash("sha256"),fd=fs.openSync(file,"r"),buffer=Buffer.allocUnsafe(1024*1024);
  try{for(;;){const size=fs.readSync(fd,buffer,0,buffer.length,null);if(!size)break;hash.update(buffer.subarray(0,size));}}finally{fs.closeSync(fd);}
  return hash.digest("hex");
}
function trackedPaths(root,scope){
  if(!fs.existsSync(path.join(root,".git")))return new Set();
  const result=spawnSync("git",["-c",`safe.directory=${root}`,"-C",root,"ls-files","-z","--",scope],{encoding:"buffer",shell:false,windowsHide:true});
  if(result.error||result.status!==0)fail("cannot establish whether episode media is tracked");
  return new Set(String(result.stdout||"").split("\0").filter(Boolean).map(normalize));
}
function objectForHash(casRoot,digest){
  if(!fs.existsSync(casRoot))return null;
  for(const name of fs.readdirSync(casRoot).filter(name=>name.startsWith(`${digest}.`)).sort()){
    const file=path.join(casRoot,name),stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.isSymbolicLink())fail("episode CAS contains an unsafe content object");
    if(digestFile(file)===digest)return file;
  }
  return null;
}
function inode(stat){return `${stat.dev}:${stat.ino}`;}
function parseArgs(argv){
  const args={root:null,current:null,apply:false};
  for(let i=0;i<argv.length;i++){
    const value=argv[i];
    if(value==="--root")args.root=argv[++i];
    else if(value==="--current")args.current=argv[++i];
    else if(value==="--apply")args.apply=true;
    else if(value==="--help"||value==="-h")args.help=true;
    else fail(`unknown argument: ${value}`);
  }
  if(args.help)return args;
  if(!args.root||!args.current)fail("usage: node build/tools/dedupe_episode_media.mjs --root <project> --current build/runtime/pipeline/EP###/current.json [--apply]");
  return args;
}
export function dedupeEpisodeMedia({root,currentRelative,apply=false}={}){
  const project=path.resolve(root),current=path.resolve(project,currentRelative);
  if(!currentRelative||path.isAbsolute(currentRelative)||!inside(project,current)||normalize(path.relative(project,current))===".git")fail("current pointer must be inside the channel project");
  const projectStat=fs.lstatSync(project);
  if(projectStat.isSymbolicLink())fail("project root is a reparse point");
  assertNoReparsePath(project,current,"current pointer");
  const currentReal=fs.realpathSync(current);
  if(!inside(project,currentReal)||fs.lstatSync(current).isSymbolicLink()||!fs.lstatSync(current).isFile())fail("current pointer is unsafe or outside the project");
  const relative=normalize(path.relative(project,current)),match=relative.match(/^build\/runtime\/pipeline\/(ep\d{3})\/current\.json$/i);
  if(!match)fail("current pointer must be build/runtime/pipeline/EP###/current.json");
  const episode=match[1].toUpperCase(),pointer=JSON.parse(fs.readFileSync(current,"utf8")),runId=String(pointer.runId||"");
  if(!/^run-v1-[a-f0-9]{64}$/.test(runId))fail("current pointer has no valid run identity");
  const workRoot=path.resolve(project,"videos",episode,"_work"),runDirectory=path.join(workRoot,runId),casRoot=path.join(workRoot,"cas");
  assertNoReparsePath(project,runDirectory,"episode run directory");
  if(fs.existsSync(casRoot))assertNoReparsePath(project,casRoot,"episode CAS");
  const runFiles=scanTree(workRoot,runDirectory,"episode run directory");
  scanTree(workRoot,casRoot,"episode CAS");
  const tracked=trackedPaths(project,`videos/${episode}/_work`);
  const groupsBySize=new Map();
  for(const file of runFiles){
    const name=path.basename(file),extension=path.extname(name).toLowerCase();
    if(name.endsWith(".derivative.json")||name==="_storage_dedupe.receipt.json"||!MEDIA_EXTENSIONS.has(extension))continue;
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.isSymbolicLink())fail("episode run contains an unsafe media file");
    const relativePath=path.relative(project,file).replaceAll("\\","/");
    if(tracked.has(normalize(relativePath)))fail("episode media includes a tracked project file");
    const groupKey=String(stat.size),rows=groupsBySize.get(groupKey)||[];
    rows.push({file,relativePath,size:stat.size,sha256:digestFile(file),stat});
    groupsBySize.set(groupKey,rows);
  }
  const groups=[];
  for(const rows of groupsBySize.values()){
    const byHash=new Map();
    for(const row of rows){const list=byHash.get(row.sha256)||[];list.push(row);byHash.set(row.sha256,list);}
    for(const [digest,files] of byHash)if(files.length>1){
      const casPath=objectForHash(casRoot,digest),casStat=casPath?fs.lstatSync(casPath):null,uniqueRun=new Set(files.map(row=>inode(row.stat))),nonCas=[...uniqueRun].filter(id=>!casStat||id!==inode(casStat));
      const bytesWouldReclaim=Math.max(0,nonCas.length-(casStat?0:1))*files[0].size;
      groups.push({sha256:digest,sizeBytes:files[0].size,fileCount:files.length,casPath:casPath?path.relative(project,casPath).replaceAll("\\","/"):null,bytesWouldReclaim,files:files.map(row=>row.relativePath).sort()});
    }
  }
  groups.sort((a,b)=>a.sha256.localeCompare(b.sha256));
  const receiptRelative=`videos/${episode}/_work/${runId}/_storage_dedupe.receipt.json`,receiptFile=path.join(project,receiptRelative);
  if(tracked.has(normalize(receiptRelative)))fail("dedupe receipt path is tracked");
  let prior=null;
  if(fs.existsSync(receiptFile)){
    if(fs.lstatSync(receiptFile).isSymbolicLink()||!fs.lstatSync(receiptFile).isFile())fail("existing dedupe receipt is unsafe");
    try{prior=JSON.parse(fs.readFileSync(receiptFile,"utf8"));}catch{fail("existing dedupe receipt is malformed");}
    if(prior?.schemaVersion!==1||prior.episode!==episode||prior.runId!==runId||prior.status!=="APPLIED")fail("existing dedupe receipt identity is stale");
  }
  if(!apply)return {mode:"DRY_RUN",episode,runId,groupCount:groups.length,files:groups.reduce((sum,row)=>sum+row.fileCount,0),bytesWouldReclaim:groups.reduce((sum,row)=>sum+row.bytesWouldReclaim,0),groups};
  const previouslyHandled=new Set((prior?.groups||[]).map(group=>group.sha256));
  const actionableGroups=groups.filter(group=>group.bytesWouldReclaim>0||!group.casPath||!previouslyHandled.has(group.sha256));
  if(prior&&!actionableGroups.length)return {...prior,alreadyApplied:true};
  const appliedGroups=[];
  let bytesReclaimed=0;
  for(const group of actionableGroups){
    const bytes=fs.readFileSync(path.join(project,group.files[0]));
    const beforeCas=objectForHash(casRoot,group.sha256),beforeCasStat=beforeCas?fs.lstatSync(beforeCas):null;
    const beforeRun=new Map(group.files.map(relativePath=>{const stat=fs.lstatSync(path.join(project,relativePath));return [inode(stat),stat.size];}));
    const statuses=[];
    for(const relativePath of group.files){
      const result=linkEpisodeMediaIntoRun({root:project,episode,runId,bytes,extension:path.extname(relativePath),destination:path.join(project,relativePath)});
      statuses.push({path:relativePath,mode:result.mode,...(result.linkFallback?{linkFallback:result.linkFallback}:{})});
    }
    const afterCas=objectForHash(casRoot,group.sha256),afterCasStat=afterCas?fs.lstatSync(afterCas):null;
    if(!afterCasStat)fail("dedupe did not leave a verified CAS object");
    const afterRun=new Set(group.files.map(relativePath=>inode(fs.lstatSync(path.join(project,relativePath)))));
    const casId=inode(afterCasStat),beforeIndependent=[...beforeRun.keys()].filter(id=>!beforeCasStat||id!==inode(beforeCasStat)).length;
    const afterIndependent=[...afterRun].filter(id=>id!==casId).length;
    const net=Math.max(0,beforeIndependent-afterIndependent-(beforeCasStat?0:1))*group.sizeBytes;
    bytesReclaimed+=net;
    appliedGroups.push({...group,casPath:path.relative(project,afterCas).replaceAll("\\","/"),bytesReclaimed:net,files:statuses});
  }
  const receipt={schemaVersion:1,episode,runId,status:"APPLIED",appliedAt:new Date().toISOString(),groupCount:(prior?.groupCount||0)+appliedGroups.length,files:(prior?.files||0)+appliedGroups.reduce((sum,row)=>sum+row.files.length,0),bytesReclaimed:(prior?.bytesReclaimed||0)+bytesReclaimed,groups:[...(prior?.groups||[]),...appliedGroups]};
  const temp=`${receiptFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp,`${JSON.stringify(receipt,null,2)}\n`,{flag:"wx"});
  try{fs.renameSync(temp,receiptFile);}catch(error){try{fs.rmSync(temp,{force:true});}catch{}throw error;}
  return receipt;
}

export function main(argv=process.argv.slice(2)){
  try{
    const args=parseArgs(argv);
    if(args.help){console.log("Usage: node build/tools/dedupe_episode_media.mjs --root <project> --current build/runtime/pipeline/EP###/current.json [--apply]");return 0;}
    const result=dedupeEpisodeMedia({root:args.root,currentRelative:args.current,apply:args.apply});
    console.log(JSON.stringify(result,null,2));
    return 0;
  }catch(error){console.error(`dedupe_episode_media: ${String(error?.message||error)}`);return 1;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)process.exitCode=main();
