#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {
  loadBuild1QualificationFixtureReviewEvidence,
  qualificationFixtureReviewContractSha256,
  qualificationFixtureReviewRecordSha256,
} from "./lib/build1_qualification_fixture_media_review.mjs";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"build1-qualification-review-evidence-"));
const write=(relative,value)=>{
  const file=path.join(root,...relative.split("/"));
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,Buffer.isBuffer(value)?value:typeof value==="string"?value:`${JSON.stringify(value,null,2)}\n`);
  return file;
};
const run=(args)=>{
  const result=spawnSync("git",args,{cwd:root,encoding:"utf8",windowsHide:true,shell:false});
  if(result.status!==0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr||result.stdout}`);
  return String(result.stdout||"").trim();
};
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const scenario="build/fixtures/build1_qualification/evidence-case.scenario.json";
const evidenceFile=scenario.replace(/\.scenario\.json$/,".semantic_reviews.json");
const context={
  campaignId:"build1-multi-context-s0-s30-v1",
  episodeId:"B1Q-EVIDENCE-001",
  canonicalEpisode:"EP901",
  context:"build1-documentary-test",
  profile:"source-heavy-test",
  scenario,
  scenarioSha256:hash("scenario-current-head\n"),
  channelIntelligenceSha256:hash("profile-current-head\n"),
  providerRoute:"fixture-local",
};
const record={
  mediaType:"image",productionClass:"contextual-proof",visualIntent:"Show the exact adjudicated fixture subject.",
  intendedUse:"Use the exact adjudicated fixture subject for this bounded qualification beat.",
  narrativeContext:"The synthetic qualification narration asks only for the exact adjudicated fixture subject.",
  mustShow:["the exact adjudicated fixture subject"],
  mustAvoid:["a competing fixture subject"],
  actionRequirement:{mode:"none",ownerLayer:"beat",reason:"image has no temporal action window"},
  timelineStartSec:0,timelineEndSec:4,
};
const sourceSha=hash("source-media");
const artifactSha=hash("review-artifact");
const candidate={id:"fixture-local:asset-one",provider:"fixture-local",providerId:"asset-one",mediaType:"image",width:1600,height:900};
const selection={
  verifiedContent:"The exact adjudicated fixture subject is visibly present in the committed review artifact.",
  scorecard:{semantic:9,tone:8,audienceFit:8,editability:9,quality:9},
  reason:"A prior independent visual reviewer judged these exact bytes against this exact bounded semantic contract.",
  mustShowEvidence:[{requirement:record.mustShow[0],evidence:"The exact adjudicated fixture subject is visibly present."}],
  mustAvoidEvidence:[{exclusion:record.mustAvoid[0],verifiedAbsent:true,evidence:"The competing fixture subject is not visible in the reviewed artifact."}],
};
try{
  for(const relative of [
    "build/tools/llm_review_media.mjs",
    "build/tools/lib/review.mjs",
    "build/tools/lib/review_contract_identity.mjs",
    "build/tools/lib/action_intent.mjs",
    "build/tools/lib/build1_qualification_fixture_media_review.mjs",
  ]) write(relative,`${relative} committed contract\n`);
  write(scenario,"scenario-current-head\n");
  write("build/fixtures/build1_qualification/evidence-case.channel_profile.json","profile-current-head\n");
  run(["init"]);run(["config","user.email","fixture@example.invalid"]);run(["config","user.name","fixture"]);
  run(["add","."]);run(["commit","-m","fixture contract"]);
  const reviewContractSha256=qualificationFixtureReviewContractSha256(root);
  assert.match(reviewContractSha256,/^[a-f0-9]{64}$/);
  const pack={
    schemaVersion:1,kind:"build1-qualification-semantic-review-evidence-v1",
    campaignId:context.campaignId,campaignEpisodeId:context.episodeId,context:context.context,profile:context.profile,
    scenario,scenarioSha256:context.scenarioSha256,channelIntelligenceSha256:context.channelIntelligenceSha256,
    reviewContractSha256,
    entries:[{
      assetId:candidate.providerId,candidateId:candidate.id,mediaType:candidate.mediaType,
      sourceSha256:sourceSha,reviewArtifactSha256:artifactSha,recordSha256:qualificationFixtureReviewRecordSha256(record),
      attestedSourceSha256:sourceSha,attestedReviewArtifactSha256:artifactSha,
      candidateProducerRunId:"producer-run-1",reviewerRunId:"reviewer-run-2",
      authoredBy:{provider:"gemini",model:"genuine-vision-reviewer",promptSha256:hash("review-prompt")},
      selection,
    }],
  };
  write(evidenceFile,pack);run(["add",evidenceFile]);run(["commit","-m","freeze genuine review evidence"]);
  const afterCommitContract=qualificationFixtureReviewContractSha256(root);
  assert.equal(afterCommitContract,reviewContractSha256,"committing only the evidence pack must not change the review contract fingerprint");
  let loaded=loadBuild1QualificationFixtureReviewEvidence({root,context,record,candidate,sourceSha256:sourceSha,reviewArtifactSha256:artifactSha});
  assert(loaded,"exact current-HEAD evidence pack should replay");
  assert.deepEqual(loaded.selection,selection);
  assert.equal(loaded.authoredBy.model,"genuine-vision-reviewer");

  assert.equal(loadBuild1QualificationFixtureReviewEvidence({root,context,record:{...record,mustShow:["changed requirement"]},candidate,sourceSha256:sourceSha,reviewArtifactSha256:artifactSha}),null,
    "semantic contract drift must invalidate the carried verdict");
  assert.equal(loadBuild1QualificationFixtureReviewEvidence({root,context:{...context,channelIntelligenceSha256:"0".repeat(64)},record,candidate,sourceSha256:sourceSha,reviewArtifactSha256:artifactSha}),null,
    "profile binding drift must invalidate the carried verdict");
  assert.equal(loadBuild1QualificationFixtureReviewEvidence({root,context,record,candidate,sourceSha256:sourceSha,reviewArtifactSha256:"1".repeat(64)}),null,
    "S14 review artifact drift must invalidate the carried verdict");
  const moduleSource=fs.readFileSync(path.join(process.cwd(),"build/tools/lib/build1_qualification_fixture_media_review.mjs"),"utf8");
  for(const forbidden of ["runLlmTask(","requestJson(","download(","fetch(","searchProvider("]) assert.equal(moduleSource.includes(forbidden),false,`qualification evidence carrier must stay zero-egress: ${forbidden}`);


  fs.appendFileSync(path.join(root,...evidenceFile.split("/")),"tamper\n");
  assert.equal(loadBuild1QualificationFixtureReviewEvidence({root,context,record,candidate,sourceSha256:sourceSha,reviewArtifactSha256:artifactSha}),null,
    "an uncommitted evidence-pack edit cannot become review authority");
  run(["checkout","--",evidenceFile]);

  const missingPrompt={...pack,entries:[{...pack.entries[0],authoredBy:{provider:"gemini",model:"genuine-vision-reviewer"}}]};
  write(evidenceFile,missingPrompt);run(["add",evidenceFile]);run(["commit","-m","missing prompt provenance must remain inadmissible"]);
  assert.equal(loadBuild1QualificationFixtureReviewEvidence({root,context,record,candidate,sourceSha256:sourceSha,reviewArtifactSha256:artifactSha}),null,
    "unbound reviewer prompt identity cannot become carried semantic authority");

  const synthetic={...pack,entries:[{...pack.entries[0],authoredBy:{provider:"fixture-local",model:"deterministic-synthetic-fixture-media-review-v1",promptSha256:hash("synthetic-prompt")}}]};
  write(evidenceFile,synthetic);run(["add",evidenceFile]);run(["commit","-m","synthetic evidence must remain inadmissible"]);
  assert.equal(loadBuild1QualificationFixtureReviewEvidence({root,context,record,candidate,sourceSha256:sourceSha,reviewArtifactSha256:artifactSha}),null,
    "fixture-local/deterministic authorship cannot self-bootstrap semantic authority");

  console.log("test_build1_qualification_review_evidence: PASS (only exact current-HEAD, independently authored semantic evidence may replay offline)");
}finally{fs.rmSync(root,{recursive:true,force:true});}
