#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {planBindingValid, stampPlanBinding} from "./lib/plan_binding.mjs";
import {scoreCandidate} from "./lib/review.mjs";

// REVIEW FLOORS (2026-08-06). Two problems lived in the scoring line below. (1) It re-implemented
// lib/review.mjs's weighted-score maths -- the same dimension weights and the same /0.8 active-
// weight divisor, written out a second time; that is this repo's most repeated failure mode, and a
// reviewer scoring by a private copy of the rubric is exactly what the shared module exists to
// prevent. It now calls scoreCandidate(), the one implementation every other review path uses.
// (2) The floors themselves are channel quality standards, so shipping a channel with different
// standards meant hand-editing this gated reviewer. They now default to today's values and are
// overridable in build/config/generated_image_profile.json (reviewFloors / weightedFloor), the
// profile this tool already reads. A malformed override throws -- never a silent fall-back to
// another channel's bar.
const DEFAULT_GENERATED_FLOORS={semantic:8,audienceFit:7,editability:7,quality:8};
const DEFAULT_WEIGHTED_FLOOR=75;

const ROOT=process.cwd(),args=process.argv.slice(2),value=flag=>{const index=args.indexOf(flag);return index>=0?args[index+1]:"";};
const PLAN=path.resolve(ROOT,value("--plan")||"build/media_plan.json"),MANIFEST=path.join(ROOT,"assets","generated","generated_image_manifest.json"),POLICY=path.join(ROOT,"build","config","generated_image_profile.json"),OUT=path.join(ROOT,"assets","generated","_review","generated_review_attestation.json"),runId=String(process.env.STAGE_RUN_ID||""),agent=String(process.env.PRODUCTION_AGENT||"unknown").toLowerCase();
const read=file=>JSON.parse(fs.readFileSync(file,"utf8")),sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),sub=(input,length)=>typeof input==="string"&&input.trim().length>=length;
const inside=target=>{const resolved=path.resolve(target);if(resolved!==path.resolve(ROOT)&&!resolved.startsWith(`${path.resolve(ROOT)}${path.sep}`))throw new Error(`unsafe path outside project: ${target}`);return resolved;};

verifyGateIntegrity("verify_generated_media.mjs");
if(!runId)throw new Error("generated media review must run through stage_runner");
for(const file of [PLAN,MANIFEST,POLICY])if(!fs.existsSync(file))throw new Error(`missing ${path.relative(ROOT,file)}`);
const plan=read(PLAN),manifest=read(MANIFEST),policy=read(POLICY),items=plan.items?.filter(item=>item.outcome==="generated-selected")||[],errors=[],producerRuns=new Set();
for(const field of ["minimumLandscapeWidth","minimumPortraitWidth","minimumLandscapeHeight","minimumPortraitHeight"])if(!Number.isFinite(Number(policy[field])))throw new Error(`generated_image_profile.json: ${field} must be a finite number`);
const reviewFloors={...DEFAULT_GENERATED_FLOORS};
for(const [dimension,floor] of Object.entries(policy.reviewFloors||{})){
  if(!(dimension in DEFAULT_GENERATED_FLOORS))throw new Error(`generated_image_profile.json: reviewFloors.${dimension} is not a scored dimension`);
  if(!Number.isFinite(Number(floor))||Number(floor)<0||Number(floor)>10)throw new Error(`generated_image_profile.json: reviewFloors.${dimension} must be a number between 0 and 10`);
  reviewFloors[dimension]=Number(floor);
}
if(policy.weightedFloor!==undefined&&(!Number.isFinite(Number(policy.weightedFloor))||Number(policy.weightedFloor)<0||Number(policy.weightedFloor)>100))throw new Error("generated_image_profile.json: weightedFloor must be a number between 0 and 100");
const weightedFloor=policy.weightedFloor===undefined?DEFAULT_WEIGHTED_FLOOR:Number(policy.weightedFloor);
if(manifest.schemaVersion!==2||!planBindingValid(manifest,PLAN)||!items.length)throw new Error("registered generated-media manifest is stale or no generated items are planned");
for(const item of items){const entry=manifest.assets.find(row=>row.name===item.manifestName);let file;try{file=inside(path.resolve(ROOT,entry?.file||""));}catch{errors.push(`${item.name}: registered file/hash missing or changed`);continue;}if(!entry||!fs.existsSync(file)||entry.fileSha256!==sha(file)){errors.push(`${item.name}: registered file/hash missing or changed`);continue;}producerRuns.add(entry.producerRunId);if(!entry.producerRunId||entry.producerRunId===runId)errors.push(`${item.name}: independent review must use a different stage from registration`);const sc=entry.relevance?.scorecard;for(const [dimension,floor] of Object.entries(reviewFloors))if(!(Number(sc?.[dimension])>=floor&&Number(sc?.[dimension])<=10))errors.push(`${item.name}: scorecard.${dimension} below ${floor}/10 or invalid`);const total=scoreCandidate(sc,"image").weighted;if(total<weightedFloor)errors.push(`${item.name}: weighted relevance ${total.toFixed(1)} below ${weightedFloor}`);if(!sub(entry.relevance?.reason,30)||!sub(entry.verifiedContent,20))errors.push(`${item.name}: substantive relevance reason and verifiedContent are required`);if(!Array.isArray(entry.mustShowEvidence)||entry.mustShowEvidence.length!==item.mustShow.length||item.mustShow.some(requirement=>!entry.mustShowEvidence.some(row=>row.requirement===requirement&&sub(row.evidence,12))))errors.push(`${item.name}: mustShowEvidence must cover every requirement`);if(!Array.isArray(entry.mustAvoidEvidence)||entry.mustAvoidEvidence.length!==item.mustAvoid.length||item.mustAvoid.some(exclusion=>!entry.mustAvoidEvidence.some(row=>row.exclusion===exclusion&&row.verifiedAbsent===true&&sub(row.evidence,12))))errors.push(`${item.name}: mustAvoidEvidence must verify every exclusion absent`);if(!sub(entry.motionTreatment,8)||!sub(entry.motionRationale,30))errors.push(`${item.name}: locked still treatment and substantive rationale are required`);const visual=entry.visualQuality||{};for(const field of policy.requiredVisualReview||[])if(visual[field]!==true)errors.push(`${item.name}: visualQuality.${field} must be independently verified true`);if(!sub(visual.evidence,40))errors.push(`${item.name}: substantive artifact/readability review evidence is required`);const metadata=await sharp(file).metadata(),landscape=(metadata.width||0)>=(metadata.height||0),widthFloor=landscape?policy.minimumLandscapeWidth:policy.minimumPortraitWidth,heightFloor=landscape?policy.minimumLandscapeHeight:policy.minimumPortraitHeight;if((metadata.width||0)<widthFloor||(metadata.height||0)<heightFloor)errors.push(`${item.name}: actual image fell below production visibility floor ${widthFloor}x${heightFloor}`);entry.reviewerAgent=agent;entry.reviewerRunId=runId;entry.status="approved";entry.reviewedAt=new Date().toISOString();}
if(errors.length)throw new Error(`GENERATED MEDIA REVIEW REFUSED:\n- ${errors.join("\n- ")}`);
const manifestTemp=`${MANIFEST}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;fs.writeFileSync(manifestTemp,`${JSON.stringify(manifest,null,2)}\n`,{flag:"wx"});fs.renameSync(manifestTemp,MANIFEST);
const doc={schemaVersion:1,episode:plan.episode,plan:path.relative(ROOT,PLAN),...stampPlanBinding(PLAN),manifest:path.relative(ROOT,MANIFEST),manifestSha256:sha(MANIFEST),producerRunIds:[...producerRuns].sort(),reviewerAgent:agent,reviewerRunId:runId,reviewerRole:"independent-generated-media-critic",itemNames:items.map(item=>item.name).sort(),reviewedAt:new Date().toISOString()};fs.mkdirSync(path.dirname(OUT),{recursive:true});const temp=`${OUT}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(doc,null,2)}\n`,{flag:"wx"});fs.renameSync(temp,OUT);console.log(`GENERATED MEDIA REVIEW PASS: ${items.length} item(s) -> ${path.relative(ROOT,OUT)}`);
