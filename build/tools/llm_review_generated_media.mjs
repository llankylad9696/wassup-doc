#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {runLlmTask} from "./lib/llm_client.mjs";
import {runWithConcurrency} from "./lib/llm_limits.mjs";
import {planBindingValid} from "./lib/plan_binding.mjs";
import {build1QualificationGeneratedMediaContext, reviewQualificationGeneratedMedia} from "./lib/build1_qualification_fixture_generated_media.mjs";

const ROOT=process.cwd(),args=process.argv.slice(2),value=flag=>{const i=args.indexOf(flag);return i>=0?args[i+1]:"";};
const PLAN=path.resolve(ROOT,value("--plan")||"build/media_plan.json"),MANIFEST=path.join(ROOT,"assets/generated/generated_image_manifest.json"),POLICY=path.join(ROOT,"build/config/generated_image_profile.json"),OUT=path.resolve(ROOT,value("--out")||"assets/generated/_review/generated_review.json"),runId=String(process.env.STAGE_RUN_ID||"");
const read=file=>JSON.parse(fs.readFileSync(file,"utf8")),sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),sub=(v,n)=>typeof v==="string"&&v.trim().length>=n;
const inside=file=>{const resolved=path.resolve(ROOT,file);if(resolved===ROOT||!resolved.startsWith(`${ROOT}${path.sep}`))throw new Error(`generated review path escapes project: ${file}`);return resolved;};

verifyGateIntegrity("llm_review_generated_media.mjs");
if(!runId)throw new Error("generated visual review draft must run through stage_runner");
for(const file of [PLAN,MANIFEST,POLICY])if(!fs.existsSync(file))throw new Error(`missing ${path.relative(ROOT,file)}`);
const plan=read(PLAN),manifest=read(MANIFEST),policy=read(POLICY),items=plan.items?.filter(item=>item.outcome==="generated-selected")||[];
if(manifest.schemaVersion!==2||!planBindingValid(manifest,PLAN)||!items.length)throw new Error("registered current-plan generated items are required");
const qualificationContext=build1QualificationGeneratedMediaContext({root:ROOT,env:process.env,episode:plan.episode});

const reviews=await runWithConcurrency(items,async item=>{
  const entry=manifest.assets.find(row=>row.name===item.manifestName&&path.resolve(ROOT,row.file||"")===path.resolve(ROOT,item.file||""));
  if(!entry)throw new Error(`${item.name}: exact registered manifest entry missing`);
  const file=inside(entry.file);if(!fs.existsSync(file)||entry.fileSha256!==sha(file))throw new Error(`${item.name}: registered bytes missing or changed`);
  if(qualificationContext){
    const fixtureVerdict=await reviewQualificationGeneratedMedia({root:ROOT,env:process.env,episode:plan.episode,item,entry,file,reviewerRunId:runId});
    if(!fixtureVerdict)throw new Error(item.name + ": qualification reviewer was not available");
    return {name:item.name,manifestName:item.manifestName,beatId:item.beatId,file:entry.file,fileSha256:entry.fileSha256,...fixtureVerdict};
  }
  const mimeType=/\.jpe?g$/i.test(file)?"image/jpeg":/\.webp$/i.test(file)?"image/webp":"image/png";
  const prompt=`You are the independent generated-media visual critic for ${plan.episode}. Inspect the attached image itself. It is a last-resort reconstruction after attested source exhaustion, so do not reward polish over truth.\n\nBeat: ${item.name}\nNarrative context: ${item.narrativeContext}\nIntended visual: ${item.visualIntent||item.intendedUse}\nMust show: ${JSON.stringify(item.mustShow||[])}\nMust avoid: ${JSON.stringify(item.mustAvoid||[])}\nExact generation prompt: ${entry.prompt}\nFactual constraints: ${JSON.stringify(entry.historicalConstraints||[])}\nRequired visual checks: ${JSON.stringify(policy.requiredVisualReview||[])}\n\nReply with ONLY JSON:\n{"verifiedContent":"literal visible content, min 20 chars","scorecard":{"semantic":0-10,"audienceFit":0-10,"editability":0-10,"quality":0-10},"reason":"substantive fit or failure reason, min 30 chars","mustShowEvidence":[{"requirement":"exact requirement","evidence":"observed evidence, min 12 chars"}],"mustAvoidEvidence":[{"exclusion":"exact exclusion","verifiedAbsent":true,"evidence":"observed absence evidence, min 12 chars"}],"motionTreatment":"one locked still treatment","motionRationale":"why it suits these exact pixels and beat, min 30 chars","visualQuality":{"clearSubject":true,"artifactFree":true,"textReadable":true,"usableAt1080p":true,"evidence":"substantive direct visual evidence, min 40 chars"}}`;
  const result=await runLlmTask(ROOT,"generated-image-review",{userText:prompt,media:[{mimeType,base64:fs.readFileSync(file).toString("base64")}],jsonMode:true,episode:plan.episode,transmissionPurpose:"generated-media-review"});
  if(result.fallback)throw new Error(`${item.name}: ${result.reason}`);
  let verdict;try{verdict=JSON.parse(result.text);}catch(error){throw new Error(`${item.name}: reviewer returned invalid JSON (${error.message})`);}
  if(!result.authoredBy?.model||!sub(verdict.verifiedContent,20)||!sub(verdict.reason,30))throw new Error(`${item.name}: reviewer output lacks authorship or substantive evidence`);
  return {name:item.name,manifestName:item.manifestName,beatId:item.beatId,file:entry.file,fileSha256:entry.fileSha256,authoredBy:result.authoredBy,...verdict};
},Math.min(3,items.length));

const doc={schemaVersion:1,episode:plan.episode,plan:path.relative(ROOT,PLAN).replaceAll("\\","/"),manifest:path.relative(ROOT,MANIFEST).replaceAll("\\","/"),manifestSha256:sha(MANIFEST),reviewerRunId:runId,reviewerRole:"independent-generated-media-critic",reviews,reviewedAt:new Date().toISOString(),...(qualificationContext?{syntheticQualification:true,providerCalls:0,networkRequests:0,transmissionOpened:false}: {})};
fs.mkdirSync(path.dirname(OUT),{recursive:true});const temp=`${OUT}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(doc,null,2)}\n`,{flag:"wx"});fs.renameSync(temp,OUT);console.log(`GENERATED MEDIA REVIEW DRAFT: ${reviews.length} item(s) -> ${path.relative(ROOT,OUT)}`);
