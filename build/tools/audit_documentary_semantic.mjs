#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {readJson,sha256File,timestamp} from "./lib/files.mjs";
import {chapterManifest,episodeArg,hashObject,productionFingerprint,requireFreshAudit,writeAtomicJson} from "./lib/documentary_evidence.mjs";

const ROOT=process.cwd(),args=process.argv.slice(2),episode=episodeArg(ROOT,args),verify=args.includes("--verify"),prepare=args.includes("--prepare");verifyGateIntegrity(ROOT);
if(!/^DOC\d{3}$/.test(episode))throw new Error("usage: audit_documentary_semantic.mjs DOCxxx [--prepare|--verify]");
const storyboard=readJson(path.join(ROOT,"production","SCENES.json")),manifest=chapterManifest(ROOT,episode),audit=requireFreshAudit(ROOT,episode,manifest,storyboard),renderPassFile=path.join(ROOT,"build","documentary_render_pass.json");
if(!fs.existsSync(renderPassFile))throw new Error("documentary render pass is missing");
const renderPass=readJson(renderPassFile),currentFingerprint=productionFingerprint(ROOT,manifest,storyboard).fingerprint;
if(renderPass.episode!==episode||renderPass.productionFingerprint!==currentFingerprint||renderPass.auditPassSha256!==sha256File(audit.file))throw new Error("documentary render pass is stale");
for(const row of renderPass.chapters||[]){const file=path.resolve(ROOT,row.output||"");if(!fs.existsSync(file)||sha256File(file)!==row.outputSha256)throw new Error(`render changed after verification: ${row.output}`);}
const qaDir=path.join(ROOT,"build","semantic_qa",episode),sheetFile=path.join(qaDir,"review_sheet.json"),passFile=path.join(ROOT,"build","semantic_qa_pass.json");
const sourceHash=hashObject({productionFingerprint:currentFingerprint,renderPassSha256:sha256File(renderPassFile)});
let sheet=null;try{sheet=readJson(sheetFile);}catch{}
const sheetCurrent=sheet?.episode===episode&&sheet.sourceHash===sourceHash&&(sheet.frames||[]).every(row=>fs.existsSync(path.resolve(ROOT,row.frame))&&sha256File(path.resolve(ROOT,row.frame))===row.frameSha256);
if(!verify&&!sheetCurrent){
  fs.rmSync(qaDir,{recursive:true,force:true});fs.mkdirSync(qaDir,{recursive:true});const frames=[];
  for(const scene of storyboard.scenes||[]){
    const mid=(scene.start+scene.end)/2,ch=manifest.doc.chapters.find(value=>mid>=value.start&&mid<value.end)||manifest.doc.chapters.at(-1),render=path.resolve(ROOT,ch.directory,"render.mp4"),frame=path.join(qaDir,`${scene.id}.png`);
    const extract=spawnSync("ffmpeg",["-y","-ss",String(mid-ch.start),"-i",render,"-frames:v","1",frame],{encoding:"utf8",windowsHide:true,shell:false});
    if(extract.status!==0||!fs.existsSync(frame))throw new Error(`frame extraction failed for ${scene.id}: ${String(extract.stderr||"").slice(-400)}`);
    frames.push({sceneId:scene.id,beatId:scene.beatId,chapter:ch.id,time:mid,frame:path.relative(ROOT,frame).replaceAll("\\","/"),frameSha256:sha256File(frame),intent:{narrativeRole:scene.narrativeRole,concept:scene.concept,mustShow:scene.media?.map(media=>media.visualFunction),mood:scene.mood},requiresAiDisclosure:scene.media?.some(media=>media.sourceType==="ai-reconstruction")===true});
  }
  sheet={schemaVersion:1,episode,generatedAt:timestamp(),preparedByAgent:process.env.PRODUCTION_AGENT||"unknown",preparedByRunId:renderPass.runId,sourceHash,productionFingerprint:currentFingerprint,renderPassSha256:sha256File(renderPassFile),frames};writeAtomicJson(sheetFile,sheet);fs.rmSync(passFile,{force:true});
  console.log(`SEMANTIC QA REVIEW REQUIRED: ${frames.length} real rendered frames -> ${path.relative(ROOT,qaDir)}`);
  console.log("Record one substantive PASS/FAIL verdict per scene in build/semantic_qa_pass.json, including aiDisclosureVisible=true for every reconstruction scene.");
  if(prepare)process.exit(3);process.exit(0);
}
if(!sheetCurrent)throw new Error("semantic review sheet is missing or stale; run the prepare stage first");
if(!fs.existsSync(passFile)){console.error("SEMANTIC QA REVIEW REQUIRED: build/semantic_qa_pass.json is missing");process.exit(prepare?3:1);}
const pass=readJson(passFile),errors=[],verdicts=Array.isArray(pass.verdicts)?pass.verdicts:[],byScene=new Map(verdicts.map(row=>[row.sceneId,row]));
if(pass.episode!==episode||pass.reviewSheetSha256!==sha256File(sheetFile))errors.push("semantic verdicts are not bound to the current review sheet");
if(pass.reviewerRole!=="independent-semantic-critic")errors.push("semantic verdicts require reviewerRole independent-semantic-critic");
if(typeof pass.reviewerAgent!=="string"||pass.reviewerAgent.trim().length<3)errors.push("semantic verdicts require reviewerAgent identity");
if(typeof pass.reviewerRunId!=="string"||pass.reviewerRunId.trim().length<8||pass.reviewerRunId===sheet.preparedByRunId)errors.push("semantic review must be a separately identified run from render preparation");
if(verdicts.length!==sheet.frames.length||byScene.size!==verdicts.length)errors.push("exactly one unique verdict is required for every scene frame");
for(const row of sheet.frames){const verdict=byScene.get(row.sceneId);if(!verdict){errors.push(`${row.sceneId}: verdict missing`);continue;}if(verdict.frame!==row.frame||verdict.frameSha256!==row.frameSha256)errors.push(`${row.sceneId}: verdict frame binding is stale`);if(verdict.verdict!=="PASS")errors.push(`${row.sceneId}: verdict must be PASS after defects are fixed`);if(typeof verdict.note!=="string"||verdict.note.trim().length<35)errors.push(`${row.sceneId}: note must describe what is visible and why it fulfills the intent`);if(row.requiresAiDisclosure&&verdict.aiDisclosureVisible!==true)errors.push(`${row.sceneId}: exact Recreated with AI disclosure was not visibly verified`);}
if(fs.statSync(passFile).mtimeMs<fs.statSync(sheetFile).mtimeMs)errors.push("semantic verdicts predate the current frames");
if(errors.length)throw new Error(`SEMANTIC QA FAIL:\n- ${errors.join("\n- ")}`);
writeAtomicJson(path.join(ROOT,"build","documentary_semantic_pass.json"),{schemaVersion:1,status:"PASS",episode,verifiedAt:timestamp(),reviewerAgent:pass.reviewerAgent,reviewerRunId:pass.reviewerRunId,reviewSheetSha256:sha256File(sheetFile),verdictFileSha256:sha256File(passFile),sourceHash,sceneCount:sheet.frames.length});
console.log(`SEMANTIC QA PASS: ${sheet.frames.length} scenes, zero failures`);
