#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {readJson, writeJson, sha256File, timestamp} from "./lib/files.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {comparePronunciationLexicon, validatePronunciationLexicon} from "./lib/spoken_text.mjs";

const ROOT=process.cwd(),args=process.argv.slice(2),value=f=>{const i=args.indexOf(f);return i>=0&&args[i+1]?args[i+1]:"";};
const manifestFile=value("--manifest")?path.resolve(ROOT,value("--manifest")):"",reviewFile=value("--review")?path.resolve(ROOT,value("--review")):"";
const runId=String(process.env.STAGE_RUN_ID||""),agent=String(process.env.PRODUCTION_AGENT||"unknown").toLowerCase();
const inside=target=>{let resolved;try{resolved=fs.realpathSync(target);}catch(error){throw new Error(`path cannot be resolved: ${target} (${error.message})`);}if(resolved!==ROOT&&!resolved.startsWith(`${ROOT}${path.sep}`))throw new Error(`unsafe path outside project: ${target}`);return resolved;};
verifyGateIntegrity("verify_narration_review.mjs");
for(const file of [manifestFile,reviewFile])if(!file||!fs.existsSync(file))throw new Error("Usage: npm run narration:review -- --manifest <audio.manifest.json> --review <review.json>");
// Resolve symlinks before every read/write path check; the manifest is rewritten on approval.
inside(manifestFile);inside(reviewFile);
const manifest=readJson(manifestFile),review=readJson(reviewFile),errors=[];
if(manifest.schemaVersion!==3||!manifest.producerRunId||manifest.producerRunId===runId)errors.push("narration manifest is legacy or review is not a separate stage");
let audioPath="",audioSha256="",asrPath="",asr=null,profile=null,profileSha256="",properNounComparison=null;
try { audioPath=inside(path.resolve(ROOT,manifest.file));audioSha256=sha256File(audioPath); } catch(error) { errors.push(`narration audio is unavailable: ${error.message}`); }
if(!manifest.episode||!/^EP\d{3}$/.test(String(manifest.episode)))errors.push("narration manifest is missing its bound episode");
const script=String(manifest.transcript||"").trim();
if(!script)errors.push("narration manifest does not bind the exact spoken script");
const profileFile=path.join(ROOT,"build","config","narration_profile.json");
try { profile=readJson(profileFile);profileSha256=sha256File(profileFile); } catch(error) { errors.push(`channel narration profile is unavailable: ${error.message}`); }
if(profile&&(profile.status!=="locked"||!profile.voiceId))errors.push("the user-approved channel voice is not locked");
if(profile&&manifest.voiceId!==profile.voiceId)errors.push("narration voice id differs from or is missing against the locked channel voice");
if(profile&&manifest.narrationProfileSha256!==profileSha256)errors.push("narration profile changed after this audio was produced");
const lexicon=profile?.pronunciationLexicon??[];
for(const error of validatePronunciationLexicon(lexicon))errors.push(error);
try {
  asrPath=inside(path.resolve(ROOT,review.asrTranscriptFile));asr=readJson(asrPath);
  if(asr.engine!=="assemblyai-v2"||!asr.audioSha256||asr.audioSha256!==audioSha256||sha256File(asrPath)!==review.asrTranscriptSha256)errors.push("AssemblyAI ASR transcript is missing or not hash-bound to this narration file");
  const asrText=String(asr.text||(asr.segments||[]).map(row=>row.text||"").join(" ")).trim();
  if(!asrText)errors.push("AssemblyAI ASR transcript contains no recognized words");
  if(script&&asrText)properNounComparison=comparePronunciationLexicon(script,asrText,lexicon);
  if(!properNounComparison?.passed)errors.push("ASR proper-noun comparison found a possible pronunciation mismatch");
  if(!review.properNounComparison?.passed||JSON.stringify(review.properNounComparison.checks)!==JSON.stringify(properNounComparison?.checks))errors.push("review proper-noun comparison does not match the current script, ASR transcript, and channel lexicon");
} catch(error) { errors.push(`current ASR evidence is unavailable: ${error.message}`); }
const expectedScriptSha256=crypto.createHash("sha256").update(script).digest("hex");
if(review.episode!==manifest.episode||review.audioSha256!==audioSha256||review.scriptSha256!==expectedScriptSha256||review.narrationProfileSha256!==profileSha256)errors.push("narration review identity does not match the current episode, audio, script, and profile");
if(review.reviewerRole!=="independent-narration-critic"||review.listenedThrough!==true||review.transcriptMatch!==true||review.pronunciationChecked!==true||review.noAudioArtifacts!==true||String(review.notes||"").trim().length<30)errors.push("review must prove complete listening, transcript match, pronunciation, artifact check, and substantive notes");
for(const field of ["clarity","naturalness","pacing","toneFit","pronunciation","technicalQuality"]){const score=Number(review.scorecard?.[field]);if(!Number.isFinite(score)||score<8||score>10)errors.push(`scorecard.${field} must be 8-10`);}
if(errors.length){
  const hold=`${manifestFile}.human-review.json`,reasonCodes=[];
  if(errors.some(row=>/pronunciation|proper-noun/i.test(row)))reasonCodes.push("pronunciation-mismatch");
  if(errors.some(row=>/ASR|script|hash|identity/i.test(row)))reasonCodes.push("transcript-or-identity-mismatch");
  if(errors.some(row=>/scorecard|listening|artifact|review/i.test(row)))reasonCodes.push("narration-quality-failed");
  writeJson(hold,{schemaVersion:1,kind:"narration-qc-human-review",status:"required",episode:manifest.episode||null,reasonCodes:[...new Set(reasonCodes)],findings:[...new Set(errors)],manifest:path.relative(ROOT,manifestFile),manifestSha256:sha256File(manifestFile),audio:manifest.file||null,audioSha256:audioSha256||null,review:path.relative(ROOT,reviewFile),reviewSha256:sha256File(reviewFile),createdAt:timestamp(),requiredAction:"A human reviewer must listen to the bound narration, resolve every finding, and rerun independent QC."});
  throw new Error(`NARRATION REVIEW REFUSED; typed human review required at ${path.relative(ROOT,hold)}:\n- ${[...new Set(errors)].join("\n- ")}`);
}
const out=`${manifestFile}.review-attestation.json`,producerRunId=manifest.producerRunId,reviewSha256=sha256File(reviewFile);
manifest.status="approved";manifest.reviewAttestation=path.relative(ROOT,out);manifest.reviewerRunId=runId;writeJson(manifestFile,manifest);
writeJson(out,{schemaVersion:1,manifest:path.relative(ROOT,manifestFile),manifestSha256:sha256File(manifestFile),audio:manifest.file,audioSha256,review:path.relative(ROOT,reviewFile),reviewSha256,asrTranscriptFile:review.asrTranscriptFile,asrTranscriptSha256:review.asrTranscriptSha256,scriptSha256:review.scriptSha256,narrationProfileSha256:profileSha256,properNounComparison,producerRunId,reviewerAgent:agent,reviewerRunId:runId,reviewerRole:review.reviewerRole,reviewedAt:timestamp()});
console.log(`NARRATION REVIEW PASS -> ${path.relative(ROOT,out)}`);
