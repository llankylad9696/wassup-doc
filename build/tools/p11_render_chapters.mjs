import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {validateRenderGraph} from "./lib/render_graph.mjs";
import {chapterFingerprint, sha256File} from "./lib/render_fingerprint.mjs";
import {loadDeliveryProfile} from "./lib/delivery_profiles.mjs";
import {readJson, renameWithRetry} from "./lib/files.mjs";
import {issueAssemblyHandoff} from "./lib/assembly_handoff.mjs";
import {consumeAssemblyHandoff} from "./lib/handoff_guard.mjs";
import {pathToFileURL} from "node:url";
import {runPStage,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {adaptS23ChapterComposition,adaptS24ChapterAudit,adaptS25GuardedChapterRender,validateGraphChapterInput,emitPChapter} from "./lib/p_render_adapters.mjs";
import {loadBoundP00Context} from "./lib/p00_context.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {resolveHyperframesBinaries} from "./lib/hyperframes_binaries.mjs";
import {readPChapterInputs,validatePChapterInputIndex} from "./lib/p_chapter_inputs.mjs";
import {mixPChapterAudio} from "./lib/p_chapter_audio.mjs";
import {auditPChapterComposition,auditPChapterOutput} from "./lib/p_chapter_audit.mjs";
import {startHyperFramesRenderSession,createNetworkIsolatedHyperFramesCli} from "./lib/hyperframes_render_wrapper.mjs";

const HASH = /^[a-f0-9]{64}$/;
const safeEpisode = value => {
  const episode = String(value || "").toUpperCase();
  if (!/^EP\d{3}$/.test(episode)) throw new TypeError("episode must be a canonical EP### identity");
  return episode;
};
const projectFile = (root, relative) => {
  if (typeof relative !== "string" || path.isAbsolute(relative) || relative.split(/[\\/]/).includes("..")) throw new TypeError(`unsafe chapter path: ${relative}`);
  const base = path.resolve(root), target = path.resolve(base, relative);
  if (!target.startsWith(`${base}${path.sep}`)) throw new TypeError(`chapter path escapes project root: ${relative}`);
  return target;
};

export function validateChapterManifest({manifest, root = process.cwd(), episode, renderGraph} = {}) {
  const errors = [], ep = safeEpisode(episode);
  if (Array.isArray(manifest)) manifest = {episode: ep, chapters: manifest};
  if (!manifest || typeof manifest !== "object") return {ok: false, errors: ["chapter manifest must be an object or chapter array"]};
  if (manifest.episode !== ep) errors.push("chapter manifest episode is stale");
  if (!Array.isArray(manifest.chapters) || !manifest.chapters.length) errors.push("chapter manifest has no chapters");
  const ids = new Set();
  for (const chapter of manifest.chapters || []) {
    if (!chapter || typeof chapter.id !== "string" || !/^[A-Za-z0-9._-]+$/.test(chapter.id) || ids.has(chapter.id)) {
      errors.push("chapter manifest has an invalid or duplicate chapter id"); continue;
    }
    ids.add(chapter.id);
    if (!Number.isFinite(Number(chapter.dur)) || Number(chapter.dur) <= 0) errors.push(`chapter ${chapter.id} has no positive locked duration`);
    const dir = `videos/${ep}/chapters/${chapter.id}`, output = path.join(dir, "render.mp4"), provenance = path.join(dir, "render_provenance.json");
    try {
      const outputFile = projectFile(root, output), provenanceFile = projectFile(root, provenance);
      if (!fs.existsSync(outputFile) || !fs.lstatSync(outputFile).isFile() || fs.lstatSync(outputFile).isSymbolicLink()) { errors.push(`chapter ${chapter.id} render is missing or unsafe`); continue; }
      if (!fs.existsSync(provenanceFile) || !fs.lstatSync(provenanceFile).isFile() || fs.lstatSync(provenanceFile).isSymbolicLink()) { errors.push(`chapter ${chapter.id} render provenance is missing or unsafe`); continue; }
      const evidence = readJson(provenanceFile), stat = fs.statSync(outputFile), actualHash = sha256File(outputFile), fingerprint = chapterFingerprint(root, path.join(root, dir));
      const profile = loadDeliveryProfile(root);
      if (evidence.episode !== ep || evidence.chapter !== chapter.id || evidence.outputSha256 !== actualHash || evidence.bytes !== stat.size || !HASH.test(evidence.inputFingerprint || "") || evidence.inputFingerprint !== fingerprint) errors.push(`chapter ${chapter.id} render provenance is stale`);
      if (!Number.isFinite(Number(evidence.durationSeconds)) || Math.abs(Number(evidence.durationSeconds) - Number(chapter.dur)) > 0.5) errors.push(`chapter ${chapter.id} render duration does not match the lock`);
      if (!Number.isFinite(Number(evidence.fps)) || Number(evidence.fps) <= 0 || !["draft", "looks", "delivery", "standard", "high"].includes(evidence.quality)) errors.push(`chapter ${chapter.id} render quality evidence is malformed`);
      if (evidence.deliveryProfile?.id !== profile.id || evidence.deliveryProfile?.sha256 !== profile.sha256) errors.push(`chapter ${chapter.id} render used a stale delivery profile`);
    } catch (error) { errors.push(`chapter ${chapter.id}: ${error.message}`); }
  }
  if (renderGraph) {
    if (renderGraph.episodeId !== ep) errors.push("render graph episode is stale");
    const result = validateRenderGraph(renderGraph);
    if (!result.ok) errors.push(...result.errors.map(error => `render graph: ${error}`));
  }
  return {ok: errors.length === 0, errors};
}

export function renderPChapter({context,composition,renderChild=spawnSync,issueGrant=issueAssemblyHandoff}={}){
  if(!composition?.chapterId||composition.episodeId!==context.episode||composition.runId!==context.runId||composition.graphHash!==context.renderGraphHash&&context.renderGraphHash)throw new TypeError("current PChapterManifestV1 is required");
  const scope=issueGrant({root:context.root,stageRunId:context.stageRunId,parentRunId:context.stageRunId});
  if(!scope?.env?.HYPERFRAMES_HANDOFF_TOKEN||scope.stageRunId!==context.stageRunId||scope.parentRunId!==context.stageRunId)throw new Error("P11 render grant was not scoped to this stage attempt");
  const dir=path.join(context.root,"videos",context.episode,"chapters",composition.chapterId),out=path.join(dir,"render.mp4");
  const renderer=path.join(context.root,"build/tools/render_chapter.mjs");
  const result=renderChild(process.execPath,[renderer,dir,"--all","--p-mode","--gpu"],{cwd:context.root,shell:false,windowsHide:true,encoding:"utf8",stdio:"inherit",env:{...process.env,...scope.env,PIPELINE_RUN_ID:context.runId,STAGE_RUN_ID:context.stageRunId}});
  if(result.error||result.status!==0||!fs.existsSync(out))throw new Error(`P11 HyperFrames render failed${result.error?`: ${result.error.message}`:` with exit ${result.status}`}`);
  const bytes=fs.readFileSync(out),outputHash=crypto.createHash("sha256").update(bytes).digest("hex");
  let durationSeconds=null;try{const probe=spawnSync(resolveHyperframesBinaries().ffprobePath,["-v","error","-show_entries","format=duration","-of","csv=p=0",out],{cwd:context.root,shell:false,encoding:"utf8"});if(probe.status===0)durationSeconds=Number(probe.stdout.trim());}catch{}
  if(!Number.isFinite(durationSeconds)||durationSeconds<=0)throw new Error("P11 could not measure rendered chapter duration for P12 audio review");
  const timeline=readJson(path.join(dir,"timeline.json"));
  const audioAudit={cueInputs:(timeline.items||[]).filter(row=>String(row.id).startsWith("cue-")).map(row=>({cueId:row.id.slice(4),sourceOffsetMs:row.sourceOffsetMs,durationMs:row.durationMs,gainDb:row.gainDb,fadeInMs:row.fadeInMs||0,fadeOutMs:row.fadeOutMs||0,automation:row.automation||[]})),finalAudioPath:`videos/${context.episode}/chapters/${composition.chapterId}/render.mp4`,finalAudioSha256:outputHash,durationSeconds};
  const chapterManifestFile=path.join(dir,"manifest.json"),chapterManifest=readJson(chapterManifestFile);chapterManifest.audioAudit=audioAudit;fs.writeFileSync(chapterManifestFile,`${JSON.stringify(chapterManifest,null,2)}\n`);
  return {schemaVersion:"ChapterRenderManifestV1",episodeId:context.episode,runId:context.runId,stageRunId:context.stageRunId,renderGraphHash:composition.graphHash,inputHashes:{renderGraph:composition.graphHash,chapterInput:composition.inputHash},chapters:[{id:composition.chapterId,path:`videos/${context.episode}/chapters/${composition.chapterId}/render.mp4`,sha256:outputHash,inputFingerprint:composition.inputHash}],audioAudit};
}

export function renderChapters({renderGraph, root = process.cwd(), episode, runId = process.env.PIPELINE_RUN_ID, stageRunId = process.env.STAGE_RUN_ID,
  renderChild = spawnSync, issueGrant = issueAssemblyHandoff} = {}) {
  const ep = safeEpisode(episode);
  runId = String(runId || "").trim();
  stageRunId = String(stageRunId || "").trim();
  if (!runId || !stageRunId) throw new Error("chapter rendering requires pipeline runId and machine-issued stageRunId");
  if (!renderGraph || renderGraph.episodeId !== ep) throw new TypeError("current locked RenderGraphV2 is required");
  const graphResult = validateRenderGraph(renderGraph);
  if (!graphResult.ok) throw new TypeError(`render graph is invalid: ${graphResult.errors.join("; ")}`);
  const base = path.resolve(root), manifestFile = projectFile(base, `videos/${ep}/chapters/manifest.json`);
  const lockedGraphFile = projectFile(base, "build/render_graph.json");
  if (!fs.existsSync(lockedGraphFile) || !fs.lstatSync(lockedGraphFile).isFile() || fs.lstatSync(lockedGraphFile).isSymbolicLink()) throw new Error("persisted locked render graph is missing or unsafe");
  const persistedGraph = readJson(lockedGraphFile);
  if (persistedGraph.graphHash !== renderGraph.graphHash || persistedGraph.schemaVersion !== "RenderGraphV2") throw new Error("provided render graph differs from the persisted bare graph lock");
  if (!fs.existsSync(manifestFile) || !fs.lstatSync(manifestFile).isFile() || fs.lstatSync(manifestFile).isSymbolicLink()) throw new Error("current chapter manifest is missing or unsafe");
  const manifest = readJson(manifestFile);
  const chapters = Array.isArray(manifest) ? manifest : manifest.chapters;
  const normalized = {episode: ep, chapters};
  if (!Array.isArray(chapters) || !chapters.length) throw new Error("chapter manifest has no locked chapters");
  const renderer = path.resolve(base, "build/tools/render_chapter.mjs");
  const currentOutputs = chapters.every(chapter => {
    try {
      const outputFile = projectFile(base, `videos/${ep}/chapters/${chapter.id}/render.mp4`), provenanceFile = projectFile(base, `videos/${ep}/chapters/${chapter.id}/render_provenance.json`);
      if (!fs.existsSync(outputFile) || !fs.existsSync(provenanceFile)) return false;
      const evidence = readJson(provenanceFile);
      return evidence.outputSha256 === sha256File(outputFile) && evidence.inputFingerprint === chapterFingerprint(base, path.dirname(outputFile));
    } catch { return false; }
  });
  if (!currentOutputs) {
    const scope = issueGrant({root: base, stageRunId, parentRunId: stageRunId});
    if (!scope?.env?.HYPERFRAMES_HANDOFF_TOKEN || scope.stageRunId !== stageRunId || scope.parentRunId !== stageRunId) throw new Error("P11 render grant was not scoped to this stage attempt");
    const result = renderChild(process.execPath, [renderer, path.dirname(manifestFile), "--all"], {cwd: base, shell: false, windowsHide: true, encoding: "utf8", stdio: "inherit", env: {...process.env, ...scope.env, PIPELINE_RUN_ID: runId}});
    if (result.error) throw new Error(`chapter renderer could not start: ${result.error.message}`);
    if (result.status !== 0) throw new Error(`chapter renderer failed with exit ${result.status}`);
  }
  const checked = validateChapterManifest({manifest: normalized, root: base, episode: ep, renderGraph});
  if (!checked.ok) throw new Error(`chapter render QA did not close: ${checked.errors.join("; ")}`);
  const chapterRows = chapters.map(chapter => {
    const relative = `videos/${ep}/chapters/${chapter.id}/render.mp4`, provenance = readJson(projectFile(base, `videos/${ep}/chapters/${chapter.id}/render_provenance.json`));
    return {id: chapter.id, path: relative, sha256: sha256File(projectFile(base, relative)), inputFingerprint: provenance.inputFingerprint};
  });
  const renderManifest = {schemaVersion: "ChapterRenderManifestV1", episodeId: ep, runId, stageRunId, renderGraphHash: renderGraph.graphHash,
    inputHashes: {renderGraph: renderGraph.graphHash, ...Object.fromEntries(Object.entries(renderGraph.sourceHashes).map(([key, value]) => [`graph.${key}`, value]))}, chapters: chapterRows};
  const outputRelative = `videos/${ep}/chapters/render_manifest.json`, outputFile = projectFile(base, outputRelative), temp = `${outputFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(renderManifest, null, 2)}\n`, {flag: "wx"});
  renameWithRetry(temp, outputFile, {removeSourceOnFailure: true});
  return {...renderManifest, manifestPath: outputRelative};
}

export async function renderPChapterSet({context,compositions,renderSessionFactory=startHyperFramesRenderSession,issueGrant=issueAssemblyHandoff,consumeGrant=consumeAssemblyHandoff,probeChild=spawnSync}={}){
  if(!Array.isArray(compositions)||!compositions.length)throw new TypeError("P11 requires an ordered chapter composition set");
  const scope=issueGrant({root:context.root,stageRunId:context.stageRunId,parentRunId:context.stageRunId});
  if(!scope?.env?.HYPERFRAMES_HANDOFF_TOKEN||scope.stageRunId!==context.stageRunId||scope.parentRunId!==context.stageRunId)throw new Error("P11 render grant was not scoped to this stage attempt");
  const grantFile=path.resolve(context.root,scope.grantFile||"build/handoff_authorization.json");
  const consumed=consumeGrant({scriptName:"render_chapter.mjs --all",grantFile,token:scope.env.HYPERFRAMES_HANDOFF_TOKEN,env:scope.env});
  if(!consumed)throw new Error("P11 render handoff was not accepted for the guarded chapter-render route");
  const profile=context.deliveryProfile, frozen=profile?.profile, fps=String(frozen?.video?.frameRate||""), quality=frozen?.renderQuality||frozen?.quality?.renderQuality||"delivery";
  if(!/^\d+(?:\.\d+)?$/.test(fps)||!Number.isFinite(Number(fps))||Number(fps)<1||Number(fps)>60||!['draft','looks','delivery','standard','high'].includes(quality))throw new TypeError("frozen P11 delivery fps or quality is invalid");
  const longest=Math.max(...compositions.map(row=>Number(row.durationMs)/1000));
  let session;
  try{
    session=await renderSessionFactory(context.root,{maxDurationSeconds:longest,env:scope.env});
    const results=[];
    for(const composition of compositions){
      const dir=path.join(context.root,"videos",context.episode,"chapters",composition.chapterId),index=path.join(dir,"index.html"),out=path.join(dir,"render.mp4"),fingerprint=chapterFingerprint(context.root,dir);
      if(!fingerprint)throw Object.assign(new Error(`P11 could not compute the render input closure for ${composition.chapterId}`),{code:"STALE_CHECKPOINT"});
      const profileBinding={id:context.deliveryProfile.id,sha256:context.deliveryProfile.sha256},provenancePath=path.join(dir,"render_provenance.json");
      let reused=false,probe=null,outputHash=null;
      if(fs.existsSync(out)&&fs.existsSync(provenancePath)){
        try{const prior=readJson(provenancePath);outputHash=sha256File(out);if(prior.inputFingerprint===fingerprint&&prior.outputSha256===outputHash&&prior.toolchainHash===session.cliSha256&&prior.deliveryProfile?.sha256===profileBinding.sha256){const info=probeChild(resolveHyperframesBinaries().ffprobePath,["-v","error","-show_streams","-show_format","-of","json",out],{cwd:context.root,shell:false,encoding:"utf8",windowsHide:true,timeout:30000});if(info?.status===0){probe=JSON.parse(info.stdout||"{}");reused=true;}}}catch{reused=false;}
      }
      let renderResult=null;
      if(!reused){renderResult=await session.render({projectDir:dir,outputPath:out,fps,quality,gpu:true,timeoutMs:Math.max(900000,Math.round(Number(composition.durationMs)*5))});
        const measured=probeChild(resolveHyperframesBinaries().ffprobePath,["-v","error","-show_streams","-show_format","-of","json",out],{cwd:context.root,shell:false,encoding:"utf8",windowsHide:true,timeout:30000});
        if(measured?.error||measured?.status!==0)throw Object.assign(new Error(`P11 output probe failed for ${composition.chapterId}`),{code:"RENDER_FAILURE"});probe=JSON.parse(measured.stdout||"{}");outputHash=sha256File(out);
        const video=(probe.streams||[]).find(row=>row.codec_type==="video"),durationSeconds=Number(probe.format?.duration);
        if(!video||!Number.isFinite(durationSeconds)||durationSeconds<=0)throw Object.assign(new Error(`P11 produced no valid output probe for ${composition.chapterId}`),{code:"QA_BLOCK"});
        fs.writeFileSync(provenancePath,JSON.stringify({schemaVersion:1,episode:context.episode,chapter:composition.chapterId,outputSha256:outputHash,bytes:fs.statSync(out).size,inputFingerprint:fingerprint,toolchainHash:session.cliSha256,durationSeconds,quality,fps:Number(fps),deliveryProfile:profileBinding,gpu:true},null,2)+"\n");
      }
      const video=(probe.streams||[]).find(row=>row.codec_type==="video"),audio=(probe.streams||[]).find(row=>row.codec_type==="audio");
      results.push({chapterId:composition.chapterId,path:`videos/${context.episode}/chapters/${composition.chapterId}/render.mp4`,sha256:outputHash,inputFingerprint:fingerprint,durationMs:Math.round(Number(probe.format?.duration)*1000),fps:Number(String(video?.r_frame_rate||"").split("/")[0])/Number(String(video?.r_frame_rate||"").split("/")[1]||1),videoCodec:video?.codec_name||null,audioCodec:audio?.codec_name||null,width:Number(video?.width),height:Number(video?.height),probe,reused,renderResult});
    }
    return results;
  }catch(error){throw Object.assign(new Error(`P11 chapter render set failed: ${error.message}`),{code:error.code||"RENDER_FAILURE",cause:error});}
  finally{await session?.close?.();}
}

async function runPinnedCompositionCheck(context,chapterInput){
  const dir=path.join(context.root,"videos",context.episode,"chapters",chapterInput.chapterId),isolated=createNetworkIsolatedHyperFramesCli(context.root);
  const result=spawnSync(process.execPath,[isolated.cli,"check",dir],{cwd:context.root,shell:false,windowsHide:true,encoding:"utf8",timeout:120000,maxBuffer:16*1024*1024,env:{...process.env,HTTP_PROXY:"http://127.0.0.1:9",HTTPS_PROXY:"http://127.0.0.1:9",ALL_PROXY:"http://127.0.0.1:9",NO_PROXY:"localhost,127.0.0.1,::1",npm_config_offline:"true",npm_config_ignore_scripts:"true"}});
  return result.error||result.status!==0?{status:"FAIL",errors:[result.error?.message||result.stderr||`pinned HyperFrames check exited ${result.status}`]}:{status:"PASS",stdout:result.stdout||""};
}

export async function produceP11(context){
  const graph=readPArtifact({context,stageId:"P10",role:"graph",schema:"RenderGraphV2"});
  const closure=readPArtifact({context,stageId:"P10",role:"closure",schema:"AssetClosureV1"});
  const chapterIndex=readPArtifact({context,stageId:"P10",role:"chapter-input",schema:"PChapterInputIndexV1"});
  const visual=readPArtifact({context,stageId:"P08",role:"assets",schema:"AssetMaterializationManifestV1"});
  const audio=readPArtifact({context,stageId:"P09",role:"assets",schema:"AssetMaterializationManifestV1"});
  const manifest={schemaVersion:"AssetMaterializationManifestV1",episodeId:context.episode,runId:context.runId,assets:[...visual.assets,...audio.assets]};
  const bound=await loadBoundP00Context({root:context.root,episode:context.episode,runId:context.runId});
  if(bound.contextHash!==context.contextHash)throw Object.assign(new Error("P11 loaded a different P00 contextHash"),{code:"STALE_CHECKPOINT"});
  if(chapterIndex.schemaVersion!=="PChapterInputIndexV1"||chapterIndex.contextHash!==bound.contextHash||chapterIndex.episodeId!==context.episode||chapterIndex.runId!==context.runId||chapterIndex.graphHash!==graph.graphHash)throw Object.assign(new Error("P10 PChapterInputIndex binding is stale"),{code:"STALE_CHECKPOINT"});
  const children=readPChapterInputs({root:context.root,index:chapterIndex,context});
  const ready=validateGraphChapterInput({renderGraph:graph,chapterInput:chapterIndex,children,assetClosure:closure,narrationHash:chapterIndex.alignmentHash,deliveryProfileHash:context.deliveryProfile?.sha256,context});
  if(!ready.ok)throw Object.assign(new Error(`P11 chapter input is stale: ${ready.errors.join("; ")}`),{code:"STALE_CHECKPOINT"});
  if(chapterIndex.closureHash!==closure.closureHash||chapterIndex.profileHash!==context.deliveryProfile?.sha256||chapterIndex.retainedAudio.sha256!==sha256File(projectFile(context.root,chapterIndex.retainedAudio.path)))throw Object.assign(new Error("P11 chapter index closure/profile/audio bindings are stale"),{code:"STALE_CHECKPOINT"});
  const compositions=[],mixes=[],preAudits=[];
  for(const chapterInput of children){
    const mix=await (context.services?.mixPChapterAudio||mixPChapterAudio)({context,chapterInput,assetManifest:manifest,...(context.services?.mixOptions||{})});
    const composition=await (context.services?.emitPChapter||emitPChapter)({context,renderGraph:graph,chapterInput,assetManifest:manifest,rendererRegistry:context.services?.qualifiedRenderers||{},chapterAudio:mix});
    const check=context.services?.hyperframesCheck?await context.services.hyperframesCheck({context,chapterInput,composition}):await runPinnedCompositionCheck(context,chapterInput);
    const audit=auditPChapterComposition({root:context.root,context,renderGraph:graph,chapterInput,composition,hyperframesCheck:check});
    if(!audit.chapters[0].pass)throw Object.assign(new Error(`P11 pre-render audit failed for ${chapterInput.chapterId}: ${audit.findings.join("; ")}`),{code:"QA_BLOCK"});
    compositions.push(composition);mixes.push(mix);preAudits.push(audit);
  }
  const durations=children.map(row=>row.presentationEndMs-row.presentationStartMs),stageContext={...context,renderGraphHash:graph.graphHash};
  const rendered=await renderPChapterSet({context:stageContext,compositions:children.map((row,index)=>({...compositions[index],chapterId:row.chapterId,durationMs:durations[index]})),renderSessionFactory:context.services?.renderSessionFactory||startHyperFramesRenderSession,issueGrant:context.services?.issueRenderGrant||issueAssemblyHandoff,consumeGrant:context.services?.consumeRenderGrant||consumeAssemblyHandoff,probeChild:context.services?.probeChild||spawnSync});
  const postAudits=[];
  for(let i=0;i<children.length;i++)postAudits.push(auditPChapterOutput({root:context.root,context:stageContext,renderGraph:graph,chapterInput:children[i],composition:compositions[i],audioReceipt:mixes[i].receipt,probe:rendered[i].probe,spawn:context.services?.probeChild||spawnSync}));
  const audit={schemaVersion:"PChapterAuditV1",episodeId:context.episode,runId:context.runId,renderGraphHash:graph.graphHash,chapterManifestHash:crypto.createHash("sha256").update(JSON.stringify(compositions.map(row=>({chapterId:row.chapterId,inputHash:row.inputHash,html:row.html.sha256,timeline:row.timeline.sha256})))).digest("hex"),chapters:postAudits.flatMap(row=>row.chapters),findings:postAudits.flatMap(row=>row.findings)};
  const auditHash=crypto.createHash("sha256").update(JSON.stringify(audit)).digest("hex");
  const renderManifest={schemaVersion:"ChapterRenderManifestV1",episodeId:context.episode,runId:context.runId,stageRunId:context.stageRunId,renderGraphHash:graph.graphHash,auditHash,inputHashes:{renderGraph:graph.graphHash,closure:closure.closureHash,chapterIndex:crypto.createHash("sha256").update(JSON.stringify(chapterIndex)).digest("hex"),alignment:chapterIndex.alignmentHash,profile:chapterIndex.profileHash,assetManifest:chapterIndex.assetManifestHash,...Object.fromEntries(chapterIndex.chapters.map(row=>[`chapter.${row.chapterId}`,row.sha256])),...Object.fromEntries(mixes.map((row,i)=>[`audio.${children[i].chapterId}`,row.sha256]))},chapters:rendered.map((row,i)=>({id:row.chapterId,path:row.path,sha256:row.sha256,inputFingerprint:row.inputFingerprint,durationMs:row.durationMs,fps:row.fps,codec:{video:row.videoCodec,audio:row.audioCodec},canvas:{width:row.width,height:row.height},chapterAudioReceiptHash:crypto.createHash("sha256").update(JSON.stringify(mixes[i].receipt)).digest("hex"),auditHash:crypto.createHash("sha256").update(JSON.stringify(postAudits[i])).digest("hex")}))};
  const errs=validateSchema(renderManifest,JSON.parse(fs.readFileSync(path.join(context.root,"build/schemas/ChapterRenderManifestV1.schema.json"),"utf8")));
  if(errs.length)throw Object.assign(new Error(`P11 render manifest is invalid: ${errs.join("; ")}`),{code:"SCHEMA_MISMATCH"});
  const compatibility=projectFile(context.root,`videos/${context.episode}/chapters/render_manifest.json`),bytes=`${JSON.stringify(renderManifest,null,2)}\n`,temp=`${compatibility}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,bytes,{flag:"wx"});renameWithRetry(temp,compatibility,{removeSourceOnFailure:true});
  const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/render`;
  return {outputs:[{role:"chapter-audit",relativePath:`${base}/audit.json`,payload:audit,schema:"PChapterAuditV1"},{role:"chapter-render-manifest",relativePath:`${base}/render_manifest.json`,payload:renderManifest,schema:"ChapterRenderManifestV1"}],workUnits:[]};
}
export async function main(argv=process.argv.slice(2)){const result=await runPStage({stageId:"P11",argv,produce:produceP11});return result.status==="COMPLETE"?0:["DEFERRED","BACKOFF"].includes(result.status)?75:1;}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)process.exitCode=await main();
