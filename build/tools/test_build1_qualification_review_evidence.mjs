#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {
  buildBuild1QualificationFixtureReviewWorklist,
  importBuild1QualificationFixtureReviewResponsesFromBindings,
  loadBuild1QualificationFixtureReviewEvidence,
  qualificationFixtureReviewContractSha256,
  qualificationFixtureReviewWorklistEntryBinding,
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
const fixtureEpisode=`EP${String(900+47).padStart(3,"0")}`;
const scenario="build/fixtures/build1_qualification/evidence-case.scenario.json";
const evidenceFile=scenario.replace(/\.scenario\.json$/,".semantic_reviews.json");
const context={
  campaignId:"build1-multi-context-s0-s30-v1",
  episodeId:"B1Q-EVIDENCE-001",
  canonicalEpisode:fixtureEpisode,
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
  run(["init"]);run(["config","core.autocrlf","true"]);run(["config","user.email","fixture@example.invalid"]);run(["config","user.name","fixture"]);
  write(".gitattributes","*.mjs text eol=lf\nbuild/fixtures/build1_qualification/*.semantic_reviews.json text eol=lf\n");
  run(["add","."]);run(["commit","-m","fixture contract"]);
  const reviewContractSha256=qualificationFixtureReviewContractSha256(root);
  assert.match(reviewContractSha256,/^[a-f0-9]{64}$/);
  const exactBinding=qualificationFixtureReviewWorklistEntryBinding({record,candidate,sourceSha256:sourceSha,reviewArtifactSha256:artifactSha,reviewContractSha256});
  const pack={
    schemaVersion:1,kind:"build1-qualification-semantic-review-evidence-v1",
    campaignId:context.campaignId,campaignEpisodeId:context.episodeId,context:context.context,profile:context.profile,
    scenario,scenarioSha256:context.scenarioSha256,channelIntelligenceSha256:context.channelIntelligenceSha256,
    reviewContractSha256,
    entries:[{
      assetId:candidate.providerId,candidateId:candidate.id,mediaType:candidate.mediaType,
      sourceSha256:sourceSha,reviewArtifactSha256:artifactSha,recordSha256:exactBinding.recordSha256,
      candidateSha256:exactBinding.candidateSha256,responseSchemaSha256:exactBinding.responseSchemaSha256,worklistEntrySha256:exactBinding.worklistEntrySha256,
      attestedSourceSha256:sourceSha,attestedReviewArtifactSha256:artifactSha,
      candidateProducerRunId:"producer-run-1",reviewerRunId:"reviewer-run-2",
      authoredBy:{provider:"gemini",model:"genuine-vision-reviewer",promptSha256:hash("review-prompt")},
      selection,
    }],
  };
  write(evidenceFile,pack);run(["add",evidenceFile]);run(["commit","-m","freeze genuine review evidence"]);
  // Re-materialize from Git under core.autocrlf=true. The semantic-review attribute must keep the
  // byte-bound JSON at LF so a clean Windows detached checkout remains admissible as exact HEAD.
  fs.rmSync(path.join(root,...evidenceFile.split("/")));
  run(["checkout","--",evidenceFile]);
  const rematerializedEvidence=fs.readFileSync(path.join(root,...evidenceFile.split("/")));
  const committedEvidence=spawnSync("git",["show",`HEAD:${evidenceFile}`],{cwd:root,encoding:null,windowsHide:true,shell:false}).stdout;
  assert.deepEqual(rematerializedEvidence,committedEvidence,"fresh Windows checkout must preserve exact committed semantic-review bytes");
  assert.equal(rematerializedEvidence.toString("utf8").includes("\r\n"),false,"semantic-review fixture must remain LF under core.autocrlf=true");
  const afterCommitContract=qualificationFixtureReviewContractSha256(root);
  assert.equal(afterCommitContract,reviewContractSha256,"committing only the evidence pack must not change the review contract fingerprint");
  let loaded=loadBuild1QualificationFixtureReviewEvidence({root,context,record,candidate,sourceSha256:sourceSha,reviewArtifactSha256:artifactSha});
  assert(loaded,"exact current-HEAD evidence pack should replay");
  assert.deepEqual(loaded.selection,selection);
  assert.equal(loaded.authoredBy.model,"genuine-vision-reviewer");

  const fixtureDir=`assets/fixtures/${fixtureEpisode}`;
  const sourceFile=write(`${fixtureDir}/asset-one.jpg`,"source-media");
  const artifactFile=write("assets/history/_review/asset-one-preview.jpg","review-artifact");
  write(`${fixtureDir}/history_manifest.json`,{episode:fixtureEpisode,synthetic:"synthetic-fixture",syntheticEpisode:fixtureEpisode,assets:[{id:"asset-one",file:`${fixtureDir}/asset-one.jpg`,mediaType:"image",sha256:sourceSha,width:1600,height:900}]});
  write(`build/fixtures/${fixtureEpisode}_manifest.json`,{episode:fixtureEpisode,specId:"evidence-case",specSha256:context.scenarioSha256,mediaDir:fixtureDir});
  const workCandidate={...candidate,downloadUrl:sourceFile,previewUrl:sourceFile,localPreview:"assets/history/_review/asset-one-preview.jpg",reviewEvidence:{batchHash:"b".repeat(64),sourceSha256:sourceSha,mediaSha256:sourceSha,artifactSha256:artifactSha}};
  const sheet={episode:fixtureEpisode,batchHash:"b".repeat(64),producerRunId:"producer-run-1",items:{allocation_one:{...record,outcome:"selected",candidates:[workCandidate]}}};
  const shortlist={episode:fixtureEpisode,batchHash:sheet.batchHash,items:{allocation_one:[workCandidate.id]}};
  const worklist=buildBuild1QualificationFixtureReviewWorklist({root,context,sheet,shortlist,candidateFileSha256:hash("candidate-file"),shortlistFileSha256:hash("shortlist-file")});
  assert.equal(worklist.unsigned,true);
  assert.equal(worklist.containsReviewerVerdicts,false);
  assert.equal(worklist.networkRequired,false);
  assert.equal(worklist.providerCalls,0);
  assert.equal(worklist.units.length,1);
  assert.equal(worklist.units[0].recordSha256,exactBinding.recordSha256);
  assert.equal(worklist.units[0].candidateSha256,exactBinding.candidateSha256);
  assert.equal(worklist.units[0].source.sha256,sourceSha);
  assert.equal(worklist.units[0].reviewArtifact.sha256,artifactSha);
  assert.deepEqual(worklist.units[0].responseSchema,exactBinding.responseSchema);
  assert.equal(worklist.units[0].worklistEntrySha256,exactBinding.worklistEntrySha256);
  for(const forbidden of ["selection","scorecard","verifiedContent","mustShowEvidence","mustAvoidEvidence","actionVisibleFrom","actionVisibleUntil"]) assert.equal(Object.prototype.hasOwnProperty.call(worklist.units[0],forbidden),false,`unsigned export must not fabricate ${forbidden}`);
  assert.equal(JSON.stringify(worklist).includes("genuine-vision-reviewer"),false,"worklist must not invent reviewer identity");
  assert.deepEqual(buildBuild1QualificationFixtureReviewWorklist({root,context,sheet,shortlist,candidateFileSha256:hash("candidate-file"),shortlistFileSha256:hash("shortlist-file")}),worklist,
    "unchanged current inputs must export byte-equivalent deterministic worklist content");

  const recordTwo={...record,intendedUse:"A second independent allocation using the same exact fixture bytes.",timelineStartSec:5,timelineEndSec:9};
  const sheetForImport={...sheet,items:{...sheet.items,allocation_two:{...recordTwo,outcome:"selected",candidates:[workCandidate]}}};
  const shortlistForImport={...shortlist,items:{...shortlist.items,allocation_two:[workCandidate.id]}};
  const worklistForImport=buildBuild1QualificationFixtureReviewWorklist({root,context,sheet:sheetForImport,shortlist:shortlistForImport,candidateFileSha256:hash("candidate-file"),shortlistFileSha256:hash("shortlist-file")});
  assert.equal(worklistForImport.units.length,2,"episode-neutral importer fixture should expose two exact work units");
  const firstUnit=worklistForImport.units.find(unit=>unit.allocationId==="allocation_one");
  const reviewerResponse={
    worklistEntrySha256:firstUnit.worklistEntrySha256,
    authoredBy:{provider:"gemini",model:"independent-vision-reviewer",promptSha256:hash("exact-reviewer-prompt")},
    reviewerRunId:"reviewer-run-2",
    response:selection,
  };
  const importArgs={root,context,sheet:sheetForImport,shortlist:shortlistForImport,candidateFileSha256:hash("candidate-file"),shortlistFileSha256:hash("shortlist-file"),worklist:worklistForImport};
  const imported=importBuild1QualificationFixtureReviewResponsesFromBindings({...importArgs,reviewerResponses:{responses:{[firstUnit.worklistEntrySha256]:reviewerResponse}}});
  assert.equal(imported.relativePath,evidenceFile,"importer writes only the scenario semantic-review pack path");
  assert.equal(imported.document.entries.length,1,"omitted worklist units must stay absent rather than receiving inferred/default verdicts");
  assert.deepEqual(imported.document.entries[0].selection,selection,"importer must carry the reviewer response exactly rather than rescoring it");
  assert.deepEqual(imported.document.entries[0].authoredBy,reviewerResponse.authoredBy,"explicit independent reviewer provenance must be preserved exactly");
  assert.equal(imported.document.entries[0].reviewerRunId,"reviewer-run-2");
  assert.equal(imported.document.entries[0].candidateProducerRunId,"producer-run-1");
  write(evidenceFile,imported.document);run(["add",evidenceFile]);run(["commit","-m","import exact independent qualification evidence"]);
  const replayedImported=loadBuild1QualificationFixtureReviewEvidence({root,context,record,candidate:workCandidate,sourceSha256:sourceSha,reviewArtifactSha256:artifactSha});
  assert(replayedImported,"the paired carrier must accept the exact importer output after it is committed");
  assert.deepEqual(replayedImported.selection,selection);
  assert.equal(replayedImported.authoredBy.promptSha256,reviewerResponse.authoredBy.promptSha256);
  const negativeSelection={...selection,mustAvoidEvidence:[{...selection.mustAvoidEvidence[0],verifiedAbsent:false,evidence:"The competing fixture subject is visibly present, so this candidate fails the exclusion."}]};
  const negativeImported=importBuild1QualificationFixtureReviewResponsesFromBindings({...importArgs,reviewerResponses:{responses:{[firstUnit.worklistEntrySha256]:{...reviewerResponse,response:negativeSelection}}}});
  assert.equal(negativeImported.document.entries[0].selection.mustAvoidEvidence[0].verifiedAbsent,false,
    "importer must preserve an explicit failing exclusion verdict rather than coercing it to pass or dropping it");
  assert.throws(()=>importBuild1QualificationFixtureReviewResponsesFromBindings({...importArgs,reviewerResponses:{responses:{["f".repeat(64)]:reviewerResponse}}}),/not a current worklistEntrySha256/,
    "responses must be keyed only by an exact current worklist entry hash");
  assert.throws(()=>importBuild1QualificationFixtureReviewResponsesFromBindings({...importArgs,reviewerResponses:{responses:{[firstUnit.worklistEntrySha256]:{...reviewerResponse,response:{...selection,scorecard:undefined}}}}}),/violates the exact response schema\/evidence contract/,
    "importer must reject malformed reviewer output instead of inferring a missing scorecard");
  assert.throws(()=>importBuild1QualificationFixtureReviewResponsesFromBindings({...importArgs,reviewerResponses:{responses:{[firstUnit.worklistEntrySha256]:{...reviewerResponse,authoredBy:{provider:"fixture-local",model:"reviewer",promptSha256:hash("p")}}}}}),/cannot be fixture-local, synthetic, or self-authored/);
  assert.throws(()=>importBuild1QualificationFixtureReviewResponsesFromBindings({...importArgs,reviewerResponses:{responses:{[firstUnit.worklistEntrySha256]:{...reviewerResponse,authoredBy:{provider:"gemini",model:"deterministic-synthetic-fixture-media-review-v1",promptSha256:hash("p")}}}}}),/cannot be fixture-local, synthetic, or self-authored/);
  assert.throws(()=>importBuild1QualificationFixtureReviewResponsesFromBindings({...importArgs,reviewerResponses:{responses:{[firstUnit.worklistEntrySha256]:{...reviewerResponse,authoredBy:{provider:"GEMINI",model:"DETERMINISTIC-SYNTHETIC-FIXTURE-MEDIA-REVIEW-V1",promptSha256:hash("p")}}}}}),/cannot be fixture-local, synthetic, or self-authored/,
    "self-authored fixture model identity must be refused case-insensitively");
  assert.throws(()=>importBuild1QualificationFixtureReviewResponsesFromBindings({...importArgs,reviewerResponses:{responses:{[firstUnit.worklistEntrySha256]:{...reviewerResponse,authoredBy:{provider:"gemini",model:"reviewer"}}}}}),/provider\/model\/promptSha256/);
  assert.throws(()=>importBuild1QualificationFixtureReviewResponsesFromBindings({...importArgs,reviewerResponses:{responses:{[firstUnit.worklistEntrySha256]:{...reviewerResponse,reviewerRunId:"producer-run-1"}}}}),/independent of candidate production/);
  assert.throws(()=>importBuild1QualificationFixtureReviewResponsesFromBindings({...importArgs,reviewerResponses:{responses:{[firstUnit.worklistEntrySha256]:{...reviewerResponse,reviewerRunId:""}}}}),/reviewerRunId must be explicit/,
    "reviewerRunId is mandatory evidence, not inferred from the import process");
  assert.throws(()=>importBuild1QualificationFixtureReviewResponsesFromBindings({...importArgs,sheet:{...sheetForImport,producerRunId:""},worklist:{...worklistForImport,candidateBatch:{...worklistForImport.candidateBatch,producerRunId:null}},reviewerResponses:{responses:{[firstUnit.worklistEntrySha256]:reviewerResponse}}}),/explicit candidate producer run identity/,
    "independent reviewer authority requires an explicit producer run to be independent from");
  assert.throws(()=>importBuild1QualificationFixtureReviewResponsesFromBindings({...importArgs,worklist:{...worklistForImport,instructions:`${worklistForImport.instructions} stale`},reviewerResponses:{responses:{[firstUnit.worklistEntrySha256]:reviewerResponse}}}),/worklist is stale/,
    "an explicitly stale unsigned worklist must fail closed before any response is admitted");
  const changedRecordSheet={...sheetForImport,items:{...sheetForImport.items,allocation_one:{...sheetForImport.items.allocation_one,mustShow:["changed exact requirement"]}}};
  assert.throws(()=>importBuild1QualificationFixtureReviewResponsesFromBindings({...importArgs,sheet:changedRecordSheet,reviewerResponses:{responses:{[firstUnit.worklistEntrySha256]:reviewerResponse}}}),/worklist is stale/,
    "changed current record contract must invalidate import");
  const changedMustAvoidSheet={...sheetForImport,items:{...sheetForImport.items,allocation_one:{...sheetForImport.items.allocation_one,mustAvoid:["changed exact exclusion"]}}};
  assert.throws(()=>importBuild1QualificationFixtureReviewResponsesFromBindings({...importArgs,sheet:changedMustAvoidSheet,reviewerResponses:{responses:{[firstUnit.worklistEntrySha256]:reviewerResponse}}}),/worklist is stale/,
    "changed mustAvoid contract must invalidate import rather than carrying a prior absence claim");
  const changedCandidateSheet={...sheetForImport,items:{...sheetForImport.items,allocation_one:{...sheetForImport.items.allocation_one,candidates:[{...workCandidate,title:"changed reviewer-visible candidate title"}]}}};
  assert.throws(()=>importBuild1QualificationFixtureReviewResponsesFromBindings({...importArgs,sheet:changedCandidateSheet,reviewerResponses:{responses:{[firstUnit.worklistEntrySha256]:reviewerResponse}}}),/worklist is stale/,
    "changed current candidate identity must invalidate import");
  fs.appendFileSync(sourceFile,"source drift");
  assert.throws(()=>importBuild1QualificationFixtureReviewResponsesFromBindings({...importArgs,reviewerResponses:{responses:{[firstUnit.worklistEntrySha256]:reviewerResponse}}}),/source bytes changed/,
    "changed source bytes must invalidate import before reviewer evidence is admitted");
  fs.writeFileSync(sourceFile,"source-media");
  fs.appendFileSync(artifactFile,"artifact drift");
  assert.throws(()=>importBuild1QualificationFixtureReviewResponsesFromBindings({...importArgs,reviewerResponses:{responses:{[firstUnit.worklistEntrySha256]:reviewerResponse}}}),/artifact bytes changed/,
    "changed S14 artifact bytes must invalidate import before reviewer evidence is admitted");
  fs.writeFileSync(artifactFile,"review-artifact");
  const importerContractCommit=run(["rev-parse","HEAD"]);
  fs.appendFileSync(path.join(root,"build/tools/lib/review.mjs"),"import contract drift\n");
  run(["add","build/tools/lib/review.mjs"]);run(["commit","-m","import contract drift"]);
  assert.throws(()=>importBuild1QualificationFixtureReviewResponsesFromBindings({...importArgs,reviewerResponses:{responses:{[firstUnit.worklistEntrySha256]:reviewerResponse}}}),/worklist is stale/,
    "changed current committed review contract must invalidate import");
  run(["reset","--hard",importerContractCommit]);
  fs.appendFileSync(sourceFile,"source drift");
  assert.throws(()=>buildBuild1QualificationFixtureReviewWorklist({root,context,sheet,shortlist,candidateFileSha256:hash("candidate-file"),shortlistFileSha256:hash("shortlist-file")}),/source bytes changed/,
    "worklist export must re-hash current source bytes rather than trusting candidate metadata");
  fs.writeFileSync(sourceFile,"source-media");
  fs.appendFileSync(artifactFile,"artifact drift");
  assert.throws(()=>buildBuild1QualificationFixtureReviewWorklist({root,context,sheet,shortlist,candidateFileSha256:hash("candidate-file"),shortlistFileSha256:hash("shortlist-file")}),/artifact bytes changed/,
    "worklist export must re-hash the current S14 artifact before materializing a review unit");
  fs.writeFileSync(artifactFile,"review-artifact");

  assert.equal(loadBuild1QualificationFixtureReviewEvidence({root,context,record:{...record,mustShow:["changed requirement"]},candidate,sourceSha256:sourceSha,reviewArtifactSha256:artifactSha}),null,
    "semantic contract drift must invalidate the carried verdict");
  assert.equal(loadBuild1QualificationFixtureReviewEvidence({root,context,record,candidate:{...candidate,title:"changed reviewer-visible title"},sourceSha256:sourceSha,reviewArtifactSha256:artifactSha}),null,
    "reviewer-visible candidate drift must invalidate the carried verdict");
  assert.equal(loadBuild1QualificationFixtureReviewEvidence({root,context,record,candidate,sourceSha256:"2".repeat(64),reviewArtifactSha256:artifactSha}),null,
    "source-byte drift must invalidate the carried verdict");
  assert.equal(loadBuild1QualificationFixtureReviewEvidence({root,context:{...context,channelIntelligenceSha256:"0".repeat(64)},record,candidate,sourceSha256:sourceSha,reviewArtifactSha256:artifactSha}),null,
    "profile binding drift must invalidate the carried verdict");
  assert.equal(loadBuild1QualificationFixtureReviewEvidence({root,context,record,candidate,sourceSha256:sourceSha,reviewArtifactSha256:"1".repeat(64)}),null,
    "S14 review artifact drift must invalidate the carried verdict");
  const attributesSource=fs.readFileSync(path.join(process.cwd(),".gitattributes"),"utf8");
  assert.match(attributesSource,/build\/fixtures\/build1_qualification\/\*\.semantic_reviews\.json text eol=lf/,
    "current semantic-review packs must be materialized byte-identically on Windows detached worktrees");
  const currentPackRelative="build/fixtures/build1_qualification/news-source-trace.semantic_reviews.json";
  const currentPackFile=path.join(process.cwd(),...currentPackRelative.split("/"));
  if(fs.existsSync(currentPackFile)){
    const committedCurrentPack=spawnSync("git",["show",`HEAD:${currentPackRelative}`],{cwd:process.cwd(),encoding:null,windowsHide:true,shell:false,maxBuffer:16*1024*1024});
    assert.equal(committedCurrentPack.status,0,"the committed qualification semantic pack must exist in current HEAD");
    assert.deepEqual(fs.readFileSync(currentPackFile),committedCurrentPack.stdout,
      "the actual committed qualification semantic pack must be byte-identical in the current checkout");

    const currentPack=JSON.parse(fs.readFileSync(currentPackFile,"utf8"));
    assert.equal(currentPack.reviewContractSha256,"b38fdcb9d40d076211dd828fc9e02ef49cfc57144194b09df177d16c8a845523",
      "current exact semantic evidence must remain bound to frozen b38");
    assert.equal(hash(fs.readFileSync(currentPackFile)),"55f98442e6ce006974ae1bc1899cbc3b2af202a90188768cd93a6cb11d60da5f",
      "the committed exact-current 51-response importer output must remain byte-identical");
    const currentScenarioFile=path.join(process.cwd(),"build/fixtures/build1_qualification/news-source-trace.scenario.json");
    const currentChannelFile=path.join(process.cwd(),"build/fixtures/build1_qualification/news-source-trace.channel_profile.json");
    assert.equal(currentPack.scenarioSha256,hash(fs.readFileSync(currentScenarioFile)),
      "semantic evidence must bind the exact current scenario bytes");
    assert.equal(currentPack.scenarioSha256,"015de220a07e82a1b098266f4e890b4c227d17075f1fa064404dabec804bc8d1",
      "the accepted canned-fish correction scenario identity must remain exact-current");
    assert.equal(currentPack.channelIntelligenceSha256,hash(fs.readFileSync(currentChannelFile)),
      "semantic evidence must bind the exact current channel-intelligence bytes");
    assert.equal(currentPack.entries.length,51,
      "current qualification semantic evidence must contain exactly the fresh 51 current worklist responses, never the stale 78-row union");
    const currentEntryIds=currentPack.entries.map(entry=>entry.worklistEntrySha256);
    assert.equal(new Set(currentEntryIds).size,51,"semantic evidence must contain 51 unique worklistEntrySha256 values");
    assert.ok(currentEntryIds.every(id=>/^[a-f0-9]{64}$/i.test(String(id||""))),"every current evidence row must carry an exact worklist hash");
    assert.equal(hash([...currentEntryIds].sort().join("\n")),"8fdfb5fe2f24fabfe6aa32a9f6bbaa80f2ff8501ad1e8405d49262ecf1d1c5d2",
      "the exact fresh 51-unit worklist identity set must remain frozen");
    const staleSupplementalIds=new Set([
      "b71960bc5595087ec6dabc6718405014cbf186d6d11be71f07b474214c25cf9e",
      "7647e7b215d7fb7d132668792379388747181a1a455fdc7785efbb5d24f55982",
      "5fbc8072456d1c0b0389b309f9926148f657218c0f9f1ce8e4d1fc2bcc406401",
      "5f2bd266c5372843a2659dfd8f03bf823ce369b9ff209b9e819c154fee0ce3f3",
      "65cd698bdc54a101a6d528b592bd55a78c267212bf3a556df2d8264398fa2116",
      "2521ee2a3f4b0048479748cf5db8f61946a7fabe9d8ef31ed09fe4f55574a839",
      "56a46dda7eb0e401ffebb5c8ef856b2e3029839166f72fb27922f6201f9bffd0",
      "31080a0a7223b362617f17f05ec48aba96aa0aced15bfb699df2da8135f95c89",
      "16321e83ce7d586d77ff8ddb43464e9af514ff3b4337f93fbf424de6ffc54a5d",
      "95d7816aa0c8dfdaed73213d363491885c83c847b3816ea3e0b50d414f956cfc",
      "0665bd3de4c0994bd49feee46e4649d30fc991e16affa03f50be0a7ee13ad2f2",
      "7bb5ade89fa39f0b22b41656c224591e20ed301dd54f6bc323b075e4920d21b1",
      "b255dc639ab24c4743d0f554da9b91f14cdad1e50274348631c1adaf45ba73ad",
      "dafcd3406c19ad22c648b25905ae39dbd5c31406a48cf5a76908293571323374",
      "d66e0c5f022ce365b00227e461d90cd7df8d5428cd11ac7a1685eca0d8d1edb9",
      "d67283f92e7e8c5546da410bedd9cd2971a806f9c0c27ad1fa77d8c2b132cd18",
      "8d9b61661c2a3d23fd9fc91f50eaf17bb8f6269710554a918b3b0f7d3027b4a6",
      "6cd5c87b6743903d8ff3c880cc8881dceff5e0dcaf39da1ad177ca95ecdfde9f",
      "e2894c6a5518f9e61be83f0513ea97d988a7981426283d7957ce2324d0d60ecd",
      "e9de3a2dda2a655463a985f8249ad4bb03fb82bc606043368495a5b66e58c8b3",
      "2fbd701c80d1126801aab1972679d84bdf8f4480ae2c7f869c81e577a5fa40ce",
      "b1332c77508f54ea3abe594986a6ba29ce4debcf6efc4dd22924e6dd2fe9adad",
      "96357fa44fd3b8b1fa12e6f8f46bf78a61d80031c9d69e695cc4a7cfaf9a19e4",
      "ae7358e3273e5691c9791da7aa1a762235fc93b15f258da6872049605e0ba258",
      "fd9aaa216514e1566221c845583b05877bb1cdb57d321e41bdd86783b2310c72",
      "26cd409bb21fc4cc29c3359306a86a1ba783bd34b8729121e1a3b5599122ea44",
      "f3ef074a015524458e81cf5276ad607969258c6e2ff028a9558a7a33b035c6ba",
    ]);
    assert.equal(currentEntryIds.filter(id=>staleSupplementalIds.has(id)).length,0,
      "no stale supplemental worklist identity may be substituted into the fresh 51-row pack");
    const reviewerRuns=new Set();
    const producerRuns=new Set();
    for(const entry of currentPack.entries){
      assert.equal(entry.attestedSourceSha256,entry.sourceSha256,"current source attestation must equal its exact source binding");
      assert.equal(entry.attestedReviewArtifactSha256,entry.reviewArtifactSha256,"current artifact attestation must equal its exact review binding");
      assert.match(String(entry.candidateProducerRunId||""),/\S/,"current producer provenance is required");
      assert.match(String(entry.reviewerRunId||""),/\S/,"current independent reviewer provenance is required");
      assert.notEqual(entry.reviewerRunId,entry.candidateProducerRunId,"reviewer must remain independent of candidate producer");
      assert.match(String(entry.authoredBy?.promptSha256||""),/^[a-f0-9]{64}$/i,"current reviewer prompt binding is required");
      assert.match(String(entry.authoredBy?.provider||""),/\S/,"current reviewer provider is required");
      assert.match(String(entry.authoredBy?.model||""),/\S/,"current reviewer model is required");
      assert.notEqual(String(entry.authoredBy.provider).toLowerCase(),"fixture-local","current evidence cannot be fixture-local self-authored");
      assert.notEqual(entry.authoredBy.syntheticQualification,true,"independent authorship cannot claim synthetic qualification authority");
      assert.notEqual(entry.authoredBy.qualificationEvidenceReplay,true,"independent authorship cannot be evidence replay");
      reviewerRuns.add(entry.reviewerRunId); producerRuns.add(entry.candidateProducerRunId);
    }
    assert.equal(reviewerRuns.size,1,"the imported current packet must retain one explicit independent reviewer run");
    assert.equal(producerRuns.size,1,"the current worklist must retain one exact candidate producer run");
  }
  {
    const supervisorSource=fs.readFileSync(path.join(process.cwd(),"build/tools/lib/autopilot_supervisor.mjs"),"utf8");
    const snapshotStart=supervisorSource.indexOf("const snapshotHashCache=");
    const snapshotEnd=supervisorSource.indexOf("export function changedFiles",snapshotStart);
    assert(snapshotStart>=0&&snapshotEnd>snapshotStart,"snapshot implementation boundary must remain extractable for regression testing");
    const snapshotImplementation=supervisorSource.slice(snapshotStart,snapshotEnd).replace("export function snapshotFiles","function snapshotFiles");
    const snapshotFilesUnderTest=new Function("fs","path","sha","norm",`${snapshotImplementation}\nreturn snapshotFiles;`)(
      fs,path,file=>hash(fs.readFileSync(file)),value=>String(value||"").replaceAll("\\","/")
    );
    const missingRoot=path.join(os.tmpdir(),`qualification-snapshot-missing-${crypto.randomUUID()}`);
    assert.throws(()=>snapshotFilesUnderTest(missingRoot),error=>error?.code==="ENOENT","missing snapshot root remains fail-closed");
    const raceRoot=fs.mkdtempSync(path.join(os.tmpdir(),"qualification-snapshot-race-"));
    const retryFile=path.join(raceRoot,"retry.lock"),goneFile=path.join(raceRoot,"gone.lock"),hardFile=path.join(raceRoot,"hard.lock");
    fs.writeFileSync(retryFile,"retry");fs.writeFileSync(goneFile,"gone");fs.writeFileSync(hardFile,"hard");
    const realStat=fs.statSync;let retryAttempts=0,goneAttempts=0;
    try{
      fs.statSync=(file,...args)=>{
        if(path.resolve(file)===path.resolve(retryFile)&&retryAttempts++===0){const error=new Error("synthetic transient ENOENT");error.code="ENOENT";throw error;}
        if(path.resolve(file)===path.resolve(goneFile)){goneAttempts++;const error=new Error("synthetic persistent child ENOENT");error.code="ENOENT";throw error;}
        return realStat.call(fs,file,...args);
      };
      const snap=snapshotFilesUnderTest(raceRoot);
      assert(retryAttempts>=2,"observed transient child ENOENT must be retried during stable snapshot hashing");
      assert.equal(snap.has("retry.lock"),true,"a transient child that stabilizes after ENOENT remains observable");
      assert.equal(goneAttempts,3,"a child that remains missing is retried only within the bounded snapshot window");
      assert.equal(snap.has("gone.lock"),false,"an observed child that disappears throughout the retry window is omitted deterministically");
      fs.statSync=(file,...args)=>{if(path.resolve(file)===path.resolve(hardFile)){const error=new Error("synthetic EIO");error.code="EIO";throw error;}return realStat.call(fs,file,...args);};
      assert.throws(()=>snapshotFilesUnderTest(raceRoot),error=>error?.code==="EIO","non-ENOENT snapshot failures remain fail-closed");
    }finally{fs.statSync=realStat;fs.rmSync(raceRoot,{recursive:true,force:true});}
  }

  const moduleSource=fs.readFileSync(path.join(process.cwd(),"build/tools/lib/build1_qualification_fixture_media_review.mjs"),"utf8");
  const exporterSource=fs.readFileSync(path.join(process.cwd(),"build/tools/export_build1_qualification_review_worklist.mjs"),"utf8");
  const importerSource=fs.readFileSync(path.join(process.cwd(),"build/tools/import_build1_qualification_review_responses.mjs"),"utf8");
  assert.equal(/EP9\d{2}/.test(importerSource),false,"paired importer must not contain an episode-specific fixture bypass");
  assert.equal((importerSource.match(/atomicWriteJson\(/g)||[]).length,1,"paired importer CLI must have exactly one artifact write site");
  for(const forbiddenWrite of ["writeFileSync(","appendFileSync(","renameSync(","copyFileSync("]) assert.equal(importerSource.includes(forbiddenWrite),false,`paired importer must not write anything besides the scenario evidence pack: ${forbiddenWrite}`);
  for(const source of [moduleSource,exporterSource,importerSource]) for(const forbidden of ["runLlmTask(","requestJson(","download(","fetch(","searchProvider("]) assert.equal(source.includes(forbidden),false,`qualification evidence/export/import path must stay zero-egress: ${forbidden}`);
  const evidenceCommit=run(["rev-parse","HEAD"]);
  fs.appendFileSync(path.join(root,"build/tools/lib/review.mjs"),"contract drift\n");
  run(["add","build/tools/lib/review.mjs"]);run(["commit","-m","contract drift"]);
  assert.equal(loadBuild1QualificationFixtureReviewEvidence({root,context,record,candidate,sourceSha256:sourceSha,reviewArtifactSha256:artifactSha}),null,
    "current committed review-contract drift must invalidate import");
  run(["reset","--hard",evidenceCommit]);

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
