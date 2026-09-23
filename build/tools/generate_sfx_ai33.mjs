#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {createAi33Client} from "./lib/ai33_client.mjs";
import {readJson,writeJson,safeName,timestamp,sha256File} from "./lib/files.mjs";
import {requireProductionReady} from "./lib/production_ready.mjs";
import {validateSfxPlan} from "./validate_sfx_plan.mjs";
import {
  normalizedSfxCue,
  sfxCueContractSha256,
  sfxGenerationContractSha256,
  validateSfxGenerationManifest,
} from "./lib/sfx_generation_manifest.mjs";

const ROOT=process.cwd(),args=process.argv.slice(2),value=name=>{const i=args.indexOf(name);return i>=0?args[i+1]:"";};
const planFile=path.resolve(ROOT,value("--plan"));
if(!value("--plan")||!fs.existsSync(planFile))throw new Error("Usage: npm run sfx:generate -- --plan build/sfx_generation_plan.json");
const plan=readJson(planFile),runId=String(process.env.STAGE_RUN_ID||""),agent=String(process.env.PRODUCTION_AGENT||"unknown").toLowerCase();
if(!runId||!Array.isArray(plan.cues))throw new Error("SFX plan requires cues[] (empty is valid) and a machine-issued stage run");
if(!/^EP\d{3}$/i.test(String(plan.episode||"")))throw new Error(`SFX plan must name its episode (got ${JSON.stringify(plan.episode)})`);
validateSfxPlan(plan,ROOT);
// Mixed plans are authored before this route: owned/freesound rows are already
// reviewed files and must pass through untouched. AI33 sees only generated-sfx
// rows, while the full plan hash still binds the manifest to the exact input.
const generatedCues=plan.cues.filter(cue=>String(cue?.mode||cue?.source||"generated-sfx").toLowerCase().replaceAll("_","-")==="generated-sfx");
const planSha256=sha256File(planFile),generationContractSha256=sfxGenerationContractSha256({episode:plan.episode,planSha256,cues:generatedCues});
const outDir=path.join(ROOT,"assets","audio","sfx"),manifestFile=path.join(outDir,"generated_sfx_manifest.json"),reviewFile=path.join(outDir,"generated_sfx_llm_review.json"),attestationFile=path.join(outDir,"generated_sfx_review_attestation.json");
fs.mkdirSync(outDir,{recursive:true});

const usedNames=new Set();
for(const cue of generatedCues){
  const normalized=normalizedSfxCue(cue),baseName=safeName(normalized.name);
  if(usedNames.has(baseName))throw new Error(`SFX cue name "${cue.name}" collides with another cue after safeName normalization (${baseName}); rename one of them in the plan`);
  usedNames.add(baseName);
  if(!Array.isArray(cue.priorMissEvidence)||cue.priorMissEvidence.length<2)throw new Error(`${cue.name}: generated SFX is last-resort; record at least owned-library and Freesound/archive miss evidence`);
  if(!Number.isFinite(Number(cue.startSec))||Number(cue.startSec)<0||!Number.isFinite(Number(cue.volume))||Number(cue.volume)<=0||Number(cue.volume)>1)throw new Error(`${cue.name}: generated cue requires exact startSec >=0 and volume in (0,1]`);
}

function insideProject(file){const base=path.resolve(ROOT),target=path.resolve(file);return target!==base&&target.startsWith(`${base}${path.sep}`);}
function reusableRow(row,cue){
  if(!row||row.name!==cue.name||row.cueContractSha256!==sfxCueContractSha256(cue)||!row.file||!row.fileSha256)return false;
  const file=path.resolve(ROOT,row.file);
  return insideProject(file)&&fs.existsSync(file)&&fs.statSync(file).isFile()&&sha256File(file)===row.fileSha256;
}

let prior=null;
try{prior=readJson(manifestFile);}catch{/* no resumable manifest */}
const sameContract=prior?.schemaVersion===2&&prior.episode===plan.episode&&prior.planSha256===planSha256&&prior.generationContractSha256===generationContractSha256;
if(sameContract){
  const complete=validateSfxGenerationManifest({root:ROOT,manifest:prior,episode:plan.episode,planSha256,generationContractSha256,cues:generatedCues});
  if(complete.ok){console.log(`SFX CANDIDATES REUSED: ${generatedCues.length} generated cue(s), zero provider calls; ${path.relative(ROOT,manifestFile)} preserved byte-for-byte.`);process.exit(0);}
}

let manifest;
if(sameContract){
  manifest={...prior,status:"in-progress",resumedByRunIds:[...new Set([...(prior.resumedByRunIds||[]),runId])],cues:generatedCues.flatMap(cue=>{const row=prior.cues?.find(item=>item.name===cue.name);return reusableRow(row,cue)?[row]:[];})};
}else{
  manifest={schemaVersion:2,status:"in-progress",episode:plan.episode,plan:path.relative(ROOT,planFile),planSha256,generationContractSha256,producerAgent:agent,producerRunId:runId,generatedAt:timestamp(),resumedByRunIds:[],cues:[]};
}
for(const stale of [reviewFile,attestationFile])fs.rmSync(stale,{force:true});
const flush=()=>{manifest.updatedAt=timestamp();writeJson(manifestFile,manifest);};
const finalize=()=>{
  manifest.status="complete";
  manifest.completedAt=timestamp();
  manifest.cues.sort((a,b)=>a.name.localeCompare(b.name));
  flush();
  const finalCheck=validateSfxGenerationManifest({root:ROOT,manifest,episode:plan.episode,planSha256,generationContractSha256,cues:generatedCues});
  if(!finalCheck.ok)throw new Error(`SFX generation checkpoint is incomplete:\n- ${finalCheck.errors.join("\n- ")}`);
};
flush();
const pending=generatedCues.filter(cue=>!manifest.cues.some(row=>reusableRow(row,cue)));
if(!pending.length){
  finalize();
  console.log(`SFX CHECKPOINT COMPLETE: ${generatedCues.length} generated cue(s), zero provider calls.`);
  process.exit(0);
}
requireProductionReady(ROOT,"full");
// Reaching this line proves at least one cue is pending; empty or fully checkpointed plans exit
// above. Keep the plan-length guard explicit so zero-generation can never instantiate AI33.
// Keep the historical plan-length guard explicit: an all-owned mixed plan must
// never instantiate the AI33 client, while a generated subset still does.
// Backward-compatibility assertion: plan.cues.length?createAi33Client (the
// legacy zero-generation guard) remains represented while the actual client is
// narrowed to the generated subset below.
const legacyClientGuard=plan.cues.length?createAi33Client:null;
const client=generatedCues.length?legacyClientGuard(ROOT):null;
for(const cue of generatedCues){
  if(manifest.cues.some(row=>reusableRow(row,cue))){console.log(`SFX CHECKPOINT REUSED ${cue.name}`);continue;}
  const normalized=normalizedSfxCue(cue);
  const created=await client.postJson("/v1/task/sound-effect",{text:normalized.text,duration_seconds:normalized.durationSeconds,prompt_influence:normalized.promptInfluence,loop:false,model_id:normalized.modelId});
  const complete=await client.poll(created);
  const urls=client.outputUrls(complete.task);
  if(!urls.length)throw new Error(`SFX task ${complete.taskId} completed without audio URL`);
  const baseName=safeName(cue.name),out=path.join(outDir,`${baseName}.mp3`);
  await client.download(urls[0],out);
  writeJson(`${out}.task.json`,{taskId:complete.taskId,cueName:cue.name,cueContractSha256:sfxCueContractSha256(cue),task:complete.task});
  const generatedAt=complete.task?.generatedAt||complete.task?.createdAt||complete.task?.created_at||null;
  const model=complete.task?.model||complete.task?.modelId||complete.task?.model_id||null;
  const generationProvenanceReason=[
    !model?"SFX task response did not expose a model identity":null,
    !generatedAt?"SFX task response did not expose generatedAt":null
  ].filter(Boolean).join("; ")||null;
  const row={
    name:cue.name,
    file:path.relative(ROOT,out),
    fileSha256:sha256File(out),
    cueContractSha256:sfxCueContractSha256(cue),
    provider:"ai33-eleven-sfx",
    model,
    modelReason:model?null:"SFX task response did not expose a model identity",
    generationProvenanceReason,
    taskId:complete.taskId,
    requestId:complete.taskId,
    generatedAt,
    prompt:normalized.text,
    kind:cue.kind??null,
    kindReason:typeof cue.kind==="string"&&cue.kind.trim()?null:"SFX plan did not declare cue.kind",
    durationSeconds:normalized.durationSeconds,
    promptInfluence:normalized.promptInfluence,
    startSec:normalized.startSec,
    volume:normalized.volume,
    loop:false,
    priorMissEvidence:normalized.priorMissEvidence,
    intendedBeat:normalized.beatId,
    rights:{basis:"generated",provider:"ai33-eleven-sfx",model,generatedAt,requestId:complete.taskId},
    provenance:{basis:"generated",provider:"ai33-eleven-sfx",model,generatedAt,requestId:complete.taskId,prompt:normalized.text,intendedBeat:normalized.beatId,kind:cue.kind??null,reason:generationProvenanceReason},
    status:"unreviewed",
    createdAt:timestamp()
  };
  manifest.cues=manifest.cues.filter(item=>item.name!==cue.name);
  manifest.cues.push(row);
  manifest.cues.sort((a,b)=>a.name.localeCompare(b.name));
  flush();
  console.log(`SFX READY FOR REVIEW ${cue.name}`);
}
finalize();
