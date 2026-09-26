#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {renameWithRetry} from "./lib/files.mjs";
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
const probe=file=>JSON.parse(execFileSync(process.env.FFPROBE_PATH||"ffprobe",["-v","error","-show_entries","format=duration:stream=codec_type,width,height","-of","json",file],{encoding:"utf8",shell:false}));
const entries=[];
for(const chapter of CHAPTERS){
  // chapter.id is interpolated straight into paths under chaptersRoot. data.mjs is repo-controlled,
  // so this is hardening rather than a live hole, but an id containing "../" or a drive/absolute
  // segment would silently make every check below probe files OUTSIDE videos/<EP>/chapters instead
  // of failing (same guard audit_visual.mjs and audit_semantic_frames.mjs already apply to ids).
  if(typeof chapter.id!=="string"||!/^[A-Za-z0-9._-]+$/.test(chapter.id))throw new Error(`chapter id ${JSON.stringify(chapter.id)} is not a plain path segment; refusing to resolve chapter paths from it`);
  // render_chapter.mjs has one authoritative output convention: <chapter>/render.mp4 with
  // <chapter>/render_provenance.json. A historical flat <id>_rendered.mp4 fallback was never
  // produced by the engine and could never satisfy the provenance contract, so it is refused.
  const candidates=[path.join(chaptersRoot,chapter.id,"render.mp4")].filter(fs.existsSync);
  if(candidates.length!==1)throw new Error(`${chapter.id}: expected exactly one canonical rendered output, found ${candidates.length}`);
  const file=candidates[0],info=probe(file),duration=Number(info.format?.duration||0),video=info.streams?.find(s=>s.codec_type==="video");
  if(!Number.isFinite(duration)||duration<=0||!video)throw new Error(`${chapter.id}: rendered output is not a valid video`);
  const expected=Number(chapter.end)-Number(chapter.start);
  if(Math.abs(duration-expected)>.35)throw new Error(`${chapter.id}: render duration ${duration.toFixed(3)}s != locked ${expected.toFixed(3)}s`);
  const provenanceFile=path.join(chaptersRoot,chapter.id,"render_provenance.json");if(!fs.existsSync(provenanceFile))throw new Error(`${chapter.id}: render provenance missing`);const provenance=JSON.parse(fs.readFileSync(provenanceFile,"utf8"));
  // Hash the (multi-hundred-MB) render ONCE: this used to call sha(file) here and again in the
  // entries.push below, reading and digesting every chapter render twice per run for no benefit.
  const digest=sha(file);
  if(provenance.outputSha256!==digest||provenance.inputFingerprint!==chapterFingerprint(ROOT,path.join(chaptersRoot,chapter.id)))throw new Error(`${chapter.id}: render output or inputs changed after the verified render`);
  entries.push({id:chapter.id,file:path.relative(ROOT,file).replaceAll("\\","/"),sha256:digest,durationSeconds:duration,expectedSeconds:expected,width:video.width,height:video.height});
}
const known=new Set(entries.map(entry=>path.resolve(ROOT,entry.file)));
const discovered=[];
for(const dirent of fs.readdirSync(chaptersRoot,{withFileTypes:true})){
  // Legacy flat renders are discovered only so they fail loudly as unplanned output; they are
  // never accepted as concat inputs.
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
// Random suffix as well as the pid: a pid-only temp left behind by a killed run makes the next run
// that reuses that pid die on an unhandled EEXIST from "wx" (same fix applied across the tree).
const temp=`${manifestFile}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(manifest,null,2)}\n`,{flag:"wx"});renameWithRetry(temp,manifestFile,{removeSourceOnFailure:true});
console.log(`concat manifest ready: ${entries.length} ordered chapters -> ${path.relative(ROOT,manifestFile)}`);
