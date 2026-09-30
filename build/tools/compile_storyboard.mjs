#!/usr/bin/env node
// Deterministic compiler: the locked storyboard owns every mechanical media fact.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {pathToFileURL} from "node:url";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {readJson, renameWithRetry} from "./lib/files.mjs";
import {validateReviewedStillAsset} from "./lib/reviewed_still_asset.mjs";
verifyGateIntegrity("compile_storyboard.mjs");
const ROOT=process.cwd(),SB=path.join(ROOT,"build","storyboard"),FINAL=path.join(SB,"final.json"),LOCK=path.join(ROOT,"build","storyboard_lock.json"),OUT=path.join(ROOT,"build","storyboard_compiled.json"),DATA=path.join(ROOT,"build","data.mjs");
const die=m=>{console.error(`compile_storyboard: ${m}`);process.exit(1);};
const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const read=file=>{try{return readJson(file);}catch(error){die(`${path.relative(ROOT,file)} unreadable: ${error.message}`);}};
const norm=value=>String(value||"").replaceAll("\\","/");
// Temp name carries random bytes as well as the pid (2026-08-06): a pid-only name means a run
// killed between writeFileSync and renameSync leaves <file>.<pid>.tmp behind, and the next run the
// OS hands that recycled pid dies on an unhandled EEXIST from "wx" -- permanently unable to
// compile. "wx" is kept (it is what makes a genuinely concurrent writer collide loudly instead of
// interleaving); the randomness only makes the name unique per attempt.
const atomic=(file,value)=>{const temp=`${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(value,null,2)}\n`,{flag:"wx"});renameWithRetry(temp,file,{removeSourceOnFailure:true});};
if(!fs.existsSync(FINAL)||!fs.existsSync(LOCK))die("final storyboard and schema-v2 lock are required");
const final=read(FINAL),lock=read(LOCK),finalSha256=sha(FINAL),lockSha256=sha(LOCK);
if(lock.schemaVersion!==2||lock.episode!==final.episode||lock.finalSha256!==finalSha256)die("storyboard lock is legacy, stale, or belongs to another episode");
for(const [field,hashField] of [["cycleFile","cycleSha256"],["censusFile","censusSha256"],["policyFile","policySha256"]]){
  const file=path.resolve(ROOT,lock[field]||"");
  if(!lock[field]||!fs.existsSync(file)||sha(file)!==lock[hashField])die(`storyboard lock dependency ${field} is missing or stale`);
}
if(lock.sotFile){const file=path.resolve(ROOT,lock.sotFile);if(!fs.existsSync(file)||sha(file)!==lock.sotFileSha256)die(`storyboard lock dependency ${lock.sotFile} is missing or stale`);}
const mediaRows=[],nativeRows=[];
for(const [beatOrder,beat] of (final.beats||[]).entries()){
  const rows=[beat.media,...(beat.segments||[]).map(segment=>segment.media)].filter(Boolean);
  for(const [mediaOrder,media] of rows.entries()){
    if(media.file)mediaRows.push({beatOrder,mediaOrder,beatId:beat.id,allocationId:media.allocationId,file:norm(media.file),mediaType:media.mediaType,timelineStartSec:media.timelineStartSec,timelineEndSec:media.timelineEndSec,clipIn:media.clipIn??null,clipOut:media.clipOut??null,motionTreatment:media.motionTreatment||null,treatmentId:media.treatmentId??null,treatmentParams:media.treatmentParams&&typeof media.treatmentParams==="object"&&!Array.isArray(media.treatmentParams)?structuredClone(media.treatmentParams):{},treatmentParamsHash:media.treatmentParamsHash??null,assetClass:media.assetClass??media.mediaType??null,rightsPolicyId:media.rightsPolicyId??null,qaProfileId:media.qaProfileId??null,treatmentRationale:media.treatmentRationale??null,...(media.treatmentLadder!==undefined?{treatmentLadder:structuredClone(media.treatmentLadder)}:{}),...(media.topicPoolMatch!==undefined?{topicPoolMatch:structuredClone(media.topicPoolMatch)}:{}),...(media.generatedResidual!==undefined?{generatedResidual:structuredClone(media.generatedResidual)}:{}),...(media.catalogItem!==undefined?{catalogItem:structuredClone(media.catalogItem)}:{}),...(media.catalogBindings!==undefined?{catalogBindings:structuredClone(media.catalogBindings)}:{}),...(media.sourceType!==undefined?{sourceType:media.sourceType}:{}),...(media.sourceCandidateId!==undefined?{sourceCandidateId:media.sourceCandidateId}:{}),...(media.precompute!==undefined?{precompute:structuredClone(media.precompute)}:{})});
    else if((media.mediaType==="designed"&&media.sourceType==="designed-scene")||(media.mediaType==="evidence-card"&&media.sourceType==="evidence-card")){
      if(media.visualBaseAsset){const errors=validateReviewedStillAsset({root:ROOT,asset:media.visualBaseAsset});if(errors.length)die(`beat ${beat.id||beatOrder} has an invalid reviewed visual base: ${errors.join("; ")}`);}
      const evidenceStill=media.evidenceCardSpec?.optionalAssets?.still||null;
      nativeRows.push({beatOrder,mediaOrder,beatId:beat.id,allocationId:media.allocationId,mediaType:media.mediaType,sourceType:media.sourceType,timelineStartSec:media.timelineStartSec,timelineEndSec:media.timelineEndSec,visualBaseAsset:media.visualBaseAsset||evidenceStill,treatmentId:media.treatmentId??null,treatmentParams:media.treatmentParams&&typeof media.treatmentParams==="object"&&!Array.isArray(media.treatmentParams)?structuredClone(media.treatmentParams):{},treatmentParamsHash:media.treatmentParamsHash??null,motionTreatment:media.motionTreatment??null,assetClass:media.assetClass??media.mediaType??null,rightsPolicyId:media.rightsPolicyId??null,qaProfileId:media.qaProfileId??null,treatmentRationale:media.treatmentRationale??null,...(media.treatmentLadder!==undefined?{treatmentLadder:structuredClone(media.treatmentLadder)}:{}),...(media.topicPoolMatch!==undefined?{topicPoolMatch:structuredClone(media.topicPoolMatch)}:{}),...(media.generatedResidual!==undefined?{generatedResidual:structuredClone(media.generatedResidual)}:{}),...(media.catalogItem!==undefined?{catalogItem:structuredClone(media.catalogItem)}:{}),...(media.catalogBindings!==undefined?{catalogBindings:structuredClone(media.catalogBindings)}:{}),...(media.sourceCandidateId!==undefined?{sourceCandidateId:media.sourceCandidateId}:{})});
    }
    else die(`beat ${beat.id||beatOrder} media[${mediaOrder}] has no file and is not a declared native designed/evidence scene`);
  }
}
const duplicateBasenames=new Map();for(const row of mediaRows){const base=path.basename(row.file).toLowerCase(),prior=duplicateBasenames.get(base);if(prior&&prior!==row.file)die(`ambiguous basename ${base} maps to both ${prior} and ${row.file}; data binding must be unambiguous`);duplicateBasenames.set(base,row.file);}
const sotRows=(final.sotBeats||[]).map(beat=>{const file=path.resolve(ROOT,beat.file||"");if(!beat.file||!fs.existsSync(file)||sha(file)!==beat.fileSha256)die(`SOT source is missing or changed: ${beat.file||beat.id}`);return {id:beat.id,file:norm(beat.file),fileSha256:beat.fileSha256,localFileStartSec:beat.localFileStartSec??0,timelineStartSec:beat.timelineStartSec,timelineEndSec:beat.timelineEndSec,source:beat.source,sourceStartSec:beat.source?.startSec,sourceEndSec:beat.source?.endSec,visualMode:beat.visualMode,credit:beat.credit,creditOverlay:beat.creditOverlay,decision:beat.decision,rightsBasis:beat.rightsBasis,fourFactors:beat.fourFactors};});
const compiled={schemaVersion:2,episode:final.episode,styleProfile:final.styleProfile,durationSec:final.durationSec,finalFile:path.relative(ROOT,FINAL),finalSha256,storyboardLockFile:path.relative(ROOT,LOCK),storyboardLockSha256:lockSha256,mediaRows,nativeRows,mediaSequence:mediaRows.map(row=>row.file),sotRows,clipUseDecisionHash:lock.clipUseDecisionHash||null,compiledAt:new Date().toISOString()};

if(!process.argv.includes("--verify")){atomic(OUT,compiled);console.log(`compiled ${mediaRows.length} media placements for ${final.episode}`);process.exit(0);}
if(!fs.existsSync(OUT)||!fs.existsSync(DATA))die("compiled storyboard and build/data.mjs are required");
const saved=read(OUT);
if(saved.schemaVersion!==2||saved.episode!==final.episode||saved.finalSha256!==finalSha256||saved.storyboardLockSha256!==lockSha256||JSON.stringify(saved.mediaRows)!==JSON.stringify(mediaRows)||JSON.stringify(saved.nativeRows||[])!==JSON.stringify(nativeRows)||JSON.stringify(saved.sotRows||[])!==JSON.stringify(sotRows)||saved.clipUseDecisionHash!==(lock.clipUseDecisionHash||null))die("storyboard_compiled.json is stale or does not exactly match the current lock");
let data;try{data=await import(`${pathToFileURL(DATA).href}?sha=${sha(DATA)}`);}catch(error){die(`cannot import build/data.mjs: ${error.message}`);}
if(Number(data.DURATION)!==Number(final.durationSec))die(`data.mjs DURATION ${data.DURATION} differs from storyboard duration ${final.durationSec}`);
if(!Array.isArray(data.LOCKED_MEDIA_PATHS))die("data.mjs must export LOCKED_MEDIA_PATHS[] with exact project-relative paths in storyboard order");
const actual=data.LOCKED_MEDIA_PATHS.map(norm),expected=mediaRows.map(row=>row.file);
if(actual.length!==expected.length)die(`data.mjs binds ${actual.length} media placements; storyboard requires ${expected.length}`);
for(let i=0;i<expected.length;i++)if(actual[i]!==expected[i])die(`media placement ${i+1} differs: data.mjs=${actual[i]} storyboard=${expected[i]}`);
console.log(`compile_storyboard --verify: exact duration, ${expected.length} ordered media paths, and ${nativeRows.length} native visual scenes match the locked storyboard`);
