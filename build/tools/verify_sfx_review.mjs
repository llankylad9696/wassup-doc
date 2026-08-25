#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

import {readJson,writeJson,sha256File,timestamp} from "./lib/files.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {
  sfxGenerationContractSha256,
  sfxProducerRunIds,
  validateSfxGenerationManifest,
} from "./lib/sfx_generation_manifest.mjs";

const ROOT=process.cwd();
const args=process.argv.slice(2);
const value=flag=>{const index=args.indexOf(flag);return index>=0?args[index+1]:"";};
const manifestFile=path.resolve(ROOT,value("--manifest")||"assets/audio/sfx/generated_sfx_manifest.json");
const reviewArg=value("--review");
const reviewFile=reviewArg?path.resolve(ROOT,reviewArg):"";
const runId=String(process.env.STAGE_RUN_ID||"");
const agent=String(process.env.PRODUCTION_AGENT||"unknown").toLowerCase();

verifyGateIntegrity("verify_sfx_review.mjs");
if(!runId)throw new Error("SFX review requires a machine-issued stage run");
for(const file of [manifestFile,reviewFile])if(!file||!fs.existsSync(file))throw new Error("Usage: npm run sfx:review -- --review <review.json> [--manifest <manifest>]");

const inside=target=>{
  const resolved=path.resolve(target),base=path.resolve(ROOT);
  if(resolved!==base&&!resolved.startsWith(`${base}${path.sep}`))throw new Error(`unsafe path outside project: ${target}`);
  return resolved;
};
const manifest=readJson(manifestFile);
const review=readJson(reviewFile);
const errors=[];
const planFile=manifest.plan?inside(path.resolve(ROOT,manifest.plan)):null;
let plan=null;
if(!planFile||!fs.existsSync(planFile))errors.push("SFX generation plan is missing");
else{
  plan=readJson(planFile);
  const planSha256=sha256File(planFile);
  let contract=null;
  try{contract=sfxGenerationContractSha256({episode:plan.episode,planSha256,cues:plan.cues});}
  catch(error){errors.push(`SFX generation contract cannot be reconstructed: ${error.message}`);}
  if(contract){
    const generation=validateSfxGenerationManifest({root:ROOT,manifest,episode:plan.episode,planSha256,generationContractSha256:contract,cues:plan.cues});
    if(!generation.ok)errors.push(...generation.errors);
  }
}
const producerRunIds=sfxProducerRunIds(manifest);
if(producerRunIds.includes(runId))errors.push("SFX review must be separate from every generation/resume run");

// Review evidence must bind to the exact producer output. A regenerated manifest can retain cue
// names while changing every audio byte, so name-only matching is never sufficient.
{
  const boundByRun=review.producerRunId!==undefined&&String(review.producerRunId)===String(manifest.producerRunId);
  const boundByHash=review.manifestSha256!==undefined&&String(review.manifestSha256)===sha256File(manifestFile);
  if(review.producerRunId===undefined&&review.manifestSha256===undefined)errors.push("review declares neither producerRunId nor manifestSha256 -- it cannot be proven to be a review OF this manifest");
  else if(!boundByRun&&!boundByHash)errors.push(`review binds to a different SFX manifest (review producerRunId ${review.producerRunId??"none"} vs manifest ${manifest.producerRunId}) -- re-audition the current cues`);
}

for(const cue of manifest.cues||[]){
  const row=review.cues?.find(item=>item.name===cue.name);
  if(!row||row.auditioned!==true||String(row.observedSound||"").trim().length<30||String(row.reason||"").trim().length<24)errors.push(`${cue.name}: substantive audition evidence missing`);
  for(const field of ["semanticFit","timingFit","toneFit","editability","quality"]){
    const score=Number(row?.scorecard?.[field]);
    if(!Number.isFinite(score)||score<8||score>10)errors.push(`${cue.name}: scorecard.${field} must be 8-10`);
  }
  let cueFile;
  try{cueFile=cue.file?inside(path.resolve(ROOT,cue.file)):null;}catch{cueFile=null;}
  if(!cueFile||!fs.existsSync(cueFile)||!fs.statSync(cueFile).isFile()||cue.fileSha256!==sha256File(cueFile))errors.push(`${cue.name}: audio file missing or changed`);
  if(!Number.isFinite(Number(cue.startSec))||Number(cue.startSec)<0||!Number.isFinite(Number(cue.volume))||Number(cue.volume)<=0||Number(cue.volume)>1)errors.push(`${cue.name}: exact startSec and volume are required`);
}
if(errors.length)throw new Error(`SFX REVIEW REFUSED:\n- ${[...new Set(errors)].join("\n- ")}`);

for(const cue of manifest.cues||[])cue.status="approved";
manifest.status="complete";
manifest.reviewerRunId=runId;
const out=path.join(path.dirname(manifestFile),"generated_sfx_review_attestation.json");
manifest.reviewAttestation=path.relative(ROOT,out);
writeJson(manifestFile,manifest);
writeJson(out,{schemaVersion:1,manifest:path.relative(ROOT,manifestFile),manifestSha256:sha256File(manifestFile),review:path.relative(ROOT,reviewFile),reviewSha256:sha256File(reviewFile),producerRunId:manifest.producerRunId,producerRunIds,reviewerAgent:agent,reviewerRunId:runId,reviewerRole:"independent-sfx-critic",reviewedCueNames:(manifest.cues||[]).map(row=>row.name).sort(),reviewedAt:timestamp()});
console.log(`SFX REVIEW PASS -> ${path.relative(ROOT,out)}`);
