#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {readJson,sha256File,timestamp} from "./lib/files.mjs";
import {chapterManifest,episodeArg,hashObject,probeMedia,productionFingerprint,requireDocumentaryHandoff,requireFreshAudit,writeAtomicJson} from "./lib/documentary_evidence.mjs";

const ROOT=process.cwd(),episode=episodeArg(ROOT);verifyGateIntegrity(ROOT);
if(!/^DOC\d{3}$/.test(episode))throw new Error("usage: concat_documentary.mjs DOCxxx");
const grant=requireDocumentaryHandoff(ROOT,episode,"final assembly");
const storyboard=readJson(path.join(ROOT,"production","SCENES.json")),manifest=chapterManifest(ROOT,episode),audit=requireFreshAudit(ROOT,episode,manifest,storyboard),renderFile=path.join(ROOT,"build","documentary_render_pass.json"),semanticFile=path.join(ROOT,"build","documentary_semantic_pass.json");
if(!fs.existsSync(renderFile)||!fs.existsSync(semanticFile))throw new Error("current render and semantic pass evidence are mandatory before concat");
const render=readJson(renderFile),semantic=readJson(semanticFile),fingerprint=productionFingerprint(ROOT,manifest,storyboard).fingerprint;
if(render.episode!==episode||render.productionFingerprint!==fingerprint||render.auditPassSha256!==sha256File(audit.file))throw new Error("render evidence is stale");
if(semantic.episode!==episode||semantic.sourceHash!==hashObject({productionFingerprint:fingerprint,renderPassSha256:sha256File(renderFile)}))throw new Error("semantic evidence is stale");
const entries=[],signatures=new Set();
for(const ch of manifest.doc.chapters){const evidence=(render.chapters||[]).find(row=>row.chapter===ch.id),file=path.resolve(ROOT,ch.directory,"render.mp4");if(!evidence||!fs.existsSync(file)||evidence.outputSha256!==sha256File(file))throw new Error(`${ch.id}: render evidence missing or changed`);const media=probeMedia(file);if(!media.video||!media.audio)throw new Error(`${ch.id}: both video and audio streams are required`);signatures.add(JSON.stringify([media.video.codec_name,media.video.width,media.video.height,media.video.r_frame_rate,media.audio.codec_name]));entries.push({id:ch.id,file,duration:media.duration,sha256:sha256File(file)});}
if(signatures.size!==1)throw new Error("chapter stream formats differ; rerender from one locked manifest before concat");
const buildDir=path.join(ROOT,"build"),listFile=path.join(buildDir,`concat_${episode}.txt`),candidate=path.join(buildDir,`${episode}_final_candidate.mp4`),finalDir=path.join(ROOT,"videos",episode),final=path.join(finalDir,`${episode}_FINAL.mp4`);
for(const entry of entries)if(entry.file.includes("'"))throw new Error("concat source path contains an unsupported apostrophe");
fs.writeFileSync(listFile,entries.map(entry=>`file '${entry.file.replaceAll("\\","/")}'`).join("\n")+"\n");fs.rmSync(candidate,{force:true});
const concat=spawnSync("ffmpeg",["-y","-f","concat","-safe","0","-i",listFile,"-c","copy","-movflags","+faststart",candidate],{stdio:"inherit",windowsHide:true,shell:false});
if(concat.status!==0||!fs.existsSync(candidate))throw new Error("ffmpeg concat failed");
const media=probeMedia(candidate),expected=manifest.duration,errors=[];
if(Math.abs(media.duration-expected)>1)errors.push(`duration ${media.duration}s expected ${expected}s`);if(!media.video||media.video.width!==3840||media.video.height!==2160)errors.push("final video is not 3840x2160");if(!media.audio)errors.push("final has no audio stream");if(fs.statSync(candidate).size<Math.max(1000000,expected*30000))errors.push("final file is implausibly small");if(errors.length)throw new Error(`FINAL MEDIA FAIL: ${errors.join("; ")}`);
fs.mkdirSync(finalDir,{recursive:true});fs.rmSync(final,{force:true});fs.renameSync(candidate,final);
const concatManifest={schemaVersion:1,episode,assembledAt:timestamp(),runId:grant.runId,productionFingerprint:fingerprint,auditPassSha256:sha256File(audit.file),renderPassSha256:sha256File(renderFile),semanticPassSha256:sha256File(semanticFile),chapters:entries.map(entry=>({id:entry.id,file:path.relative(ROOT,entry.file).replaceAll("\\","/"),duration:entry.duration,sha256:entry.sha256})),final:path.relative(ROOT,final).replaceAll("\\","/"),finalSha256:sha256File(final),durationSeconds:media.duration,bytes:fs.statSync(final).size,video:{codec:media.video.codec_name,width:media.video.width,height:media.video.height},audio:{codec:media.audio.codec_name}};
writeAtomicJson(path.join(buildDir,`concat_manifest_${episode}.json`),concatManifest);writeAtomicJson(path.join(buildDir,"final_media_pass.json"),concatManifest);
console.log(`FINAL MEDIA PASS: ${path.relative(ROOT,final)} ${media.duration.toFixed(2)}s sha256=${concatManifest.finalSha256}`);
