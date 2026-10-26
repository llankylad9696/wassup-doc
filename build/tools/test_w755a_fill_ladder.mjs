#!/usr/bin/env node
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {baseAllocationUnits} from "./p07_base_allocation.mjs";
import {loadFallbackLadderPolicy} from "./lib/fallback_ladder.mjs";
import {countP08GeneratedIllustrations,planP08TransparentImageWorkOrders,prepareP08GeneratedIllustrationWorkOrderInputs} from "./lib/p08_image_work_orders.mjs";
import {assertRequiredGapResolutions,resolveGaps} from "./p08_gap_resolution.mjs";
import {classifyVisualFill,VISUAL_FILL_ORDER,loadVisualFillPolicy} from "./lib/visual_fill_priority.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {assertFixtureEpisode,FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const fixtureEpisode=assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-").at(-1),"W755a fill-ladder fixtures");
const hash=value=>crypto.createHash("sha256").update(typeof value==="string"?value:JSON.stringify(value)).digest("hex");
const policy=JSON.parse(fs.readFileSync(path.join(root,"build/config/media_review_policy.json"),"utf8"));
assert.deepEqual(VISUAL_FILL_ORDER,["real-footage","reviewed-still","catalog-treatment","generated-illustration"]);
assert.deepEqual(policy.visualFillPriority.order,VISUAL_FILL_ORDER);
assert.equal(Object.hasOwn(policy.visualFillPriority,"maxEvidenceCardShare"),false);
assert.deepEqual(loadVisualFillPolicy(root).visualFillPriority.order,VISUAL_FILL_ORDER);
assert.equal(classifyVisualFill({selectedMediaType:"image",outcome:"designed-selected",treatmentId:"catalog:camera-move"}),"reviewed-still","a catalog-treated real still remains the reviewed-still rung");
assert.equal(classifyVisualFill({selectedMediaType:"document",outcome:"designed-selected",treatmentId:"catalog:document-reveal"}),"reviewed-still","a catalog-treated source document remains a reviewed still");
assert.equal(classifyVisualFill({selectedMediaType:"designed",outcome:"designed-selected",treatmentId:"catalog:chart"}),"catalog-treatment");
const p04DemandSchema=JSON.parse(fs.readFileSync(path.join(root,"build/schemas/P04DemandSetV1.schema.json"),"utf8"));
const p04DemandFixture={schemaVersion:"P04DemandSetV1",episodeId:fixtureEpisode,runId:`run-v1-${"6".repeat(64)}`,summary:{met:0,unmet:0,notNeeded:0,requests:0,elapsedMs:0,budgetSpentMs:0,priorSpentMs:0,budgetRemainingMs:0,budgetIdentity:`sha256:${"5".repeat(64)}`},requirements:[{requirementId:"fixture-requirement",contentClass:"general",tierClass:"general",slots:1,need:1,acceptRate:0.5,acceptRateSource:"declared-default",accepted:0,rejected:0,have:0,expectedAccepts:0,met:false,counts:{footage:0,still:0,designed:0,generated:0,evidenceCard:0}}],gaps:[],notNeeded:[],deferred:[]};
assert.deepEqual(validateSchema(p04DemandFixture,p04DemandSchema),[],"P04 keeps reading the legacy evidenceCard counter on an existing P01-P06 receipt");
p04DemandFixture.requirements[0].counts={footage:0,still:0,designed:0,generated:0};
assert.deepEqual(validateSchema(p04DemandFixture,p04DemandSchema),[],"new P04 demand omits the retired card counter");

const wordAlignment={episodeId:fixtureEpisode,words:[{wordId:"w-card",text:"A",startMs:0,endMs:500,confidence:1}]};
const cardRequirement={opportunityId:"op-card",beatId:"beat-card",kind:"base",requiredness:"MANDATORY",candidateTreatmentIds:["evidence-card"],wordIds:["w-card"]};
const cardInventory={episodeId:fixtureEpisode,candidateHash:hash("card-fixture"),capabilitySnapshotHash:hash("card-capabilities"),terminalGap:[],usable:[{candidateId:"candidate-card",opportunityId:"op-card",kind:"video",treatmentOptions:["evidence-card"]}],capabilitySnapshot:{registryHash:hash("card-capabilities"),treatments:[{id:"evidence-card",status:"qualified"}]},qualifiedTreatmentCoverage:{opportunities:[{opportunityId:"op-card",status:"COVERED"}]}};
assert.throws(()=>baseAllocationUnits({inventory:cardInventory,opportunities:{episodeId:fixtureEpisode,requirements:[cardRequirement]},wordAlignment,candidates:[{candidateId:"candidate-card",mediaType:"video"}]}),/no common qualified candidate\/treatment option/,
  "P07 does not offer a retired evidence-card candidate");

const stillRequirement={opportunityId:"op-still",beatId:"beat-still",kind:"base",requiredness:"MANDATORY",candidateTreatmentIds:["push-in"],wordIds:["w-card"]};
const stillInventory={...cardInventory,usable:[{candidateId:"candidate-still",opportunityId:"op-still",kind:"image",treatmentOptions:[]}],capabilitySnapshot:{registryHash:hash("still-capabilities"),treatments:[{id:"push-in",status:"qualified"}]},capabilitySnapshotHash:hash("still-capabilities"),qualifiedTreatmentCoverage:{opportunities:[{opportunityId:"op-still",status:"COVERED"}]}};
assert.throws(()=>baseAllocationUnits({inventory:stillInventory,opportunities:{episodeId:fixtureEpisode,requirements:[stillRequirement]},wordAlignment,candidates:[{candidateId:"candidate-still",mediaType:"image"}],catalogTreatmentChoices:{"op-still":[{treatmentId:"catalog:camera-move",catalogItemId:"image-treatment-01",assetClasses:["video"]}]}}),/no common qualified candidate\/treatment option/,
  "a reviewed still cannot bind without a qualified catalog image treatment");
assert.throws(()=>baseAllocationUnits({inventory:{...stillInventory,usable:[{...stillInventory.usable[0],kind:"document"}]},opportunities:{episodeId:fixtureEpisode,requirements:[stillRequirement]},wordAlignment,candidates:[{candidateId:"candidate-still",mediaType:"document"}],catalogTreatmentChoices:{"op-still":[{treatmentId:"catalog:document-reveal",catalogItemId:"document-treatment-01",assetClasses:["video"]}]}}),/no common qualified candidate\/treatment option/,
  "a source document cannot bind without a qualified catalog image treatment");

const temp=makeTestTempDir("w755a-generated-illustration-");
try{
  fs.mkdirSync(path.join(temp,"build/config"),{recursive:true});
  fs.copyFileSync(path.join(root,"build/config/generated_image_profile.json"),path.join(temp,"build/config/generated_image_profile.json"));
  const runId=`run-v1-${"7".repeat(64)}`,context={root:temp,episode:fixtureEpisode,runId,jobId:"w755a-image-fixture"};
  const requirement={opportunityId:"op-illustration",requirementId:"op-illustration",beatId:"beat-illustration",kind:"base",requiredness:"optional",claimLevel:"abstract",evidenceRequired:false,actionRequired:false,namedEntityRequired:false,visualPlan:{visualRole:"metaphor",idealShot:"interconnected roots in soil"},sourceSpan:{wordIds:["w-a"]},inventoryQuery:{protectedContext:{mode:"structured",exactQuery:null,entities:[],places:[],eras:[],exclusions:[]}}};
  const catalogOption={qualified:true,treatmentId:"catalog:parallax-depth",catalogItemId:"depth-treatment",assetClasses:["image"],whenToUse:"Parallax camera move over a reviewed or generated still."};
  const workOrderInputs=prepareP08GeneratedIllustrationWorkOrderInputs({context,requirements:[requirement],catalogOptionsByOpportunity:{[requirement.opportunityId]:[catalogOption]}});
  const [generatedResidualId]=Object.keys(workOrderInputs);
  assert(generatedResidualId);
  const frontier={root,runId,requirements:new Map([[requirement.opportunityId,requirement]]),queries:[],providers:new Map(),recordPage(){},checkCandidate:async()=>true};
  const protectedContext=requirement.inventoryQuery.protectedContext;
  const gap={gapId:"gap-illustration",originalRequirement:requirement,completedVariants:[],providersTried:[],rejectionReasons:[],protectedContext,allowableWidening:[]};
  const fallbackLadder=loadFallbackLadderPolicy(root);
  const decision=async()=>({generatedResidualId,terminalCode:"RESOLVED",authoredBy:{provider:"claude-local",model:"claude-opus-5-5",requestId:"fixture-opus"},provider:"claude-local",model:"claude-opus-5-5",routeProvenance:{routeId:"claude-local/claude-opus-5-5"}});
  const resolved=await resolveGaps({gaps:[gap],frontier,opusClient:decision,policy:{wideningSteps:[],estimatedUsd:0.1,maxOutputTokens:1200,opusBudget:{reservationId:"fixture-budget",remainingUsd:1},fallbackLadder,generatedAllowance:1,generatedResidualIds:[generatedResidualId],generatedResidualOptions:[{generatedResidualId,opportunityId:requirement.opportunityId,treatmentId:catalogOption.treatmentId,catalogItemId:catalogOption.catalogItemId}]}});
  assert.equal(resolved.resolutions[0].selectedGeneratedResidualId,generatedResidualId,"P08 selects the enumerated generated illustration after an empty source frontier");
  assert.throws(()=>assertRequiredGapResolutions({slots:[{opportunityId:requirement.opportunityId}],resolutions:[],requirements:[requirement]}),/would end with no bound visual fill/);
  assert.equal(workOrderInputs[generatedResidualId].visualLabel,"illustration");
  assert.equal(workOrderInputs[generatedResidualId].claimsRealPhoto,false);
  const packet=JSON.parse(fs.readFileSync(path.join(temp,workOrderInputs[generatedResidualId].packetFile),"utf8"));
  assert.equal(packet.generationRoute,"codex-in-house");
  assert.equal(packet.imageModel,"gpt-image-2");
  assert.equal(packet.realPhotoClaim,false);
  assert.equal(packet.treatmentId,catalogOption.treatmentId);
  assert.equal(countP08GeneratedIllustrations(resolved.resolutions,workOrderInputs),1);
  const workOrders=planP08TransparentImageWorkOrders({context,resolutions:resolved.resolutions,workOrderInputs});
  assert.equal(workOrders.length,1);
  assert.equal(workOrders[0].type,"GENERATE_TRANSPARENT_IMAGE");
  assert.equal(workOrders[0].inputs.illustration.visualLabel,"illustration");
  assert.equal(workOrders[0].inputs.illustration.claimsRealPhoto,false);
  assert.equal(workOrders[0].inputs.illustration.treatmentId,catalogOption.treatmentId);
  const set={schemaVersion:"PGapResolutionSetV1",episodeId:fixtureEpisode,runId,items:resolved.resolutions,generatedIllustrationCount:1};
  const gapSetSchema=JSON.parse(fs.readFileSync(path.join(root,"build/schemas/PGapResolutionSetV1.schema.json"),"utf8"));
  assert.deepEqual(validateSchema(set,gapSetSchema),[]);
}finally{removeTempDirSafe(temp);}

const census=spawnSync(process.execPath,[path.join(root,"build/tools/test_w753c_wiring_census.mjs")],{cwd:root,encoding:"utf8",windowsHide:true});
assert.equal(census.status,0,`wiring census failed:\n${census.stdout}\n${census.stderr}`);
console.log("W755a fill ladder tests passed");
