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
import {build1QualificationFixtureSemanticFrameReviewDraft,validateBuild1QualificationFixtureSemanticFrameReplay} from "./lib/build1_qualification_fixture_reasoning.mjs";
import {SEMANTIC_FRAME_EXTRACTION_CONTRACT,semanticFrameExtractionIdentity} from "./lib/semantic_frame_cache.mjs";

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
    const currentReviewContractSha256=qualificationFixtureReviewContractSha256(process.cwd());
    assert.match(currentReviewContractSha256,/^[a-f0-9]{64}$/,
      "current review contract fingerprint must be derivable from exact current HEAD bytes");
    assert.equal(currentPack.reviewContractSha256,currentReviewContractSha256,
      "current exact semantic evidence must remain bound to the re-imported current contract");
    assert.equal(hash(fs.readFileSync(currentPackFile)),"10c6d4c8fd2f1c645465a0e01f43da98cde02545f2d5c49f656a84cf12dbbd7d",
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
    assert.equal(hash([...currentEntryIds].sort().join("\n")),"ea8117bfa615beae586e461f0417455927278e03f8f4d0e07e7ac73559b8c305",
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

  // S27 qualification replay: a real-shape storyboard/census/history lineage may replay only
  // independently committed exact S15 evidence. No source-evidence synthesis or transport fallback.
  {
    const s27Episode=`EP${String(900+48).padStart(3,"0")}`, s27EpisodeId="B1Q-S27-001", s27Scenario="build/fixtures/build1_qualification/s27-replay.scenario.json",
      s27ProfileSource="build/fixtures/build1_qualification/s27-replay.channel_profile.json", s27Profile="source-heavy-news-documentary",
      s27Context="build1-documentary-s27", s27Job="s27-fixture-job";
    const otherProfiles=["evergreen-history-science","data-finance-technology","mixed-lifestyle-product-how-to","adversarial-provider-degradation"];
    const campaignEpisodes=[{id:s27EpisodeId,canonicalEpisode:s27Episode,context:s27Context,profile:s27Profile,scenario:s27Scenario,channelIntelligence:s27ProfileSource},
      ...otherProfiles.map((profile,index)=>({id:`B1Q-S27-00${index+2}`,canonicalEpisode:`EP95${index}`,context:index%2?"build1-finance-tech":"build1-documentary-news",profile,scenario:`build/fixtures/build1_qualification/s27-dummy-${index}.scenario.json`,channelIntelligence:`build/fixtures/build1_qualification/s27-dummy-${index}.channel_profile.json`}))];
    write("BUILD1_QUALIFICATION_CAMPAIGN.json",{schemaVersion:1,campaignId:"build1-multi-context-s0-s30-v1",requiredContexts:2,episodes:campaignEpisodes,executionOrder:campaignEpisodes.map(row=>row.id)});
    const scenarioDoc={schemaVersion:1,kind:"build1-qualification-scenario",campaignId:"build1-multi-context-s0-s30-v1",campaignEpisodeId:s27EpisodeId,context:s27Context,profile:s27Profile,id:"s27-replay",narration:[{id:"beat-one",text:"synthetic s27 exact evidence replay"}]};
    const profileDoc={schemaVersion:1,channelName:"S27 Fixture",audience:{language:"English"},qualification:{synthetic:true,campaignId:"build1-multi-context-s0-s30-v1",campaignEpisodeId:s27EpisodeId,context:s27Context,profile:s27Profile}};
    write(s27Scenario,scenarioDoc); write(s27ProfileSource,profileDoc); write("build/intelligence/channel_profile.json",profileDoc);
    const scriptText="synthetic s27 exact evidence replay\n"; write(`production/jobs/${s27Job}/script.md`,scriptText); write(`production/jobs/${s27Job}/narration.mp3`,"fixture-audio");
    write("production/CHANNEL_PROFILE.md","# S27 Fixture\n"); write("build/production_mode.json",{mode:"codex-only",episode:s27Episode});
    const fixtureDir=`assets/fixtures/${s27Episode}`, sourceRel=`${fixtureDir}/asset-s27.jpg`, reviewRel="assets/history/_review/asset-s27-preview.jpg", appliedRel="assets/history/allocation-s27.jpg";
    write(sourceRel,"s27-source-bytes"); write(reviewRel,"s27-review-bytes"); write(appliedRel,"s27-source-bytes");
    const s27SourceSha=hash(fs.readFileSync(path.join(root,...sourceRel.split("/")))), s27ArtifactSha=hash(fs.readFileSync(path.join(root,...reviewRel.split("/")))), s27AppliedSha=hash(fs.readFileSync(path.join(root,...appliedRel.split("/"))));
    write(`${fixtureDir}/history_manifest.json`,{episode:s27Episode,synthetic:"synthetic-fixture",syntheticEpisode:s27Episode,assets:[{id:"asset-s27",file:sourceRel,mediaType:"image",sha256:s27SourceSha,width:1600,height:900}]});
    const scenarioSha=hash(fs.readFileSync(path.join(root,...s27Scenario.split("/")))), profileSha=hash(fs.readFileSync(path.join(root,...s27ProfileSource.split("/"))));
    write(`build/fixtures/${s27Episode}_manifest.json`,{episode:s27Episode,specId:"s27-replay",specSha256:scenarioSha,mediaDir:fixtureDir});
    const seedBinding=relative=>({path:relative,sha256:hash(fs.readFileSync(path.join(root,...relative.split("/"))))});
    const seed={campaignId:"build1-multi-context-s0-s30-v1",campaignEpisodeId:s27EpisodeId,canonicalEpisode:s27Episode,jobId:s27Job,
      scenarioSha256:scenarioSha,channelIntelligenceSha256:profileSha,scriptSha256:hash(Buffer.from(scriptText)),audioSha256:seedBinding(`production/jobs/${s27Job}/narration.mp3`).sha256,
      fixtureManifestSha256:seedBinding(`build/fixtures/${s27Episode}_manifest.json`).sha256,channelProfileSha256:seedBinding("production/CHANNEL_PROFILE.md").sha256,
      bindings:{scenario:seedBinding(s27Scenario),profile:{...seedBinding("build/intelligence/channel_profile.json"),sourcePath:s27ProfileSource},script:seedBinding(`production/jobs/${s27Job}/script.md`),audio:seedBinding(`production/jobs/${s27Job}/narration.mp3`),manifest:seedBinding(`build/fixtures/${s27Episode}_manifest.json`)},
      protectedChannelProfile:seedBinding("production/CHANNEL_PROFILE.md")};
    write(`build/qualification/build1-multi-context-s0-s30-v1/${s27EpisodeId}/seed-receipt.json`,seed);
    const s27Env={BUILD1_QUALIFICATION_CAMPAIGN_ID:"build1-multi-context-s0-s30-v1",BUILD1_QUALIFICATION_EPISODE_ID:s27EpisodeId,BUILD1_QUALIFICATION_CANONICAL_EPISODE:s27Episode,BUILD1_QUALIFICATION_NO_EGRESS:"1"};
    const s27Record={mediaType:"image",productionClass:"contextual-proof",visualIntent:"Show the exact S27 fixture subject.",intendedUse:"Use the independently reviewed S27 fixture subject.",narrativeContext:"Synthetic S27 qualification only.",mustShow:["the exact S27 fixture subject"],mustAvoid:["a competing S27 fixture subject"],actionRequirement:{mode:"none",ownerLayer:"beat",reason:"image"},timelineStartSec:0,timelineEndSec:4,outcome:"selected"};
    const s27Candidate={id:"fixture-local:asset-s27",provider:"fixture-local",providerId:"asset-s27",mediaType:"image",width:1600,height:900,downloadUrl:path.join(root,...sourceRel.split("/")),previewUrl:path.join(root,...sourceRel.split("/")),localPreview:reviewRel,reviewEvidence:{batchHash:"c".repeat(64),sourceSha256:s27SourceSha,mediaSha256:s27SourceSha,artifactSha256:s27ArtifactSha}};
    const candidates={episode:s27Episode,batchHash:"c".repeat(64),producerRunId:"s27-candidate-producer",items:{allocation_s27:{...s27Record,candidates:[s27Candidate]}}};
    const selections={episode:s27Episode,batchHash:candidates.batchHash,reviewerRole:"independent-media-critic",reviewerRunId:"s27-selection-reviewer",candidateProducerRunId:candidates.producerRunId,items:{allocation_s27:{pick:s27Candidate.id}}};
    write("assets/history/_review/candidates.json",candidates); write("assets/history/_review/selections.json",selections);
    const attestation={schemaVersion:2,batchHash:candidates.batchHash,candidateFile:"assets\\history\\_review\\candidates.json",candidateFileSha256:seedBinding("assets/history/_review/candidates.json").sha256,candidateProducerRunId:candidates.producerRunId,selectionFile:"assets\\history\\_review\\selections.json",selectionFileSha256:seedBinding("assets/history/_review/selections.json").sha256,draftReviewerRunId:selections.reviewerRunId,reviewerRunId:"s27-s15-verifier",completionState:"COMPLETE"};
    write("assets/history/_review/review_attestation.json",attestation);
    const selectionSha=seedBinding("assets/history/_review/selections.json").sha256, attestationSha=seedBinding("assets/history/_review/review_attestation.json").sha256;
    write("assets/history/history_manifest.json",{schemaVersion:2,episode:s27Episode,assets:[{name:"allocation_s27",file:appliedRel,fileSha256:s27AppliedSha,candidateId:s27Candidate.id,candidateBatchHash:candidates.batchHash,selectionFile:"assets/history/_review/selections.json",selectionFileSha256:selectionSha,reviewAttestationFile:"assets/history/_review/review_attestation.json",reviewAttestationSha256:attestationSha,candidateProducerRunId:candidates.producerRunId,reviewerRunId:attestation.reviewerRunId,reviewArtifact:reviewRel,reviewArtifactSha256:s27ArtifactSha}]});
    write("build/storyboard/media_census.json",{schemaVersion:3,episode:s27Episode,status:"ready",durationSec:4,allocations:[{allocationId:"allocation_s27",beatId:"beat-one",scriptBeatId:"beat-one",selectedMediaType:"image",selectedFile:appliedRel,terminalItem:"allocation_s27",timelineStartSec:0,timelineEndSec:4,status:"ready",errors:[]} ]});
    const storyboard={episode:s27Episode,durationSec:4,beats:[{id:"beat-one",scriptBeatId:"beat-one",timelineStartSec:0,timelineEndSec:4,media:{mediaType:"image",file:appliedRel,allocationId:"allocation_s27",timelineStartSec:0,timelineEndSec:4}}]}; write("build/storyboard/final.json",storyboard);
    write(`scripts/${s27Episode}/beats.json`,[{id:"beat-one",role:"hook",cue:"synthetic s27",text:"synthetic s27 exact evidence replay"}]);
    write("build/data.mjs","export const CHAPTERS=[{id:'ch0_intro',start:0,end:4}];\n"); write("build/storyboard_lock.json",{episode:s27Episode,status:"locked"});
    const renderRel=`videos/${s27Episode}/chapters/ch0_intro/render.mp4`, frameRel=`build/semantic_qa/${s27Episode}/beat-one.png`; write(renderRel,"s27-render-current"); write(frameRel,"s27-frame-current");
    const frameIntent={viewer_takeaway:"the exact S27 fixture subject",must_show:["the exact S27 fixture subject"],avoid:["a competing S27 fixture subject"],visual_intent:"Show the exact S27 fixture subject."};
    const frameBase={beat:"beat-one",scriptBeatId:"beat-one",frame:frameRel,frameSha256:seedBinding(frameRel).sha256,chapter:"ch0_intro",chapterRenderSha256:seedBinding(renderRel).sha256,window:[0,4],midpoint:2,localTimestamp:2,intent:frameIntent};
    const reviewSheet={schemaVersion:3,episode:s27Episode,producerRunId:"s27-frame-producer",extractionContract:SEMANTIC_FRAME_EXTRACTION_CONTRACT,sourceHashes:{"build/storyboard/final.json":seedBinding("build/storyboard/final.json").sha256,"build/data.mjs":seedBinding("build/data.mjs").sha256,"build/storyboard_lock.json":seedBinding("build/storyboard_lock.json").sha256},frames:[{...frameBase,extractionInputSha256:semanticFrameExtractionIdentity(frameBase)}]};
    write(`build/semantic_qa/${s27Episode}/review_sheet.json`,reviewSheet);
    for(const relative of ["build/tools/llm_review_media.mjs","build/tools/lib/review.mjs","build/tools/lib/review_contract_identity.mjs","build/tools/lib/action_intent.mjs","build/tools/lib/build1_qualification_fixture_media_review.mjs"]){
      const source=path.join(process.cwd(),relative); if(fs.existsSync(source)) fs.copyFileSync(source,path.join(root,relative));
    }
    run(["add","."]); run(["commit","-m","seed S27 qualification replay fixture"]);
    const s27Contract=qualificationFixtureReviewContractSha256(root), s27Binding=qualificationFixtureReviewWorklistEntryBinding({record:s27Record,candidate:s27Candidate,sourceSha256:s27SourceSha,reviewArtifactSha256:s27ArtifactSha,reviewContractSha256:s27Contract});
    const s27Selection={verifiedContent:"The exact S27 fixture subject is visibly present in the independently reviewed source bytes.",scorecard:{semantic:9,tone:8,audienceFit:8,editability:9,quality:9},reason:"An independent visual reviewer approved these exact source and review-artifact bytes for the exact S27 allocation.",mustShowEvidence:[{requirement:s27Record.mustShow[0],evidence:"The exact S27 fixture subject is visibly present."}],mustAvoidEvidence:[{exclusion:s27Record.mustAvoid[0],verifiedAbsent:true,evidence:"The competing S27 fixture subject is not visible."}]};
    const s27Evidence={schemaVersion:1,kind:"build1-qualification-semantic-review-evidence-v1",campaignId:"build1-multi-context-s0-s30-v1",campaignEpisodeId:s27EpisodeId,context:s27Context,profile:s27Profile,scenario:s27Scenario,scenarioSha256:scenarioSha,channelIntelligenceSha256:profileSha,reviewContractSha256:s27Contract,entries:[{assetId:s27Candidate.providerId,candidateId:s27Candidate.id,mediaType:"image",sourceSha256:s27SourceSha,reviewArtifactSha256:s27ArtifactSha,recordSha256:s27Binding.recordSha256,candidateSha256:s27Binding.candidateSha256,responseSchemaSha256:s27Binding.responseSchemaSha256,worklistEntrySha256:s27Binding.worklistEntrySha256,attestedSourceSha256:s27SourceSha,attestedReviewArtifactSha256:s27ArtifactSha,candidateProducerRunId:candidates.producerRunId,reviewerRunId:"external-independent-s27-reviewer",authoredBy:{provider:"OpenAI",model:"GPT-5.6 Sol",promptSha256:hash("s27-independent-review-prompt")},selection:s27Selection}]};
    const s27EvidenceFile=s27Scenario.replace(/\.scenario\.json$/,".semantic_reviews.json"); write(s27EvidenceFile,s27Evidence); run(["add",s27EvidenceFile]); run(["commit","-m","commit independent S27 source evidence"]);
    const draft=build1QualificationFixtureSemanticFrameReviewDraft({root,env:s27Env,episode:s27Episode,sheet:reviewSheet,reviewerRunId:"s27-frame-reviewer"});
    assert.equal(draft.providerCalls,0); assert.equal(draft.networkRequests,0); assert.equal(draft.transmissionOpened,false); assert.equal(draft.source,"qualification-committed-review-evidence"); assert.equal(draft.verdicts.length,1);
    assert.equal(draft.verdicts[0].authoredBy.provider,"OpenAI"); assert.equal(draft.verdicts[0].authoredBy.model,"GPT-5.6 Sol"); assert.equal(draft.verdicts[0].authoredBy.qualificationEvidenceReplay,true);
    const s27AttestationFile=path.join(root,"assets/history/_review/review_attestation.json"), s27AttestationBytes=fs.readFileSync(s27AttestationFile);
    write("assets/history/_review/review_attestation.json",{...attestation,candidateFile:"assets\\history\\_review\\foreign-candidates.json"});
    assert.throws(()=>build1QualificationFixtureSemanticFrameReviewDraft({root,env:s27Env,episode:s27Episode,sheet:reviewSheet,reviewerRunId:"s27-frame-reviewer"}),/S27 S15 attestation is stale/,"S27 path normalization must not admit a different candidate artifact");
    fs.writeFileSync(s27AttestationFile,s27AttestationBytes);
    const replayPass={episode:s27Episode,reviewerRunId:"s27-frame-reviewer",qualificationReplay:{source:"qualification-committed-review-evidence",providerCalls:0,networkRequests:0,transmissionOpened:false},verdicts:draft.verdicts.map(row=>({...row,reviewInputSha256:hash("s27-review-input")}))};
    assert.equal(validateBuild1QualificationFixtureSemanticFrameReplay({root,env:s27Env,episode:s27Episode,sheet:reviewSheet,pass:replayPass}),true,"S27 verifier must reconstruct the exact committed replay envelope through real storyboard/census/history lineage");
    assert.throws(()=>build1QualificationFixtureSemanticFrameReviewDraft({root,env:s27Env,episode:s27Episode,sheet:reviewSheet,reviewerRunId:reviewSheet.producerRunId}),/separately from semantic-frame extraction/);
    const appliedHistoryFile=path.join(root,"assets/history/history_manifest.json"), appliedHistoryBytes=fs.readFileSync(appliedHistoryFile);
    const staleHistory=JSON.parse(appliedHistoryBytes.toString("utf8")); staleHistory.assets[0].selectionFile="assets/history/_review/foreign-selections.json"; write("assets/history/history_manifest.json",staleHistory);
    assert.throws(()=>build1QualificationFixtureSemanticFrameReviewDraft({root,env:s27Env,episode:s27Episode,sheet:reviewSheet,reviewerRunId:"s27-frame-reviewer"}),/applied media\/history provenance is stale/,"S27 replay must independently re-bind current applied history paths even though the extraction sheet does not hash the history manifest"); fs.writeFileSync(appliedHistoryFile,appliedHistoryBytes);
    fs.appendFileSync(path.join(root,reviewRel),"stale"); assert.throws(()=>build1QualificationFixtureSemanticFrameReviewDraft({root,env:s27Env,episode:s27Episode,sheet:reviewSheet,reviewerRunId:"s27-frame-reviewer"}),/review artifact bytes are stale|artifact bytes changed/); fs.writeFileSync(path.join(root,reviewRel),"s27-review-bytes");
    fs.appendFileSync(path.join(root,renderRel),"stale"); assert.throws(()=>build1QualificationFixtureSemanticFrameReviewDraft({root,env:s27Env,episode:s27Episode,sheet:reviewSheet,reviewerRunId:"s27-frame-reviewer"}),/render\/extracted bytes are stale/); fs.writeFileSync(path.join(root,renderRel),"s27-render-current");
    const s27GoodCommit=run(["rev-parse","HEAD"]), evidencePath=path.join(root,...s27EvidenceFile.split("/"));
    write(s27EvidenceFile,{...s27Evidence,entries:[{...s27Evidence.entries[0],reviewerRunId:candidates.producerRunId}]}); run(["add",s27EvidenceFile]); run(["commit","-m","self-authored source evidence"]);
    assert.throws(()=>build1QualificationFixtureSemanticFrameReviewDraft({root,env:s27Env,episode:s27Episode,sheet:reviewSheet,reviewerRunId:"s27-frame-reviewer"}),/no exact independently committed review evidence/); run(["reset","--hard",s27GoodCommit]);
    write(s27EvidenceFile,{...s27Evidence,entries:[{...s27Evidence.entries[0],authoredBy:{...s27Evidence.entries[0].authoredBy,syntheticQualification:true}}]}); run(["add",s27EvidenceFile]); run(["commit","-m","synthetic source evidence"]);
    assert.throws(()=>build1QualificationFixtureSemanticFrameReviewDraft({root,env:s27Env,episode:s27Episode,sheet:reviewSheet,reviewerRunId:"s27-frame-reviewer"}),/no exact independently committed review evidence/); run(["reset","--hard",s27GoodCommit]);
    fs.appendFileSync(evidencePath,"tamper\n"); assert.throws(()=>build1QualificationFixtureSemanticFrameReviewDraft({root,env:s27Env,episode:s27Episode,sheet:reviewSheet,reviewerRunId:"s27-frame-reviewer"}),/no exact independently committed review evidence/); run(["checkout","--",s27EvidenceFile]);
    assert.equal(build1QualificationFixtureSemanticFrameReviewDraft({root,env:{},episode:s27Episode,sheet:reviewSheet,reviewerRunId:"s27-frame-reviewer"}),null,"production/unseeded S27 remains on the ordinary live reviewer route");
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
