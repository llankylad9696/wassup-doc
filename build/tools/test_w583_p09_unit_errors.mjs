// W583: one bad P09 candidate (provider bytes, unmeasurable/unwindowable audio, unusable model answer) closes only that
// candidate; its siblings proceed and an engine defect still throws. Fixture-only: injected materializer/spawn, mocked fetch.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {syntheticWav} from "./fixtures/gemini_p_audio_fixture.mjs";
const nativeFetch=globalThis.fetch;let fetchHandler=nativeFetch;globalThis.fetch=(...args)=>fetchHandler(...args);
const {checkPAudioCandidates}=await import("./lib/p_audio_sourcing.mjs");
const {ProviderMaterializationError}=await import("./lib/candidate_batch_integrity.mjs");
const {auditionPAudioCandidates}=await import("./p09_audio_plan.mjs");
const {GEMINI_P_AUDIO_QUESTIONS}=await import("./lib/gemini_p_audio_audition.mjs");
const {qualifyGeminiPAudio,validateGeminiPAudioAuthority}=await import("./lib/gemini_p_audio_qualification.mjs");

const hex=value=>crypto.createHash("sha256").update(value).digest("hex");
const runId=`run-v1-${hex("w583-run")}`;
function candidate(itemId){const url=`https://fixture.invalid/${itemId}`,contractHash=hex(`owned-library-contract`),requestHash=hex(`owned-library/${itemId}`);
  return {schemaVersion:"2.0.0",candidateId:`owned-library-${itemId}`,providerId:"owned-library",providerItemId:itemId,mediaType:"sfx",sourceUrl:url,directUrl:url,thumbnailUrl:null,rights:{status:"KNOWN",license:"owned",statement:"fixture rights",evidenceUri:url},technical:{mimeType:"audio/mpeg",codec:"mp3",bytes:null,width:null,height:null,durationMs:3000,frameRate:null,colorSpace:null,audioChannels:null},relevance:{queryTerms:["impact"],matchedTerms:["impact"],coverage:1,score:100,warning:false},contentHash:null,requestHash,fieldStates:{mediaType:"VALUE",sourceUrl:"VALUE",directUrl:"VALUE",thumbnailUrl:"ABSENT",rights:"VALUE",mimeType:"UNKNOWN",codec:"UNKNOWN",bytes:"UNKNOWN",width:"NOT_APPLICABLE",height:"NOT_APPLICABLE",durationMs:"VALUE",frameRate:"NOT_APPLICABLE",colorSpace:"NOT_APPLICABLE",audioChannels:"UNKNOWN",contentHash:"UNKNOWN"},provenance:{contractHash,requestHash,rawRecordHash:hex(itemId),queryVariantId:`q-${itemId}`,retrievedAt:"2026-10-15T00:00:00.000Z"},transferRecipe:{providerId:"owned-library",providerItemId:itemId,recordUri:url,adapterHash:hex("adapter"),contractHash,sourceKind:"audio",renditionPolicy:"provider-default",providerMetadata:{}}};}

test("W583 finding 1: a fresh candidate whose provider bytes fail closes only that candidate",async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"w583-p09-source-")),episode=assertFixtureEpisode("EP"+983),content=Buffer.from("w583 fixture audio"),sourceHash=hex(content);
  try{
    const file=path.join(root,"videos",episode,"_work",runId,"good.mp3");fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,content);
    const rows=["good","large","drift","transport","request"].map(candidate);
    const failures={large:()=>new ProviderMaterializationError("Download exceeds cap","PROVIDER_CONTENT_TOO_LARGE"),drift:()=>Object.assign(new Error("refetched media does not match the candidate content hash"),{code:"STALE_CHECKPOINT"}),transport:()=>Object.assign(new Error("socket hang up"),{code:"ECONNRESET"}),request:()=>Object.assign(new Error("fetch failed"),{code:"TRANSPORT_FAILURE"})};
    const context=materializeCandidate=>({root,episode,runId,policy:{relevanceRubric:{minimumScore:0,minimumCoverage:0}},capabilitySnapshot:{schemaVersion:"CapabilitySnapshotV1",registryHash:hex("registry"),treatments:[]},services:{materializeCandidate}});
    const demand={demandId:"event",kind:"sfx",chapterId:null,beatId:"b",wordStartMs:0,wordEndMs:3000,query:"impact",attempts:[{candidateIds:rows.map(row=>row.candidateId)}]};
    const materializer=async({candidate:row})=>{const id=row.providerItemId;if(failures[id])throw failures[id]();return {file,probe:{status:"PASS",measured:{fileSha256:sourceHash,mimeType:"audio/mpeg",bytes:content.length,durationMs:3000,channels:2},evidenceRef:{sha256:sourceHash,source:"fixture"}}};};
    const pairs=await checkPAudioCandidates({context:context(materializer),demands:[demand],candidates:rows});
    assert.deepEqual(pairs.map(row=>row.candidate.candidateId),["owned-library-good"],"the sibling proceeds to a checked pair");
    assert.deepEqual(pairs.skipped.map(row=>[row.candidateId,row.status,row.code]),[["owned-library-large","UNKNOWN","PROVIDER_CONTENT_TOO_LARGE"],["owned-library-drift","UNKNOWN","STALE_CHECKPOINT"],["owned-library-transport","UNKNOWN","ECONNRESET"],["owned-library-request","UNKNOWN","TRANSPORT_FAILURE"]]);
    assert.ok(pairs.skipped.every(row=>row.demandId==="event"&&row.reason.length>0),"each skip records why");
    // Engine defects still stop the stage: a programming error, and a STALE_CHECKPOINT that is not a content-hash drift.
    await assert.rejects(checkPAudioCandidates({context:context(async()=>{throw new TypeError("cannot read properties of undefined");}),demands:[demand],candidates:rows}),TypeError);
    await assert.rejects(checkPAudioCandidates({context:context(async()=>{throw Object.assign(new Error("materialization rights receipt does not match the normalized candidate"),{code:"STALE_CHECKPOINT"});}),demands:[demand],candidates:rows}),error=>error.code==="STALE_CHECKPOINT");
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("W583 findings 2+3: one unmeasurable, unwindowable or unusable-answer candidate drops only itself",async()=>{
  const root=makeTestTempDir("w583-p09-audition-"),episode=assertFixtureEpisode(`EP${"9"}${"84"}`),priorEnv=new Map();
  const copy=relative=>{const target=path.join(root,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(process.cwd(),relative),target);};
  const setEnv=(name,value)=>{if(!priorEnv.has(name))priorEnv.set(name,process.env[name]);if(value===undefined)delete process.env[name];else process.env[name]=value;};
  try{
    for(const name of Object.keys(process.env).filter(name=>/^GEMINI_API_KEY(_\d+)?$/.test(name)))setEnv(name,undefined);
    for(const relative of ["build/config/llm_routing.json","build/config/provider_rate_limits.json","build/config/provider_capabilities.json","build/config/standing_user_authorizations.json","build/tools/lib/gemini_p_audio_qualification.mjs","build/tools/lib/gemini_p_audio_audition.mjs","build/tools/lib/llm_client.mjs","build/schemas/GeminiPAudioAuditionV1.schema.json","build/schemas/PAudioAuditionV2.schema.json"])copy(relative);
    for(let i=0;i<19;i++)setEnv(i===0?"GEMINI_API_KEY":`GEMINI_API_KEY_${i+1}`,`fixture-gemini-key-${i+1}`);
    setEnv("GEMINI_BASE_URL",undefined);
    // Binary paths only need to exist; every spawn goes through the injected spawnAudio.
    for(const name of ["HYPERFRAMES_FFMPEG_PATH","HYPERFRAMES_FFPROBE_PATH","HYPERFRAMES_BROWSER_PATH"])setEnv(name,process.execPath);
    const answers=Object.fromEntries(GEMINI_P_AUDIO_QUESTIONS.map(q=>[q.questionId,{answer:q.answerEnum[0]}]));
    const reply=(request,overrides={},finishReason="STOP")=>new Response(JSON.stringify({responseId:`w583-${crypto.randomUUID()}`,candidates:[{content:{parts:[{text:JSON.stringify({schemaVersion:1,role:request.role,requestId:request.requestId,answers,summary:"synthetic audio observation of a steady fixture bed",findings:[],mayAccept:false,...(request.role==="REVIEWER"?{verdict:"PASS"}:{}),...overrides})}]},finishReason}],usageMetadata:{promptTokenCount:120,candidatesTokenCount:50,totalTokenCount:170}}),{status:200,headers:{"content-type":"application/json"}});
    const tokens=()=>new Response(JSON.stringify({totalTokens:120}),{status:200,headers:{"content-type":"application/json"}});
    const promptOf=body=>JSON.parse(body.contents[0].parts[0].text.split("\n---\n").at(-1));
    const audioOf=body=>{const part=body.contents[0].parts.find(row=>row.inlineData||row.inline_data);return hex(Buffer.from((part.inlineData||part.inline_data).data,"base64"));};
    // Live qualification on a mocked wire (no network), exactly as test_gemini_p_audio_audition.mjs does.
    let reviewerCalls=0;
    fetchHandler=async(url,options={})=>{const body=JSON.parse(options.body);if(String(url).includes(":countTokens"))return tokens();const request=promptOf(body);return reply(request,request.role==="REVIEWER"?{verdict:["PASS","FAIL","UNCERTAIN"][(reviewerCalls++)%3]}:{});};
    const benchmark=syntheticWav();fs.mkdirSync(path.join(root,"media"),{recursive:true});fs.writeFileSync(path.join(root,"media/benchmark.wav"),benchmark);
    const sourcePath=path.join(root,"benchmark/source.txt");fs.mkdirSync(path.dirname(sourcePath),{recursive:true});fs.writeFileSync(sourcePath,"Synthetic benchmark source for the mocked live qualification test");
    const expected=Object.fromEntries(GEMINI_P_AUDIO_QUESTIONS.map(q=>[q.questionId,[q.answerEnum[0]]]));
    const manifest={schemaVersion:1,artifact:"GeminiPAudioBenchmarkV1",source:"real-audio",episode:episode.replace(/^EP9/iu,"EP8"),approvedBy:"director",approvedAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+86400000).toISOString(),intendedUse:"W583 P09 unit-error test",cases:["OBSERVER","REVIEWER"].flatMap(role=>["positive","negative","uncertain"].map(outcome=>({caseId:`${role.toLowerCase()}-${outcome}`,role,outcome,source:"real-audio",criteria:"synthetic audio observation",audio:{path:"media/benchmark.wav",sha256:hex(benchmark)},sourceRef:{path:"benchmark/source.txt",sha256:hex(fs.readFileSync(sourcePath))},expected:{answers:expected,requiredFindingCodes:[],...(role==="REVIEWER"?{verdict:{positive:"PASS",negative:"FAIL",uncertain:"UNCERTAIN"}[outcome]}:{})}})))};
    fs.writeFileSync(path.join(root,"benchmark/manifest.json"),JSON.stringify(manifest));
    const qualification=await qualifyGeminiPAudio({root,manifestPath:"benchmark/manifest.json",live:true});assert.equal(qualification.status,"QUALIFIED",qualification.reason);assert.equal(validateGeminiPAudioAuthority({root}).ok,true);

    // One candidate per behaviour. Source and window bytes are distinct so the fake spawn and the mocked wire can tell them apart.
    const behaviours=["good","probe-fail","probe-malformed","unmeasurable","window-fail","blocked-answer","schema-answer","shape-answer","reviewer-fail","short-summary","good-2"];
    const wavFor=(seed)=>{const bytes=syntheticWav();bytes.fill(seed,44);return bytes;};
    const byWindow=new Map(),bySource=new Map(),entries=[];
    behaviours.forEach((behaviour,index)=>{
      const sourceRel=`build/runtime/fixture/${behaviour}.mp3`,sourceBytes=Buffer.from(`w583 source ${behaviour}`),window=wavFor(index+1);fs.mkdirSync(path.join(root,path.dirname(sourceRel)),{recursive:true});fs.writeFileSync(path.join(root,sourceRel),sourceBytes);
      const row={candidateId:`candidate-${behaviour}`,mediaType:"music",contentHash:hex(sourceBytes)};
      bySource.set(path.resolve(root,sourceRel),{behaviour,window});byWindow.set(hex(window),behaviour);
      entries.push({candidate:row,asset:{assetId:`asset-${behaviour}`,candidateId:row.candidateId,path:sourceRel,sourceHash:row.contentHash,rightsReceiptHash:hex(`rights-${behaviour}`),kind:"audio"},requirement:{opportunityId:`requirement-${behaviour}`}});
    });
    const probeJson=JSON.stringify({format:{duration:"10.000"},streams:[{codec_type:"audio",sample_rate:"48000",channels:2}]});
    const spawnAudio=(exe,args)=>{
      if(args[0]==="-v"){const {behaviour}=bySource.get(path.resolve(args.at(-1)));if(behaviour==="engine-enoent")return {error:Object.assign(new Error("spawn ffprobe ENOENT"),{code:"ENOENT"}),status:null};if(behaviour==="probe-fail")return {status:1,stdout:"",stderr:"Invalid data found when processing input"};if(behaviour==="probe-malformed")return {status:0,stdout:"not json"};if(behaviour==="unmeasurable")return {status:0,stdout:JSON.stringify({format:{duration:"N/A"},streams:[{codec_type:"audio",sample_rate:"48000",channels:2}]})};return {status:0,stdout:probeJson};}
      const source=bySource.get(path.resolve(args[args.indexOf("-i")+1]));if(source.behaviour==="window-fail")return {status:1,stderr:"decode error"};fs.writeFileSync(args.at(-1),source.window);return {status:0};
    };
    fetchHandler=async(url,options={})=>{const body=JSON.parse(options.body);if(String(url).includes(":countTokens"))return tokens();const request=promptOf(body),behaviour=byWindow.get(audioOf(body));
      if(behaviour==="blocked-answer"&&request.role==="OBSERVER")return reply(request,{},"SAFETY");
      // llm_client's own schema check turns a schema-violating answer into a dispatched failure (PROVIDER_DEFERRED, like
      // blocked-answer); an answer that passes the wire schema but breaks the closed role contract is PROVIDER_SHAPE_ERROR.
      if(behaviour==="schema-answer"&&request.role==="OBSERVER")return reply(request,{answers:{speech:{answer:"clear"}}});
      if(behaviour==="shape-answer"&&request.role==="OBSERVER")return reply(request,{requestId:"echoed-a-foreign-request-id"});
      if(behaviour==="short-summary"&&request.role==="OBSERVER")return reply(request,{summary:"too short"});
      if(behaviour==="reviewer-fail"&&request.role==="REVIEWER")return reply(request,{verdict:"FAIL"});
      return reply(request);};
    const {createGeminiPAudioAuditionServices}=await import("./lib/gemini_p_audio_audition.mjs");
    const context={root,episode,runId,stageRunId:"w583-fixture-stage",services:{spawnAudio}};const gemini=createGeminiPAudioAuditionServices({context});context.services.audioAuditionTransport=gemini.observe;context.services.audioAuditionReviewer=gemini.review;
    const audioPolicy={maxLevelDb:-12};
    const result=await auditionPAudioCandidates({context,entries,audioPolicy});
    assert.deepEqual(result.auditions.map(row=>row.candidateId),["candidate-good","candidate-good-2"],"siblings of every bad candidate are auditioned");
    assert.ok(result.auditions.every(row=>row.decision==="PASS"&&row.schemaVersion==="PAudioAuditionV2"));
    assert.deepEqual(Object.fromEntries(result.dropped.map(row=>[row.candidateId,row.code])),{"candidate-probe-fail":"TECHNICAL_REJECT","candidate-probe-malformed":"TECHNICAL_REJECT","candidate-unmeasurable":"TECHNICAL_REJECT","candidate-window-fail":"TECHNICAL_REJECT","candidate-blocked-answer":"PROVIDER_DEFERRED","candidate-schema-answer":"PROVIDER_DEFERRED","candidate-shape-answer":"PROVIDER_SHAPE_ERROR","candidate-reviewer-fail":"QA_BLOCK","candidate-short-summary":"PROVIDER_SHAPE_ERROR"});
    assert.ok(result.dropped.every(row=>row.status==="UNKNOWN"&&row.reason.includes(row.candidateId)),"each drop names its candidate and why");

    // The adapter itself returns a typed per-candidate UNKNOWN for an unusable answer, never a throw.
    const shapeWindow=path.join(root,"media/shape.wav"),shapeBytes=wavFor(40);fs.writeFileSync(shapeWindow,shapeBytes);byWindow.set(hex(shapeBytes),"shape-answer");
    const unknown=await gemini.observe({candidateId:"candidate-shape-answer",requirementId:"requirement-shape",audioHash:"a".repeat(64),rightsReceiptHash:"b".repeat(64),windowHash:hex(shapeBytes),windowPath:"media/shape.wav",window:{startMs:0,endMs:1000},requirement:{opportunityId:"requirement-shape"},audioPolicy});
    assert.equal(unknown.status,"UNKNOWN");assert.equal(unknown.code,"PROVIDER_SHAPE_ERROR");assert.equal(unknown.execution,null);

    // All candidates for a need failing keeps the existing empty result (no invented audition) rather than a throw.
    const allBad=await auditionPAudioCandidates({context,entries:entries.filter(row=>row.candidate.candidateId.endsWith("probe-fail")||row.candidate.candidateId.endsWith("window-fail")),audioPolicy});
    assert.deepEqual(allBad.auditions,[]);assert.equal(allBad.dropped.length,2);

    // Engine defects still throw: a probe binary that cannot start, and a programming error in the audition.
    const enoentRel="build/runtime/fixture/engine-enoent.mp3",enoentBytes=Buffer.from("w583 source engine-enoent");fs.writeFileSync(path.join(root,enoentRel),enoentBytes);bySource.set(path.resolve(root,enoentRel),{behaviour:"engine-enoent",window:wavFor(41)});
    const enoent={candidate:{candidateId:"candidate-engine-enoent",mediaType:"music",contentHash:hex(enoentBytes)},asset:{assetId:"asset-engine-enoent",candidateId:"candidate-engine-enoent",path:enoentRel,sourceHash:hex(enoentBytes),rightsReceiptHash:hex("rights-engine"),kind:"audio"},requirement:{opportunityId:"requirement-engine"}};
    await assert.rejects(auditionPAudioCandidates({context,entries:[enoent],audioPolicy}),error=>error.code==="TECHNICAL_REJECT"&&error.errorClass!=="provider-materialization-error"&&/could not start/.test(error.message));
    await assert.rejects(auditionPAudioCandidates({context,entries:[enoent],audioPolicy,audition:async()=>{throw new TypeError("undefined is not a function");}}),TypeError);
  }finally{fetchHandler=nativeFetch;for(const [name,value] of priorEnv){if(value===undefined)delete process.env[name];else process.env[name]=value;}removeTempDirSafe(root);}
});
