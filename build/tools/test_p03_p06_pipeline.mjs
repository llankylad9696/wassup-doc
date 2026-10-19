#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {convertRetainedScript} from "./lib/script_package.mjs";
import {NARRATION_ALIGNMENT_ARTIFACT_TYPE,NARRATION_ALIGNMENT_SCHEMA_VERSION,NARRATION_ALIGNMENT_VALIDATOR_ID} from "./lib/narration_alignment.mjs";
import {hashTreatmentRegistrySnapshot} from "./lib/channel_profile_builder.mjs";
import {approvalContentHash, profileHash} from "./lib/channel_profile_validator.mjs";
import {writePArtifact,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {validatePxx} from "./lib/p_stage_gates.mjs";
import {produceP03} from "./p03_requirements.mjs";
import {produceP04} from "./p04_discovery.mjs";
import {produceP05} from "./p05_checks.mjs";
import {produceP06} from "./p06_inventory_gate.mjs";
import {buildCandidateCheckContext,runCandidateChecks} from "./lib/candidate_checks.mjs";
import {validateCandidateV2} from "./lib/candidate_normalizer.mjs";
import {openCheckpointStore} from "./lib/checkpoint_store.mjs";
import {recoverPInventory} from "./lib/p_gap_recovery.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {fitCatalogFromRows,loadTreatmentFitPolicy} from "./lib/treatment_ranking.mjs";
import {buildShotPacing} from "./lib/shot_pacing.mjs";
import {sourceSpansHash,loadCoverageFeedback} from "./lib/coverage_feedback.mjs";

const hash=value=>crypto.createHash("sha256").update(typeof value==="string"?value:JSON.stringify(value)).digest("hex");
const episode=assertFixtureEpisode(`EP${String(900+(process.pid%100)).padStart(3,"0")}`);
const root=makeTestTempDir("w309b-pipeline-");
// W557: P05 reads its demand config, wall budget and locked channel targets from the project root.
fs.mkdirSync(path.join(root,"build/config"),{recursive:true});for(const name of ["p05_demand.json","p04_demand.json","provider_capabilities.json","duration_budgets.json","media_review_policy.json","channel_target_locks.json"])fs.copyFileSync(new URL(`../config/${name}`,import.meta.url),path.join(root,"build/config",name));
const runId=`run-v1-${hash(`W309B:${episode}:${process.pid}`)}`;
const jobId=`fixture-${process.pid}`;
const paths={base:path.join(root,"build/runtime/pipeline",episode),run:path.join(root,"build/runtime/pipeline",episode,"runs",runId),receipts:path.join(root,"build/runtime/pipeline",episode,"receipts"),attempt:path.join(root,"attempt")};
const capabilitySnapshot={schemaVersion:"CapabilitySnapshotV1",registryHash:hash("registry"),engineCommit:"c".repeat(40),profileId:"fixture-profile",treatments:[{id:"still-motion",status:"qualified",qualificationRefs:[hash("qualification")],requiredDataKinds:[],rendererDependencies:[],fallbackTreatmentIds:[]}]};
const profile={schemaVersion:"ChannelProfileV2",profileId:capabilitySnapshot.profileId,version:2,status:"APPROVED",proposalId:"proposal-fixture",channelId:"fixture-channel",evidencePackageId:"evidence-fixture",competitorEvidenceRefs:["evidence-fixture"],userApproval:{statement:"Approved synthetic pipeline fixture",approvedAt:"2026-10-03",contentHash:""},profileHash:"",registrySnapshotHash:hashTreatmentRegistrySnapshot(capabilitySnapshot),qualificationRefs:[hash("qualification")],rightsPolicy:{default:"commercial-editorial-cleared",unknownRights:"BLOCK"},fallbackPolicy:{maxDepth:2,allowCrossFamily:true,terminalAction:"BLOCKED"},globalLimits:{maxSimultaneousTreatments:1,maxOverlayCountPerMinute:1,defaultMinSpacingMs:1000},treatmentStyle:{familyWeights:{}},essentialRules:[],optionalRules:[],forbiddenRules:[]};
profile.userApproval.contentHash=approvalContentHash(profile.userApproval.statement,profile.userApproval.approvedAt);profile.profileHash=profileHash(profile);
const standardsRel="research/channels/engineering-megaprojects/channel_standards.json",standardsBytes=fs.readFileSync(new URL(`../../${standardsRel}`,import.meta.url)),shotPacing=buildShotPacing({standards:JSON.parse(standardsBytes),sourcePath:standardsRel,sourceSha256:crypto.createHash("sha256").update(standardsBytes).digest("hex")});
const context={root,episode,jobId,runId,stageRunId:`test-${process.pid}`,paths,profile,capabilitySnapshot,policy:{maxWideningRounds:2},runConfig:{inputHashes:{}},checkpointStore:openCheckpointStore({root,runId}),services:{treatmentFitCatalog:fitCatalogFromRows({registryHash:capabilitySnapshot.registryHash,policy:loadTreatmentFitPolicy().policy,rows:[{id:"still-motion",status:"qualified",family:"still-camera",serves:["still"],requiredDataKinds:[]}]}),shotPacing}};
const writeStage=async(stageId,outputs)=>{
  const normalized=[];
  for(const output of outputs){const row=await writePArtifact({context:{...context,stageId},...output});const {manifest,...plain}=row;normalized.push(plain);}
  fs.mkdirSync(paths.receipts,{recursive:true});
  const receipt={schemaVersion:"PipelineStageReceiptV1",episodeId:episode,jobId,runId,stageId,stageRunId:`test-${stageId}`,producerVersion:"p-stage-v1",inputHashes:{},dependencies:[],outputs:normalized,workUnits:[],gate:{id:`${stageId.toLowerCase()}-gate-v1`,version:"1",status:"PASS",validationHash:`sha256:${hash(normalized)}`},completedAt:new Date().toISOString()};
  fs.writeFileSync(path.join(paths.receipts,`${stageId}.json`),JSON.stringify(receipt,null,2));
  return receipt;
};
const persist=async(stageId,result)=>{await writeStage(stageId,result.outputs);return result.outputs.map(row=>({...row,payload:row.payload}));};

try{
  const scriptText="Workers build a dam.";
  const scriptPackage=convertRetainedScript({scriptText,beats:{episodeId:episode,beats:[{id:"opening",narration:scriptText,sectionStart:true,sectionTitle:"Opening",claimIds:[],entityIds:["workers"],dateIds:["era"],placeIds:["site"],actionIds:["build"],sourceRefIds:[],negativeContextIds:["avoid"]}]},claims:[],entities:[{entityId:"workers",name:"Workers",type:"group",conflictsWith:[]}],aliases:[],dates:[{dateId:"era",label:"Construction era",startYear:1930,endYear:1940}],places:[{placeId:"site",label:"Dam site"}],actions:[{actionId:"build",label:"Build"}],sourceRefs:[],negativeContext:[{negativeContextId:"avoid",mustAvoid:["modern machinery"]}],standards:{status:"PASS"}});
  const words=scriptText.split(" ").map((word,index)=>({wordId:`w-${String(index+1).padStart(6,"0")}`,text:word.replace(".",""),startMs:index*200,endMs:index*200+150,confidence:0.99}));
  const alignment={artifactType:NARRATION_ALIGNMENT_ARTIFACT_TYPE,schemaVersion:NARRATION_ALIGNMENT_SCHEMA_VERSION,audio:{sha256:hash("audio"),durationMs:1000,sampleRateHz:48000},words,chapters:[{chapterId:"opening",startMs:0,endMs:words.at(-1).endMs,startWordId:words[0].wordId,endWordId:words.at(-1).wordId}],provenance:{source:"S05",retained:true,sourceArtifactPath:`videos/${episode}/build/transcript/audio.json`,sourceArtifactHash:hash("audio-artifact"),adapter:NARRATION_ALIGNMENT_VALIDATOR_ID,adapterVersion:NARRATION_ALIGNMENT_SCHEMA_VERSION,engineCommit:"c".repeat(40),inputFingerprint:hash("alignment-input")}};
  fs.mkdirSync(path.join(root,"scripts",episode),{recursive:true});fs.writeFileSync(path.join(root,"scripts",episode,"script_package.v2.json"),JSON.stringify(scriptPackage));
  fs.mkdirSync(path.join(root,"videos",episode,"build/transcript"),{recursive:true});fs.writeFileSync(path.join(root,"videos",episode,"build/transcript/narration_alignment.v1.json"),JSON.stringify(alignment));
  await writeStage("P00",[]);
  await writeStage("P01",[{role:"script-package",relativePath:`build/runtime/pipeline/${episode}/inputs/script_package.json`,payload:scriptPackage,schema:"ScriptPackageV2"}]);
  const span={startWordId:words[0].wordId,endWordId:words.at(-1).wordId,startMs:words[0].startMs,endMs:words.at(-1).endMs};
  const alignmentBinding={schemaVersion:"P02NarrationAlignmentV1",audioInput:{audioPath:"assets/TH_Converted.mp3",audioSha256:hash("audio"),sampleRateHz:48000,channels:2,durationMs:1000,bindingHash:hash("binding")},beatWordSpans:scriptPackage.beats.map(beat=>({beatId:beat.beatId,...span})),chapterWordSpans:[{chapterId:"opening",...span}]};
  await writeStage("P02",[{role:"narration-alignment",relativePath:`build/runtime/pipeline/${episode}/inputs/alignment.json`,payload:alignment,schema:"NarrationAlignmentV1"},{role:"alignment-binding",relativePath:`build/runtime/pipeline/${episode}/inputs/alignment_binding.json`,payload:alignmentBinding,schema:"P02NarrationAlignmentV1"}]);

  const trace=[];
  trace.push("P03");
  const p03=await produceP03(context);const p03Rows=await persist("P03",p03);assert.equal((await validatePxx.P03({context,outputs:p03Rows,phase:"post"})).ok,true);
  const opportunities=readPArtifact({context,stageId:"P03",role:"opportunities",schema:"PipelineArtifactSetV1"}).items;
  assert.equal(opportunities.length,1);
  // W512: the narration identity P06 reports coverage under is the one P03 re-plans against (requirements and opportunities agree).
  assert.equal(opportunities.some(row=>row.kind==="base"),true);
  assert.equal(sourceSpansHash(readPArtifact({context,stageId:"P03",role:"requirements",schema:"VisualRequirementSetV1"}).requirements),sourceSpansHash(opportunities));

  trace.push("P04");
  context.services.ownedInventory=()=>({schemaVersion:"OwnedInventoryV1",roots:[],assets:[],metadataRecipes:[],requirementsHash:hash(opportunities.map(x=>x.opportunityId))});
  context.services.providerFrontier=({context:ctx})=>({frontier:{runId:ctx.runId,status:"completed",queryLedger:[],candidateLedger:[],candidateRecords:[]},providerPreflight:{schemaVersion:"ProviderPreflightV1",current:true,providers:[],checkedAt:new Date().toISOString()},allProviderIds:[],eligibleProviderIds:[]});
  const p04=await produceP04(context);const p04Rows=await persist("P04",p04);assert.equal((await validatePxx.P04({context,outputs:p04Rows,phase:"post"})).ok,true);

  trace.push("P05");
  // The fixture has no provider routes: P05 replenishment plans and dispatches nothing (offline, W683 beat loop).
  context.services.p05SearchPlan=async()=>({providers:{},queryRows:[]});
  context.services.p05SearchDispatch=async()=>({queryLedger:[],candidateLedger:[],candidateRecords:[]});
  const p05=await produceP05(context);const p05Rows=await persist("P05",p05);assert.equal((await validatePxx.P05({context,outputs:p05Rows,phase:"post"})).ok,true);
  const priorReceiptHashes=["P03","P04","P05"].map(id=>hash(fs.readFileSync(path.join(paths.receipts,`${id}.json`))));

  const opportunity=opportunities[0];let checksRun=0,recoveryCalls=0;
  const candidate={schemaVersion:"2.0.0",candidateId:"candidate:recovered",providerId:"test-provider",providerItemId:"recovered-item",mediaType:"image",sourceUrl:"https://media.example.test/recovered",directUrl:"https://media.example.test/recovered.jpg",thumbnailUrl:null,rights:{status:"KNOWN",license:"cc-by",statement:"Attribution permitted",evidenceUri:"https://media.example.test/rights"},technical:{mimeType:"image/jpeg",codec:null,bytes:1000,width:1920,height:1080,durationMs:null,frameRate:null,colorSpace:null,audioChannels:null},relevance:{queryTerms:["workers","dam"],matchedTerms:["workers"],coverage:1,score:90,warning:false},contentHash:hash("candidate-content"),requestHash:hash("candidate-request"),fieldStates:{mediaType:"VALUE",sourceUrl:"VALUE",directUrl:"VALUE",thumbnailUrl:"ABSENT",rights:"VALUE",mimeType:"VALUE",codec:"NOT_APPLICABLE",bytes:"VALUE",width:"VALUE",height:"VALUE",durationMs:"NOT_APPLICABLE",frameRate:"NOT_APPLICABLE",colorSpace:"NOT_APPLICABLE",audioChannels:"NOT_APPLICABLE",contentHash:"VALUE"},provenance:{contractHash:hash("provider-contract"),requestHash:hash("candidate-request"),rawRecordHash:hash("raw-candidate"),queryVariantId:"recovery-query",retrievedAt:new Date().toISOString()},transferRecipe:{providerId:"test-provider",providerItemId:"recovered-item",recordUri:"https://media.example.test/recovered",adapterHash:hash("fixture-transfer-adapter-v1"),contractHash:hash("provider-contract"),sourceKind:"image",renditionPolicy:"provider-default",providerMetadata:{}}};
  assert.deepEqual(validateCandidateV2(candidate),[]);
  const rubric={minimumScore:1,minimumCoverage:0,observationRequired:false};
  context.services.candidateChecks=({candidate:current,requirement,capabilitySnapshot:capabilities})=>{checksRun++;const checkContext=buildCandidateCheckContext({requirement,rubric,adjudicationReceipt:null});const check=runCandidateChecks({candidate:current,requirement,checkContext,capabilitySnapshot:capabilities,mediaProbe:{status:"PASS",measured:{width:1920,height:1080,fileSha256:hash("candidate-bytes")},evidenceRef:{kind:"media-probe",sha256:hash("candidate-bytes"),source:"fixture-local-file"}}});return {check,checkContext};};
  const recoveredOption={optionId:`motion-v1-${hash("recovery-option").slice(0,32)}`,providerId:"test-provider",queryVariantId:"recovery-query",pageKey:`page-v1-${hash("recovery-page")}`,candidateId:candidate.candidateId,treatmentId:"still-motion",dataSourceHash:null,audioOption:{kind:"none",candidateId:null,sourceHash:null},generationEligibility:{eligible:false,reason:"POLICY_NOT_ELIGIBLE"},capabilitySnapshotHash:hash(capabilitySnapshot)};
  context.services.p06GapRecovery=async({gaps,round})=>{recoveryCalls++;assert([1,2].includes(round));assert.equal(gaps.length,1);return [{gapId:gaps[0].opportunityId,disposition:"BLOCKED",variantKeys:[],inputManifestHashes:[],outputManifestHashes:[],actualDecisionReceipt:null,error:{schemaVersion:"CommonErrorV1",code:"COVERAGE_BLOCK",action:"STOP",message:"fixture has no authenticated current P05/P04 recovery evidence",retryable:false}}];};
  for (const stageId of ["P04", "P05"]) {
    const receiptPath = path.join(paths.receipts, `${stageId}.json`);
    const originalBytes = fs.readFileSync(receiptPath);
    try {
      const invalidReceipt = JSON.parse(originalBytes.toString("utf8"));
      invalidReceipt.gate.status = "FAIL";
      fs.writeFileSync(receiptPath, JSON.stringify(invalidReceipt));
      await assert.rejects(
        () => produceP06(context),
        error => error instanceof Error &&
          error.message.includes('/gate/status: "FAIL" does not equal the required constant "PASS"'),
        `P06 rejects non-passing ${stageId} receipt before recovery`
      );
      assert.equal(recoveryCalls, 0);
      assert.equal(checksRun, 0);
      assert.equal(fs.existsSync(path.join(paths.receipts, "P06.json")), false);
    } finally {
      fs.writeFileSync(receiptPath, originalBytes);
    }
  }
  trace.push("P06");
  fs.mkdirSync(path.join(root,"build/config"),{recursive:true});fs.copyFileSync(new URL("../config/coverage_feedback.json",import.meta.url),path.join(root,"build/config/coverage_feedback.json"));fs.copyFileSync(new URL("../config/fallback_ladder.json",import.meta.url),path.join(root,"build/config/fallback_ladder.json"));
  await assert.rejects(()=>produceP06(context),/P06 essential inventory is blocked/);
  assert.equal(recoveryCalls,2,"a blocked unauthenticated recovery consumes at most two semantic rounds");assert.equal(checksRun,0,"no unchecked recovery candidate is treated as a measured pair");
  assert.equal(fs.existsSync(path.join(paths.receipts,"P06.json")),false,"blocked recovery emits no P06 pass receipt");
  const coverageFeedback=loadCoverageFeedback({root,episodeId:episode,sourceSpansHash:sourceSpansHash(opportunities)});
  assert.deepEqual(coverageFeedback?.replanRequests.map(row=>row.opportunityId),[opportunities[0].opportunityId],"a blocked P06 reports the uncovered shot for the P03 planner");
  assert.deepEqual(["P03","P04","P05"].map(id=>hash(fs.readFileSync(path.join(paths.receipts,`${id}.json`)))),priorReceiptHashes,"recovery retains earlier stage receipt hashes");
  assert.deepEqual(trace,["P03","P04","P05","P06"]);

  const deferredRun=`run-v1-${hash("deferred-recovery")}`;const deferredStore=openCheckpointStore({root,runId:deferredRun});const frontierHash=hash("deferred-frontier"),deferredContext={...context,runId:deferredRun,checkpointStore:deferredStore,services:{p06GapRecovery:async({gaps})=>[{gapId:gaps[0].opportunityId,disposition:"DEFERRED",error:{code:"RATE_LIMIT",nextEligibleAt:new Date(Date.now()+60000).toISOString()}}]}};
  const fromCurrent=(stageId,role)=>readPArtifact({context,stageId,role});
  const deferredEvidence = {
    dependencyInputs:{queries:fromCurrent("P04","query-ledger").items,candidateLedger:fromCurrent("P04","candidate-ledger").items,options:fromCurrent("P04","motion-options").items,discoveredCandidates:fromCurrent("P04","candidates").items,checks:fromCurrent("P05","checks").items,contexts:fromCurrent("P05","check-contexts").items,candidates:fromCurrent("P05","candidates").items,calls:fromCurrent("P05","luna-call-receipts").calls},
    p05ReceiptHash: crypto.createHash("sha256")
      .update(fs.readFileSync(path.join(paths.receipts, "P05.json")))
      .digest("hex"),
    inputManifestHashes: [],
  };
  const deferred = await recoverPInventory({
    context: deferredContext,
    gaps: [opportunity],
    round: 1,
    frontierHash,
    currentEvidence: deferredEvidence,
  });
  assert.equal(deferred.status, "DEFERRED");
  const checkpointDir=path.join(root,"build/runtime/checkpoints",deferredRun);
  const records=fs.readdirSync(checkpointDir).filter(name=>name.endsWith(".json")).map(name=>JSON.parse(fs.readFileSync(path.join(checkpointDir,name),"utf8")));
  assert.equal(records.length,1);
  assert.equal(records[0].semanticRounds,0,"transport deferral consumes zero semantic rounds");

  const boundedContext={...context,services:{p06GapRecovery:async({gaps})=>[{gapId:gaps[0].opportunityId,disposition:"BLOCKED"}]}};
  await assert.rejects(()=>recoverPInventory({context:boundedContext,gaps:[opportunity],round:3}),/malformed or exceeds its bound/);
  const boundedRun=`run-v1-${hash("bounded-ladder-recovery")}`,boundedStore=openCheckpointStore({root,runId:boundedRun}),withCheckpoint={...boundedContext,runId:boundedRun,checkpointStore:boundedStore};
  const firstBlocked=await recoverPInventory({context:withCheckpoint,gaps:[opportunity],round:1,frontierHash,currentEvidence:deferredEvidence});
  const secondBlocked=await recoverPInventory({context:withCheckpoint,gaps:[opportunity],round:2,frontierHash,currentEvidence:deferredEvidence});
  const exhausted=await recoverPInventory({context:withCheckpoint,gaps:[opportunity],round:1,frontierHash,currentEvidence:deferredEvidence});
  assert.equal(firstBlocked.entries[0].disposition,"BLOCKED");assert.equal(secondBlocked.entries[0].disposition,"BLOCKED");
  assert.equal(exhausted.results[0].error.code,"LADDER_PENDING");
  assert.equal(exhausted.results[0].gapId,opportunity.opportunityId,"exhausted recovery still binds the exact gap for the P06 result index");
  assert.deepEqual(trace,["P03","P04","P05","P06"],"P stages do not invoke S package entrypoints");
  console.log("P03-P06 PIPELINE PASS: real producers and gates, one checked recovery, stable prior receipts, zero-round defer, bounded widening, no S package call.");
}finally{removeTempDirSafe(root);}
