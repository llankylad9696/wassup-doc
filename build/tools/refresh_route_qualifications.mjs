#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {validateGeminiActualMediaQualification} from "./lib/gemini_actual_media_qualification.mjs";
import {validateGeminiPAudioAuthority,validateGeminiPAudioQualification} from "./lib/gemini_p_audio_qualification.mjs";
import {inspectLunaImageWatchthroughQualification} from "./lib/luna_image_watchthrough_qualification.mjs";

const TIMEOUT_MS=25*60*1000;
const RECORDS={
  "p12-actual-media":"build/qualification/gemini_actual_media_v1.json",
  "p09-audio":"build/qualification/gemini_p_audio_v1.json",
  "p12-watchthrough-image":"build/qualification/luna_image_watchthrough_v1.json",
};

export function planRouteRequalification(states){
  if(!Array.isArray(states))throw new TypeError("states must be an array");
  return states.filter(state=>state&&typeof state.route==="string"&&state.ok!==true).map(state=>state.route);
}

export const ROUTES=[
  {id:"p12-actual-media",record:RECORDS["p12-actual-media"],command:"node build/tools/qualify_gemini_actual_media.mjs --root <root> --manifest build/qualification/benchmarks/gemini_actual_media_v1/manifest.json --out <out> --max-usd 0 --live",args:["build/tools/qualify_gemini_actual_media.mjs","--root","<root>","--manifest","build/qualification/benchmarks/gemini_actual_media_v1/manifest.json","--out","<out>","--max-usd","0","--live"],outPrefix:"build/qualification/gemini_actual_media_v1_live_",check:root=>validateGeminiActualMediaQualification({root}).ok===true},
  {id:"p09-audio",record:RECORDS["p09-audio"],command:"node build/tools/qualify_gemini_p_audio.mjs --root <root> --manifest build/qualification/benchmarks/gemini_p_audio_v1/manifest.json --max-requests 8 --max-usd 0 --live",args:["build/tools/qualify_gemini_p_audio.mjs","--root","<root>","--manifest","build/qualification/benchmarks/gemini_p_audio_v1/manifest.json","--max-requests","8","--max-usd","0","--live"],check:root=>{const authority=validateGeminiPAudioAuthority({root});return validateGeminiPAudioQualification({root,authority}).ok===true;}},
  {id:"p12-watchthrough-image",record:RECORDS["p12-watchthrough-image"],command:"node build/tools/qualify_luna_image_watchthrough.mjs",args:["build/tools/qualify_luna_image_watchthrough.mjs"],check:root=>inspectLunaImageWatchthroughQualification({root}).status==="PASS"},
];

function fileHash(root,relative){try{return crypto.createHash("sha256").update(fs.readFileSync(path.join(root,relative))).digest("hex");}catch{return null;}}
function status(route,root){try{return route.check(root);}catch{return false;}}
// The actual-media qualifier requires a fresh evidence directory per run (--out; an existing one is refused without --resume).
export function routeArgs(route,root,now=new Date()){
  const out=route.outPrefix?`${route.outPrefix}${now.toISOString().replace(/[-:]/g,"").replace(/\.\d+Z$/,"Z")}`:null;
  return route.args.map(arg=>arg==="<root>"?root:arg==="<out>"?out:arg);
}
function run(route,root){
  const args=routeArgs(route,root),out=route.outPrefix?args[args.indexOf("--out")+1]:null;
  return new Promise(resolve=>{
    const started=Date.now();let settled=false,timer;
    let log="ignore";
    const finish=(exitCode,timedOut=false)=>{if(settled)return;settled=true;clearTimeout(timer);if(typeof log==="number")try{fs.closeSync(log);}catch{}resolve({exitCode,ms:Date.now()-started,timedOut,out});};
    let child;
    // Each run keeps its own log so a failed or timed-out requalification can be diagnosed (qualifiers redact key material).
    try{const dir=path.join(root,".tmp/route_requalify");fs.mkdirSync(dir,{recursive:true});log=fs.openSync(path.join(dir,`${route.id}.log`),"w");}catch{}
    try{child=spawn(process.execPath,args,{cwd:root,shell:false,windowsHide:true,stdio:["ignore",log,log]});}
    catch{return finish(null);}
    timer=setTimeout(()=>{child.kill();finish(null,true);},TIMEOUT_MS);
    child.once("error",()=>finish(null));
    child.once("close",code=>finish(code));
  });
}

export function promoteQualification(route,root,result){
  if(result?.exitCode!==0||!result.out)return result;
  const produced=path.join(root,result.out,"qualification.json"),recordFile=path.join(root,route.record);
  let bytes=null,previous=null;
  try{bytes=fs.readFileSync(produced);if(JSON.parse(bytes).status!=="QUALIFIED")bytes=null;}catch{bytes=null;}
  if(!bytes)return result;
  try{previous=fs.readFileSync(recordFile);}catch{}
  fs.writeFileSync(recordFile,bytes);
  if(status(route,root))result.promoted=true;
  else{if(previous)fs.writeFileSync(recordFile,previous);else fs.rmSync(recordFile,{force:true});result.promoteRejected=true;}
  return result;
}

export async function main(argv=process.argv.slice(2)){
  let root=null,dryRun=false;
  for(let i=0;i<argv.length;i++){
    if(argv[i]==="--root"&&argv[i+1]&&!argv[i+1].startsWith("--")){
      const supplied=argv[++i];
      if(!path.isAbsolute(supplied)){process.stderr.write("ROUTE_REQUALIFY_ERROR --root must be absolute\n");return 64;}
      root=path.resolve(supplied);
    }
    else if(argv[i]==="--dry-run")dryRun=true;
    else{process.stderr.write(`ROUTE_REQUALIFY_ERROR unknown or incomplete argument: ${argv[i]}\n`);return 64;}
  }
  if(!root){process.stderr.write("ROUTE_REQUALIFY_ERROR --root <abs> is required\n");return 64;}
  const before=ROUTES.map(route=>({route,ok:status(route,root)}));
  const planned=new Set(planRouteRequalification(before.map(({route,ok})=>({route:route.id,ok}))));
  const originalHashes=new Map(ROUTES.map(route=>[route.id,fileHash(root,route.record)]));
  if(dryRun){for(const {route,ok} of before)process.stdout.write(`${JSON.stringify({route:route.id,before:ok,planned:!ok,record:route.record,command:route.command})}\n`);return 0;}

  const luna=ROUTES.find(route=>route.id==="p12-watchthrough-image");
  const lunaRun=planned.has(luna.id)?run(luna,root):Promise.resolve(null);
  const results=new Map();
  for(const route of ROUTES.filter(item=>item.id!==luna.id)){
    results.set(route.id,planned.has(route.id)?await run(route,root):null);
  }
  results.set(luna.id,await lunaRun);
  // A qualifier that writes its result into a fresh evidence dir (outPrefix) is promoted onto the record the engine reads, and kept
  // only if the record then validates; its evidence dir is committed with it (the record verifies those response files).
  for(const route of ROUTES.filter(item=>item.outPrefix))promoteQualification(route,root,results.get(route.id));
  const changed=[];
  for(const route of ROUTES){
    const result=results.get(route.id),after=status(route,root),newHash=fileHash(root,route.record);
    if(newHash!==originalHashes.get(route.id)){changed.push(route.record);if(result?.promoted)changed.push(result.out);}
    process.stdout.write(`${JSON.stringify({route:route.id,before:before.find(item=>item.route===route).ok,after,ran:planned.has(route.id),exitCode:result?.exitCode??null,ms:result?.ms??0,...(result?.timedOut?{timedOut:true}:{}),...(result?.promoted?{promotedFrom:result.out}:{}),...(result?.promoteRejected?{promoteRejected:true}:{}),record:route.record})}\n`);
  }
  process.stdout.write(`ROUTE_REQUALIFY changed=${changed.join(",")}\n`);
  return 0;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().then(code=>{process.exitCode=code;}).catch(error=>{process.stderr.write(`ROUTE_REQUALIFY_ERROR ${error.message}\n`);process.exitCode=0;});
