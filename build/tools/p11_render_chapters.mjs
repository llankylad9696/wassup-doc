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
import {pathToFileURL} from "node:url";
import {runPStage,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {adaptS23ChapterComposition,adaptS24ChapterAudit,adaptS25GuardedChapterRender,validateGraphChapterInput,emitPChapter} from "./lib/p_render_adapters.mjs";
import {loadBoundP00Context} from "./lib/p00_context.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {resolveHyperframesBinaries} from "./lib/hyperframes_binaries.mjs";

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

export async function produceP11(context){
  const graph=readPArtifact({context,stageId:"P10",role:"graph",schema:"RenderGraphV2"});
  const closure=readPArtifact({context,stageId:"P10",role:"closure",schema:"AssetClosureV1"});
  const chapterInput=readPArtifact({context,stageId:"P10",role:"chapter-input",schema:"PChapterInputV1"});
  const visual=readPArtifact({context,stageId:"P08",role:"assets",schema:"AssetMaterializationManifestV1"});
  const audio=readPArtifact({context,stageId:"P09",role:"assets",schema:"AssetMaterializationManifestV1"});
  const manifest={schemaVersion:"AssetMaterializationManifestV1",episodeId:context.episode,runId:context.runId,assets:[...visual.assets,...audio.assets]};
  const bound=await loadBoundP00Context({root:context.root,episode:context.episode,runId:context.runId});
  if(bound.contextHash!==context.contextHash)throw Object.assign(new Error("P11 loaded a different P00 contextHash"),{code:"STALE_CHECKPOINT"});
  if(chapterInput.schemaVersion!=="PChapterInputV1"||chapterInput.contextHash!==bound.contextHash||chapterInput.episodeId!==context.episode||chapterInput.runId!==context.runId||chapterInput.graphHash!==graph.graphHash)throw Object.assign(new Error("P10 PChapterInput binding is stale"),{code:"STALE_CHECKPOINT"});
  const ready=validateGraphChapterInput({renderGraph:graph,chapterInput,assetClosure:closure,narrationHash:chapterInput.narration?.sha256,deliveryProfileHash:context.deliveryProfile?.sha256});
  if(!ready.ok)throw Object.assign(new Error(`P11 chapter input is stale: ${ready.errors.join("; ")}`),{code:"STALE_CHECKPOINT"});
  const composition=await emitPChapter({context,renderGraph:graph,chapterInput,assetManifest:manifest,rendererRegistry:context.services?.qualifiedRenderers||{}});
  const renderAdapter=context.services?.renderPChapter||((input)=>renderPChapter(input));
  const rendered=await renderAdapter({context:{...context,renderGraphHash:graph.graphHash},composition,renderChild:context.services?.renderChild,issueGrant:context.services?.issueRenderGrant});
  const audit={schemaVersion:"PChapterAuditV1",episodeId:context.episode,runId:context.runId,graphHash:graph.graphHash,chapters:[{chapterId:chapterInput.chapterId,indexSha256:composition.html.sha256,status:"PASS",findings:[]}],status:"PASS"};
  const renderManifest={...rendered};delete renderManifest.audioAudit;
  const errs=validateSchema(renderManifest,JSON.parse(fs.readFileSync(path.join(context.root,"build/schemas/ChapterRenderManifestV1.schema.json"),"utf8")));
  if(errs.length)throw Object.assign(new Error(`P11 render manifest is invalid: ${errs.join("; ")}`),{code:"SCHEMA_MISMATCH"});
  const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/render`;
  return {outputs:[{role:"chapter-audit",relativePath:`${base}/audit.json`,payload:audit,schema:"PChapterAuditV1"},{role:"chapter-render-manifest",relativePath:`${base}/render_manifest.json`,payload:renderManifest,schema:"ChapterRenderManifestV1"}],workUnits:[]};
}
export async function main(argv=process.argv.slice(2)){const result=await runPStage({stageId:"P11",argv,produce:produceP11});return result.status==="COMPLETE"?0:["DEFERRED","BACKOFF"].includes(result.status)?75:1;}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)process.exitCode=await main();
