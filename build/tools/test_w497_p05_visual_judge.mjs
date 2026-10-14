import test, {after} from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {adaptS13S15CandidateChecks} from "./lib/p_media_adapters.mjs";
import {createProductionMediaServices} from "./lib/p_production_media_services.mjs";
import {validateCandidateCheck} from "./lib/candidate_checks.mjs";
import {removeTempDirSafe} from "./lib/test_temp.mjs";
import {checkpointPair} from "./p05_checks.mjs";

const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const root=fs.mkdtempSync(path.join(os.tmpdir(),"w497-p05-")),episode="EP900",runId=`run-v1-${hash("w497")}`;
const bytes=Buffer.from("fixture image bytes"),sourceHash=hash(bytes),file=path.join(root,"videos",episode,"_work",runId,"image.jpg");
fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);
after(()=>removeTempDirSafe(root));
const candidate={schemaVersion:"2.0.0",candidateId:"visual-candidate",providerId:"fixture",providerItemId:"image",mediaType:"image",sourceUrl:"https://fixture.invalid/image",directUrl:"https://fixture.invalid/image.jpg",thumbnailUrl:null,rights:{status:"KNOWN",license:"cc-by",statement:"Fixture attribution",evidenceUri:"https://fixture.invalid/rights"},technical:{mimeType:"image/jpeg",codec:null,bytes:bytes.length,width:640,height:480,durationMs:null,frameRate:null,colorSpace:null,audioChannels:null},relevance:{queryTerms:["workers"],matchedTerms:["workers"],coverage:1,score:90,warning:false},contentHash:sourceHash,requestHash:hash("request"),fieldStates:{mediaType:"VALUE",sourceUrl:"VALUE",directUrl:"VALUE",thumbnailUrl:"ABSENT",rights:"VALUE",mimeType:"VALUE",codec:"NOT_APPLICABLE",bytes:"VALUE",width:"VALUE",height:"VALUE",durationMs:"NOT_APPLICABLE",frameRate:"NOT_APPLICABLE",colorSpace:"NOT_APPLICABLE",audioChannels:"NOT_APPLICABLE",contentHash:"VALUE"},provenance:{contractHash:hash("contract"),requestHash:hash("request"),rawRecordHash:hash("raw"),queryVariantId:"q",retrievedAt:"2026-10-12T00:00:00.000Z"},transferRecipe:{providerId:"fixture",providerItemId:"image",recordUri:"https://fixture.invalid/image",adapterHash:hash("adapter"),contractHash:hash("contract"),sourceKind:"image",renditionPolicy:"provider-default",providerMetadata:{}}};
const requirement={opportunityId:"dam-workers",purpose:"Show workers building a dam",candidateTreatmentIds:["still-motion"],visualPlan:{visualRole:"process",idealShot:"Construction workers on a dam site",subject:"construction workers",place:"dam site",era:null,mustShow:["workers at a dam"],mustAvoid:["office workers"]}};
const capabilitySnapshot={schemaVersion:"CapabilitySnapshotV1",registryHash:hash("registry"),treatments:[{id:"still-motion",status:"qualified",requiredDataKinds:[]}]};
const probe={status:"PASS",measured:{fileSha256:sourceHash,mimeType:"image/jpeg",bytes:bytes.length,width:640,height:480},evidenceRef:{sha256:sourceHash,source:"fixture"}};
const assessment=(verdict,violated=[])=>({schemaVersion:"VisualAssessmentV1",verdict,score:verdict==="MATCH"?95:verdict==="MISMATCH"?10:0,caption:"People in an office",shotScale:"medium",violated,imageSha256:hash("frame"),model:"gemma-4-26b-a4b-it",requestId:"fixture-request"});
async function reviewed(visualAssessment){
  const context={root,episode,runId,stageId:"P05",policy:{relevanceRubric:{minimumScore:60,minimumCoverage:0.5}},services:{
    materializeCandidate:async()=>({file,probe,rightsReceiptHash:hash("rights"),recipeHash:hash("recipe")}),
    p05Relevance:async()=>({status:"VALUE",value:{queryTerms:["workers"],matchedTerms:["workers"],coverage:1,score:90,warning:false},routeVersion:"fixture/luna",authoredBy:{model:"gpt-6-luna"}}),
    p05VisualJudge:async()=>visualAssessment,
  }};
  return adaptS13S15CandidateChecks({context,candidate,requirement,capabilitySnapshot});
}

test("MISMATCH with violated visual context rejects the pair",async()=>{
  const result=await reviewed(assessment("MISMATCH",["office workers"]));
  assert.equal(result.check.decision,"REJECT");
  assert.equal(result.check.checks.find(row=>row.type==="relevance").reason,"visual-context-mismatch");
  assert.deepEqual(result.check.visualAssessment,result.visualAssessment);
  assert.deepEqual(result.check.checkedPair.visualAssessment,result.visualAssessment);
  assert.deepEqual(result.check.checkedPair.observation.visualAssessment,result.visualAssessment);
  assert.deepEqual(validateCandidateCheck(result.check),[]);
});
test("MATCH retains the text relevance decision",async()=>{
  const result=await reviewed(assessment("MATCH"));
  const mismatch=await reviewed(assessment("MISMATCH",["office workers"]));
  assert.equal(result.check.decision,"ELIGIBLE_FOR_EDITORIAL_REVIEW");
  assert.equal(result.check.visualAssessment.score,95);
  assert.notEqual(result.check.checkedPair.pairViewSha256,mismatch.check.checkedPair.pairViewSha256);
});
test("UNVIEWABLE falls back to text relevance",async()=>{
  const result=await reviewed(assessment("UNVIEWABLE"));
  assert.equal(result.check.decision,"ELIGIBLE_FOR_EDITORIAL_REVIEW");
});
test("P05 pair checkpoint reuses the visual assessment",async()=>{
  const result=await reviewed(assessment("MATCH"));let calls=0;
  const context={root,episode,runId,stageId:"P05",policy:{relevanceRubric:{minimumScore:60,minimumCoverage:0.5}},capabilitySnapshot,services:{candidateChecks:async()=>{calls++;return result;},/* W578: this fixture's verdict is not the Haiku judge, so it declares its injected judge */p05VisualJudge:async()=>{throw new Error("unused: candidateChecks is injected");}}};
  const pair={candidate,requirement};
  const first=await checkpointPair(context,pair,null),second=await checkpointPair(context,pair,null);
  assert.equal(calls,1);
  assert.equal(first.reviewed.visualAssessment.verdict,"MATCH");
  assert.deepEqual(second.reviewed.check.visualAssessment,first.reviewed.check.visualAssessment);
  assert.equal(second.reviewed.check.checkedPair.pairViewSha256,first.reviewed.check.checkedPair.pairViewSha256);
});
test("video sends three scaled keyframes and each image SHA is in the prompt",async()=>{
  const times=[],frameBytes=[Buffer.from("frame one"),Buffer.from("frame two"),Buffer.from("frame three")];let sent;
  const context={root,episode,runId,stageId:"P05",services:{
    extractP05VisualFrame:({timeSec,longEdge,format})=>{assert.equal(longEdge,768);assert.equal(format,"jpeg");times.push(timeSec);return frameBytes[times.length-1];},
    p05VisualJudgeTransport:async input=>{sent=input;return {text:JSON.stringify({verdict:"MATCH",score:90,caption:"Dam site",shotScale:"wide",violated:[]}),authoredBy:{model:"gemma-4-26b-a4b-it"},requestId:"vision-1"};},
  }};
  const result=await createProductionMediaServices({context}).p05VisualJudge({candidate:{...candidate,technical:{durationMs:10000}},requirement,file,mediaKind:"video"});
  assert.deepEqual(times,[2,5,8]);
  assert.equal(sent.media.length,3);
  for(const frame of frameBytes)assert(sent.userText.includes(hash(frame)));
  assert.equal(result.verdict,"MATCH");
  assert.equal(result.requestId,"vision-1");
});
test("image prompt binds its JPEG SHA and transport failure is UNVIEWABLE",async()=>{
  const jpeg=Buffer.from("scaled jpeg"),context={root,episode,runId,stageId:"P05",services:{extractP05VisualFrame:()=>jpeg,p05VisualJudgeTransport:async input=>{assert(input.userText.includes(hash(jpeg)));throw new Error("transport failure");}}};
  const result=await createProductionMediaServices({context}).p05VisualJudge({candidate,requirement,file,mediaKind:"image"});
  assert.equal(result.verdict,"UNVIEWABLE");
  assert.match(result.imageSha256,/^[a-f0-9]{64}$/);
});
