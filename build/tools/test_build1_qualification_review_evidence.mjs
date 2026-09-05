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

    const expectedSupplementalBindings=[
    ["b71960bc5595087ec6dabc6718405014cbf186d6d11be71f07b474214c25cf9e","source_detail_shot001_open-media","fixture-local:stacked-tuna-tins","bb7ec08c8640b747660c4ee0b1a5073554aac63aae832182adf71243e43a8933","bb7ec08c8640b747660c4ee0b1a5073554aac63aae832182adf71243e43a8933","3a1a01838ced3d5feb66aaebbfba92b7b5911d48c599b7cb069357f9708b0195","bf612adbf781a1c33fc801caf005d41c701eb2265268b68c1b9514aaf7d32a54","087bfbd786aeb5c855dcd62c62f58c0066cef460c4866a8500274f8dee4b73ea"],
    ["7647e7b215d7fb7d132668792379388747181a1a455fdc7785efbb5d24f55982","source_detail_shot002_open-media","fixture-local:a-shopper-reaching-for","87ed073c0d3ac316baf3eba64751f504fb037c55077e81249d5e87b3c2f77855","87ed073c0d3ac316baf3eba64751f504fb037c55077e81249d5e87b3c2f77855","c7157b9cbb7e6c3b7701637de45f8322c39fa710b12abfa046d9b89e7c05aa4f","59637128961fabf43cfff9c79ce1bfd163b7be9da18928a29b6ac9bc6c4d899d","050f2b8b09910012bb46d7b46dd079b68b3af460e04a84e80c1b6ae367b19f25"],
    ["5fbc8072456d1c0b0389b309f9926148f657218c0f9f1ce8e4d1fc2bcc406401","context_pass_shot001_open-media","fixture-local:shelf-wide","2becd8a54296362c6eb8f38f2927f7e650a09bc6215cfc0970574198aaba5928","2becd8a54296362c6eb8f38f2927f7e650a09bc6215cfc0970574198aaba5928","e51a9d15132b389bd5a5a281c35044ffa761cab0ad61ea9c62458994c26758cb","722f7eb934dd2a008c07c726f0bc53ee4f88be1195b2f2de7962d4a8da9a0d35","087bfbd786aeb5c855dcd62c62f58c0066cef460c4866a8500274f8dee4b73ea"],
    ["5f2bd266c5372843a2659dfd8f03bf823ce369b9ff209b9e819c154fee0ce3f3","context_pass_shot002_open-media","fixture-local:three-products-side-by","3cbe3e4e32a35e6efd047990136a8e854c56041a7db961be9af38be28a2e0746","3cbe3e4e32a35e6efd047990136a8e854c56041a7db961be9af38be28a2e0746","257f8deb20256d07ac4a0c28c62a1ac669f388adbdec997e32ca799220701298","51999a891d36832968450ccfe491026bf76fe72544937745be0d192496162fe7","087bfbd786aeb5c855dcd62c62f58c0066cef460c4866a8500274f8dee4b73ea"],
    ["65cd698bdc54a101a6d528b592bd55a78c267212bf3a556df2d8264398fa2116","context_detail_shot001_open-media","fixture-local:a-shopper-reaching-for","87ed073c0d3ac316baf3eba64751f504fb037c55077e81249d5e87b3c2f77855","87ed073c0d3ac316baf3eba64751f504fb037c55077e81249d5e87b3c2f77855","7703f018429059a64b83eaffeca7b681a400a7ef6444faba452215db9111f7c1","a809f8031004c7022fe3c68c649ce188d579514f91852c885e2b85347b1b782b","087bfbd786aeb5c855dcd62c62f58c0066cef460c4866a8500274f8dee4b73ea"],
    ["2521ee2a3f4b0048479748cf5db8f61946a7fabe9d8ef31ed09fe4f55574a839","context_detail_shot002_open-media","fixture-local:a-shopping-trolley-being","295a342da6bbc5fb6f04a68c143012a1390d2e5261f9cb01894c5d6b443a7197","295a342da6bbc5fb6f04a68c143012a1390d2e5261f9cb01894c5d6b443a7197","f35bf7bcc0c69e85ff016425e848673fed81d37da8730c5cdfc37ab1f96eb9e9","05f309083451909e8f65f249e4862e510db9f7ee33554aa7e4857040394de051","087bfbd786aeb5c855dcd62c62f58c0066cef460c4866a8500274f8dee4b73ea"],
    ["56a46dda7eb0e401ffebb5c8ef856b2e3029839166f72fb27922f6201f9bffd0","contrast_pass_shot001_open-media","fixture-local:a-shopping-trolley-being","295a342da6bbc5fb6f04a68c143012a1390d2e5261f9cb01894c5d6b443a7197","295a342da6bbc5fb6f04a68c143012a1390d2e5261f9cb01894c5d6b443a7197","98d9591d5ee4754cbffff59cbd4ab2b8b1306342dd606267b18ed1947cd2bb90","7d575287abeaf502a0e6e376ead58ac1ac8b0eab99d64a50def5a45f4782abdf","087bfbd786aeb5c855dcd62c62f58c0066cef460c4866a8500274f8dee4b73ea"],
    ["31080a0a7223b362617f17f05ec48aba96aa0aced15bfb699df2da8135f95c89","contrast_pass_shot002_open-media","fixture-local:stacked-tuna-tins","bb7ec08c8640b747660c4ee0b1a5073554aac63aae832182adf71243e43a8933","bb7ec08c8640b747660c4ee0b1a5073554aac63aae832182adf71243e43a8933","cf7a7700b667640f769a30dbc28bfddf7bac0b8bacb7b04fe89fb897fb313984","e380a96bf05c9f6f6859154cf411b5f629d7d0186b2e3eb7636d52d16ce96433","087bfbd786aeb5c855dcd62c62f58c0066cef460c4866a8500274f8dee4b73ea"],
    ["16321e83ce7d586d77ff8ddb43464e9af514ff3b4337f93fbf424de6ffc54a5d","contrast_detail_shot001_open-media","fixture-local:a-shopper-reaching-for","87ed073c0d3ac316baf3eba64751f504fb037c55077e81249d5e87b3c2f77855","87ed073c0d3ac316baf3eba64751f504fb037c55077e81249d5e87b3c2f77855","70320d01960893fdee5b9d2a4e660d3ff23b396ab89514fc1879246a6a117acc","d200b85d98f596f6d407cb2a06deef7909d53f63f1a7e05e43f384450af80f59","087bfbd786aeb5c855dcd62c62f58c0066cef460c4866a8500274f8dee4b73ea"],
    ["95d7816aa0c8dfdaed73213d363491885c83c847b3816ea3e0b50d414f956cfc","contrast_detail_shot002_open-media","fixture-local:shelf-wide","2becd8a54296362c6eb8f38f2927f7e650a09bc6215cfc0970574198aaba5928","2becd8a54296362c6eb8f38f2927f7e650a09bc6215cfc0970574198aaba5928","3b0dfada22e498adc3c07df8a00f674342ca34785d7cc17da54128eaf968f32f","cc0a05ef83a1a272764fb5573cfea152779f058b881c29e69b0f0b7180ce3565","087bfbd786aeb5c855dcd62c62f58c0066cef460c4866a8500274f8dee4b73ea"],
    ["0665bd3de4c0994bd49feee46e4649d30fc991e16affa03f50be0a7ee13ad2f2","source_detail_shot001_open-media","fixture-local:three-products-side-by","3cbe3e4e32a35e6efd047990136a8e854c56041a7db961be9af38be28a2e0746","3cbe3e4e32a35e6efd047990136a8e854c56041a7db961be9af38be28a2e0746","3a1a01838ced3d5feb66aaebbfba92b7b5911d48c599b7cb069357f9708b0195","01097723975b4a6c64a15283f20ffae285e26a651a707c821221f5efd28f7138","087bfbd786aeb5c855dcd62c62f58c0066cef460c4866a8500274f8dee4b73ea"],
    ["7bb5ade89fa39f0b22b41656c224591e20ed301dd54f6bc323b075e4920d21b1","source_detail_shot002_open-media","fixture-local:a-shopping-trolley-being","295a342da6bbc5fb6f04a68c143012a1390d2e5261f9cb01894c5d6b443a7197","295a342da6bbc5fb6f04a68c143012a1390d2e5261f9cb01894c5d6b443a7197","c7157b9cbb7e6c3b7701637de45f8322c39fa710b12abfa046d9b89e7c05aa4f","f1515180d7f89eae70fb202f35c136c6dcddb0f3e4687b2a5b12a29ce49bada1","087bfbd786aeb5c855dcd62c62f58c0066cef460c4866a8500274f8dee4b73ea"],
    ["b255dc639ab24c4743d0f554da9b91f14cdad1e50274348631c1adaf45ba73ad","context_pass_shot001_open-media","fixture-local:a-shopper-reaching-for","87ed073c0d3ac316baf3eba64751f504fb037c55077e81249d5e87b3c2f77855","87ed073c0d3ac316baf3eba64751f504fb037c55077e81249d5e87b3c2f77855","e51a9d15132b389bd5a5a281c35044ffa761cab0ad61ea9c62458994c26758cb","a809f8031004c7022fe3c68c649ce188d579514f91852c885e2b85347b1b782b","087bfbd786aeb5c855dcd62c62f58c0066cef460c4866a8500274f8dee4b73ea"],
    ["dafcd3406c19ad22c648b25905ae39dbd5c31406a48cf5a76908293571323374","context_pass_shot002_open-media","fixture-local:shelf-wide","2becd8a54296362c6eb8f38f2927f7e650a09bc6215cfc0970574198aaba5928","2becd8a54296362c6eb8f38f2927f7e650a09bc6215cfc0970574198aaba5928","257f8deb20256d07ac4a0c28c62a1ac669f388adbdec997e32ca799220701298","722f7eb934dd2a008c07c726f0bc53ee4f88be1195b2f2de7962d4a8da9a0d35","087bfbd786aeb5c855dcd62c62f58c0066cef460c4866a8500274f8dee4b73ea"],
    ["d66e0c5f022ce365b00227e461d90cd7df8d5428cd11ac7a1685eca0d8d1edb9","context_detail_shot001_open-media","fixture-local:stacked-tuna-tins","bb7ec08c8640b747660c4ee0b1a5073554aac63aae832182adf71243e43a8933","bb7ec08c8640b747660c4ee0b1a5073554aac63aae832182adf71243e43a8933","7703f018429059a64b83eaffeca7b681a400a7ef6444faba452215db9111f7c1","6c04e2a81d20f6a9226e932b3cc682746cdfcbf7d5b2cba04acfbd334363c1f1","087bfbd786aeb5c855dcd62c62f58c0066cef460c4866a8500274f8dee4b73ea"],
    ["d67283f92e7e8c5546da410bedd9cd2971a806f9c0c27ad1fa77d8c2b132cd18","context_detail_shot002_open-media","fixture-local:three-products-side-by","3cbe3e4e32a35e6efd047990136a8e854c56041a7db961be9af38be28a2e0746","3cbe3e4e32a35e6efd047990136a8e854c56041a7db961be9af38be28a2e0746","f35bf7bcc0c69e85ff016425e848673fed81d37da8730c5cdfc37ab1f96eb9e9","51999a891d36832968450ccfe491026bf76fe72544937745be0d192496162fe7","087bfbd786aeb5c855dcd62c62f58c0066cef460c4866a8500274f8dee4b73ea"],
    ["8d9b61661c2a3d23fd9fc91f50eaf17bb8f6269710554a918b3b0f7d3027b4a6","contrast_pass_shot001_open-media","fixture-local:shelf-wide","2becd8a54296362c6eb8f38f2927f7e650a09bc6215cfc0970574198aaba5928","2becd8a54296362c6eb8f38f2927f7e650a09bc6215cfc0970574198aaba5928","98d9591d5ee4754cbffff59cbd4ab2b8b1306342dd606267b18ed1947cd2bb90","cc0a05ef83a1a272764fb5573cfea152779f058b881c29e69b0f0b7180ce3565","087bfbd786aeb5c855dcd62c62f58c0066cef460c4866a8500274f8dee4b73ea"],
    ["6cd5c87b6743903d8ff3c880cc8881dceff5e0dcaf39da1ad177ca95ecdfde9f","contrast_pass_shot002_open-media","fixture-local:three-products-side-by","3cbe3e4e32a35e6efd047990136a8e854c56041a7db961be9af38be28a2e0746","3cbe3e4e32a35e6efd047990136a8e854c56041a7db961be9af38be28a2e0746","cf7a7700b667640f769a30dbc28bfddf7bac0b8bacb7b04fe89fb897fb313984","01a520d777d17f52a5eeaf6902c96e0dfaabb2248af165a94103f4b9dab3c854","087bfbd786aeb5c855dcd62c62f58c0066cef460c4866a8500274f8dee4b73ea"],
    ["e2894c6a5518f9e61be83f0513ea97d988a7981426283d7957ce2324d0d60ecd","contrast_detail_shot001_open-media","fixture-local:stacked-tuna-tins","bb7ec08c8640b747660c4ee0b1a5073554aac63aae832182adf71243e43a8933","bb7ec08c8640b747660c4ee0b1a5073554aac63aae832182adf71243e43a8933","70320d01960893fdee5b9d2a4e660d3ff23b396ab89514fc1879246a6a117acc","e380a96bf05c9f6f6859154cf411b5f629d7d0186b2e3eb7636d52d16ce96433","087bfbd786aeb5c855dcd62c62f58c0066cef460c4866a8500274f8dee4b73ea"],
    ["e9de3a2dda2a655463a985f8249ad4bb03fb82bc606043368495a5b66e58c8b3","contrast_detail_shot002_open-media","fixture-local:a-shopping-trolley-being","295a342da6bbc5fb6f04a68c143012a1390d2e5261f9cb01894c5d6b443a7197","295a342da6bbc5fb6f04a68c143012a1390d2e5261f9cb01894c5d6b443a7197","3b0dfada22e498adc3c07df8a00f674342ca34785d7cc17da54128eaf968f32f","7d575287abeaf502a0e6e376ead58ac1ac8b0eab99d64a50def5a45f4782abdf","087bfbd786aeb5c855dcd62c62f58c0066cef460c4866a8500274f8dee4b73ea"],
    ["2fbd701c80d1126801aab1972679d84bdf8f4480ae2c7f869c81e577a5fa40ce","source_detail_shot002_open-media","fixture-local:a-hand-lifting-a","95986ed615ea358b29e01c4d97e1ec46718f2768de3dcab2840fa4dfedd9b53a","3f3fa2cbc853a41725652f4ba88361fc31753ed6ebdf1e0aeb6de4209893df01","013aed30eebec8dc149fa26d90ec796929807fba503a7e7a90443ab25a74f5e0","14c5a3c647d459da7a8e3acceb5a8e65d87b09d03c53a6b70f6ed9f8132c6050","7e7cce4fda763a6a2f49bb66d6f77688242e34384c92f6f51707e66fb9cd538a"],
    ["b1332c77508f54ea3abe594986a6ba29ce4debcf6efc4dd22924e6dd2fe9adad","context_detail_shot002_open-media","fixture-local:shelves-stacked-with-packaged","9eb50694368d7485ec7a09c6c10837667278f921df01935133f2887f955c2e99","2c70ae5c716d0f77db4655f29ea7c86ec45ef698cd7a6bd3a95e74f0c730f0f4","e0f0dbe1ccc10ce47308cf7ba07965cc711ad757606bc56707132fc7591c2b46","2aad7c89dee992907912e8f93fc17943b828145206c3946c812ae5e46188d90f","96e5e557862d620090b290c4760a1b911a973622a43a9e01387c5a5d3c4f5394"],
    ["96357fa44fd3b8b1fa12e6f8f46bf78a61d80031c9d69e695cc4a7cfaf9a19e4","contrast_pass_shot001_open-media","fixture-local:sports-drink","90b000f35d0ce05ebb64731bf58155df5a0ae9dc329b81e72f661663929bc5b7","3b305615bc3cf9435947c7b9a36440837f3e4449d96619b1ba416fb20e437bb8","98d9591d5ee4754cbffff59cbd4ab2b8b1306342dd606267b18ed1947cd2bb90","23c97acc03a4834d525b4d115700d366c39caf37674772d15aea3a69cb4eaf52","d6f89c3258f47ea103f879d650d409e89213931c1e29df31e89eb8b42be57e30"],
    ["ae7358e3273e5691c9791da7aa1a762235fc93b15f258da6872049605e0ba258","contrast_pass_shot002_open-media","fixture-local:water-tap","18178de045ba5e8d27e2e1281ee099ee5bd8b36a6e2419ee12bb9bc06ade44b8","04417a882693c2af2632b932b2a481a867b6e5979821b2e341440c659285a0a4","c711033a8f66674d776785e9d6423579debabe5371249247f5796b63791b6e84","2d9f0f4091da07d97237dacbe1bcf0d5d04cec47982fbf4645f6f05d7a157b53","d6f89c3258f47ea103f879d650d409e89213931c1e29df31e89eb8b42be57e30"],
    ["fd9aaa216514e1566221c845583b05877bb1cdb57d321e41bdd86783b2310c72","contrast_detail_shot001_open-media","fixture-local:sports-drink","90b000f35d0ce05ebb64731bf58155df5a0ae9dc329b81e72f661663929bc5b7","3b305615bc3cf9435947c7b9a36440837f3e4449d96619b1ba416fb20e437bb8","70320d01960893fdee5b9d2a4e660d3ff23b396ab89514fc1879246a6a117acc","23c97acc03a4834d525b4d115700d366c39caf37674772d15aea3a69cb4eaf52","d6f89c3258f47ea103f879d650d409e89213931c1e29df31e89eb8b42be57e30"],
    ["26cd409bb21fc4cc29c3359306a86a1ba783bd34b8729121e1a3b5599122ea44","contrast_detail_shot002_open-media","fixture-local:water-tap","18178de045ba5e8d27e2e1281ee099ee5bd8b36a6e2419ee12bb9bc06ade44b8","04417a882693c2af2632b932b2a481a867b6e5979821b2e341440c659285a0a4","a4a32058035cf064b1b901b28e8f1240c2ee98902804c3b5dcd1fc9c4a198274","2d9f0f4091da07d97237dacbe1bcf0d5d04cec47982fbf4645f6f05d7a157b53","d6f89c3258f47ea103f879d650d409e89213931c1e29df31e89eb8b42be57e30"],
    ["f3ef074a015524458e81cf5276ad607969258c6e2ff028a9558a7a33b035c6ba","context_pass_shot002_open-media","fixture-local:a-hand-lifting-a","95986ed615ea358b29e01c4d97e1ec46718f2768de3dcab2840fa4dfedd9b53a","3f3fa2cbc853a41725652f4ba88361fc31753ed6ebdf1e0aeb6de4209893df01","5c2dfd1f2821b4424662bfa3bf18f91e6bd2f958442e74000a0ecf323fc3dbe1","81fef7acd49de75c3f99dbebd70bf0cac98dc8e30aa511546d231b27a3e14d9e","ff476f07e675ea54ea2f4c2568802a7cb33e205edb61cb45d41f6661ca6fb7c9"],
    ];
    const expectedSupplementalIds=expectedSupplementalBindings.map(row=>row[0]).sort();
    assert.equal(hash(expectedSupplementalIds.join("\n")),"1f87ce878da611a66d843de772c2d79edc584baf41391422a8aee4fd2dfa8518",
      "the exact 27-unit supplemental identity set must remain frozen");
    const currentPack=JSON.parse(fs.readFileSync(currentPackFile,"utf8"));
    assert.equal(currentPack.reviewContractSha256,"b38fdcb9d40d076211dd828fc9e02ef49cfc57144194b09df177d16c8a845523",
      "supplemental semantic evidence must remain bound to exact b38");
    assert.equal(currentPack.entries.length,78,"current qualification semantic evidence must contain the old 51 plus exactly 27 supplemental entries");
    const currentEntryIds=currentPack.entries.map(entry=>entry.worklistEntrySha256);
    assert.equal(new Set(currentEntryIds).size,currentEntryIds.length,"semantic evidence must not contain duplicate worklistEntrySha256 values");
    const currentByEntrySha=new Map(currentPack.entries.map(entry=>[entry.worklistEntrySha256,entry]));
    for(const [worklistEntrySha256,allocationId,candidateId,sourceSha256,reviewArtifactSha256,recordSha256,candidateSha256,responseSchemaSha256] of expectedSupplementalBindings){
      const entry=currentByEntrySha.get(worklistEntrySha256);
      assert(entry,"missing exact supplemental semantic-review entry "+allocationId+"/"+candidateId);
      assert.equal(entry.allocationId,allocationId,"supplemental allocation binding drifted for "+worklistEntrySha256);
      assert.equal(entry.candidateId,candidateId,"supplemental candidate binding drifted for "+worklistEntrySha256);
      assert.equal(entry.sourceSha256,sourceSha256,"supplemental source binding drifted for "+worklistEntrySha256);
      assert.equal(entry.reviewArtifactSha256,reviewArtifactSha256,"supplemental S14 artifact binding drifted for "+worklistEntrySha256);
      assert.equal(entry.recordSha256,recordSha256,"supplemental record binding drifted for "+worklistEntrySha256);
      assert.equal(entry.candidateSha256,candidateSha256,"supplemental candidate snapshot binding drifted for "+worklistEntrySha256);
      assert.equal(entry.responseSchemaSha256,responseSchemaSha256,"supplemental response-schema binding drifted for "+worklistEntrySha256);
      assert.equal(entry.attestedSourceSha256,sourceSha256,"supplemental source attestation drifted for "+worklistEntrySha256);
      assert.equal(entry.attestedReviewArtifactSha256,reviewArtifactSha256,"supplemental S14 attestation drifted for "+worklistEntrySha256);
      assert.match(String(entry.candidateProducerRunId||""),/\S/,"supplemental producer provenance missing for "+worklistEntrySha256);
      assert.match(String(entry.reviewerRunId||""),/\S/,"supplemental reviewer provenance missing for "+worklistEntrySha256);
      assert.notEqual(entry.reviewerRunId,entry.candidateProducerRunId,"supplemental reviewer must be independent of producer for "+worklistEntrySha256);
      assert.match(String(entry.authoredBy?.provider||""),/\S/,"supplemental reviewer provider missing for "+worklistEntrySha256);
      assert.match(String(entry.authoredBy?.model||""),/\S/,"supplemental reviewer model missing for "+worklistEntrySha256);
      assert.match(String(entry.authoredBy?.promptSha256||""),/^[a-f0-9]{64}$/i,"supplemental reviewer prompt binding missing for "+worklistEntrySha256);
      assert.notEqual(String(entry.authoredBy.provider).toLowerCase(),"fixture-local","supplemental evidence cannot be fixture-local self-authored for "+worklistEntrySha256);
      assert.notEqual(String(entry.authoredBy.model).toLowerCase(),"deterministic-synthetic-fixture-media-review-v1","supplemental evidence cannot use the synthetic fixture reviewer for "+worklistEntrySha256);
      assert.notEqual(entry.authoredBy.syntheticQualification,true,"supplemental independent authorship cannot claim synthetic qualification authority for "+worklistEntrySha256);
      assert.notEqual(entry.authoredBy.qualificationEvidenceReplay,true,"supplemental independent authorship cannot be evidence replay for "+worklistEntrySha256);
    }
    const supplementalIdSet=new Set(expectedSupplementalIds);
    const exact417=spawnSync("git",["show","417bba4a5ad09e268b7680eb81cf167ea780b27d:"+currentPackRelative],{cwd:process.cwd(),encoding:"utf8",windowsHide:true,shell:false,maxBuffer:16*1024*1024});
    assert.equal(exact417.status,0,"the exact pre-merge 417 semantic pack must remain addressable for regression provenance");
    const preMergePack=JSON.parse(exact417.stdout);
    assert.equal(preMergePack.entries.length,51,"exact 417 pre-merge authority must contain 51 entries");
    assert.equal(preMergePack.entries.some(entry=>supplementalIdSet.has(entry.worklistEntrySha256)),false,
      "pre-merge exact 417 must refuse the widened 27 identities because none had committed semantic authority");
    const newEntries=currentPack.entries.filter(entry=>supplementalIdSet.has(entry.worklistEntrySha256)).sort((a,b)=>a.worklistEntrySha256.localeCompare(b.worklistEntrySha256));
    assert.equal(newEntries.length,27,"post-merge coverage must admit exactly the imported 27 identities and no widened extras");
    assert.equal(hash(newEntries.map(JSON.stringify).join("\n")),"1b084a62d3acb7e8a7f6b4c7473933c7b5be0a2ead0305472fca81ff8869d966",
      "post-merge supplemental entries must be object-identical to strict importer output, regardless of truthful pass/fail verdicts");
    const oldEntriesInOrder=currentPack.entries.filter(entry=>!supplementalIdSet.has(entry.worklistEntrySha256));
    assert.equal(hash(JSON.stringify(oldEntriesInOrder)),"47d24f29d9bc26522ab7bf31db243f348a22b48aa6acae50542b6ab60dcde827",
      "the original 51 semantic evidence objects and their order must remain exactly unchanged");
    const oldEntries=[...oldEntriesInOrder].sort((a,b)=>a.worklistEntrySha256.localeCompare(b.worklistEntrySha256));
    assert.equal(hash(oldEntries.map(JSON.stringify).join("\n")),"b9f83f7190e091fe78f1faf95a6ceead819dfb639df4562eff466c71a0526f26",
      "the original 51 semantic evidence object set must remain exactly unchanged");
    const oldEntryIds=currentEntryIds.filter(id=>!supplementalIdSet.has(id)).sort();
    assert.equal(oldEntryIds.length,51,"excluding the exact 27 supplemental identities must preserve all 51 prior entries");
    assert.equal(hash(oldEntryIds.join("\n")),"dc765461741cef21df0e1dd55006fcf4a747f712e9afe90d2070ec31383d1c7a",
      "the pre-supplement 51-entry identity set must remain byte-for-byte stable");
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
