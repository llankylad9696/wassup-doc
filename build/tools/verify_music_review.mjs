#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {readJson,writeJson,sha256File,timestamp} from "./lib/files.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {
  musicProducerRunIds,
  validateMusicCandidateManifest,
} from "./lib/music_candidate_manifest.mjs";

const ROOT=process.cwd(),args=process.argv.slice(2),value=flag=>{const i=args.indexOf(flag);return i>=0?args[i+1]:"";},planFile=path.resolve(ROOT,value("--plan")||"build/music_plan.json"),reviewDir=path.join(ROOT,"assets","audio","music","_review"),candidatesFile=path.join(reviewDir,"candidates.json"),selectionsFile=path.join(reviewDir,"selections.json"),out=path.join(reviewDir,"review_attestation.json"),runId=String(process.env.STAGE_RUN_ID||""),agent=String(process.env.PRODUCTION_AGENT||"unknown").toLowerCase();
verifyGateIntegrity("verify_music_review.mjs");
if(!runId)throw new Error("music review requires a machine-issued stage run");
for(const file of [planFile,candidatesFile,selectionsFile])if(!fs.existsSync(file))throw new Error(`missing ${path.relative(ROOT,file)}`);
const plan=readJson(planFile),candidates=readJson(candidatesFile),selectionDoc=readJson(selectionsFile),selections=selectionDoc.selections||selectionDoc,errors=[];
const generatedCueIds=(plan.cues||[]).filter(row=>row.mode==="suno-generated").map(row=>row.id);
const manifestCheck=validateMusicCandidateManifest({root:ROOT,manifest:candidates,episode:plan.episode,planSha256:sha256File(planFile),generationContractSha256:candidates.generationContractSha256,requestedCandidatesPerCue:Number(candidates.requestedCandidatesPerCue),generatedCueIds});
if(!manifestCheck.ok)errors.push(...manifestCheck.errors);
const producerRunIds=musicProducerRunIds(candidates);
if(producerRunIds.includes(runId))errors.push("music review must be separate from every candidate generation/resume run");
const fields=["narrativeFit","emotionalArc","motifContinuity","transitionFit","narrationCompatibility","editability","quality"];
for(const cue of plan.cues?.filter(row=>row.mode==="suno-generated")||[]){
  const group=candidates.candidates?.find(row=>row.cueId===cue.id),selection=selections[cue.id],rows=group?.candidates||[],pick=rows.find(row=>row.candidateId===selection?.pick);
  if(!pick)errors.push(`${cue.id}: pick is not in current candidates`);
  if(selection?.reviewerRole!=="independent-critic"||selection?.auditioned!==true||String(selection?.observedMusic||"").trim().length<40||String(selection?.reason||"").trim().length<30)errors.push(`${cue.id}: independent audition, observedMusic, and substantive reason required`);
  for(const field of fields){const score=Number(selection?.scorecard?.[field]);if(!Number.isFinite(score)||score<8||score>10)errors.push(`${cue.id}: scorecard.${field} must be 8-10`);}
  const rejected=selection?.rejected||[];
  for(const row of rows.filter(row=>row.candidateId!==selection?.pick))if(!rejected.some(rejection=>rejection.candidateId===row.candidateId&&String(rejection.failedDimension||"").length>=3&&String(rejection.note||"").length>=15))errors.push(`${cue.id}: missing substantive rejection for ${row.candidateId}`);
}
if(errors.length)throw new Error(`MUSIC REVIEW REFUSED:\n- ${[...new Set(errors)].join("\n- ")}`);
const reviewedCueProvenance=generatedCueIds.map(cueId=>{
  const group=candidates.candidates?.find(row=>row.cueId===cueId),selection=selections[cueId],pick=group?.candidates?.find(row=>row.candidateId===selection?.pick);
  return {
    cueId,
    candidateId:pick?.candidateId||null,
    provider:pick?.provider||null,
    model:pick?.model||null,
    generatedAt:pick?.generatedAt||null,
    requestId:pick?.requestId||pick?.taskId||null,
    rights:{basis:"generated",provider:pick?.provider||null,model:pick?.model||null,generatedAt:pick?.generatedAt||null,requestId:pick?.requestId||pick?.taskId||null},
    provenance:{basis:"generated",provider:pick?.provider||null,model:pick?.model||null,generatedAt:pick?.generatedAt||null,requestId:pick?.requestId||pick?.taskId||null,sourceCandidate:pick?.candidateId||null,prompt:pick?.prompt||null,reason:pick?.generationProvenanceReason||pick?.modelReason||(!pick?.generatedAt?"candidate generation record did not expose generatedAt":null)},
    provenanceReason:pick?.generationProvenanceReason||pick?.modelReason||(!pick?.generatedAt?"candidate generation record did not expose generatedAt":null)
  };
});
writeJson(out,{schemaVersion:1,episode:plan.episode,plan:path.relative(ROOT,planFile),planSha256:sha256File(planFile),candidateFile:path.relative(ROOT,candidatesFile),candidateFileSha256:sha256File(candidatesFile),selectionFile:path.relative(ROOT,selectionsFile),selectionFileSha256:sha256File(selectionsFile),candidateProducerRunId:candidates.producerRunId,candidateProducerRunIds:producerRunIds,reviewerAgent:agent,reviewerRunId:runId,reviewerRole:"independent-music-critic",reviewedCueIds:generatedCueIds.sort(),reviewedCueProvenance,reviewedAt:timestamp()});
console.log(`MUSIC REVIEW PASS -> ${path.relative(ROOT,out)}`);
