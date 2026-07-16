#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {requireHandoffOrDeclare} from "./lib/handoff_guard.mjs";
import {chapterFingerprint} from "./lib/render_fingerprint.mjs";

verifyGateIntegrity("prepare_concat.mjs");
const ROOT=process.cwd(),EP=(process.argv.find(value=>/^EP\d{3}$/i.test(value))||"").toUpperCase();
if(!EP){console.error("usage: prepare_concat.mjs EPxxx");process.exit(2);}
const grant=requireHandoffOrDeclare("prepare_concat.mjs");
if(grant.episode!==EP){console.error(`handoff grant episode mismatch: ${grant.episode} != ${EP}`);process.exit(1);}
const {CHAPTERS}=await import(new URL(`../data.mjs?t=${Date.now()}`,import.meta.url));
if(!Array.isArray(CHAPTERS)||!CHAPTERS.length)throw new Error("build/data.mjs has no ordered CHAPTERS array");
const chaptersRoot=path.join(ROOT,"videos",EP,"chapters"),listFile=path.join(chaptersRoot,"concat.txt");
const manifestFile=path.join(ROOT,"build",`concat_manifest_${EP}.json`),sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const probe=file=>JSON.parse(execFileSync("ffprobe",["-v","error","-show_entries","format=duration:stream=codec_type,width,height","-of","json",file],{encoding:"utf8",shell:false}));
const entries=[];
for(const chapter of CHAPTERS){
  const candidates=[path.join(chaptersRoot,chapter.id,"render.mp4"),path.join(chaptersRoot,`${chapter.id}_rendered.mp4`)].filter(fs.existsSync);
  if(candidates.length!==1)throw new Error(`${chapter.id}: expected exactly one rendered output, found ${candidates.length}`);
  const file=candidates[0],info=probe(file),duration=Number(info.format?.duration||0),video=info.streams?.find(s=>s.codec_type==="video");
  if(!Number.isFinite(duration)||duration<=0||!video)throw new Error(`${chapter.id}: rendered output is not a valid video`);
  const expected=Number(chapter.end)-Number(chapter.start);
  if(Math.abs(duration-expected)>.35)throw new Error(`${chapter.id}: render duration ${duration.toFixed(3)}s != locked ${expected.toFixed(3)}s`);
  const provenanceFile=path.join(chaptersRoot,chapter.id,"render_provenance.json");if(!fs.existsSync(provenanceFile))throw new Error(`${chapter.id}: render provenance missing`);const provenance=JSON.parse(fs.readFileSync(provenanceFile,"utf8"));
  if(provenance.outputSha256!==sha(file)||provenance.inputFingerprint!==chapterFingerprint(ROOT,path.join(chaptersRoot,chapter.id)))throw new Error(`${chapter.id}: render output or inputs changed after the verified render`);
  entries.push({id:chapter.id,file:path.relative(ROOT,file).replaceAll("\\","/"),sha256:sha(file),durationSeconds:duration,expectedSeconds:expected,width:video.width,height:video.height});
}
const known=new Set(entries.map(entry=>path.resolve(ROOT,entry.file)));
const discovered=[];
for(const dirent of fs.readdirSync(chaptersRoot,{withFileTypes:true})){
  if(dirent.isFile()&&/_rendered\.mp4$/i.test(dirent.name))discovered.push(path.join(chaptersRoot,dirent.name));
  if(dirent.isDirectory()){
    const nested=path.join(chaptersRoot,dirent.name,"render.mp4");if(fs.existsSync(nested))discovered.push(nested);
  }
}
const extras=discovered.filter(file=>!known.has(path.resolve(file)));
if(extras.length)throw new Error(`unplanned rendered chapter output(s): ${extras.map(file=>path.relative(ROOT,file)).join(", ")}`);
const lines=entries.map(entry=>{const absolute=path.resolve(ROOT,entry.file).replaceAll("\\","/");if(absolute.includes("'"))throw new Error(`concat path contains unsupported apostrophe: ${absolute}`);return `file '${absolute}'`;});
fs.writeFileSync(listFile,`${lines.join("\n")}\n`);
const manifest={schemaVersion:1,episode:EP,createdAt:new Date().toISOString(),createdAtMs:Date.now(),runId:grant.runId,orderedChapterIds:entries.map(entry=>entry.id),totalExpectedSeconds:entries.reduce((sum,entry)=>sum+entry.expectedSeconds,0),totalRenderedSeconds:entries.reduce((sum,entry)=>sum+entry.durationSeconds,0),concatListSha256:sha(listFile),entries};
const temp=`${manifestFile}.${process.pid}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(manifest,null,2)}\n`,{flag:"wx"});fs.renameSync(temp,manifestFile);
console.log(`concat manifest ready: ${entries.length} ordered chapters -> ${path.relative(ROOT,manifestFile)}`);
