import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {computeRegistryHash} from "./lib/capability_registry.mjs";
import {loadPlatformCompliance} from "./lib/platform_compliance.mjs";
import {renderGraphHash} from "./lib/render_graph.mjs";
import {lockAndCompileStoryboard,assertP10Originality} from "./p10_lock_compile.mjs";
import {buildPChapterInputIndex} from "./lib/p_chapter_inputs.mjs";
import {emitPChapter} from "./lib/p_render_adapters.mjs";
import {syntheticLabelsForGraph} from "./lib/synthetic_labels.mjs";
import {validateP10PlatformCompliance} from "./lib/p_stage_gates/P10.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../.."),episode=assertFixtureEpisode("EP"+9+"01","create W688c P10 compliance fixture"),hash=value=>crypto.createHash("sha256").update(value).digest("hex"),rightsReceipt="3".repeat(64),marker="4".repeat(64);
const registry=JSON.parse(fs.readFileSync(path.join(root,"build/config/treatment_registry.json"),"utf8")),policy=loadPlatformCompliance({root,profile:{channelId:"titanic-works"}}).policy;
const alignmentFor=durationMs=>({audio:{durationMs},words:[{wordId:"w-000001",text:"The scene is recreated.",startMs:0,endMs:durationMs}],provenance:{inputFingerprint:hash("alignment")}});
const compile=({candidateId,assetId,kind="image",providerId,sourceType,generated=false,durationMs=12000})=>{
  const sourceHash=hash(`${assetId}:source`),allocation={schemaVersion:"StoryboardAllocationV1",episodeId:episode,allocationId:`alloc-${assetId}`,beats:[{beatId:`beat-${assetId}`,wordStartMs:0,wordEndMs:durationMs,candidateId,treatmentId:"still-motion",opportunityIds:[`opp-${assetId}`],rationale:"fixture visual span",fallbackChain:[],parameterOptions:[],opusDecisionReceipt:{provider:"claude-local",model:"claude-opus-5-5",requestId:`opus-${assetId}`,budgetReservationId:`budget-${assetId}`,decisionHash:"a".repeat(64)}}],opusDecisionReceipt:{provider:"claude-local",model:"claude-opus-5-5",requestId:`opus-${assetId}`,budgetReservationId:`budget-${assetId}`,decisionHash:"a".repeat(64)}};
  const overlays={schemaVersion:"OverlayResolutionV1",episodeId:episode,resolutionId:`overlay-${assetId}`,baseAllocationHash:renderGraphHash(allocation),wordAlignmentHash:marker,overlays:[],opusDecisionReceipt:{provider:"claude-local",model:"claude-opus-5-5",requestId:`overlay-${assetId}`,decisionHash:"b".repeat(64)}};
  const audio={schemaVersion:"MusicPlanV2",planId:`music-${assetId}`,allocationHash:renderGraphHash(allocation),audioOptionsHash:marker,alignmentHash:marker,silencePolicy:"policy-bound-intentional-silence",cues:[]};
  const assetManifest={schemaVersion:"AssetMaterializationManifestV1",episodeId:episode,runId:"pipeline-run-fixture",assets:[{assetId,candidateId,kind,assetKind:kind,path:`videos/${episode}/_work/pipeline-run-fixture/${assetId}.bin`,sourceHash,rightsReceiptHash:rightsReceipt,geometry:{width:1920,height:1080},providerId,sourceType,generated}]};
  const census={schemaVersion:3,episode,status:"ready",plan:"build/p_plan.json",planSha256:marker,registry:"build/config/provider_registry.json",registrySha256:marker,contracts:"build/config/provider_contracts.json",contractsSha256:marker,providerPreflight:"build/p_preflight.json",providerPreflightSha256:marker,providerDocsAudit:"build/p_docs.json",providerDocsAuditSha256:marker,allocations:[{allocationId:`beat-${assetId}`,beatId:`beat-${assetId}`,status:"ready",candidateId,selectedFileSha256:sourceHash,rightsReceipt,geometry:{width:1920,height:1080,sourceWidth:1920,sourceHeight:1080,aspectRatio:16/9,fit:"cover"}}],generatedAt:"2026-10-03T00:00:00.000Z"};
  census.censusHash=hash(JSON.stringify(Object.fromEntries(Object.entries(census).filter(([key])=>key!=="generatedAt"))));
  const capabilitySnapshot={schemaVersion:"CapabilitySnapshotV1",registryHash:computeRegistryHash(registry),engineCommit:"a".repeat(40),profileId:"fixture",treatments:[{id:"still-motion",status:"qualified",qualificationRefs:["1".repeat(64)],requiredDataKinds:[],rendererDependencies:[],fallbackTreatmentIds:[]}]};
  const compiled=lockAndCompileStoryboard({allocation,overlays,audio,census,capabilitySnapshot,assetManifest,root});
  return {compiled,allocation,overlays,audio,assetManifest,sourceHash,capabilitySnapshot,census};
};

const thirdParty=compile({candidateId:"commons-fixture",assetId:"asset-third-party",providerId:"wikimedia"}),alignment=alignmentFor(12000),thirdPartyGraph=thirdParty.compiled.renderGraph,thirdPartyManifest=thirdParty.assetManifest;
assert.throws(() => assertP10Originality({renderGraph:thirdPartyGraph,assetManifest:thirdPartyManifest,alignment,registry,policy}), error => error.code === "PLATFORM_COMPLIANCE_VIOLATION");
const designed=compile({candidateId:"designed:"+"a".repeat(24),assetId:"asset-designed",kind:"designed",providerId:"designed",durationMs:12000});
const designedGraph=structuredClone(designed.compiled.renderGraph);
designedGraph.nodes[0].contentKind="catalog-segment";
designedGraph.nodes[0].boundEvidenceSlots=[{slotId:"fixture-fact",evidenceRef:marker}];
assert.doesNotThrow(() => assertP10Originality({renderGraph:designedGraph,assetManifest:designed.assetManifest,alignment,registry,policy}),"a catalog segment with bound evidence slots passes P10 originality assessment");

const ai=compile({candidateId:"generated-fixture",assetId:"asset-generated",providerId:"openai",sourceType:"ai-reconstruction",generated:true,durationMs:1000}),aiAlignment=alignmentFor(1000),aiNode=ai.compiled.renderGraph.nodes[0],labels=syntheticLabelsForGraph({renderGraph:ai.compiled.renderGraph,assetManifest:ai.assetManifest,policy});
assert.deepEqual(labels.get(aiNode.assetId),{text:"Recreated with AI",position:"top-left"});
const temp=makeTestTempDir("w688c-p10-compliance-");
try{
  fs.cpSync(path.join(root,"build/config"),path.join(temp,"build/config"),{recursive:true});
  fs.cpSync(path.join(root,"build/intelligence"),path.join(temp,"build/intelligence"),{recursive:true});
  fs.mkdirSync(path.join(temp,"build/treatments"),{recursive:true});
  fs.copyFileSync(path.join(root,"build/treatments/still-motion.mjs"),path.join(temp,"build/treatments/still-motion.mjs"));
  const selectedFile=path.join(temp,ai.assetManifest.assets[0].path);fs.mkdirSync(path.dirname(selectedFile),{recursive:true});fs.writeFileSync(selectedFile,"asset-generated:source");
  const contextHash=hash("P00 context"),audioBytes="retained narration",audioHash=hash(audioBytes),mixBytes="measured chapter mix",mixHash=hash(mixBytes),context={root:temp,episode,runId:"pipeline-run-fixture",stageRunId:"stage-run-fixture",contextHash,profile:{channelId:"titanic-works"},inputHashes:{"build/config/platform_compliance_policy.json":"sha256:"+hash(JSON.stringify(policy))},deliveryProfile:{profile:{video:{width:1920,height:1080,fps:30}}}};
  fs.mkdirSync(path.join(temp,"assets"),{recursive:true});fs.writeFileSync(path.join(temp,"assets/narration.mp3"),audioBytes);fs.writeFileSync(path.join(temp,"assets/chapter-mix.wav"),mixBytes);
  const alignmentBinding={audioInput:{audioPath:"assets/narration.mp3",audioSha256:audioHash,sampleRateHz:48000,channels:2,durationMs:1000,bindingHash:hash("audio binding"),sourceStartMs:0},chapterWordSpans:[{chapterId:"chapter-one",startWordId:"w-000001",endWordId:"w-000001",startMs:0,endMs:1000}]};
  const deliveryProfile={sha256:hash("delivery profile"),profile:{video:{width:1920,height:1080,fps:30}}};context.deliveryProfile=deliveryProfile;
  const chapterSet=buildPChapterInputIndex({context,renderGraph:ai.compiled.renderGraph,assetClosure:ai.compiled.assetClosure,alignment:aiAlignment,alignmentBinding,deliveryProfile,assetManifest:ai.assetManifest,syntheticLabels:labels,chapterDir:"build/runtime/chapters"});
  const chapterInput=chapterSet.children[0].payload;
  assert.deepEqual(chapterInput.assets[0].syntheticLabel,{text:"Recreated with AI",position:"top-left"},"the P10 chapter-input row carries the reconstruction label");
  const gateArgs={context,graph:ai.compiled.renderGraph,assetManifest:ai.assetManifest,alignment:aiAlignment,scriptPackage:{beats:[{narration:"The scene is recreated."}]},children:[chapterInput]};
  assert(!validateP10PlatformCompliance(gateArgs).some(error=>error===`SYNTHETIC_LABEL_MISSING ${aiNode.nodeId}`),"P10 accepts the chapter row with its synthetic label");
  const withoutLabel=structuredClone(chapterInput);delete withoutLabel.assets[0].syntheticLabel;
  assert(validateP10PlatformCompliance({...gateArgs,children:[withoutLabel]}).includes(`SYNTHETIC_LABEL_MISSING ${aiNode.nodeId}`),"P10 fails when the generated node's label is removed");
  await emitPChapter({context,renderGraph:ai.compiled.renderGraph,chapterInput,assetManifest:ai.assetManifest,chapterAudio:{path:"assets/chapter-mix.wav",sha256:mixHash,receipt:{outputHash:mixHash,durationMs:1000}}});
  const chapterHtml=fs.readFileSync(path.join(temp,"videos",episode,"chapters","chapter-one","index.html"),"utf8");
  assert.equal([...chapterHtml.matchAll(/data-synthetic-label="true"/g)].length,1,"P11 chapter HTML renders exactly one AI reconstruction label");
  assert.match(chapterHtml,/Recreated with AI/);
  console.log("W688c P10 compliance PASS: 12-second third-party shot blocked, compliant graph accepted, AI label bound/rendered once, and P10 gate rejects a removed label.");
}finally{removeTempDirSafe(temp);}
