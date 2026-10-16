import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {buildPipelinePolicy,validatePActualMediaPolicy} from "./lib/p_pipeline_policy.mjs";
import {createPActualMediaReviewTransport,validatePActualMediaReviewRecord} from "./lib/p_actual_media_review.mjs";
import {preparePMediaObservationPackets} from "./lib/p_media_observation_packets.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";

const read=relative=>JSON.parse(fs.readFileSync(new URL(`../${relative}`,import.meta.url),"utf8"));
const canonical=value=>JSON.stringify(value,(_,v)=>v&&typeof v==="object"&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const hash=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");

test("configured Gemini observer route freezes the exact W379 contract",()=>{
  const routing=read("config/llm_routing.json"),checked=validatePActualMediaPolicy({routing}),policy=buildPipelinePolicy({routing});
  assert.equal(checked.ok,true);assert.equal(policy.actualMediaReview.policyHash,checked.policyHash);assert.deepEqual(policy.actualMediaReview.group,routing.pActualMediaReview);assert.deepEqual(policy.actualMediaReview.taskSpec,routing.tasks[routing.pActualMediaReview.task]);assert.deepEqual(validateSchema(policy,read("schemas/PipelinePolicyV1.schema.json")),[]);
});

test("media escalation wall-time bound is frozen into the pipeline policy",()=>{
  const routing=read("config/llm_routing.json");
  assert.equal(routing.pMediaEscalation.totalWallTimeMs,180000);
  const bad=structuredClone(routing);delete bad.pMediaEscalation.totalWallTimeMs;
  assert.throws(()=>buildPipelinePolicy({routing:bad}),/media escalation route or cap differs/);
});

test("malformed Gemini policy hash, task, model fallback, and unsafe paths fail closed",()=>{
  const routing=read("config/llm_routing.json");
  for(const mutate of [x=>{x.pActualMediaReview={...x.pActualMediaReview,mayAccept:true};},x=>{x.tasks["gemini-actual-media-observer"]={...x.tasks["gemini-actual-media-observer"],maxTokens:8192,allowModelFallback:true};},x=>{x.pActualMediaReview={...x.pActualMediaReview,qualificationPath:"../qualification.json"};}]){const bad=structuredClone(routing);mutate(bad);assert.equal(validatePActualMediaPolicy({routing:bad}).ok,false);}
});

test("legacy policy keeps its original shape when the additive route is absent",()=>{
  const routing=read("config/llm_routing.json");delete routing.pActualMediaReview;delete routing.pFinalWatchthrough;delete routing.tasks["gemini-actual-media-observer"];
  const policy=buildPipelinePolicy({routing});assert.equal(Object.hasOwn(policy,"actualMediaReview"),false);
  assert.equal(validatePActualMediaPolicy({routing}).ok,true);
});

test("a frozen Gemini policy never invokes the legacy native media transport",async()=>{
  const root=makeTestTempDir("p12-gemini-no-fallback-"),episode=assertFixtureEpisode(`EP${"9"}${"02"}`),routing=read("config/llm_routing.json");
  try {
    const config=path.join(root,"build/config/llm_routing.json");fs.mkdirSync(path.dirname(config),{recursive:true});fs.writeFileSync(config,`${JSON.stringify(routing)}\n`);
    let nativeCalls=0;const context={root,episode,runId:`run-v1-${"a".repeat(64)}`,stageId:"P12",policy:buildPipelinePolicy({routing})};
    const dispatch=createPActualMediaReviewTransport({context,routeClients:{lunaClient:{reviewMedia:async()=>{nativeCalls++;return {};}}},services:{p12ActualMediaReviewTransport:async()=>{nativeCalls++;return {};}}});
    await assert.rejects(()=>dispatch({episodeId:episode,runId:context.runId,scope:"P12_CHAPTERS",packets:[],producerIdentity:{provider:"engine",model:"p-stage-runtime",sessionId:null,requestId:"producer"}}),/request identity or packet set is incomplete/);
    assert.equal(nativeCalls,0);
  } finally {removeTempDirSafe(root);}
});

test("a stale frozen policy hash is rejected before media evidence access",()=>{
  const root=makeTestTempDir("p12-gemini-stale-policy-"),episode=assertFixtureEpisode(`EP${"9"}${"04"}`),routing=read("config/llm_routing.json");
  try {
    const config=path.join(root,"build/config/llm_routing.json");fs.mkdirSync(path.dirname(config),{recursive:true});fs.writeFileSync(config,`${JSON.stringify(routing)}\n`);
    const policy=buildPipelinePolicy({routing});policy.actualMediaReview.policyHash=`sha256:${"0".repeat(64)}`;
    const checked=validatePActualMediaReviewRecord({context:{root,episode,runId:`run-v1-${"b".repeat(64)}`,policy},scope:"P12_FINAL",review:{mediaObservation:{kind:"gemini-actual-media-v1"}}});
    assert.equal(checked.ok,false);assert.match(checked.errors.join(" "),/does not match current frozen route/);
  } finally {removeTempDirSafe(root);}
});

test("Gemini record validator rejects mismatched outer findings and source census",()=>{
  const root=makeTestTempDir("p12-gemini-record-"),episode=assertFixtureEpisode(`EP${"9"}${"05"}`),runId=`run-v1-${"c".repeat(64)}`,routing=read("config/llm_routing.json"),policy=buildPipelinePolicy({routing});
  const save=(relative,bytes)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);return {path:relative,sha256:hash(bytes)};};
  const makeWav=()=>{const data=Buffer.alloc(64),fmt=Buffer.alloc(16);fmt.writeUInt16LE(1,0);fmt.writeUInt16LE(1,2);fmt.writeUInt32LE(16000,4);fmt.writeUInt32LE(32000,8);fmt.writeUInt16LE(2,12);fmt.writeUInt16LE(16,14);const fh=Buffer.alloc(8),dh=Buffer.alloc(8);fh.write("fmt ");fh.writeUInt32LE(16,4);dh.write("data");dh.writeUInt32LE(data.length,4);const body=Buffer.concat([Buffer.from("WAVE"),fh,fmt,dh,data]),head=Buffer.alloc(8);head.write("RIFF");head.writeUInt32LE(body.length,4);return Buffer.concat([head,body]);};
  try {
    const routingFile=path.join(root,"build/config/llm_routing.json");fs.mkdirSync(path.dirname(routingFile),{recursive:true});fs.writeFileSync(routingFile,`${JSON.stringify(routing)}\n`);
    const source=save("media/source.mp4",Buffer.from("synthetic source")),frame=save("media/frame.jpg",Buffer.from([255,216,255,217])),audio=save("media/audio.wav",makeWav());
    const producer={provider:"engine",model:"p-stage-runtime",sessionId:"producer-session",requestId:"producer-request"},packets=[{itemId:"chapter:fixture",...source,mediaType:"video/mp4",framePackets:[{...frame,mediaType:"image/jpeg"}],audioStems:[{...audio,mediaType:"audio/wav",source:"P11-audited-chapter-audio"}]}];
    const manifest=preparePMediaObservationPackets({root,episode,runId,scope:"P12_CHAPTERS",packets,producer}),unit=manifest.units[0],requestId="gemini-unit-request",responseId="gemini-provider-response",completedAt="2026-10-05T12:00:00.000Z";
    const observation={schemaVersion:1,requestId,itemId:unit.unitId,observations:unit.questions.map(question=>({questionId:question.questionId,mediaIds:question.mediaIds,answer:"synthetic observation"})),verdict:"PASS",findings:[],mayAccept:false};
    const evidence={schemaVersion:1,adapterId:"gemini-generate-content-image-audio-v1",adapterHash:"a".repeat(64),model:"gemini-3.5-flash-lite",provider:"gemini",endpoint:"generateContent",requestId,providerResponseId:responseId,requestBodySha256:"b".repeat(64),responseBodySha256:"c".repeat(64),promptSha256:"d".repeat(64),responseSchemaSha256:"e".repeat(64),media:[...unit.frames,unit.audio].map((medium,index)=>({mediaId:medium.mediaId,mimeType:medium.mimeType,sha256:medium.sha256,byteLength:fs.statSync(path.join(root,medium.path)).size,partIndex:index+1})),producer,reviewer:{provider:"gemini",model:"gemini-3.5-flash-lite",providerProjectKeyBucket:"synthetic",requestId,providerResponseId:responseId,sessionId:null},qualificationFingerprint:"f".repeat(64),spendAuthorityHash:"1".repeat(64),finishReason:"STOP",usage:{available:false},startedAt:completedAt,completedAt,mayAccept:false};
    const result={schemaVersion:1,kind:"PMediaObservationResultV1",manifestHash:manifest.manifestHash,status:"COMPLETE",verdict:"PASS",unitResults:[{unitId:unit.unitId,observation,evidence}],coverage:manifest.sourcePackets.map(packet=>({itemId:packet.itemId,sourceSha256:packet.sha256,frameHashes:packet.framePackets.map(row=>row.sha256),audioSources:packet.audioStems.map(stem=>({sha256:stem.sha256,totalSamples:stem.totalSamples,ranges:[{startSample:unit.startSample,endSample:unit.endSample,unitIds:[unit.unitId]}]}))})),nextEligibleAt:null,mayAccept:false};
    const dir=`build/runtime/pipeline/${episode}/runs/${runId}/media-observation/P12_CHAPTERS`,manifestPath=`${dir}/manifest.json`,resultPath=`${dir}/result.json`,manifestBytes=Buffer.from(`${canonical(manifest)}\n`),resultBytes=Buffer.from(`${canonical(result)}\n`);save(manifestPath,manifestBytes);save(resultPath,resultBytes);
    const manifestRef={path:manifestPath,sha256:`sha256:${hash(manifestBytes)}`},resultRef={path:resultPath,sha256:`sha256:${hash(resultBytes)}`};
    const review={episodeId:episode,runId,reviewId:`p12-P12_CHAPTERS-${manifest.manifestHash}`,scope:"P12_CHAPTERS",producerIdentity:producer,reviewerIdentity:{provider:"gemini",model:"gemini-3.5-flash-lite",transport:"generateContent",sessionId:null,requestId},route:{provider:"gemini",model:"gemini-3.5-flash-lite",transport:"generateContent",mayAccept:false},inputHashes:{manifest:manifestRef.sha256,result:resultRef.sha256},observedMediaHashes:[`sha256:${source.sha256}`],findings:[{itemId:"chapter:fixture",code:"ACTUAL_MEDIA_PACKET_REVIEW",severity:"info",evidenceRefs:[`${resultPath}#${unit.unitId}`]}],verdict:"PASS",requestId,responseId,usage:{available:false},reviewedAt:completedAt,mediaObservation:{kind:"gemini-actual-media-v1",policyHash:policy.actualMediaReview.policyHash,manifest:manifestRef,result:resultRef}};
    const context={root,episode,runId,policy},valid=validatePActualMediaReviewRecord({context,review,scope:"P12_CHAPTERS",items:packets,producerIdentity:producer});assert.deepEqual(valid,{ok:true,errors:[]});
    assert.equal(validatePActualMediaReviewRecord({context,review:{...review,findings:[{...review.findings[0],severity:"error"}]},scope:"P12_CHAPTERS",items:packets,producerIdentity:producer}).ok,false);
    assert.equal(validatePActualMediaReviewRecord({context,review,scope:"P12_CHAPTERS",items:[{...packets[0],sha256:`sha256:${"0".repeat(64)}`}],producerIdentity:producer}).ok,false);
  } finally {removeTempDirSafe(root);}
});

test("all independent review schema copies have exact oneOf parity",()=>{
  const review=read("schemas/PIndependentReviewV1.schema.json"),set=read("schemas/PIndependentReviewSetV1.schema.json"),artifacts=read("schemas/PipelineArtifactSetV1.schema.json"),embedded=artifacts.oneOf.find(row=>row.properties?.kind?.const==="reviews")?.properties?.items?.items;
  assert.ok(embedded);assert.equal(canonical(set.properties.reviews.items),canonical(review));assert.equal(canonical(embedded),canonical(review));
});

test("Gemini review schema is closed and distinct from native and Opus branches",()=>{
  const schema=read("schemas/PIndependentReviewV1.schema.json");assert.equal(schema.oneOf.length,3);
  const [native,gemini,creative]=schema.oneOf;
  assert.equal(native.additionalProperties,false);assert.equal(native.properties.mediaObservation,undefined);
  assert.equal(gemini.additionalProperties,false);assert.deepEqual(gemini.properties.scope.enum,["P12_CHAPTERS","P12_FINAL"]);assert.ok(gemini.required.includes("mediaObservation"));assert.equal(gemini.properties.reviewerIdentity.properties.sessionId.type,"null");
  assert.equal(creative.properties.scope.const,"P12_CREATIVE");assert.ok(creative.required.includes("mediaObservation"));assert.equal(creative.properties.producerIdentity.properties.provider.const,"gemini");assert.equal(creative.properties.reviewerIdentity.properties.model.const,"claude-opus-5-5");
  assert.equal(creative.properties.producerIdentity.properties.transport.const,"generateContent");
});

test("Gemini model-call receipt branch remains closed and null-scoped",()=>{
  const schema=read("schemas/PipelineStageReceiptV1.schema.json"),branches=schema.properties.modelCalls.items.oneOf;assert.equal(branches.length,2);assert.equal(branches[0].properties.sessionId.type,"string");assert.equal(branches[1].properties.provider.const,"gemini");assert.equal(branches[1].properties.sessionId.type,"null");assert.equal(branches[1].additionalProperties,false);
});
