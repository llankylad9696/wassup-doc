// W567: P05 visual judge = Haiku on one evidence sheet per candidate, graded IDEAL/SUBSTITUTE/GENERIC/REJECT, cached by
// (sheet bytes, shot), split to stay inside the Haiku cheap band, and wired through checkpointPair without a Luna call.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {resolveHyperframesBinaries} from "./lib/hyperframes_binaries.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {buildP05JudgeSheet,buildP05JudgeRequest,parseP05JudgeAnswer,createP05ClaudeBatchJudge,createP05ClaudeVisualJudge,createP05JudgementCache,p05JudgementKey,p05RelevanceFromVisual,P05_JUDGE_MODEL,P05_GEMINI_JUDGE_MODEL,buildP05GeminiJudgeRequest,P05_GEMINI_ANSWER_SCHEMA,p05CorroborationRule,corroborateP05Assessment,P05_TIEBREAK_MODEL} from "./lib/p05_claude_judge.mjs";
import {loadMomentPolicy,indexVideoScenes,selectMoments} from "./lib/p05_moment_index.mjs";
import {acceptedState,selectP05Wave,createP05Limiter,createP05CandidateGate,createP05RelevanceCoordinator} from "./lib/p05_demand.mjs";
import {checkpointPair} from "./p05_checks.mjs";
import {validateCandidateCheck} from "./lib/candidate_checks.mjs";
import {validatePxx} from "./lib/p_stage_gates.mjs";
import {writePArtifact,readPArtifact} from "./lib/p_stage_runtime.mjs";

const visualSchema=JSON.parse(fs.readFileSync(new URL("../schemas/CandidateCheckV1.schema.json",import.meta.url),"utf8")).properties.visualAssessment;
const validateVisualAssessmentShape=row=>{for(const key of Object.keys(row))assert.ok(visualSchema.properties[key],`visualAssessment.${key} is declared in CandidateCheckV1`);for(const key of Object.keys(row.corroboration||{}))assert.ok(visualSchema.properties.corroboration.properties[key]);if(row.corroboration)assert.ok(visualSchema.properties.corroboration.properties.outcome.enum.includes(row.corroboration.outcome));return true;};
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const ffmpeg=resolveHyperframesBinaries().ffmpegPath;
const root=fs.realpathSync(makeTestTempDir("p05-claude-judge")),episode="EP901",runId=`run-v1-${hash("w567")}`;
try{
  fs.mkdirSync(path.join(root,"build/config"),{recursive:true});
  fs.writeFileSync(path.join(root,"build/config/llm_routing.json"),JSON.stringify({claudeDesktop:{maxInputTokensPerRequest:90000}}));
  fs.writeFileSync(path.join(root,"build/config/p05_demand.json"),JSON.stringify({metadataBands:{strongCoverage:0.67},metadataTiebreak:{cap:60}}));
  const work=path.join(root,"videos",episode,"_work",runId);fs.mkdirSync(work,{recursive:true});
  const make=(file,args)=>{const made=spawnSync(ffmpeg,["-hide_banner","-loglevel","error",...args,"-y",file],{shell:false});assert.equal(made.status,0,String(made.stderr));return file;};
  const still=make(path.join(work,"still.jpg"),["-f","lavfi","-i","color=c=0x336699:s=1280x720","-frames:v","1"]);
  const clip=make(path.join(work,"clip.mp4"),["-f","lavfi","-i","testsrc=s=640x360:r=10:d=8","-pix_fmt","yuv420p"]);
  const long=make(path.join(work,"long.mp4"),["-f","lavfi","-i","color=c=black:s=320x240:r=5:d=30","-f","lavfi","-i","color=c=white:s=320x240:r=5:d=30","-f","lavfi","-i","color=c=0x606060:s=320x240:r=5:d=30","-filter_complex","[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]","-map","[v]","-pix_fmt","yuv420p"]);

  // Evidence sheets: one image per candidate, content-addressed under checks_cache/judge_sheets.
  const s1=(await buildP05JudgeSheet({root,episode,file:still,mediaKind:"image"}));
  assert.equal(s1.layout,"still");assert(Math.max(s1.width,s1.height)<=768);assert(s1.path.includes(path.join("checks_cache","judge_sheets")));
  const s2=(await buildP05JudgeSheet({root,episode,file:clip,mediaKind:"video",durationMs:8000}));
  assert.equal(s2.layout,"three-frames");assert.deepEqual([s2.width,s2.height],[1536,288]);
  assert.equal((await buildP05JudgeSheet({root,episode,file:clip,mediaKind:"video",durationMs:8000})).sha256,s2.sha256,"a sheet is deterministic");
  // Sheet recipe cache (EP001 P05 2026-10-15 replay ran ffmpeg per pair): the same media + recipe reuses the stored sheet; a
  // missing sheet file is rebuilt to the same bytes; a different recipe (duration) is a different sheet.
  const recipes=path.join(root,"build","runtime","pipeline",episode,"checks_cache","judge_sheet_recipes");
  assert(fs.existsSync(recipes)&&fs.readdirSync(recipes).length>=2,"each built sheet records its recipe");
  const t0=performance.now(),cachedSheet=(await buildP05JudgeSheet({root,episode,file:clip,mediaKind:"video",durationMs:8000})),warmMs=performance.now()-t0;
  assert.deepEqual(cachedSheet,s2,"a cached recipe returns the stored sheet");assert(warmMs<500,`cached sheet took ${warmMs.toFixed(0)} ms (no ffmpeg)`);
  fs.rmSync(s2.path);assert.equal((await buildP05JudgeSheet({root,episode,file:clip,mediaKind:"video",durationMs:8000})).sha256,s2.sha256,"a missing sheet file is rebuilt");
  assert.notEqual((await buildP05JudgeSheet({root,episode,file:clip,mediaKind:"video",durationMs:4000})).sha256,s2.sha256,"the recipe binds the frame times");
  const policy=loadMomentPolicy(),longBytes=fs.readFileSync(long),index=indexVideoScenes({root,episode,file:long,sourceHash:hash(longBytes),durationMs:90000,policy});
  const s3=(await buildP05JudgeSheet({root,episode,file:long,mediaKind:"video",durationMs:90000,scenes:index.scenes,sceneDir:index.dir}));
  assert.equal(s3.layout,"scene-grid");assert.deepEqual(s3.sceneIndexes,[0,1,2]);

  const requirement={opportunityId:"powerhouse",purpose:"show the plant",visualPlan:{visualRole:"location",idealShot:"Hoover Dam powerhouse interior",subject:"generators",place:"Hoover Dam",era:null,mustShow:["generator units"],mustAvoid:["wind turbines"]}};
  const cands=["a","b","c"].map(id=>({candidateId:`cand-${id}`,providerId:"fixture",mediaType:"open-video",relevance:{queryTerms:["dam"]}}));
  const items=cands.map((candidate,i)=>({candidateId:candidate.candidateId,candidateHash:hash(JSON.stringify(candidate)),sheet:[s1,s2,s3][i]}));
  const request=buildP05JudgeRequest({requirement,items});
  assert.deepEqual(request.imageAttachments.map(row=>row.sha256),[s1.sha256,s2.sha256,s3.sha256],"images in candidate order");
  assert(request.userText.includes("Hoover Dam powerhouse interior")&&request.userText.includes("watermark"),"the shot and the watermark exclusion are sent");
  assert(request.systemText.includes("GENERIC"),"the generic grade is offered");

  // Parsing: grades clamp into their score band; a missing verdict is a typed UNKNOWN for that candidate only.
  const answer=JSON.stringify({verdicts:[{candidateId:"cand-a",grade:"IDEAL",score:40,graphic:"none",nonFocal:true,flags:[],reason:"powerhouse generators"},{candidateId:"cand-b",grade:"GENERIC",score:95,graphic:"none",nonFocal:true,flags:[],reason:"a generic powerhouse"},{candidateId:"cand-c",grade:"REJECT",score:10,graphic:"none",nonFocal:true,flags:["wrong-place"],reason:"a wind farm",bestScenes:[{scene:2,score:5}]}]});
  const parsed=parseP05JudgeAnswer({text:answer,requirement,items});
  assert.deepEqual(parsed.map(row=>[row.grade,row.score]),[["IDEAL",85],["GENERIC",69],["REJECT",10]]);
  assert.deepEqual(parsed[2].bestScenes,[{sceneIndex:1,score:5}],"scene numbers map back to scene indexes");
  assert.equal(parseP05JudgeAnswer({text:JSON.stringify({verdicts:[parsed[0]]}),requirement,items})[1].status,"UNKNOWN");
  assert(parseP05JudgeAnswer({text:"no json",requirement,items}).every(row=>row.status==="UNKNOWN"));
  // Generic media fills a beat (rubric 60/0.5) rather than leaving no image.
  const generic=p05RelevanceFromVisual({visualAssessment:{grade:"GENERIC",score:65,requestId:"r",judgementKey:"k"},candidate:cands[1],requirement});
  assert(generic.value.score>=60&&generic.value.coverage>=0.5);

  // Batch judge: one call per requirement batch, cheap-band split, cache by judgement key.
  const cache=createP05JudgementCache({root,episode});let calls=[];
  const transport=async input=>{calls.push(input);const body=JSON.parse(input.userText);return {text:JSON.stringify({verdicts:body.candidates.map(row=>({candidateId:row.candidateId,grade:"SUBSTITUTE",score:75,graphic:"none",nonFocal:true,flags:[],reason:"right place, partial"}))}),requestId:`bridge-${calls.length}`};};
  const rows=cands.map((candidate,i)=>({candidate,requirement,sheet:items[i].sheet,judgementKey:p05JudgementKey({sheet:items[i].sheet,requirement})}));
  const judge=createP05ClaudeBatchJudge({context:{root,episode,runId},cache,transport,estimate:()=>1000});
  const out=await judge(rows);assert.equal(calls.length,1,"one Haiku call judges the batch");assert.equal(calls[0].model,P05_JUDGE_MODEL);assert.equal(calls[0].imageAttachments.length,3);
  const otherRequirement={...requirement,opportunityId:"canal",visualPlan:{...requirement.visualPlan,idealShot:"Desert canal aerial",subject:"canal"}};
  const mixedRequest=buildP05JudgeRequest({items:[{...items[0],requirement},{...items[1],requirement:otherRequirement}]});
  const mixedCandidates=JSON.parse(mixedRequest.userText).candidates;
  assert.equal(mixedCandidates[0].beat.idealShot,"Hoover Dam powerhouse interior");assert.equal(mixedCandidates[1].beat.idealShot,"Desert canal aerial");
  const mixedRows=[rows[0],{...rows[1],requirement:otherRequirement}];calls=[];await judge(mixedRows);
  assert.equal(calls.length,1,"two requirements share one Haiku request");
  assert(out.every(row=>row.grade==="SUBSTITUTE"&&row.verdict==="PARTIAL"&&row.model===P05_JUDGE_MODEL));
  assert(rows.every(row=>cache.read(row.judgementKey)),"every value verdict is saved as it lands");
  calls=[];const split=createP05ClaudeBatchJudge({context:{root,episode,runId},cache,transport,estimate:({imageAttachments})=>imageAttachments.length*40000});
  await split(rows);assert.deepEqual(calls.map(call=>call.imageAttachments.length),[2,1],"over the cheap band the batch splits");
  await assert.rejects(createP05ClaudeBatchJudge({context:{root,episode,runId},cache,transport,estimate:()=>200000})([rows[0]]),{code:"output-budget-rejected"});
  // W718: the judge route runs 40 batches at once for Gemini; Haiku (fallback) keeps its own cap.
  {let active=0,peak=0;const slow=async input=>{active++;peak=Math.max(peak,active);await new Promise(resolve=>setTimeout(resolve,15));active--;return transport(input);};
    const capped=createP05ClaudeBatchJudge({context:{root,episode,runId},cache,transport:slow,estimate:()=>1000,haikuConcurrency:2});
    await Promise.all(Array.from({length:6},(_,i)=>capped([rows[i%rows.length]])));
    assert.equal(peak,2,"Haiku calls never exceed haikuConcurrency (p05-claude-judge)");}

  // Visual judge: a cached judgement is not re-asked and releases its coordinator slot; long videos record moments.
  let dispatched=0,released=0;const state={result:null};
  const visual=createP05ClaudeVisualJudge({context:{root,episode,runId},state,cache,dispatch:async()=>{dispatched++;return null;},release:()=>{released++;},policy,indexScenes:indexVideoScenes,selectMoments});
  const again=await visual({candidate:cands[0],requirement,file:still,mediaKind:"image"});
  assert.equal(dispatched,0);assert.equal(released,1);assert.equal(again.grade,"SUBSTITUTE");
  const longCache=createP05JudgementCache({root,episode});const longState={result:null};
  const longJudge=createP05ClaudeVisualJudge({context:{root,episode,runId},state:longState,cache:longCache,dispatch:async row=>(await createP05ClaudeBatchJudge({context:{root,episode,runId},cache:longCache,estimate:()=>1000,transport:async()=>({text:JSON.stringify({verdicts:[{candidateId:"long",grade:"IDEAL",score:92,graphic:"none",nonFocal:true,flags:[],reason:"white scene",bestScenes:[{scene:2,score:92}]}]}),requestId:"long-1"})})([row]))[0],release:()=>{},policy,indexScenes:indexVideoScenes,selectMoments});
  const longRequirement={...requirement,opportunityId:"bright-scene",visualPlan:{...requirement.visualPlan,idealShot:"A bright white scene"}};
  const longAssessment=await longJudge({candidate:{candidateId:"long",technical:{durationMs:90000}},requirement:longRequirement,file:long,mediaKind:"video"});
  assert.equal(longAssessment.grade,"IDEAL");assert.equal(longState.result.momentIndex.status,"INDEXED");assert.equal(longState.result.moments[0].startMs,30000,"the best Haiku scene becomes the moment");

  // Demand: GENERIC-only acceptance keeps the requirement open for a stronger option; IDEAL/SUBSTITUTE closes it.
  const need={requirementId:"powerhouse",needed:1,footageNeeded:0,acceptRate:0.5};
  const entry=grade=>({pair:{candidate:{candidateId:`x-${grade}`,mediaType:"still"}},unit:{status:"COMPLETE",reviewed:{check:{decision:"ELIGIBLE_FOR_EDITORIAL_REVIEW",visualAssessment:{grade},checkedPair:{sourceContentSha256:hash(grade)}}}}});
  assert.equal(acceptedState(need,[entry("GENERIC")]).strong,0);assert.equal(acceptedState(need,[entry("SUBSTITUTE")]).strong,1);

  // Full pair path: checkpointPair judges with Haiku (no Luna relevance call) and the check binds the grade.
  const clipBytes=fs.readFileSync(clip),clipHash=hash(clipBytes);
  const candidate={schemaVersion:"2.0.0",candidateId:"pair-clip",providerId:"fixture",providerItemId:"clip",mediaType:"open-video",sourceUrl:"https://fixture.invalid/clip",directUrl:"https://fixture.invalid/clip.mp4",thumbnailUrl:null,rights:{status:"KNOWN",license:"cc-by",statement:"Fixture attribution",evidenceUri:"https://fixture.invalid/rights"},technical:{mimeType:"video/mp4",codec:"h264",bytes:clipBytes.length,width:640,height:360,durationMs:8000,frameRate:10,colorSpace:null,audioChannels:null},relevance:{queryTerms:["powerhouse"],matchedTerms:["powerhouse"],coverage:1,score:80,warning:false},contentHash:clipHash,requestHash:hash("request"),fieldStates:{mediaType:"VALUE",sourceUrl:"VALUE",directUrl:"VALUE",thumbnailUrl:"ABSENT",rights:"VALUE",mimeType:"VALUE",codec:"VALUE",bytes:"VALUE",width:"VALUE",height:"VALUE",durationMs:"VALUE",frameRate:"VALUE",colorSpace:"NOT_APPLICABLE",audioChannels:"NOT_APPLICABLE",contentHash:"VALUE"},provenance:{contractHash:hash("contract"),requestHash:hash("request"),rawRecordHash:hash("raw"),queryVariantId:"q",retrievedAt:"2026-10-14T00:00:00.000Z"},transferRecipe:{providerId:"fixture",providerItemId:"clip",recordUri:"https://fixture.invalid/clip",adapterHash:hash("adapter"),contractHash:hash("contract"),sourceKind:"video",renditionPolicy:"provider-default",providerMetadata:{}}};
  let lunaCalls=0,haikuCalls=0;
  const context={root,episode,runId,stageId:"P05",capabilitySnapshot:{schemaVersion:"CapabilitySnapshotV1",registryHash:hash("registry"),treatments:[{id:"still-motion",status:"qualified",requiredDataKinds:[]}]},policy:{relevanceRubric:{minimumScore:60,minimumCoverage:0.5}},services:{
    materializeCandidate:async()=>({file:clip,probe:{status:"PASS",measured:{fileSha256:clipHash,mimeType:"video/mp4",codec:"h264",bytes:clipBytes.length,width:640,height:360,durationMs:8000,frameRate:10},evidenceRef:{sha256:clipHash,source:"fixture"}},rightsReceiptHash:hash("rights"),recipeHash:hash("recipe")}),
    p05Relevance:async()=>{lunaCalls++;throw new Error("P05 must not call Luna relevance");},
    p05ClaudeTransport:async input=>{haikuCalls++;const body=JSON.parse(input.userText);return {text:JSON.stringify({verdicts:body.candidates.map(row=>{const props=row.protectedContextAssessmentSchema?.properties;return ({candidateId:row.candidateId,grade:"GENERIC",score:66,graphic:"none",nonFocal:true,flags:[],reason:"a hydro powerhouse, place not visible",...(props?{protectedContextAssessment:{schemaVersion:props.schemaVersion.const,candidateHash:row.candidateHash,requirementHash:props.requirementHash.const,protectedContextHash:props.protectedContextHash.const,entities:[],places:[],eras:[],exclusions:[]}}:{})});})}),requestId:"pair-1"};},
    estimateClaudeInputTokens:()=>2000}};
  const fixtureRequirement=JSON.parse(fs.readFileSync(new URL("./fixtures/pages/ep001-legacy-1.json",import.meta.url),"utf8")).requirement;
  const pairRequirement={...fixtureRequirement,claimLevel:"representative",purpose:"show the plant",candidateTreatmentIds:["still-motion"],visualPlan:{...fixtureRequirement.visualPlan,idealShot:"Generator hall floor"},inventoryQuery:{...fixtureRequirement.inventoryQuery,protectedContext:{mode:"structured",exactQuery:null,entities:[],places:[],eras:[],exclusions:[]}}};
  const result=await checkpointPair(context,{candidate,requirement:pairRequirement},null);
  if(result.status==="COMPLETE"){
    assert.equal(lunaCalls,0,"no Luna relevance call in P05");assert.equal(haikuCalls,1);
    assert.equal(result.reviewed.check.visualAssessment.grade,"GENERIC");assert.equal(result.reviewed.check.visualAssessment.model,P05_JUDGE_MODEL);
    assert.equal(result.reviewed.check.decision,"ELIGIBLE_FOR_EDITORIAL_REVIEW","a generic powerhouse fills the beat");
    assert.deepEqual(validateCandidateCheck(result.reviewed.check),[],"the graded check is schema-valid");
  }else assert.fail(`pair did not complete: ${JSON.stringify(result).slice(0,400)}`);
  // Commit a judged pair as P05 evidence, then consume that receipt through P06's artifact reader.
  const checked=result.reviewed.check,measured=result.reviewed.checkedCandidate||candidate,judgeReceipt={...result.reviewed.relevanceReceipt,candidateHash:`sha256:${checked.candidateHash}`};
  const artifact=(role,kind,items)=>({role,relativePath:`build/runtime/pipeline/${episode}/runs/${runId}/fixture/${role}.json`,payload:{schemaVersion:"PipelineArtifactSetV1",episodeId:episode,runId,kind,items},schema:"PipelineArtifactSetV1"});
  const option={optionId:`motion-v1-${hash("p05-option").slice(0,32)}`,providerId:"fixture",queryVariantId:"q",pageKey:`page-v1-${hash("p05-page")}`,candidateId:candidate.candidateId,treatmentId:"still-motion",dataSourceHash:null,audioOption:{kind:"none",candidateId:null,sourceHash:null},generationEligibility:{eligible:false,reason:"POLICY_NOT_ELIGIBLE"},capabilitySnapshotHash:hash(JSON.stringify(context.capabilitySnapshot))};
  const outputs=[artifact("candidates","candidates",[measured]),artifact("checks","checks",[checked]),artifact("check-contexts","checkContexts",[result.reviewed.checkContext]),artifact("motion-options","motionOptions",[{runId,requirementId:pairRequirement.opportunityId,options:[option]}]),artifact("query-ledger","queryLedger",[{runId,requirementId:pairRequirement.opportunityId,providerId:"fixture",queryVariantId:"q",pageKey:option.pageKey,cursor:null,rawResponseHash:hash("p05-response"),status:"completed",attempt:1,nextCursor:null,candidateIds:[candidate.candidateId],errors:[]}]),artifact("candidate-ledger","candidateLedger",[{runId,requirementId:pairRequirement.opportunityId,providerId:"fixture",queryVariantId:"q",pageKey:option.pageKey,cursor:null,rawResponseHash:hash("p05-response"),status:"completed",attempt:1,nextCursor:null,candidateIds:[candidate.candidateId],errors:[]}]),{role:"demand",relativePath:`build/runtime/pipeline/${episode}/runs/${runId}/fixture/demand.json`,payload:{schemaVersion:"P05DemandSetV1",episodeId:episode,runId,summary:{met:1,unmet:0,notNeeded:0,checked:1,reused:0,reason:"options-exhausted"},requirements:[{requirementId:pairRequirement.opportunityId,slots:1,needed:1,footageNeeded:0,acceptRate:1,acceptRateSource:"fixture",accepted:1,footage:1,met:true}],gaps:[],notNeeded:[]},schema:"P05DemandSetV1"},{role:"luna-call-receipts",relativePath:`build/runtime/pipeline/${episode}/runs/${runId}/fixture/judge_receipts.json`,payload:{schemaVersion:"PJudgeReceiptSetV1",episodeId:episode,runId,calls:[judgeReceipt]},schema:"PJudgeReceiptSetV1"}];
  const gateContext={...context,jobId:"p05-judge-fixture",stageRunId:"p05-judge-fixture",runConfig:{inputHashes:{}},paths:{receipts:path.join(root,"build/runtime/pipeline",episode,"receipts")}};
  const gateRows=outputs.map(row=>({...row,payload:row.payload}));
  assert.deepEqual(await validatePxx.P05({context:gateContext,outputs:gateRows,phase:"post"}),{ok:true,errors:[]},"Haiku judged pair passes the P05 gate");
  const forged=structuredClone(gateRows);forged.at(-1).payload.calls[0].envelope={provider:"codex",selectedModel:"gpt-6-luna",requestId:"forged",judgementKey:null};
  assert.equal((await validatePxx.P05({context:gateContext,outputs:forged,phase:"post"})).ok,false,"a Luna envelope cannot impersonate Haiku evidence");
  const committed=[];for(const output of outputs){const {manifest,...row}=await writePArtifact({context:gateContext,...output});committed.push(row);}
  fs.mkdirSync(gateContext.paths.receipts,{recursive:true});fs.writeFileSync(path.join(gateContext.paths.receipts,"P05.json"),JSON.stringify({schemaVersion:"PipelineStageReceiptV1",episodeId:episode,jobId:gateContext.jobId,runId,stageId:"P05",stageRunId:gateContext.stageRunId,producerVersion:"p-stage-v1",inputHashes:{},dependencies:[],outputs:committed,workUnits:[],gate:{id:"p05-gate-v1",version:"1",status:"PASS",validationHash:`sha256:${hash("gate")}`},completedAt:new Date().toISOString()}));
  assert.equal(readPArtifact({context:gateContext,stageId:"P05",role:"luna-call-receipts",schema:"PJudgeReceiptSetV1"}).calls[0].envelope.selectedModel,P05_JUDGE_MODEL,"P06 reads the committed P05 judge artifact");
  const p06Read=await validatePxx.P06({context:gateContext,outputs:[],phase:"post"});
  assert.equal(p06Read.errors.some(message=>message.includes("source P05 judge receipt")),false,"P06 gate accepts the committed P05 judge receipt set");
  const reused=await checkpointPair(context,{candidate,requirement:pairRequirement},null);
  assert.equal(haikuCalls,1,"a saved pair is never judged again");assert.equal(reused.reviewed.check.visualAssessment.grade,"GENERIC");
  // W573 regression (EP001 2026-10-14 deadlock): two pairs of one requirement share a single download slot. The judge waits for
  // the whole requirement batch, so it must run outside the materialization gate; inside it, pair A held the only slot while
  // waiting for pair B, which could never materialize.
  {
    const config={downloadHostConcurrency:{default:1},modelRouteConcurrency:{"media-triage-visual":1,"p05-claude-judge":1},maxCandidatesPerJudgeCall:6};
    const hostLimit=createP05Limiter(config,{mode:"materialize"}),routeLimit=createP05Limiter(config,{mode:"judge"}),gate=createP05CandidateGate();
    const lockRequirement={...requirement,opportunityId:"pair-shared-slot",visualPlan:{...requirement.visualPlan,idealShot:"Turbine hall seen from the crane rail"}};
    const pairs=["slot-a","slot-b"].map(candidateId=>({candidate:{...candidate,candidateId,providerItemId:candidateId},requirement:lockRequirement}));
    let batchCalls=0;
    const lockCache=createP05JudgementCache({root,episode:"EP901"}),batch=createP05ClaudeBatchJudge({context:{root,episode:"EP901",runId},cache:lockCache,estimate:()=>1000,transport:async input=>{batchCalls++;const body=JSON.parse(input.userText);return {text:JSON.stringify({verdicts:body.candidates.map(row=>({candidateId:row.candidateId,grade:"GENERIC",score:66,graphic:"none",nonFocal:true,flags:[],reason:"powerhouse"}))}),requestId:"slot"};}});
    const coordinator=createP05RelevanceCoordinator(pairs,{config,judge:items=>batch(items),dispatch:run=>routeLimit(null,run)});
    const lockContext={...context,episode:"EP901",services:{...context.services,p05JudgementCache:lockCache,p05ClaudeVisualDispatch:args=>coordinator.judge(args),p05ClaudeRelease:pair=>coordinator.complete(pair),p05MaterializationGate:(c,run)=>gate(c,()=>hostLimit(c,run))}};
    let timer;const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error("P05 pairs deadlocked on the shared download slot")),20000);});
    const done=await Promise.race([Promise.all(pairs.map(async pair=>{try{return await checkpointPair(lockContext,pair,null);}finally{coordinator.complete(pair);}})),deadline]).finally(()=>clearTimeout(timer));
    assert.deepEqual(done.map(row=>row.status),["COMPLETE","COMPLETE"],"both pairs complete with one download slot");
    assert.equal(batchCalls,1,"the requirement's pairs are judged together once both have materialized");
  }
  // W602 + 2026-10-15 user decision: Gemini Flash-Lite (thinking high) decides alone; Haiku judges only what Gemini could not.
  const gRequest=buildP05GeminiJudgeRequest({items:items.map(item=>({...item,requirement}))});
  assert.equal(gRequest.media.length,3,"one image per candidate");
  assert(gRequest.media.every((row,i)=>row.label.startsWith(`Candidate ${i+1} (candidateId ${items[i].candidateId}`)&&row.mimeType==="image/jpeg"),"each image follows its own label");
  assert(gRequest.userText.startsWith("Based on the candidate images above")&&gRequest.userText.includes("Hoover Dam powerhouse interior"),"the instruction comes after the media and carries the beat");
  assert.equal(gRequest.systemText,buildP05JudgeRequest({requirement,items}).systemText,"Gemini gets the same production judge prompt as Haiku");
  const geminiCache=createP05JudgementCache({root,episode:"EP902"}),geminiRows=cands.map((candidate,i)=>({candidate,requirement,sheet:items[i].sheet,judgementKey:p05JudgementKey({sheet:items[i].sheet,requirement})+"-g"}));
  const geminiGrades={"cand-a":"IDEAL","cand-b":"GENERIC","cand-c":"REJECT"},confirmCalls=[],geminiCalls=[];
  const geminiTransport=async input=>{geminiCalls.push(input);const body=JSON.parse(input.userText.split(String.fromCharCode(10))[1]);return {text:JSON.stringify({verdicts:body.candidates.map(row=>({index:row.index,candidateId:row.candidateId,grade:geminiGrades[row.candidateId],score:geminiGrades[row.candidateId]==="REJECT"?10:geminiGrades[row.candidateId]==="IDEAL"?90:65,graphic:"none",nonFocal:true,flags:[],reason:"gemini view"}))}),routeProvenance:{requestId:"g-1"}};};
  const haikuTransport=async input=>{confirmCalls.push(input);const body=JSON.parse(input.userText);return {text:JSON.stringify({verdicts:body.candidates.map(row=>({candidateId:row.candidateId,grade:row.candidateId==="cand-a"?"IDEAL":"REJECT",score:row.candidateId==="cand-a"?92:20,graphic:"none",nonFocal:true,flags:[],reason:"haiku view"}))}),requestId:"h-1"};};
  const dual=await createP05ClaudeBatchJudge({context:{root,episode:"EP902",runId},cache:geminiCache,transport:haikuTransport,geminiTransport,estimate:()=>1000})(geminiRows);
  assert.equal(geminiCalls.length,1,"one Gemini call judges the batch first");
  assert.equal(geminiCalls[0].media.length,3);assert.equal(geminiCalls[0].disableCache,true);
  assert.equal(confirmCalls.length,0,"no Haiku confirmation of Gemini's verdicts (Gemini-high alone 77/80 beat Gemini+Haiku 76/80 on W566C)");
  assert.deepEqual(dual.map(row=>[row.grade,row.model]),[["IDEAL",P05_GEMINI_JUDGE_MODEL],["GENERIC",P05_GEMINI_JUDGE_MODEL],["REJECT",P05_GEMINI_JUDGE_MODEL]],"Gemini's verdicts decide");
  assert(geminiRows.every(row=>geminiCache.read(row.judgementKey).receipt.confirmation==="gemini-decided"),"the receipt records that Gemini decided");
  assert.equal(p05RelevanceFromVisual({visualAssessment:dual[2],candidate:cands[2],requirement}).relevanceReceipt.envelope.provider,"gemini","the receipt names the judge that decided");
  const freshRows=tag=>geminiRows.map(row=>({...row,judgementKey:row.judgementKey+tag}));
  let primaryWaits=0;const primaryWaitContext={root,episode:"EP902",runId,services:{p05Sleep:async ms=>{primaryWaits++;assert(ms>=7000&&ms<9000);}}};let primaryAttempts=0,primaryHaikuCalls=0;
  const retryAfterGemini=async input=>{primaryAttempts++;if(primaryAttempts===1)throw Object.assign(new Error("capacity"),{retryAfterMs:7000});const body=JSON.parse(input.userText.split(String.fromCharCode(10))[1]);return {text:JSON.stringify({verdicts:body.candidates.map(row=>({index:row.index,candidateId:row.candidateId,grade:"IDEAL",score:90,graphic:"none",nonFocal:true,flags:[],reason:"retry succeeded"}))}),routeProvenance:{requestId:"g-retry"}};};
  const retryPrimary=await createP05ClaudeBatchJudge({context:primaryWaitContext,cache:geminiCache,transport:async input=>{primaryHaikuCalls++;return haikuTransport(input);},geminiTransport:retryAfterGemini,estimate:()=>1000})(freshRows("-primary-retry"));
  assert.equal(primaryWaits,1);assert.equal(primaryAttempts,2);assert.equal(primaryHaikuCalls,0);assert(retryPrimary.every(row=>row.model===P05_GEMINI_JUDGE_MODEL&&row.grade==="IDEAL"),"Gemini decides after one transient retry without Haiku fallback");
  // Google free-tier capacity throttling (quota-less 429s in bursts) backs off and retries Gemini with growing, bounded delays
  // before Haiku is used (EP001 P05 2026-10-23: 410 batches fell to Haiku after one retry).
  {const waits=[];let attempts=0,haikuCalls=0;const throttled=async input=>{attempts++;if(attempts<=3)throw Object.assign(new Error("capacity"),{status:429,retryable:true,sharedScope:true});return retryAfterGemini(input);};
    const judged=await createP05ClaudeBatchJudge({context:{root,episode:"EP902",runId,services:{p05Sleep:async ms=>{waits.push(ms);}}},cache:geminiCache,transport:async input=>{haikuCalls++;throw new Error("Haiku must not be called");},geminiTransport:throttled,estimate:()=>1000})(freshRows("-throttled"));
    assert.equal(haikuCalls,0,"no Haiku fallback while Gemini recovers within the budget");assert.equal(waits.length,3);assert(waits[1]>waits[0]&&waits[2]>waits[1],"the backoff grows");
    assert(judged.every(row=>row.model===P05_GEMINI_JUDGE_MODEL));
    const always=[];let alwaysHaiku=0;const down=await createP05ClaudeBatchJudge({context:{root,episode:"EP902",runId,services:{p05Sleep:async ms=>{always.push(ms);}}},cache:geminiCache,transport:async input=>{alwaysHaiku++;const answer=await haikuTransport(input);confirmCalls.pop();return answer;},geminiTransport:async()=>{throw Object.assign(new Error("capacity"),{status:429,retryable:true});},estimate:()=>1000})(freshRows("-throttled-down"));
    assert(alwaysHaiku>=1&&down.every(row=>row.model===P05_JUDGE_MODEL),"Haiku judges only after the bounded retries are spent");
    assert(always.length<=4&&always.reduce((a,b)=>a+b,0)<=240000,"the retry wait is bounded");}
  // A candidate Gemini could not judge (malformed verdict) goes to Haiku alone; the others stand.
  const partialGemini=async input=>{const body=JSON.parse(input.userText.split(String.fromCharCode(10))[1]);return {text:JSON.stringify({verdicts:body.candidates.map(row=>row.candidateId==="cand-b"?{index:row.index,candidateId:row.candidateId}:{index:row.index,candidateId:row.candidateId,grade:geminiGrades[row.candidateId],score:geminiGrades[row.candidateId]==="REJECT"?10:90,graphic:"none",nonFocal:true,flags:[],reason:"gemini view"})}),routeProvenance:{requestId:"g-2"}};};
  const partial=await createP05ClaudeBatchJudge({context:{root,episode:"EP902",runId},cache:geminiCache,transport:haikuTransport,geminiTransport:partialGemini,estimate:()=>1000})(freshRows("-u"));
  assert.equal(confirmCalls.length,1);assert.deepEqual(JSON.parse(confirmCalls[0].userText).candidates.map(row=>row.candidateId),["cand-b"],"Haiku judges only Gemini's UNKNOWN");
  assert.deepEqual(partial.map(row=>row.model),[P05_GEMINI_JUDGE_MODEL,P05_JUDGE_MODEL,P05_GEMINI_JUDGE_MODEL]);assert.equal(geminiCache.read(freshRows("-u")[1].judgementKey).receipt.confirmation,"haiku-after-gemini-unknown");
  // EP001 P05 2026-10-23: a whole Gemini answer that is not JSON is re-asked (2 s apart, at most twice) before Haiku judges it.
  {const validGemini=async input=>{const body=JSON.parse(input.userText.split(String.fromCharCode(10))[1]);return {text:JSON.stringify({verdicts:body.candidates.map(row=>({index:row.index,candidateId:row.candidateId,grade:geminiGrades[row.candidateId],score:geminiGrades[row.candidateId]==="REJECT"?10:90,graphic:"none",nonFocal:true,flags:[],reason:"gemini view"}))}),routeProvenance:{requestId:"g-m"}};};
    let calls=0;const waits=[],before=confirmCalls.length;
    const flaky=async input=>++calls===1?{text:"The candidates show",finishReason:"STOP"}:validGemini(input);
    const recovered=await createP05ClaudeBatchJudge({context:{root,episode:"EP902",runId,services:{p05Sleep:async ms=>{waits.push(ms);}}},cache:geminiCache,transport:haikuTransport,geminiTransport:flaky,estimate:()=>1000})(freshRows("-mj"));
    assert.equal(calls,2);assert.deepEqual(waits,[2000]);assert.equal(confirmCalls.length,before,"a recovered Gemini answer needs no Haiku call");
    assert(recovered.every(row=>row.model===P05_GEMINI_JUDGE_MODEL));
    let broken=0;const brokenWaits=[];
    const never=await createP05ClaudeBatchJudge({context:{root,episode:"EP902",runId,services:{p05Sleep:async ms=>{brokenWaits.push(ms);}}},cache:geminiCache,transport:haikuTransport,geminiTransport:async()=>{broken++;return {text:"",finishReason:"MAX_TOKENS"};},estimate:()=>1000})(freshRows("-mx"));
    assert.equal(broken,3,"one ask plus two re-asks");assert.deepEqual(brokenWaits,[2000,2000]);assert(never.every(row=>row.model===P05_JUDGE_MODEL));
    const receipt=geminiCache.read(freshRows("-mx")[0].judgementKey).receipt;
    assert.equal(receipt.confirmation,"haiku-after-gemini-failure");assert.equal(receipt.geminiFallback,"GEMINI_MALFORMED_ANSWER");assert.equal(receipt.geminiFallbackDetail,"finish=MAX_TOKENS chars=0");}
  // Why Gemini's verdict was unusable is kept on the receipt: EP001 P05 2026-10-23 sent 410 of 1,278 judgements to Haiku with no
  // recorded cause.
  assert.match(geminiCache.read(freshRows("-u")[1].judgementKey).receipt.firstPass.reason,/P05 judge/);
  confirmCalls.length=0;
  const geminiDown=await createP05ClaudeBatchJudge({context:{root,episode:"EP902",runId},cache:geminiCache,transport:haikuTransport,geminiTransport:async()=>({errorClass:"quota-window-exhausted"}),estimate:()=>1000})(freshRows("-d"));
  assert.equal(JSON.parse(confirmCalls[0].userText).candidates.length,3,"Gemini unavailable: Haiku judges the whole batch");
  assert(geminiDown.every(row=>row.model===P05_JUDGE_MODEL));
  assert.equal(geminiCache.read(freshRows("-d")[0].judgementKey).receipt.geminiFallback,"quota-window-exhausted","the fallback reason is recorded");
  await assert.rejects(createP05ClaudeBatchJudge({context:{root,episode:"EP902",runId},cache:geminiCache,transport:haikuTransport,geminiTransport:async()=>{throw Object.assign(new Error("bad route"),{errorClass:"route-config-invalid"});},estimate:()=>1000})(freshRows("-r")),/bad route/,"a misconfigured Gemini route fails closed");
  // W602 fix (EP001 P05 2026-10-15): every production requirement carries structured protected context. Gemini's one-schema
  // request cannot echo per-candidate hashes, so it answered no assessment and every verdict became UNKNOWN (Haiku judged all).
  // Gemini now answers the term rows only; the engine binds the identity fields and the same validator checks every row.
  const pcRequirement={...requirement,inventoryQuery:{...requirement.inventoryQuery,protectedContext:{mode:"structured",exactQuery:null,entities:["Hoover Dam"],places:["Nevada"],eras:["1935"],exclusions:["modern traffic"]}}};
  const pcRequest=buildP05GeminiJudgeRequest({items:items.map(item=>({...item,requirement:pcRequirement}))});
  assert(!pcRequest.userText.includes("protectedContextAssessmentSchema"),"no per-candidate hash schema in the one-schema Gemini request");
  assert.deepEqual(P05_GEMINI_ANSWER_SCHEMA.properties.verdicts.items.properties.protectedContextAssessment.required,["entities","places","eras","exclusions"],"Gemini's structured output requires the term rows");
  const rowsFor=pc=>Object.fromEntries(["entities","places","eras","exclusions"].map(key=>[key,pc[key].map(term=>({term,verdict:"UNKNOWN",evidence:"not visible"}))]));
  const pcGemini=(idFor=row=>row.candidateId)=>async input=>{const body=JSON.parse(input.userText.split(String.fromCharCode(10))[1]);return {text:JSON.stringify({verdicts:body.candidates.map(row=>({index:row.index,candidateId:idFor(row),grade:"GENERIC",score:65,graphic:"none",nonFocal:true,flags:[],reason:"gemini view",protectedContextAssessment:rowsFor(row.protectedContext)}))}),routeProvenance:{requestId:"g-pc"}};};
  const pcRows=tag=>cands.map((candidate,i)=>({candidate,requirement:pcRequirement,sheet:items[i].sheet,judgementKey:p05JudgementKey({sheet:items[i].sheet,requirement:pcRequirement})+tag}));
  const claudeDown=async()=>{throw Object.assign(new Error("limit"),{code:"claude-usage-limit"});};
  const bound=await createP05ClaudeBatchJudge({context:{root,episode:"EP902",runId},cache:geminiCache,transport:claudeDown,geminiTransport:pcGemini(),estimate:()=>1000})(pcRows("-pc"));
  assert.deepEqual(bound.map(row=>[row.grade,row.model]),cands.map(()=>["GENERIC",P05_GEMINI_JUDGE_MODEL]),"Gemini's protected-context verdicts are bound and valid, not UNKNOWN");
  const unbound=await createP05ClaudeBatchJudge({context:{root,episode:"EP902",runId},cache:geminiCache,transport:claudeDown,geminiTransport:pcGemini(row=>`${row.candidateId}-wrong`),estimate:()=>1000})(pcRows("-pcx"));
  assert(unbound.every(row=>row.grade!=="GENERIC"),"rows answered for another candidate are never bound (fail closed to UNKNOWN)");
  // EP001 P05 BLOCKED 2026-10-16: a non-JSON Haiku answer threw untyped and blocked the stage. Now it splits the batch and a
  // single still-malformed answer is UNKNOWN for that pair only.
  {let sends=0;const malformedJson=async()=>{sends++;throw Object.assign(new Error("provider response did not contain a complete JSON object or array"),{code:"claude-malformed-json"});};
    const rows=pcRows("-malformed"),judged=await createP05ClaudeBatchJudge({context:{root,episode:"EP903",runId},cache:createP05JudgementCache({root,episode:"EP903"}),transport:malformedJson,geminiTransport:null,estimate:()=>1000})(rows);
    assert.equal(judged.length,rows.length);assert(judged.every(row=>row.grade===null&&row.verdict==="UNVIEWABLE"),"a malformed answer is UNKNOWN per pair, never a stage failure");assert(sends>=rows.length,"the batch was split down to single candidates");}
  // W609 false-accept defence: hard flags and GENERIC-without-catalogue-corroboration reject; IDEAL/SUBSTITUTE with a P04
  // metadata warning need a strict 3.8 Flash tie-break (cached, capped per episode) and fail closed on anything but a confirm.
  {
    const accept=(grade,flags=[])=>({schemaVersion:"VisualAssessmentV1",verdict:grade==="IDEAL"?"MATCH":"PARTIAL",score:grade==="IDEAL"?90:grade==="SUBSTITUTE"?75:65,caption:"x",shotScale:null,violated:[],imageSha256:s1.sha256,model:P05_GEMINI_JUDGE_MODEL,requestId:"g1",grade,flags,judgementKey:hash(grade+flags.join())});
    const warned={candidateId:"warned",providerId:"youtube",relevance:{queryTerms:["aqueduct","canal","desert"],matchedTerms:["aqueduct"],coverage:0.33,score:40,warning:true}};
    const clean={...warned,candidateId:"clean",relevance:{...warned.relevance,coverage:1,warning:false}};
    assert.deepEqual(p05CorroborationRule({claimLevel:"representative",strongCoverage:0.67,assessment:accept("IDEAL"),candidate:clean}),{action:"keep"});
    assert.deepEqual(p05CorroborationRule({claimLevel:"representative",strongCoverage:0.67,assessment:accept("IDEAL",["wrong-place"]),candidate:clean}),{action:"reject",outcome:"hard-flag"});
    assert.deepEqual(p05CorroborationRule({claimLevel:"representative",strongCoverage:0.67,assessment:accept("GENERIC"),candidate:warned}),{action:"reject",outcome:"generic-uncorroborated"});
    assert.deepEqual(p05CorroborationRule({claimLevel:"representative",strongCoverage:0.67,assessment:accept("SUBSTITUTE"),candidate:warned}),{action:"tiebreak"});
    // W613: GENERIC needs a strong catalogue match; medium support (no warning, coverage below strongCoverage) rejects.
    const medium={...clean,relevance:{...clean.relevance,coverage:0.5}};
    assert.deepEqual(p05CorroborationRule({claimLevel:"representative",strongCoverage:0.67,assessment:accept("GENERIC"),candidate:medium}),{action:"reject",outcome:"generic-uncorroborated"},"GENERIC with medium catalogue support is rejected");
    assert.deepEqual(p05CorroborationRule({claimLevel:"representative",strongCoverage:0.67,assessment:accept("GENERIC"),candidate:clean}),{action:"keep"});
    assert.deepEqual(p05CorroborationRule({claimLevel:"representative",strongCoverage:0.67,assessment:accept("SUBSTITUTE"),candidate:medium}),{action:"keep"});
    assert.throws(()=>p05CorroborationRule({assessment:accept("GENERIC"),candidate:clean}),/strongCoverage/);
    assert.deepEqual(p05CorroborationRule({claimLevel:"representative",strongCoverage:0.67,stockProvider:true,assessment:accept("GENERIC"),candidate:clean}),{action:"reject",outcome:"generic-uncorroborated"},"GENERIC stock footage is never corroborated by its tags");
    assert.deepEqual(p05CorroborationRule({strongCoverage:0.67,stockProvider:true,assessment:accept("SUBSTITUTE"),candidate:clean}),{action:"keep"});
    // W619 claim levels: a literal shot (and an unstated level, fail closed) never takes a GENERIC stand-in, however well tagged.
    assert.deepEqual(p05CorroborationRule({claimLevel:"literal",strongCoverage:0.67,assessment:accept("GENERIC"),candidate:clean}),{action:"reject",outcome:"generic-literal"});
    assert.deepEqual(p05CorroborationRule({strongCoverage:0.67,assessment:accept("GENERIC"),candidate:clean}),{action:"reject",outcome:"generic-literal"},"a missing claim level is literal");
    assert.deepEqual(p05CorroborationRule({claimLevel:"abstract",strongCoverage:0.67,assessment:accept("GENERIC"),candidate:clean}),{action:"keep"});
    assert.deepEqual(p05CorroborationRule({claimLevel:"literal",strongCoverage:0.67,assessment:accept("IDEAL"),candidate:clean}),{action:"keep"},"literal shots still take IDEAL footage");
    assert.deepEqual(p05CorroborationRule({claimLevel:"literal",strongCoverage:0.67,assessment:accept("GENERIC",["wrong-place"]),candidate:clean}),{action:"reject",outcome:"hard-flag"},"hard flags are reported before the claim level");
    const req={opportunityId:"opp-w609",claimLevel:"representative",purpose:"Central Arizona Project canal",context:{places:[{label:"Central Arizona Project"}]}},ctx={root,episode:"EP909",runId};
    fs.writeFileSync(path.join(root,"build/config/p05_demand.json"),JSON.stringify({metadataBands:{strongCoverage:0.67},metadataTiebreak:{cap:2}}));
    const generic=await corroborateP05Assessment({assessment:accept("GENERIC"),candidate:warned,requirement:req,sheet:s1,context:ctx,transport:async()=>{throw new Error("no tie-break for GENERIC");}});
    assert.equal(generic.grade,"REJECT");assert.equal(generic.corroboration.outcome,"generic-uncorroborated","GENERIC + P04 warning is rejected without a tie-break");
    let calls=0;const tiebreak=grade=>async input=>{calls++;assert.match(input.systemText,/STRICT SECOND CHECK/);assert.match(input.userText,/Catalogue record/);return {text:JSON.stringify({verdicts:[{index:1,candidateId:"warned",grade,score:grade==="REJECT"?20:80,graphic:"none",nonFocal:true,flags:[],reason:"blue spillway on green hills"}]}),routeProvenance:{requestId:"tb-"+calls}};};
    const rejected=await corroborateP05Assessment({assessment:accept("IDEAL"),candidate:warned,requirement:req,sheet:s1,context:ctx,transport:tiebreak("REJECT")});
    assert.equal(rejected.grade,"REJECT");assert.equal(rejected.corroboration.outcome,"tiebreak-rejected");assert.equal(rejected.corroboration.tiebreakModel,P05_TIEBREAK_MODEL);
    const again=await corroborateP05Assessment({assessment:accept("IDEAL"),candidate:warned,requirement:req,sheet:s1,context:ctx,transport:tiebreak("IDEAL")});
    assert.equal(calls,1,"a tie-break answer is cached per judgement key");assert.equal(again.grade,"REJECT");
    const confirmed=await corroborateP05Assessment({assessment:accept("SUBSTITUTE"),candidate:warned,requirement:req,sheet:s1,context:ctx,transport:tiebreak("SUBSTITUTE")});
    assert.equal(confirmed.grade,"SUBSTITUTE");assert.equal(confirmed.corroboration.outcome,"tiebreak-confirmed","only a tie-break IDEAL/SUBSTITUTE keeps the accept");
    let tiebreakWaits=0,tiebreakAttempts=0;const retryContext={...ctx,episode:"EP911",services:{p05Sleep:async ms=>{tiebreakWaits++;assert(ms>=5000&&ms<7000);}}};
    const retryTiebreak=await corroborateP05Assessment({assessment:{...accept("IDEAL"),judgementKey:hash("retry-tiebreak")},candidate:warned,requirement:req,sheet:s1,context:retryContext,transport:async()=>{tiebreakAttempts++;if(tiebreakAttempts===1)throw Object.assign(new Error("capacity"),{retryAfterMs:3000});return {text:JSON.stringify({verdicts:[{index:1,candidateId:"warned",grade:"IDEAL",score:90,graphic:"none",nonFocal:true,flags:[],reason:"retry confirmed"}]})};}});
    assert.equal(retryTiebreak.grade,"IDEAL");assert.equal(retryTiebreak.corroboration.outcome,"tiebreak-confirmed");assert.equal(tiebreakWaits,1);assert.equal(tiebreakAttempts,2,"one wait precedes the single retry");
    const capped=await corroborateP05Assessment({assessment:{...accept("IDEAL"),judgementKey:hash("third")},candidate:warned,requirement:req,sheet:s1,context:ctx,transport:tiebreak("IDEAL")});
    assert.equal(capped.corroboration.outcome,"tiebreak-cap","the per-episode cap fails closed");assert.equal(calls,2);
    // W724: 3.8 Flash down -> Haiku runs the same strict check (user rule 2026-10-18); both down -> the pair defers, never accepts,
    // never becomes a permanent reject, and the attempt does not spend the cap.
    const flashDown=async()=>{throw Object.assign(new Error("503"),{errorClass:"TRANSPORT_FAILURE",retryAfterMs:60000});};
    let haikuCalls=0;const haikuSays=grade=>async input=>{haikuCalls++;assert.equal(input.model,"claude-haiku-5-5");assert.match(input.systemText,/STRICT SECOND CHECK/);assert.match(input.userText,/Catalogue record/);assert.equal(input.imageAttachments.length,1);
      return {text:JSON.stringify({verdicts:[{index:1,candidateId:"warned",grade,score:grade==="REJECT"?20:80,graphic:"none",nonFocal:true,flags:[],reason:"haiku second check"}]}),requestId:"haiku-"+haikuCalls};};
    const standIn=await corroborateP05Assessment({assessment:{...accept("IDEAL"),judgementKey:hash("haiku-confirms")},candidate:warned,requirement:req,sheet:s1,context:{...ctx,episode:"EP912",services:{p05Sleep:async()=>{}}},transport:flashDown,haikuTransport:haikuSays("SUBSTITUTE")});
    assert.equal(standIn.grade,"IDEAL");assert.equal(standIn.corroboration.outcome,"tiebreak-confirmed");assert.equal(standIn.corroboration.tiebreakModel,"claude-haiku-5-5","Haiku stands in for an unavailable 3.8 Flash");
    const standInCached=await corroborateP05Assessment({assessment:{...accept("IDEAL"),judgementKey:hash("haiku-confirms")},candidate:warned,requirement:req,sheet:s1,context:{...ctx,episode:"EP912",services:{p05Sleep:async()=>{}}},transport:flashDown,haikuTransport:haikuSays("REJECT")});
    assert.equal(standInCached.corroboration.tiebreakModel,"claude-haiku-5-5");assert.equal(haikuCalls,1,"a Haiku tie-break answer is cached like a 3.8 one");
    const haikuRejects=await corroborateP05Assessment({assessment:{...accept("SUBSTITUTE"),judgementKey:hash("haiku-rejects")},candidate:warned,requirement:req,sheet:s1,context:{...ctx,episode:"EP912",services:{p05Sleep:async()=>{}}},transport:flashDown,haikuTransport:haikuSays("REJECT")});
    assert.equal(haikuRejects.grade,"REJECT");assert.equal(haikuRejects.corroboration.outcome,"tiebreak-rejected");
    const counter={used:0};
    await assert.rejects(corroborateP05Assessment({assessment:{...accept("IDEAL"),judgementKey:hash("fourth")},candidate:warned,requirement:req,sheet:s1,context:{...ctx,episode:"EP910",services:{p05Sleep:async()=>{}}},counter,transport:flashDown,haikuTransport:async()=>{throw Object.assign(new Error("bridge down"),{code:"claude-desktop-unavailable"});}}),
      error=>error.code==="TRANSPORT_FAILURE"&&error.retryAfterMs===60000&&error.tiebreakOutcome==="tiebreak-unavailable","no tie-break verdict defers the pair (never accepts, never a permanent reject)");
    assert.equal(counter.used,0,"an unanswered tie-break does not spend the cap");
    assert.equal(fs.existsSync(path.join(root,"build/runtime/pipeline/EP910/checks_cache/tiebreaks"))?fs.readdirSync(path.join(root,"build/runtime/pipeline/EP910/checks_cache/tiebreaks")).length:0,0,"nothing is cached without a verdict");
    const down=haikuRejects;
    for(const row of [generic,rejected,confirmed,capped,down])assert.equal(validateVisualAssessmentShape(row),true);
  }
  console.log("P05 Claude judge tests passed");
}finally{removeTempDirSafe(root);}
