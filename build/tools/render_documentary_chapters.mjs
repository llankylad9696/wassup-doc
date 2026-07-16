#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {readJson,sha256File,timestamp} from "./lib/files.mjs";
import {chapterManifest,episodeArg,hashObject,probeMedia,productionFingerprint,requireDocumentaryHandoff,requireFreshAudit,writeAtomicJson} from "./lib/documentary_evidence.mjs";

const ROOT=process.cwd(),episode=episodeArg(ROOT);verifyGateIntegrity(ROOT);
if(!/^DOC\d{3}$/.test(episode))throw new Error("usage: render_documentary_chapters.mjs DOCxxx");
const handoff=requireDocumentaryHandoff(ROOT,episode,"chapter rendering");
const storyboard=readJson(path.join(ROOT,"production","SCENES.json")),manifest=chapterManifest(ROOT,episode),audit=requireFreshAudit(ROOT,episode,manifest,storyboard),rendered=[];
const sourceFingerprint=productionFingerprint(ROOT,manifest,storyboard).fingerprint;
for(const ch of manifest.doc.chapters){
  const dir=path.resolve(ROOT,ch.directory),out=path.join(dir,"render.mp4"),provenanceFile=path.join(dir,"render_provenance.json"),chapterFingerprint=hashObject({production:sourceFingerprint,chapter:ch,fps:manifest.doc.fps,width:manifest.doc.width,height:manifest.doc.height});
  let prior=null;try{prior=readJson(provenanceFile);}catch{}
  if(prior?.chapterFingerprint===chapterFingerprint&&fs.existsSync(out)&&prior.outputSha256===sha256File(out)){
    const media=probeMedia(out);if(Math.abs(media.duration-(ch.end-ch.start))<=0.5&&media.video&&media.audio){console.log(`RENDER CURRENT: ${ch.id}`);rendered.push(prior);continue;}
  }
  const check=spawnSync(process.platform==="win32"?"npx.cmd":"npx",["hyperframes","check",dir,"--strict"],{cwd:ROOT,stdio:"inherit",windowsHide:true,shell:false,env:process.env});
  if(check.status!==0)throw new Error(`HyperFrames check failed for ${ch.id}; fix the chapter, never bypass the gate`);
  fs.rmSync(out,{force:true});
  const seconds=ch.end-ch.start,quality=seconds>130?"standard":"high",timeout=String(Math.max(900000,Math.round(seconds*5000)));
  const render=spawnSync(process.platform==="win32"?"npx.cmd":"npx",["hyperframes","render",dir,"-o",out,"--format","mp4","--quality",quality,"--fps",String(manifest.doc.fps),"--gpu"],{cwd:ROOT,stdio:"inherit",windowsHide:true,shell:false,env:{...process.env,FFMPEG_ENCODE_TIMEOUT_MS:timeout}});
  if(render.status!==0||!fs.existsSync(out))throw new Error(`render failed for ${ch.id}`);
  const media=probeMedia(out),errors=[];
  if(Math.abs(media.duration-seconds)>0.5)errors.push(`duration ${media.duration}s expected ${seconds}s`);
  if(!media.video||media.video.width!==manifest.doc.width||media.video.height!==manifest.doc.height)errors.push(`video must be ${manifest.doc.width}x${manifest.doc.height}`);
  if(!media.audio)errors.push("render has no audio stream");
  if(fs.statSync(out).size<Math.max(300000,seconds*30000))errors.push("render file is implausibly small");
  if(errors.length)throw new Error(`${ch.id} render verification failed: ${errors.join("; ")}`);
  const record={schemaVersion:1,episode,chapter:ch.id,renderedAt:timestamp(),chapterFingerprint,productionFingerprint:sourceFingerprint,auditPassSha256:sha256File(audit.file),output:path.relative(ROOT,out).replaceAll("\\","/"),outputSha256:sha256File(out),bytes:fs.statSync(out).size,durationSeconds:media.duration,quality,fps:manifest.doc.fps,video:{codec:media.video.codec_name,width:media.video.width,height:media.video.height},audio:{codec:media.audio.codec_name}};
  writeAtomicJson(provenanceFile,record);rendered.push(record);console.log(`RENDER PASS: ${ch.id} ${media.duration.toFixed(2)}s`);
}
writeAtomicJson(path.join(ROOT,"build","documentary_render_pass.json"),{schemaVersion:1,status:"PASS",episode,renderedAt:timestamp(),agent:process.env.PRODUCTION_AGENT||"unknown",runId:handoff.parentStageRunId,productionFingerprint:sourceFingerprint,auditPassSha256:sha256File(audit.file),chapters:rendered});
console.log(`DOCUMENTARY RENDER PASS: ${rendered.length} content-bound chapters`);
