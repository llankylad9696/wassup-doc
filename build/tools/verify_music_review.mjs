#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {readJson, writeJson, sha256File, timestamp, flagValue} from "./lib/files.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {musicProducerRunIds, validateMusicCandidateManifest, compareMusicCandidates, musicCueRightsRecord} from "./lib/music_candidate_manifest.mjs";

const ROOT=process.cwd(),args=process.argv.slice(2),value=flag=>flagValue(args,flag);
const planFile=path.resolve(ROOT,value("--plan")||"build/music_plan.json"),reviewDir=path.join(ROOT,"assets","audio","music","_review"),candidatesFile=path.join(reviewDir,"candidates.json"),selectionsFile=path.join(reviewDir,"selections.json"),out=path.join(reviewDir,"review_attestation.json"),runId=String(process.env.STAGE_RUN_ID||""),agent=String(process.env.PRODUCTION_AGENT||"unknown").toLowerCase();
verifyGateIntegrity("verify_music_review.mjs");
if(!runId)throw new Error("music review requires a machine-issued stage run");
for(const file of [planFile,candidatesFile,selectionsFile])if(!fs.existsSync(file))throw new Error(`missing ${path.relative(ROOT,file)}`);
const plan=readJson(planFile),candidates=readJson(candidatesFile),selectionDoc=readJson(selectionsFile),selections=selectionDoc.selections,policy=readJson(path.join(ROOT,"build","config","music_scoring_policy.json")),errors=[];
const planSha256=sha256File(planFile),candidateFileSha256=sha256File(candidatesFile),generatedCueIds=(plan.cues||[]).filter(row=>row.mode==="suno-generated").map(row=>row.id);
if(selectionDoc.candidateManifestSha256!==candidateFileSha256||selectionDoc.planSha256!==planSha256)errors.push("comparative auditions are stale for the current plan or candidate batch");
if(typeof policy.policy?.automaticWinnerSelectionAllowed!=="boolean")errors.push("music policy must explicitly declare whether automatic winner selection is allowed");
const manifestCheck=validateMusicCandidateManifest({root:ROOT,manifest:candidates,episode:plan.episode,planSha256,generationContractSha256:candidates.generationContractSha256,requestedCandidatesPerCue:Number(candidates.requestedCandidatesPerCue),generatedCueIds});
if(!manifestCheck.ok)errors.push(...manifestCheck.errors);
const producerRunIds=musicProducerRunIds(candidates);
if(producerRunIds.includes(runId))errors.push("music review must be separate from every candidate generation/resume run");
if(!selections||typeof selections!=="object"||Array.isArray(selections))errors.push("selection document must contain a selections object");
const fields=["narrativeFit","emotionalArc","motifContinuity","transitionFit","narrationCompatibility","editability","quality"],reviewedCueProvenance=[],auditionMatrix=[];
for(const cue of plan.cues||[]){
  const selection=selections?.[cue.id];
  if(cue.mode==="suno-generated"){
    const group=candidates.candidates?.find(row=>row.cueId===cue.id),rows=group?.candidates||[];
    const comparison=compareMusicCandidates({candidateRows:rows,auditions:selection?.auditions||[],pick:selection?.pick||null,automaticWinnerSelectionAllowed:policy.policy.automaticWinnerSelectionAllowed,scoreFields:fields});
    if(!comparison.ok)errors.push(...comparison.errors.map(reason=>`${cue.id}: ${reason}`));
    if(!comparison.pick&&!policy.policy.automaticWinnerSelectionAllowed)errors.push(`${cue.id}: explicit human candidate selection is required after comparative audition`);
    const pick=rows.find(row=>row.candidateId===comparison.pick);
    const selectedAudition=(selection?.auditions||[]).find(row=>row.candidateId===comparison.pick);
    if(!pick)errors.push(`${cue.id}: pick is not in the current candidates`);
    if(selection?.reviewerRole!=="independent-critic"||!selectedAudition?.auditioned||String(selectedAudition?.observedMusic||"").trim().length<40||String(selectedAudition?.reason||"").trim().length<30)errors.push(`${cue.id}: selected candidate must have an independent full audition and substantive observation/reason`);
    for(const field of fields){const score=Number(selectedAudition?.scorecard?.[field]);if(!Number.isFinite(score)||score<8||score>10)errors.push(`${cue.id}: selected candidate scorecard.${field} must be 8-10`);}
    for(const rejected of comparison.rejected){
      const row=(selection?.rejected||[]).find(item=>item.candidateId===rejected.candidateId);
      if(!row||row.failedDimension!==rejected.failedDimension||String(row.note||"").trim().length<30||row.note!==rejected.note)errors.push(`${cue.id}: missing candidate-specific rejection reason for ${rejected.candidateId}`);
    }
    auditionMatrix.push({cueId:cue.id,candidateIds:rows.map(row=>row.candidateId),auditionedCandidateIds:comparison.auditions.map(row=>row.candidateId),auditionCount:comparison.auditions.length});
    try{reviewedCueProvenance.push(musicCueRightsRecord(cue,pick));}catch(error){errors.push(error.message);}
  } else {
    try{reviewedCueProvenance.push(musicCueRightsRecord(cue));}catch(error){errors.push(error.message);}
  }
}
if(errors.length)throw new Error(`MUSIC REVIEW REFUSED:\n- ${[...new Set(errors)].join("\n- ")}`);
writeJson(out,{schemaVersion:2,episode:plan.episode,plan:path.relative(ROOT,planFile),planSha256,candidateFile:path.relative(ROOT,candidatesFile),candidateFileSha256,selectionFile:path.relative(ROOT,selectionsFile),selectionFileSha256:sha256File(selectionsFile),candidateProducerRunId:candidates.producerRunId,candidateProducerRunIds:producerRunIds,reviewerAgent:agent,reviewerRunId:runId,reviewerRole:"independent-music-critic",auditionMatrix,reviewedCueIds:(plan.cues||[]).map(row=>row.id).sort(),reviewedCueProvenance,reviewedAt:timestamp()});
console.log(`MUSIC REVIEW PASS -> ${path.relative(ROOT,out)}`);
