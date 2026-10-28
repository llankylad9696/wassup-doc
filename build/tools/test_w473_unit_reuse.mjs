import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {runDiscoveryFrontier} from "./lib/provider_frontier.mjs";
import {p04DiscoveryReuseIdentity} from "./lib/p_media_adapters.mjs";
import {buildQueryVariant,loadProviderContract} from "./lib/provider_contracts.mjs";
import {recoverPInventory} from "./lib/p_gap_recovery.mjs";
import {buildPRecoveryDecision,validatePRecoveryDecision} from "./lib/p_inventory_recovery.mjs";
import {openCheckpointStore} from "./lib/checkpoint_store.mjs";
import {allocateWithSeparateCheckpoints as allocateWithSeparateCheckpointsWithRhythm} from "./p07_allocate.mjs";
import {createLunaTransportFixture} from "./fixtures/p_luna_transport_fixture.mjs";
import {runLunaCompletion} from "./lib/p_luna_routes.mjs";
import {buildPChapterInputIndex,chapterRenderDependencyHash,validatePChapterInputIndex} from "./lib/p_chapter_inputs.mjs";
import {renderPChapterSet,validateChapterManifest} from "./p11_render_chapters.mjs";
import {loadDeliveryProfile} from "./lib/delivery_profiles.mjs";
import {preparePMediaObservationPackets,runPMediaObservationPackets,validatePMediaObservationCoverage} from "./lib/p_media_observation_packets.mjs";
import {reuseValueHash} from "./lib/reuse_identity.mjs";
import {adaptIndependentDeliveryQa} from "./lib/p_delivery_adapters.mjs";
import {validatePActualMediaReviewRecord} from "./lib/p_actual_media_review.mjs";
import {assertFixtureEpisode,FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {loadEditRhythmPolicy} from "./lib/edit_rhythm.mjs";

// Boundary fixtures only: no stage receipt is manufactured, no channel is copied,
// and no subprocess/network transport is used. Real owners validate all outputs.
const base=process.cwd(),tmp=path.join(base,".tmp","w473");fs.mkdirSync(tmp,{recursive:true});
process.env.TEMP=tmp;process.env.TMP=tmp;process.env.TMPDIR=tmp;
const episode=assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);
const loadedRhythmPolicy=loadEditRhythmPolicy(process.cwd()).policy,fixtureRhythmPolicy={...loadedRhythmPolicy,rest:{...loadedRhythmPolicy.rest,heavyIntensityThreshold:2},treatments:{...loadedRhythmPolicy.treatments,graphicCategories:[],heavyCategories:[],textTreatmentPatterns:[],animatedTreatmentPatterns:[]}};
const fixtureRhythmPlan=args=>{const requirements=Array.isArray(args?.opportunities)?args.opportunities:args?.opportunities?.requirements||[],ids=[...new Set([...requirements.map(row=>row.beatId),...(args?.baseAllocation?.beats||[]).map(row=>row.beatId)].filter(Boolean))];return {schemaVersion:"EditRhythmPlanV1",heroBeatIds:ids,sections:[{sectionId:"fixture",startMs:0,endMs:1_000_000_000,heroBeatIds:ids,graphicsBudget:{overlaysPerMinute:1_000_000,signatureTreatmentsPerSection:1_000_000},intensityCurve:ids.map(beatId=>({beatId,intensity:0})),restWindows:[]}]};};
const allocateWithSeparateCheckpoints=args=>allocateWithSeparateCheckpointsWithRhythm({rhythmPlan:args.rhythmPlan||fixtureRhythmPlan(args),rhythmPolicy:args.rhythmPolicy||fixtureRhythmPolicy,...args});
const sha=value=>crypto.createHash("sha256").update(value).digest("hex"),runId=`run-v1-${sha("W473")}`;
const fresh=name=>fs.mkdtempSync(path.join(tmp,`${name}-`));
const save=(root,file,bytes)=>{const target=path.join(root,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);return {path:file,sha256:sha(bytes)};};
const writeBoundChapterMix=(root,chapterId)=>{const relative=`videos/${episode}/chapters/${chapterId}/chapter_mix.wav`,mix=save(root,relative,Buffer.from(`synthetic audio mix ${chapterId}`)),receipt={path:relative,outputHash:mix.sha256,durationMs:1000,sampleRateHz:48000,channels:2},receiptHash=sha(JSON.stringify(receipt));save(root,`videos/${episode}/chapters/${chapterId}/manifest.json`,JSON.stringify({schemaVersion:"PChapterManifestV1",episodeId:episode,chapterId,audioMixHash:mix.sha256,audioReceipt:receipt})+"\n");return `<audio id="chapter-mix-${chapterId}" data-mix-sha256="${mix.sha256}" data-mix-receipt-sha256="${receiptHash}" src="chapter_mix.wav"></audio>`;};
function snapshot(root){const result={};if(!fs.existsSync(root))return result;for(const entry of fs.readdirSync(root,{withFileTypes:true})){const file=path.join(root,entry.name);if(entry.isDirectory())for(const [name,bytes] of Object.entries(snapshot(file)))result[`${entry.name}/${name}`]=bytes;else result[entry.name]=fs.readFileSync(file).toString("base64");}return result;}
function retained(before,after){for(const [file,bytes] of Object.entries(before))assert.equal(after[file],bytes,`retained bytes changed: ${file}`);}

test("P04 provider pages: 3 -> 0 -> 1, retained page rows remain identical",async()=>{
 const root=fresh("p04");try{
  const contract=loadProviderContract(base,"fixture-local"),requirements=[0,1,2].map(i=>({requirementId:`req-${i}`,description:`unit ${i}`}));
  const queries=requirements.map(row=>buildQueryVariant({contract,query:row.description,requirementId:row.requirementId}));let calls=0;
  const provider={adapterFingerprint:sha("adapter"),corpusFingerprint:sha("corpus"),credentialFingerprint:sha("credential"),searchPage:async()=>{calls++;return {rawResponseHash:sha(`page-${calls}`),page:{cursor:null,nextCursor:null},candidates:[]};}};
  const run=()=>runDiscoveryFrontier({root,runId,reuseIdentity:p04DiscoveryReuseIdentity(),requirements,queries,providers:{"fixture-local":provider}});
  const first=await run();assert.equal(calls,3);const second=await run();assert.equal(calls,3);assert.deepEqual(second.queryLedger,first.queryLedger);
  requirements[1].description="changed unit";const third=await run();assert.equal(calls,4);
  for(const id of ["req-0","req-2"])assert.deepEqual(third.queryLedger.filter(row=>row.requirementId===id),first.queryLedger.filter(row=>row.requirementId===id));
  provider.adapterFingerprint=sha("adapter v2");await run();assert.equal(calls,7,"adapter change invalidates each dependent page");
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("P06 recovery: 3 -> 0 -> 1; rebind deterministic decisions, retain acquired outputs",async()=>{
 const root=fresh("p06");try{
  const contract=loadProviderContract(base,"fixture-local"),gaps=[0,1,2].map(i=>({opportunityId:`gap-${i}`,inventoryQuery:{protectedContext:{mode:"exact-query",exactQuery:`media ${i}`,entities:[],places:[],eras:[],exclusions:[]}}}));
  const inputs={queries:[],candidateLedger:[],options:[],discoveredCandidates:[],checks:[],contexts:[],candidates:[],calls:[]};
  for(const gap of gaps){inputs.checks.push({requirementId:gap.opportunityId,candidateId:`candidate-${gap.opportunityId}`,checkedPair:{candidateHash:sha(gap.opportunityId)}});inputs.calls.push({requirementHash:`sha256:${reuseValueHash(gap)}`,candidateHash:sha(gap.opportunityId)});}
  let calls=0;const qualification={acceptedIdentityDigest:sha("qualified")},context={root,episode,runId,policy:{},checkpointStore:openCheckpointStore({root,runId}),services:{}};
  let p05ReceiptHash=sha("p05-a"),frontierHash=sha("p04-a");
  const evidence=()=>({p05ReceiptHash,inputManifestHashes:[`sha256:${sha(p05ReceiptHash)}`],qualification,dependencyInputs:inputs});
  context.services.p06GapRecovery=async request=>request.gaps.map(gap=>{
   calls++;const priorVariant=buildQueryVariant({contract,query:gap.inventoryQuery.protectedContext.exactQuery,requirementId:gap.opportunityId}),resultVariant=buildQueryVariant({contract,query:`${priorVariant.query} widened`,requirementId:gap.opportunityId});
   const sourceCheckedPairs=inputs.checks.filter(row=>row.requirementId===gap.opportunityId),sourceRelevanceReceipts=inputs.calls.filter(row=>row.requirementHash===`sha256:${reuseValueHash(gap)}`);
   const details={priorVariant,resultVariant,sourceCheckedPairs,sourceRelevanceReceipts,adapterFingerprint:sha("adapter"),protectedContextQualificationHash:sha("protected")};
   const decision=buildPRecoveryDecision({context,requirement:gap,round:request.round,frontierHash:request.frontierHash,...request.currentEvidence,...details});
   return {gapId:gap.opportunityId,disposition:"RESOLVED",actualDecisionReceipt:decision,decisions:[decision],decisionEvidence:[details],...details,candidates:[{candidateId:`recovered-${gap.opportunityId}`,contentHash:sha(gap.opportunityId)}]};
  });
  const run=async()=>{const out=await recoverPInventory({context,gaps,round:1,frontierHash,currentEvidence:evidence()});for(const row of out.results)out.persistGapResult(row.gapId,{candidates:row.candidates,checks:[{requirementId:row.gapId,decision:"ACCEPT"}]});return out;};
  const first=await run();assert.equal(calls,3);const files=snapshot(path.join(root,"build"));await run();assert.equal(calls,3);retained(files,snapshot(path.join(root,"build")));
  inputs.checks[1].changed="new P05 evidence";p05ReceiptHash=sha("p05-b");frontierHash=sha("p04-b");const changed=await run();assert.equal(calls,4);retained(files,snapshot(path.join(root,"build")));
  for(const i of [0,2]){assert.deepEqual(changed.results[i].checkpointResult.candidates,first.results[i].candidates);const row=changed.results[i];assert.equal(validatePRecoveryDecision(row.actualDecisionReceipt,{context,requirement:gaps[i],round:1,frontierHash,...evidence(),...row.decisionEvidence[0]}).ok,true);}
  const secondRound=await recoverPInventory({context,gaps:[gaps[0]],round:2,frontierHash,currentEvidence:evidence()});
  secondRound.persistGapResult(gaps[0].opportunityId,{candidates:secondRound.results[0].candidates,checks:[{requirementId:gaps[0].opportunityId}]});assert.equal(calls,5);
  await run();await recoverPInventory({context,gaps:[gaps[0]],round:2,frontierHash,currentEvidence:evidence()});assert.equal(calls,5,"both bounded rounds replay without acquisition");
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("P07 parts: 3 -> 0 -> 1; partial failure retains prior independently reviewed parts",async()=>{
 const fixture=createLunaTransportFixture({taskName:"p07-independent-review",base}),{root,context}=fixture;
 try{
  const words=[0,1,2].map(i=>({wordId:`w-${String(i+1).padStart(6,"0")}`,text:`unit ${i}`,startMs:i*1000,endMs:(i+1)*1000,confidence:1}));
  const alignment={artifactType:"NarrationAlignmentV1",schemaVersion:"1.0.0",audio:{sha256:sha("audio"),durationMs:3000,sampleRateHz:48000},words,chapters:words.map((word,i)=>({chapterId:`chapter-${i}`,startMs:word.startMs,endMs:word.endMs,startWordId:word.wordId,endWordId:word.wordId})),provenance:{source:"S05",retained:true,sourceArtifactPath:`videos/${fixture.episode}/build/transcript/audio.json`,sourceArtifactHash:sha("source"),adapter:"narration-alignment-v1",adapterVersion:"1.0.0",engineCommit:"a".repeat(40),inputFingerprint:sha("alignment")}};
  const opportunities=words.map((word,i)=>({opportunityId:`op-${i}`,beatId:`beat-${i}`,kind:"base",requiredness:"MANDATORY",candidateTreatmentIds:["push"],wordIds:[word.wordId]}));
  const inventory={episodeId:fixture.episode,candidateHash:sha("inventory"),capabilitySnapshotHash:sha("cap"),capabilitySnapshot:{registryHash:sha("cap"),treatments:[{id:"push",status:"qualified"}]},usable:opportunities.map((op,i)=>({opportunityId:op.opportunityId,candidateId:`candidate-${i}`,treatmentOptions:["push"]})),terminalGap:[]};
  let baseCalls=0,overlayCalls=0,reviewCalls=0;
  const baseClient=async request=>{baseCalls++;const payload=JSON.parse(request.userText);return {text:JSON.stringify({beats:payload.options.map(row=>({beatId:row.beatId,...row.options[0],opportunityIds:row.opportunityIds,rationale:"The verified image fits this narration and provides clear visual continuity.",fallbackChain:[],parameterOptions:[]}))}),authoredBy:{provider:"claude-local",model:"claude-opus-5-5",requestId:request.requestId}};};
  const overlayClient=async request=>{overlayCalls++;return {text:'{"selectedOptionIds":[]}',authoredBy:{provider:"claude-local",model:"claude-opus-5-5",requestId:request.requestId}};};
  const review=async args=>{reviewCalls++;const producer=(args.overlays||args.allocation).opusDecisionReceipt;
   const result=await runLunaCompletion({context,taskName:"p07-independent-review",routing:fixture.config,input:{systemText:"Review allocation",userText:JSON.stringify({scope:args.scope,inputHash:args.inputHash}),logicalUnitId:args.inputHash},transport:async()=>({text:'{"verdict":"PASS","findings":[]}',provider:"codex-subscription",transport:"codex-exec",accountId:"codex-a",modelUsed:"gpt-6-luna",returnedModel:"gpt-6-luna",sessionId:`review-session-${reviewCalls}`,requestId:`review-request-${reviewCalls}`,responseId:`review-response-${reviewCalls}`,usage:{available:false}})});
   assert.ok(result.routeEvidence,JSON.stringify(result));const route=result.routeEvidence;
   return {episodeId:fixture.episode,runId:context.runId,scope:args.scope,producerIdentity:{sessionId:producer.requestId,requestId:producer.requestId},reviewerIdentity:{sessionId:route.sessionId,requestId:route.requestId},routeEvidence:route,inputHashes:{allocation:`sha256:${args.inputHash}`},verdict:"PASS"};
  };
  const args={root,episodeId:fixture.episode,runId:context.runId,stageRunId:"attempt",inventory,opportunities,wordAlignment:alignment,baseClient,overlayClient,opusBudget:{remainingUsd:100,estimatedUsd:.1,reservationId:"test-budget"},context,reviewAllocation:review,reviewOverlays:review};
  const first=await allocateWithSeparateCheckpoints(args);assert.equal(baseCalls,3);assert.equal(overlayCalls,1);const dir=path.join(root,`build/runtime/pipeline/${fixture.episode}/runs/${context.runId}/allocation/parts`),files=snapshot(dir);
  await allocateWithSeparateCheckpoints(args);assert.deepEqual([baseCalls,overlayCalls,reviewCalls],[3,1,4]);
  opportunities[1].intent="changed chapter";inventory.candidateHash=sha("global inventory update");alignment.provenance.inputFingerprint=sha("global alignment update");
  const changed=await allocateWithSeparateCheckpoints(args);assert.equal(baseCalls,4);assert.equal(overlayCalls,1);assert.equal(reviewCalls,5);retained(files,snapshot(dir));
  for(const i of [0,2])assert.deepEqual(changed.allocation.beats[i],first.allocation.beats[i]);
  const options=words.map((word,i)=>({optionId:`overlay-${i}`,beatId:`beat-${i}`,selectedCandidateId:`candidate-${i}`,treatmentId:"lower-third",kind:"lower-third",requiresTracking:false,startWordId:word.wordId,endWordId:word.wordId,cooldownGroup:`identity-${i}`,entityId:`entity-${i}`}));
  args.overlayOptions=options;await allocateWithSeparateCheckpoints(args);assert.equal(overlayCalls,4);
  const overlayFiles=snapshot(dir);await allocateWithSeparateCheckpoints(args);assert.equal(overlayCalls,4);
  options[1].entityId="changed-entity";await allocateWithSeparateCheckpoints(args);assert.equal(overlayCalls,5);retained(overlayFiles,snapshot(dir));
  args.variety={profile:{schemaVersion:"StoryboardVarietyProfileV1",profileHash:sha("variety"),treatments:{push:{family:"fixture",variationCaps:null}}},signatureOpportunityIds:[],fairUseCandidateIds:[]};
  const beforeVariety=baseCalls;const varietyFirst=await allocateWithSeparateCheckpoints(args);assert.equal(baseCalls,beforeVariety+3);
  await allocateWithSeparateCheckpoints(args);assert.equal(baseCalls,beforeVariety+3);
  const varietyFiles=snapshot(dir);opportunities[1].intent="variety mutation";const varietyChanged=await allocateWithSeparateCheckpoints(args);assert.equal(baseCalls,beforeVariety+5,"variety recomputes changed part and its suffix only");assert.deepEqual(varietyChanged.allocation.beats[0],varietyFirst.allocation.beats[0]);retained(varietyFiles,snapshot(dir));
  opportunities[2].intent="interrupted chapter";await assert.rejects(()=>allocateWithSeparateCheckpoints({...args,baseClient:async()=>{throw new Error("offline");}}),/offline/);retained(files,snapshot(dir));
 }finally{fixture.cleanup();}
});

test("P11 real chapter compiler and renderer boundary: 3 -> 0 -> 1, exact retained media",async()=>{
 const root=fresh("p11");try{
  save(root,"build/config/delivery_profiles.json",fs.readFileSync(path.join(base,"build/config/delivery_profiles.json")));
  const context={root,episode,runId,stageRunId:"render-attempt",contextHash:sha("context"),deliveryProfile:loadDeliveryProfile(root),services:{decodeAudioChild:()=>({status:0,stdout:"",stderr:"mean_volume: -21.1 dB\nmax_volume: -2.0 dB"})}};
  const alignment={provenance:{inputFingerprint:sha("alignment")},audio:{durationMs:3000,sampleRateHz:48000,channels:2}};
  const binding={audioInput:{audioPath:"assets/narration.wav",audioSha256:sha("narration"),durationMs:3000,sampleRateHz:48000,channels:2,sourceStartMs:0},chapterWordSpans:[0,1,2].map(i=>({chapterId:`chapter-${i}`,startMs:i*1000,endMs:(i+1)*1000,startWordId:`w-${i}`,endWordId:`w-${i}`}))};
  const assetManifest={assets:[0,1,2].map(i=>({assetId:`asset-${i}`,kind:"image",...save(root,`assets/${i}.png`,`image ${i}`),sourceHash:sha(`image ${i}`),rightsReceiptHash:sha(`rights ${i}`)}))};
  const graph={graphHash:sha("graph-a"),nodes:assetManifest.assets.map((asset,i)=>({nodeId:`node-${i}`,kind:"visual",beatId:`beat-${i}`,assetId:asset.assetId,sourceHash:asset.sourceHash,rightsReceipt:asset.rightsReceiptHash,treatmentId:"still-motion",treatmentParameters:{zoom:1},wordStartMs:i*1000,wordEndMs:(i+1)*1000,rendererDependencies:[]}))};
  let closure={closureHash:sha("closure-a")},calls=0;
  const run=async()=>{const built=buildPChapterInputIndex({context,renderGraph:graph,assetClosure:closure,alignment,alignmentBinding:binding,deliveryProfile:context.deliveryProfile,assetManifest});assert.equal(validatePChapterInputIndex(built.index,{children:built.children,context}).ok,true);
   const compositions=built.children.map(({payload:child},i)=>{const dir=`videos/${episode}/chapters/${child.chapterId}`,audio=writeBoundChapterMix(root,child.chapterId);save(root,`${dir}/index.html`,`<img src="${path.relative(path.join(root,dir),path.join(root,child.assets[0].path)).replaceAll("\\","/")}"><div>${JSON.stringify(child.overlays)}</div>${audio}`);save(root,`${dir}/p`,JSON.stringify({inputHash:built.index.chapters[i].sha256,graphHash:graph.graphHash}));return {chapterId:child.chapterId,inputHash:built.index.chapters[i].sha256,chapterDependencyHash:chapterRenderDependencyHash(child),durationMs:1000,presentationStartMs:child.presentationStartMs,presentationEndMs:child.presentationEndMs};});
   return renderPChapterSet({context:{...context,renderGraphHash:graph.graphHash},compositions,issueGrant:()=>({stageRunId:context.stageRunId,parentRunId:context.stageRunId,env:{HYPERFRAMES_HANDOFF_TOKEN:"fixture"}}),consumeGrant:()=>true,renderSessionFactory:async()=>({cliSha256:sha("renderer"),render:async args=>{assert.equal(args.gpu,true);calls++;fs.writeFileSync(args.outputPath,`render call ${calls}`);return {};},close:async()=>{}}),probeChild:()=>({status:0,stdout:JSON.stringify({streams:[{codec_type:"video",codec_name:"h264",r_frame_rate:"30/1",width:1920,height:1080},{codec_type:"audio",codec_name:"aac",duration:"1"}],format:{duration:"1"}})})});
  };
  const first=await run();assert.equal(calls,3);await run();assert.equal(calls,3);
  graph.nodes[1].treatmentParameters.zoom=1.1;graph.graphHash=sha("graph-b");closure={closureHash:sha("closure-b")};alignment.provenance.inputFingerprint=sha("alignment-b");const changed=await run();assert.equal(calls,4);
  for(const i of [0,2]){assert.equal(changed[i].sha256,first[i].sha256);assert.equal(changed[i].reused,true);}
  const validation=validateChapterManifest({root,episode,manifest:{episode,chapters:changed.map(row=>({id:row.chapterId,dur:1}))}});
  assert.equal(validation.ok,true,validation.errors.join("; "));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

function wav(){const bytes=Buffer.alloc(76);bytes.write("RIFF");bytes.writeUInt32LE(68,4);bytes.write("WAVEfmt ",8);bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);bytes.writeUInt32LE(16000,24);bytes.writeUInt32LE(32000,28);bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34);bytes.write("data",36);bytes.writeUInt32LE(32,40);return bytes;}
test("P12 actual-media packet owner: 3 -> 0 -> 1; full current coverage with retained observations",async()=>{
 const root=fresh("p12");try{
  const producer={provider:"engine",model:"p-stage-runtime",sessionId:runId,requestId:`${runId}:P11`},packets=[0,1,2].map(i=>({itemId:`chapter:${i}`,...save(root,`media/${i}.mp4`,`rendered ${i}`),mediaType:"video/mp4",framePackets:[{...save(root,`media/${i}.jpg`,Buffer.from([255,216,i,255,217])),mediaType:"image/jpeg"}],audioStems:[{...save(root,`media/${i}.wav`,wav()),mediaType:"audio/wav",source:"P11-audited-chapter-audio"}]}));
  let calls=0;const observerFactory=()=>({inspect:()=>({status:"PASS",qualificationRefs:[sha("qualification")]}),observe:async req=>{
   calls++;const responseId=`response-${calls}`,stamp="2026-10-10T00:00:00.000Z";
   return {ok:true,observation:{schemaVersion:1,requestId:req.requestId,itemId:req.itemId,observations:req.promptQuestions.map(q=>({questionId:q.questionId,mediaIds:q.mediaIds,answer:"Observed fixture media."})),verdict:"PASS",findings:[],mayAccept:false},evidence:{schemaVersion:1,adapterId:"gemini-generate-content-image-audio-v1",adapterHash:sha("adapter"),model:"gemini-3.5-flash-lite",provider:"gemini",endpoint:"generateContent",requestId:req.requestId,providerResponseId:responseId,requestBodySha256:reuseValueHash(req),responseBodySha256:sha(responseId),promptSha256:sha("prompt"),responseSchemaSha256:sha("schema"),media:[...req.frames,...req.audio].map((f,i)=>({mediaId:f.mediaId,mimeType:f.mimeType,sha256:f.sha256,byteLength:fs.statSync(path.join(root,f.path)).size,partIndex:i+1})),producer,reviewer:{provider:"gemini",model:"gemini-3.5-flash-lite",providerProjectKeyBucket:"fixture",requestId:req.requestId,providerResponseId:responseId,sessionId:null},qualificationFingerprint:sha("qualification"),spendAuthorityHash:sha("authority"),finishReason:"STOP",usage:{available:false},startedAt:stamp,completedAt:stamp,mayAccept:false}};
  }});
  const run=async()=>{const manifest=preparePMediaObservationPackets({root,episode,runId,scope:"P12_CHAPTERS",packets,producer});const result=await runPMediaObservationPackets({root,manifest,observerFactory});assert.equal(result.status,"COMPLETE");const checked=validatePMediaObservationCoverage({root,manifest,result});assert.equal(checked.ok,true,checked.errors.join("; "));return result;};
  const first=await run();assert.equal(calls,3);const files=snapshot(path.join(root,"build"));await run();assert.equal(calls,3);retained(files,snapshot(path.join(root,"build")));
  Object.assign(packets[1],save(root,"media/1.mp4","changed chapter"));const changed=await run();assert.equal(calls,4);retained(files,snapshot(path.join(root,"build")));
  for(const i of [0,2])assert.deepEqual(changed.unitResults[i],first.unitResults[i]);
  fs.appendFileSync(path.join(root,packets[0].framePackets[0].path),"tamper");await assert.rejects(run,/hash mismatch/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});



test("P12 native QA: independently authenticated chapter reviews merge 3 -> 0 -> 1",async()=>{
 const fixture=createLunaTransportFixture({taskName:"p12-independent-review",base}),{context,root}=fixture;
 context.stageRunId="qa-attempt";
 const producerIdentity={provider:"engine",model:"p-stage-runtime",sessionId:context.runId,requestId:`${context.runId}:P11`};
 const items=[0,1,2].map(i=>({itemId:`chapter:${i}`,sha256:sha(`chapter ${i}`),kind:"video"}));let calls=0;
 try{
  const reviewer=async({scope,mediaManifest})=>{
   calls++;const findings=mediaManifest.items.map(item=>({itemId:item.itemId,code:"REVIEWED",severity:"info",evidenceRefs:[]}));
   const result=await runLunaCompletion({context,taskName:"p12-independent-review",routing:fixture.config,input:{systemText:"Review current chapter",userText:JSON.stringify({scope,mediaManifest,producerIdentity})},transport:async()=>({text:JSON.stringify({verdict:"PASS",findings}),provider:"codex-subscription",transport:"codex-exec",accountId:"codex-a",modelUsed:"gpt-6-luna",returnedModel:"gpt-6-luna",sessionId:`qa-session-${calls}`,requestId:`qa-request-${calls}`,responseId:`qa-response-${calls}`,usage:{available:false}})});
   const receipt=result.routeEvidence;assert.ok(receipt,JSON.stringify(result));
   return {episodeId:context.episode,runId:context.runId,scope,reviewId:`review-${receipt.requestId}`,producerIdentity,reviewerIdentity:{provider:receipt.provider,model:receipt.selectedModel,sessionId:receipt.sessionId,requestId:receipt.requestId,accountId:receipt.accountId,transport:receipt.transport},route:{provider:receipt.provider,model:receipt.selectedModel,transport:receipt.transport,accountId:receipt.accountId,reasoningEffort:receipt.reasoningEffort},routeEvidence:receipt,inputHashes:{media:`sha256:${reuseValueHash(mediaManifest)}`},observedMediaHashes:mediaManifest.items.map(item=>`sha256:${item.sha256}`),findings,verdict:"PASS",requestId:receipt.requestId,responseId:receipt.responseId,usage:{available:false},reviewedAt:receipt.completedAt};
  };
  const run=()=>adaptIndependentDeliveryQa({context,scope:"P12_CHAPTERS",mediaManifest:{items},reviewer,producerIdentity});
  const first=await run();assert.equal(calls,3);const files=snapshot(path.join(root,"build/runtime/qa_reuse"));await run();assert.equal(calls,3);retained(files,snapshot(path.join(root,"build/runtime/qa_reuse")));
  items[1].sha256=sha("changed chapter");const changed=await run();assert.equal(calls,4);retained(files,snapshot(path.join(root,"build/runtime/qa_reuse")));
  const check=validatePActualMediaReviewRecord({context,scope:"P12_CHAPTERS",review:changed,items,producerIdentity});assert.equal(check.ok,true,check.errors.join("; "));
  for(const id of ["chapter:0","chapter:2"])assert.equal(changed.inputHashes[`chapterReview/${id}`],first.inputHashes[`chapterReview/${id}`]);
  const finalItems=[{itemId:"assembled-final",sha256:sha("whole final"),kind:"video"}];
  const finalRun=()=>adaptIndependentDeliveryQa({context,scope:"P12_FINAL",mediaManifest:{items:finalItems},reviewer,producerIdentity});
  await finalRun();assert.equal(calls,5);await finalRun();assert.equal(calls,5);finalItems[0].sha256=sha("changed whole final");await finalRun();assert.equal(calls,6,"final QA remains bound to the complete assembled final");
  const bad=structuredClone(changed);bad.findings.pop();assert.equal(validatePActualMediaReviewRecord({context,scope:"P12_CHAPTERS",review:bad,items,producerIdentity}).ok,false);
 }finally{fixture.cleanup();}
});
