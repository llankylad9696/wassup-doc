import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {writePArtifact} from "./lib/p_stage_runtime.mjs";
import {validateP11} from "./lib/p_stage_gates.mjs";
import {renderPChapterSet,writeP11RenderArtifacts} from "./p11_render_chapters.mjs";
import {auditPChapterOutput,chapterDurationMatches,p11ManifestContentHash} from "./lib/p_chapter_audit.mjs";
import {collectP12DeliveryPackageInputs,outputManifestHash} from "./lib/p12_delivery_supplier.mjs";
import {loadDeliveryProfile} from "./lib/delivery_profiles.mjs";
import {sha256File} from "./lib/render_fingerprint.mjs";
import {writePackagingFixture} from "./lib/test_packaging_fixture.mjs";
import {inspectGeminiActualMediaObserver} from "./lib/gemini_actual_media_observer.mjs";
import {qualifyGeminiActualMedia,validateGeminiActualMediaQualification} from "./lib/gemini_actual_media_qualification.mjs";
import {activateBuildDelegation,authorizeMediaReviewTransmission} from "./lib/build_delegation.mjs";

const require=createRequire(import.meta.url),episode=assertFixtureEpisode(["EP","9","66"].join(""));
const sha=value=>crypto.createHash("sha256").update(value).digest("hex");
const write=(root,relative,value)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"||Buffer.isBuffer(value)?value:JSON.stringify(value,null,2)+"\n");return file;};
const copy=(root,relative)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.copyFileSync(path.resolve(relative),file);};
const contextFor=root=>({root,episode,runId:`run-v1-${sha("w466-fixture")}`,stageRunId:"w466-fixture-stage",stageId:"P11",runConfig:{inputHashes:{}},paths:{receipts:path.join(root,"receipts")}});
const artifact=async(context,role,payload,schema,relativePath=`artifacts/${role}.json`)=>{
  const row=await writePArtifact({context,role,relativePath,payload,schema});
  return {...row,payload:JSON.parse(fs.readFileSync(path.join(context.root,row.path),"utf8"))};
};
function run(binary,args,root){
  const stdoutFile=path.join(root,"process.stdout"),stderrFile=path.join(root,"process.stderr"),out=fs.openSync(stdoutFile,"w"),err=fs.openSync(stderrFile,"w");
  let result;
  try{result=spawnSync(binary,args,{cwd:root,shell:false,windowsHide:true,stdio:["ignore",out,err],timeout:60000});}
  finally{fs.closeSync(out);fs.closeSync(err);}
  const stdout=fs.readFileSync(stdoutFile,"utf8"),stderr=fs.readFileSync(stderrFile,"utf8");
  assert.equal(result.error,undefined,result.error?.message);assert.equal(result.status,0,stderr);return {...result,stdout,stderr};
}

test("R2/R4: real fractional-frame mux, first P11 publication, replay and tamper refusal",async()=>{
  const root=makeTestTempDir("w466-p11-");
  try{
    copy(root,"build/config/delivery_profiles.json");copy(root,"build/schemas/PChapterAuditV1.schema.json");copy(root,"build/schemas/ChapterRenderManifestV1.schema.json");
    const context=contextFor(root);context.deliveryProfile=loadDeliveryProfile(root);
    const chapterId="fractional",base=`videos/${episode}/chapters/${chapterId}`,durationMs=1183;
    write(root,`${base}/index.html`,"<main>Isolated mux contract fixture</main>");write(root,"assets/TH_Converted.mp3","fixture narration identity");
    const ffmpeg=require("ffmpeg-static"),ffprobe=require("ffprobe-static").path;
    const mixPath=`${base}/chapter_mix.wav`,mixFile=path.join(root,mixPath),renderPath=`${base}/render.mp4`,renderFile=path.join(root,renderPath);
    run(ffmpeg,["-hide_banner","-loglevel","error","-y","-f","lavfi","-i",`sine=frequency=440:sample_rate=48000:duration=${durationMs/1000}`,"-ac","2","-c:a","pcm_s16le",mixFile],root);
    fs.copyFileSync(mixFile,path.join(root,base,"input-audio.mp3"));
    run(ffmpeg,["-hide_banner","-loglevel","error","-y","-f","lavfi","-i","testsrc2=size=1920x1080:rate=30","-i",mixFile,"-t",String(Math.ceil(durationMs*30/1000)/30),"-c:v","libx264","-threads","1","-preset","ultrafast","-pix_fmt","yuv420p","-c:a","aac","-ar","48000","-ac","2",renderFile],root);
    const probe=JSON.parse(run(ffprobe,["-v","error","-show_format","-show_streams","-of","json",renderFile],root).stdout);
    const mixProbe=JSON.parse(run(ffprobe,["-v","error","-show_format","-of","json",mixFile],root).stdout);
    const audioReceipt={path:mixPath,outputHash:sha256File(mixFile),durationMs:Math.round(Number(mixProbe.format.duration)*1000),sampleRateHz:48000,channels:2},mixReceiptHash=sha(JSON.stringify(audioReceipt));
    write(root,`${base}/index.html`,`<audio id="chapter-mix-${chapterId}" data-mix-sha256="${audioReceipt.outputHash}" data-mix-receipt-sha256="${mixReceiptHash}" src="chapter_mix.wav"></audio>`);
    write(root,`${base}/manifest.json`,{schemaVersion:"PChapterManifestV1",episodeId:episode,chapterId,audioMixHash:audioReceipt.outputHash,audioReceipt});
    context.services={ffmpegPath:ffmpeg,decodeAudioChild:(binary,args,options)=>spawnSync(binary,args,{...options,shell:false})};
    const graph={graphHash:sha("graph")},closure={closureHash:sha("closure")},child={chapterId,presentationStartMs:0,presentationEndMs:durationMs},composition={chapterId,graphHash:graph.graphHash,inputHash:sha("child"),inputFingerprint:sha("child"),durationMs};
    const auditArgs={root,context,renderGraph:graph,chapterInput:child,composition,audioReceipt,probe,oracle:{schemaVersion:"RenderOracleReportV1",scope:"chapter",ok:true,findings:[]}};
    const postAudit=auditPChapterOutput(auditArgs);
    assert.notEqual(postAudit.measurements.durationMs,durationMs,"real mux must exercise fractional-frame rounding");
    assert.equal(postAudit.chapters[0].pass,true);
    const withDelta=delta=>({...probe,format:{...probe.format,duration:String((durationMs+delta)/1000)}});
    assert.equal(auditPChapterOutput({...auditArgs,probe:withDelta(40)}).chapters[0].pass,true,"inclusive boundary");
    assert.throws(()=>auditPChapterOutput({...auditArgs,probe:withDelta(41)}),error=>error.code==="QA_BLOCK");
    assert.throws(()=>auditPChapterOutput({...auditArgs,audioReceipt:{...audioReceipt,outputHash:sha("wrong audio")}}),error=>error.code==="STALE_CHECKPOINT");
    for(const invalid of [NaN,Infinity,0,-1])assert.equal(chapterDurationMatches(invalid,durationMs,{fps:30}),false);
    assert.equal(chapterDurationMatches(1050,1000,{fps:20}),true);assert.equal(chapterDurationMatches(1051,1000,{fps:20}),false);
    assert.equal(chapterDurationMatches(1000,1000,{fps:NaN}),false);
    for(const change of [{sampleRateHz:44100},{channels:1},{durationMs:NaN}])assert.throws(()=>auditPChapterOutput({...auditArgs,audioReceipt:{...audioReceipt,...change}}),error=>error.code==="QA_BLOCK");
    const chapterIndex={schemaVersion:"PChapterInputIndexV1",episodeId:episode,runId:context.runId,contextHash:sha("context"),graphHash:graph.graphHash,closureHash:closure.closureHash,alignmentHash:sha("alignment"),profileHash:context.deliveryProfile.sha256,assetManifestHash:sha("assets"),retainedAudio:{path:mixPath,sha256:audioReceipt.outputHash,sourceStartMs:0,durationMs,sampleRateHz:48000,channels:2},chapters:[{chapterId,presentationStartMs:0,presentationEndMs:durationMs,path:"artifacts/child.json",sha256:composition.inputHash}]};
    const inputRow=await artifact({...context,stageId:"P10"},"chapter-input",chapterIndex,"PChapterInputIndexV1");
    write(root,"receipts/P10.json",{outputs:[inputRow]});
    // Exercise the real provenance writer with a bounded offline renderer seam.
    // The MP4 above is a real FFmpeg mux, not a claimed HyperFrames/GPU render.
    const rendered=await renderPChapterSet({context:{...context,renderGraphHash:graph.graphHash},compositions:[composition],
      issueGrant:()=>({env:{HYPERFRAMES_HANDOFF_TOKEN:"isolated-fixture-token"},stageRunId:context.stageRunId,parentRunId:context.stageRunId}),consumeGrant:()=>true,
      renderSessionFactory:async()=>({cliSha256:sha("isolated-fixture-renderer"),render:async options=>{assert.equal(options.gpu,true);return {real:false};},close:async()=>{}}),
      probeChild:(_binary,args)=>run(ffprobe,args,root)});
    const produced=writeP11RenderArtifacts({context,graph,closure,chapterIndex,children:[child],mixes:[{sha256:audioReceipt.outputHash,receipt:audioReceipt}],rendered,postAudits:[postAudit]});
    const outputs=[];for(const output of produced.outputs)outputs.push(await artifact(context,output.role,output.payload,output.schema,output.relativePath));
    assert.equal(fs.existsSync(path.join(context.paths.receipts,"P11.json")),false);
    assert.deepEqual((await validateP11({context,outputs})),{ok:true,errors:[]},"first publication uses supplied writer rows");
    assert.deepEqual((await validateP11({context,outputs,phase:"resume"})),{ok:true,errors:[]},"replay does not need its own receipt");
    for(const output of outputs){const replay=await artifact(context,output.role,output.payload,output.payloadSchema,output.path);assert.equal(replay.sha256,output.sha256);assert.match(output.manifestHash,/^sha256:[a-f0-9]{64}$/);}
    const manifest=outputs.find(row=>row.role==="chapter-render-manifest"),audit=outputs.find(row=>row.role==="chapter-audit");
    assert.equal(audit.payload.chapterManifestHash,p11ManifestContentHash(manifest.payload));
    const reversed=Object.fromEntries(Object.entries(manifest.payload).reverse());assert.equal(p11ManifestContentHash(reversed),audit.payload.chapterManifestHash);
    for(const row of outputs){const file=path.join(root,row.path),bytes=fs.readFileSync(file);fs.appendFileSync(file," ");assert.equal((await validateP11({context,outputs})).ok,false,"one-byte tamper must fail even when JSON is unchanged");fs.writeFileSync(file,bytes);}
    const changed=structuredClone(manifest.payload);changed.chapters[0].durationMs++;
    const changedRow=await artifact({...context,runId:`run-v1-${sha("changed-content")}`},"chapter-render-manifest",changed,"ChapterRenderManifestV1","changed/manifest.json");
    assert.equal((await validateP11({context,outputs:[audit,changedRow]})).ok,false,"valid writer bytes still require the matching audit content identity");
    assert.equal((await validateP11({context,outputs:[...outputs,manifest]})).ok,false,"duplicate role refuses");
  }finally{removeTempDirSafe(root);}
});

test("R5: P12 consumes prefixed hashes from writePArtifact and rejects changed/ambiguous manifests",async()=>{
  const root=makeTestTempDir("w466-receipt-");
  try{
    const context=contextFor(root),payload={schemaVersion:"PipelineArtifactSetV1",episodeId:episode,runId:context.runId,kind:"checks",items:[]};
    const row=await artifact({...context,stageId:"P05"},"checks",payload,"PipelineArtifactSetV1");
    const receipt=outputs=>write(root,"receipts/P05.json",{outputs});receipt([row]);
    assert.deepEqual(outputManifestHash(context,"P05","checks"),{path:row.manifestPath,sha256:sha256File(path.join(root,row.manifestPath))});
    const manifestFile=path.join(root,row.manifestPath),bytes=fs.readFileSync(manifestFile);fs.appendFileSync(manifestFile," ");
    assert.throws(()=>outputManifestHash(context,"P05","checks"),error=>error.code==="STALE_CHECKPOINT");fs.writeFileSync(manifestFile,bytes);
    for(const hash of [row.manifestHash.slice(7),`sha256:${row.manifestHash}`,"sha256:invalid"]){receipt([{...row,manifestHash:hash}]);assert.throws(()=>outputManifestHash(context,"P05","checks"),error=>error.code==="MISSING_FIELD");}
    for(const rows of [[],[row,row]]){receipt(rows);assert.throws(()=>outputManifestHash(context,"P05","checks"),error=>error.code==="MISSING_FIELD");}
  }finally{removeTempDirSafe(root);}
});

test("R4: P12 unique join accepts bounded rounding but rejects invalid durations and final drift",async()=>{
  const root=makeTestTempDir("w466-supplier-");
  try{
    const context={...contextFor(root),stageId:"P12"},graph={graphHash:sha("graph")},chapterId="fractional",durationMs=1183;
    write(root,"build/intelligence/channel_profile.json",{niche_id:"fixture-niche",locale:"en-GB"});
    context.runConfig.inputHashes={"build/intelligence/channel_profile.json":`sha256:${sha256File(path.join(root,"build/intelligence/channel_profile.json"))}`};
    const finalPath=`videos/${episode}/final.mp4`,chapterPath=`videos/${episode}/chapters/${chapterId}/render.mp4`;
    write(root,finalPath,"assembled fixture bytes");write(root,chapterPath,"chapter fixture bytes");
    const assembly={finalPath,finalHash:sha256File(path.join(root,finalPath))};
    writePackagingFixture({root,episode,finalSha256:assembly.finalHash});
    context.runConfig.inputHashes["build/intelligence/channel_profile.json"]=`sha256:${sha256File(path.join(root,"build/intelligence/channel_profile.json"))}`;
    const index={chapters:[{chapterId,sha256:sha("child")}]},child={chapterId,presentationStartMs:0,presentationEndMs:durationMs};
    const values={"P10:chapter-input":index,"P10:graph":graph,"P10:closure":{graphHash:graph.graphHash},[`P10:chapter-input:${chapterId}`]:child};
    context.services={p12:{readPArtifact:({stageId,role})=>values[`${stageId}:${role}`]||{},probeFinalDuration:async()=>1.2}};
    const renderRow={id:chapterId,path:chapterPath,sha256:sha256File(path.join(root,chapterPath)),inputFingerprint:sha("child"),durationMs:1200,expectedDurationMs:durationMs,fps:30};
    const publish=changes=>write(root,`videos/${episode}/chapters/render_manifest.json`,{episodeId:episode,runId:context.runId,renderGraphHash:graph.graphHash,chapters:[{...renderRow,...changes}]});
    // Stop at the next unrelated boundary: success means collection reached metadata.
    for(const measured of [1200,durationMs+40]){publish({durationMs:measured});await assert.rejects(collectP12DeliveryPackageInputs({context,assembly}),error=>error.code==="MISSING_FIELD"&&/metadata-draft/.test(error.message));}
    for(const changes of [{durationMs:durationMs+41},{durationMs:null},{expectedDurationMs:null},{fps:0},{fps:null}]){publish(changes);await assert.rejects(collectP12DeliveryPackageInputs({context,assembly}),error=>error.code==="QA_BLOCK"&&/duration/.test(error.message));}
    publish({});context.services.p12.probeFinalDuration=async()=>2;
    await assert.rejects(collectP12DeliveryPackageInputs({context,assembly}),error=>error.code==="QA_BLOCK"&&/reconcile/.test(error.message));
  }finally{removeTempDirSafe(root);}
});

test("R3: parsed route plus qualification-writer evidence accepts empty fallback arrays",async()=>{
  const root=makeTestTempDir("w466-gemini-");
  const savedEnv=new Map(Object.entries(process.env).filter(([key])=>/^GEMINI_API_KEY(_\d+)?$/.test(key))),oldAgent=process.env.PRODUCTION_AGENT,oldFetch=globalThis.fetch;
  try{
    for(const key of savedEnv.keys())delete process.env[key];
    for(let i=1;i<=19;i++)process.env[i===1?"GEMINI_API_KEY":`GEMINI_API_KEY_${i}`]=`isolated-w466-fixture-key-${i}`;
    process.env.PRODUCTION_AGENT="agent";
    for(const file of ["build/config/llm_routing.json","build/config/provider_rate_limits.json","build/config/standing_user_authorizations.json","build/tools/lib/gemini_actual_media_observer.mjs","build/tools/lib/gemini_actual_media_qualification.mjs","build/tools/lib/llm_client.mjs"])copy(root,file);
    const benchmarkPath="build/qualification/benchmarks/gemini_actual_media_v1/manifest.json";copy(root,benchmarkPath);
    const benchmark=JSON.parse(fs.readFileSync(path.join(root,benchmarkPath),"utf8"));
    for(const relative of new Set([...benchmark.sourceRefs.map(row=>row.path),...benchmark.cases.flatMap(row=>[...row.request.frames,...row.request.audio].map(media=>media.path))]))copy(root,relative);
    const userStatement="Synthetic authority for the isolated W466 offline transport test only.";
    activateBuildDelegation({root,actor:"agent",userStatement,reason:"isolated contract test",episode,expiresAt:new Date(Date.now()+60000).toISOString(),capabilities:["production-recovery"]});
    authorizeMediaReviewTransmission({root,actor:"agent",userStatement,reason:"isolated qualification writer test",episodes:[...new Set(benchmark.cases.map(row=>row.request.episode))],purposes:["actual-media-qualification"],providers:["gemini"]});
    let calls=0;
    // Offline transport only. The writer and qualification validators remain real;
    // this temporary test evidence is never published as production qualification.
    globalThis.fetch=async(url,options)=>{
      const body=JSON.parse(options.body);
      if(String(url).includes(":countTokens"))return new Response(JSON.stringify({totalTokens:120}),{status:200});
      assert(String(url).includes(":generateContent"));calls++;
      const prompt=body.contents[0].parts.at(-1).text,requestId=/requestId=([^;]+)/.exec(prompt)?.[1]?.replace(/-(?:confirm|third|image-tie)$/,"").replace(/-q[a-f0-9]{12}$/,"");// W648: accepts are confirmed by a second observation
      const definition=benchmark.cases.find(row=>row.request.requestId===requestId);assert(definition);
      const observation={observations:definition.request.promptQuestions.map(q=>({questionId:q.questionId,mediaIds:q.mediaIds,answer:definition.expected.answers[q.questionId][0]})),verdict:definition.expected.verdict,findings:definition.expected.requiredFindingCodes.map(code=>({code,severity:"error",mediaIds:definition.request.promptQuestions[0].mediaIds,detail:"isolated benchmark fixture"}))};
      return new Response(JSON.stringify({responseId:`w466-offline-${calls}`,candidates:[{content:{parts:[{text:JSON.stringify(observation)}]},finishReason:"STOP"}],usageMetadata:{promptTokenCount:120,candidatesTokenCount:50,totalTokenCount:170}}),{status:200});
    };
    const result=await qualifyGeminiActualMedia({root,manifestPath:benchmarkPath,outDir:"build/qualification/isolated",maxRequests:8,maxUsd:0,live:true});
    assert.equal(result.status,"QUALIFIED",JSON.stringify(result));assert.equal(calls,2*benchmark.cases.length,"W648: every case is observed twice (a PASS is confirmed; a FAIL is escalated)");
    const options={root,qualificationPath:result.qualificationPath};
    {const v=validateGeminiActualMediaQualification({...options,path:options.qualificationPath});assert.equal(v.ok,true,JSON.stringify(v));}
    assert.equal(inspectGeminiActualMediaObserver(options).code,"QUALIFIED");
    const routingFile=path.join(root,"build/config/llm_routing.json"),routing=JSON.parse(fs.readFileSync(routingFile,"utf8"));
    for(const change of [{fallbackModels:["other"]},{fallbackModels:null},{model:"other"},{requiresAudio:false},{requiresVision:false},{provider:"other"},{maxTokens:4096},{mayAccept:true},{allowModelFallback:true},{unexpected:true}]){
      const changed=structuredClone(routing);Object.assign(changed.tasks["gemini-actual-media-observer"],change);write(root,"build/config/llm_routing.json",changed);
      assert.equal(inspectGeminiActualMediaObserver(options).code,"TASK_CONFIG_MISMATCH",JSON.stringify(change));
    }
    write(root,"build/config/llm_routing.json",routing);assert.equal(inspectGeminiActualMediaObserver(options).code,"QUALIFIED");
    assert.equal(inspectGeminiActualMediaObserver({...options,model:"other"}).code,"MODEL_MISMATCH");
  }finally{
    globalThis.fetch=oldFetch;for(const key of Object.keys(process.env).filter(key=>/^GEMINI_API_KEY(_\d+)?$/.test(key)))delete process.env[key];for(const [key,value]of savedEnv)process.env[key]=value;
    if(oldAgent===undefined)delete process.env.PRODUCTION_AGENT;else process.env.PRODUCTION_AGENT=oldAgent;
    removeTempDirSafe(root);
  }
});
