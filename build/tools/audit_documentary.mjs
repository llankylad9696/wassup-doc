#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {readJson,sha256File,timestamp} from "./lib/files.mjs";
import {chapterManifest,episodeArg,productionFingerprint,writeAtomicJson} from "./lib/documentary_evidence.mjs";

const ROOT=process.cwd(),episode=episodeArg(ROOT);
verifyGateIntegrity(ROOT);
if(!/^DOC\d{3}$/.test(episode))throw new Error("usage: audit_documentary.mjs DOCxxx");
const mode=readJson(path.join(ROOT,"build","production_mode.json"));
if(mode.episode!==episode)throw new Error(`production mode is for ${mode.episode||"no episode"}, not ${episode}`);
const storyboardFile=path.join(ROOT,"production","SCENES.json");
if(!fs.existsSync(storyboardFile))throw new Error("production/SCENES.json is missing");
const storyboard=readJson(storyboardFile),manifest=chapterManifest(ROOT,episode),errors=[];
if(storyboard.episode!==episode)errors.push("storyboard episode does not match production mode");
const validation=spawnSync(process.execPath,[path.join(ROOT,"build","tools","validate_storyboard.mjs"),"production/SCENES.json"],{cwd:ROOT,encoding:"utf8",windowsHide:true,shell:false,env:process.env});
if(validation.status!==0)errors.push(`locked storyboard validation failed:\n${String(validation.stderr||validation.stdout||"").slice(-3000)}`);
const scenes=storyboard.scenes||[],duration=scenes.length?Math.max(...scenes.map(scene=>Number(scene.end)||0)):0;
if(!duration||Math.abs(duration-manifest.duration)>0.05)errors.push(`chapter duration ${manifest.duration}s does not exactly cover storyboard duration ${duration}s`);
for(const scene of scenes){
  const covering=manifest.doc.chapters.filter(ch=>scene.start<ch.end-0.001&&scene.end>ch.start+0.001);
  if(!covering.length)errors.push(`${scene.id}: no chapter covers this scene`);
  if(scene.media?.some(media=>media.sourceType==="ai-reconstruction")&&scene.aiDisclosure!=="Recreated with AI")errors.push(`${scene.id}: generated reconstruction lacks the exact persistent disclosure contract`);
}
for(const ch of manifest.doc.chapters){
  const index=path.resolve(ROOT,ch.directory,"index.html"),html=fs.readFileSync(index,"utf8");
  const durationMatch=html.match(/data-duration=["']([\d.]+)["']/i),fpsMatch=html.match(/data-fps=["']([\d.]+)["']/i);
  if(!durationMatch||Math.abs(Number(durationMatch[1])-(ch.end-ch.start))>0.05)errors.push(`${ch.id}: index.html data-duration must equal chapter interval`);
  if(!fpsMatch||Number(fpsMatch[1])!==manifest.doc.fps)errors.push(`${ch.id}: index.html data-fps must equal manifest fps ${manifest.doc.fps}`);
  if(!/class=["'][^"']*\bclip\b/i.test(html))errors.push(`${ch.id}: index.html has no HyperFrames clip`);
}
if(errors.length)throw new Error(`DOCUMENTARY AUDIT FAIL:\n- ${errors.join("\n- ")}`);
const evidence=productionFingerprint(ROOT,manifest,storyboard),file=path.join(ROOT,"build","documentary_audit_pass.json");
writeAtomicJson(file,{schemaVersion:1,status:"PASS",episode,auditedAt:timestamp(),agent:process.env.PRODUCTION_AGENT||"unknown",manifest:"production/CHAPTERS.json",manifestSha256:sha256File(manifest.file),storyboard:"production/SCENES.json",storyboardSha256:sha256File(storyboardFile),productionFingerprint:evidence.fingerprint,sourceBindings:evidence.bindings,chapters:manifest.doc.chapters.map(ch=>({id:ch.id,start:ch.start,end:ch.end,directory:ch.directory}))});
console.log(`DOCUMENTARY AUDIT PASS: ${scenes.length} scenes across ${manifest.doc.chapters.length} chapters; evidence -> build/documentary_audit_pass.json`);
