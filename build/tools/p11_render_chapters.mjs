import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawn,spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {validateRenderGraph} from "./lib/render_graph.mjs";
import {chapterFingerprint, renderChunkIdentity, sha256File} from "./lib/render_fingerprint.mjs";
import {appendReuseLedgerRow} from "./lib/reuse_ledger.mjs";
import {loadDeliveryProfile} from "./lib/delivery_profiles.mjs";
import {readJson, renameWithRetry} from "./lib/files.mjs";
import {issueAssemblyHandoff} from "./lib/assembly_handoff.mjs";
import {consumeAssemblyHandoff} from "./lib/handoff_guard.mjs";
import {pathToFileURL} from "node:url";
import {runPStage,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {adaptS23ChapterComposition,adaptS24ChapterAudit,adaptS25GuardedChapterRender,validateGraphChapterInput,emitPChapter} from "./lib/p_render_adapters.mjs";
import {loadBoundP00Context} from "./lib/p00_context.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {oneShotCheckEnv,resolveHyperframesBinaries} from "./lib/hyperframes_binaries.mjs";
import {readPChapterInputs,validatePChapterInputIndex,chapterRenderDependencyHash} from "./lib/p_chapter_inputs.mjs";
import {mixPChapterAudio} from "./lib/p_chapter_audio.mjs";
import {measureRenderedAudio} from "./lib/audio_qa.mjs";
import {auditPChapterComposition,auditPChapterOutput,p11ManifestContentHash} from "./lib/p_chapter_audit.mjs";
import {startHyperFramesRenderSession,createNetworkIsolatedHyperFramesCli} from "./lib/hyperframes_render_wrapper.mjs";
import {renderGraphNeedsDataValues,verifyDataValueBindings} from "./lib/p_data_values.mjs";
import {hashRenderedAudioWindow,loadRenderedReviewPolicy,measureNarrationMixWindows,narrationPhraseWindows,resolveStaticSpanEvidence,runChapterRenderOracle} from "./lib/render_oracle.mjs";
import {auditBoundedRenderCorrection,auditRenderedBeatTiming,runRenderedReviewSnapshot} from "./lib/rendered_beat_timing.mjs";
import {auditOverlayClearance} from "./lib/overlay_clearance.mjs";
import {requireHyperFramesPreflight,runHyperFramesDoctor} from "./lib/hyperframes_preflight.mjs";
import {normalizeMediaTreatmentLooks,requiredMediaLookIds} from "./lib/media_treatment_grading.mjs";
import {classifyHyperFramesFailure,hyperFramesFailureRetryDecision} from "./lib/hyperframes_render_wrapper.mjs";
import {redactSecretText} from "./lib/secret_redaction.mjs";

// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — doctor --json and decoded FFmpeg audio validate the current render contract.

// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — snapshot --review --composition --json produces composition review sheets; snapshot --at/--zoom reports exact-time frame crops.

const HASH = /^[a-f0-9]{64}$/;
const P11_NON_GPU_CONCURRENCY=3;
const LAST_HF_FAILURE=new Map();
// W583: Node codes (ETIMEDOUT, EPERM, ENOSPC...) or any other non-CommonErrorV1 code reaching the stage were classified
// SCHEMA_MISMATCH BLOCKED non-retryable; only domain codes pass through, anything else is a retryable RENDER_FAILURE.
const DOMAIN_CODES=new Set(JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),"../schemas/CommonErrorV1.schema.json"),"utf8")).properties.code.enum);
export const p11RenderErrorCode=code=>DOMAIN_CODES.has(code)?code:"RENDER_FAILURE";
async function mapChapters(rows,produce){const results=new Array(rows.length);let next=0,firstError=null;await Promise.all(Array.from({length:Math.min(P11_NON_GPU_CONCURRENCY,rows.length)},async()=>{while(!firstError&&next<rows.length){const index=next++;try{results[index]=await produce(rows[index],index);}catch(error){firstError??=error;}}}));if(firstError)throw firstError;return results;}
function probeChapter(file,args,options){return new Promise(resolve=>{const child=spawn(file,args,{cwd:options.cwd,shell:false,windowsHide:true,timeout:options.timeout});let stdout="",stderr="";child.stdout?.on("data",chunk=>{stdout+=chunk;});child.stderr?.on("data",chunk=>{stderr+=chunk;});child.on("error",error=>resolve({status:null,error,stdout,stderr}));child.on("close",status=>resolve({status,stdout,stderr}));});}

const jsonHash=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function validateDecodedAudioIdentity({probe,decodeResult,receipt,fps,chapterId,audioElementId,mixSha256,mixReceiptHash}={}){
  const streams=(probe?.streams||[]).filter(row=>row?.codec_type==="audio");
  if(!streams.length)throw Object.assign(new Error(`P11 rendered chapter ${chapterId} has no decoded audio stream`),{code:"QA_BLOCK"});
  const first=streams[0],duration=Number(first.duration??probe?.format?.duration),durationMs=Math.round(duration*1000),expected=Number(receipt?.durationMs),toleranceMs=1000/Number(fps);
  if(!Number.isFinite(duration)||duration<=0||!Number.isFinite(expected)||expected<=0||Math.abs(durationMs-expected)>toleranceMs+1)throw Object.assign(new Error(`P11 rendered audio duration differs from the bound chapter mix by more than one frame for ${chapterId}`),{code:"QA_BLOCK"});
  if(decodeResult?.error||decodeResult?.status!==0)throw Object.assign(new Error(`P11 could not decode the rendered audio stream for ${chapterId}`),{code:"QA_BLOCK"});
  const text=`${decodeResult.stderr||""}\n${decodeResult.stdout||""}`,read=name=>{const match=text.match(new RegExp(`${name}_volume:\\s*(-?inf|-?\\d+(?:\\.\\d+)?)\\s*dB`,"i"));if(!match||match[1].toLowerCase().includes("inf"))return null;const value=Number(match[1]);return Number.isFinite(value)?value:null;},meanDb=read("mean"),maxDb=read("max"),expectedLufs=Number(receipt?.loudness?.integratedLufs??receipt?.loudness?.integratedLufsDb);
  const silent=(meanDb===null||meanDb<=-90)&&(maxDb===null||maxDb<=-90);
  if(silent&&Number.isFinite(expectedLufs)&&expectedLufs>-80)throw Object.assign(new Error(`P11 rendered audio is silent while the bound chapter mix receipt is audible for ${chapterId}`),{code:"QA_BLOCK"});
  return {chapterId,audioElementId,mixSha256,mixReceiptHash,streamCount:streams.length,durationMs,meanDb,maxDb};
}

function chapterMixBinding({root,episode,chapterId,probe,fps,decodeAudioChild=spawnSync,ffmpegPath=null}={}){
  const dir=path.join(root,"videos",episode,"chapters",chapterId),manifest=readJson(path.join(dir,"manifest.json")),html=fs.readFileSync(path.join(dir,"index.html"),"utf8");
  const match=html.match(/<audio\b(?=[^>]*\bid="([^"]+)")(?=[^>]*\bdata-mix-sha256="([a-f0-9]{64})")(?=[^>]*\bdata-mix-receipt-sha256="([a-f0-9]{64})")[^>]*>/i),receipt=manifest.audioReceipt,mixReceiptHash=jsonHash(receipt),expectedId=`chapter-mix-${chapterId}`;
  if(!match||match[1]!==expectedId||match[2]!==manifest.audioMixHash||match[3]!==mixReceiptHash||receipt?.outputHash!==manifest.audioMixHash)throw Object.assign(new Error(`P11 chapter ${chapterId} audio element does not match its current mix receipt`),{code:"STALE_CHECKPOINT"});
  const bins=ffmpegPath?{ffmpegPath}:resolveHyperframesBinaries(),file=path.join(dir,"render.mp4"),decoded=decodeAudioChild(bins.ffmpegPath,["-hide_banner","-nostats","-i",file,"-map","0:a:0","-vn","-af","volumedetect","-f","null","-"],{cwd:root,shell:false,windowsHide:true,encoding:"utf8",timeout:120000,maxBuffer:2*1024*1024,env:{...process.env,...oneShotCheckEnv(process.env)}});
  const resolveDecoded=result=>validateDecodedAudioIdentity({probe,decodeResult:result,receipt,fps,chapterId,audioElementId:match[1],mixSha256:match[2],mixReceiptHash});
  return decoded&&typeof decoded.then==="function"?decoded.then(resolveDecoded):resolveDecoded(decoded);
}

function chapterHasCatalogItem(renderGraph, chapterInput) {
  const start = Number(chapterInput?.presentationStartMs), end = Number(chapterInput?.presentationEndMs);
  return (renderGraph?.nodes || []).some(node => {
    if (node?.kind !== "visual" || !(Number(node.wordStartMs) < end && Number(node.wordEndMs) > start)) return false;
    const parameters = node.treatmentParameters || {};
    return String(node.treatmentId || "").startsWith("catalog:") || Boolean(
      parameters.catalogItemId || parameters.catalogItem?.id || parameters.catalogItem?.registry ||
      parameters.remotionSidecarLayer?.item?.id || parameters.remotionSidecarLayer?.item?.catalogItemId
    );
  });
}

function snapshotSheetPaths(root, envelope) {
  const rows = [
    ...(Array.isArray(envelope?.contactSheets) ? envelope.contactSheets : []),
    ...(Array.isArray(envelope?.review?.sheets?.beats) ? envelope.review.sheets.beats : []),
    ...(Array.isArray(envelope?.review?.sheets?.phone) ? envelope.review.sheets.phone : []),
    ...(Array.isArray(envelope?.review?.sheets?.seams) ? envelope.review.sheets.seams : []),
  ].map(value => typeof value === "string" ? value : value?.path || value?.sheet).filter(value => typeof value === "string");
  const safe = [];
  for (const value of [...new Set(rows)]) {
    const absolute = path.resolve(root, value), relative = path.relative(root, absolute);
    if (relative.startsWith("..") || path.isAbsolute(relative)) continue;
    safe.push(relative.replaceAll("\\", "/"));
  }
  return safe;
}

export function snapshotCatalogChapterReview({context, chapterInput, renderGraph, composition = null, run = spawnSync} = {}) {
  if (!context?.root || !context.episode || !chapterInput?.chapterId) throw new TypeError("P11 catalog snapshot requires current chapter identity");
  if (!chapterHasCatalogItem(renderGraph, chapterInput)) return {status:"SKIPPED",reason:"no-catalog-item",sheetPaths:[]};
  const root = path.resolve(context.root), chapterDir = path.join(root,"videos",context.episode,"chapters",chapterInput.chapterId);
  const outputDir = path.join(chapterDir,".hyperframes","catalog-review"), evidencePath = path.join(chapterDir,"catalog-review.snapshot.json");
  const compositionId = composition?.compositionId || `p11-${context.episode}-${chapterInput.chapterId}`;
  let evidence = {schemaVersion:"CatalogReviewSnapshotV1",episodeId:context.episode,runId:context.runId||null,chapterId:chapterInput.chapterId,compositionId,status:"FAILED",sheetPaths:[]};
  try {
    const packageFile = path.join(root,"node_modules","hyperframes","package.json"), packageDoc = readJson(packageFile);
    const expectedVersion = JSON.parse(fs.readFileSync(path.join(root,"build/config/hyperframes_registry_hashes.json"),"utf8")).pinnedHyperFramesVersion;
    if (!expectedVersion || packageDoc.version !== expectedVersion) throw new Error("catalog-snapshot-cli-version-mismatch");
    const bin = typeof packageDoc.bin === "string" ? packageDoc.bin : packageDoc.bin?.hyperframes || "bin/hyperframes.mjs";
    const cli = path.resolve(root,"node_modules","hyperframes",bin);
    fs.mkdirSync(outputDir,{recursive:true});
    const result = run(process.execPath,[cli,"snapshot","--review","--composition",compositionId,"--json","--output",outputDir,chapterDir],{
      cwd:root,shell:false,windowsHide:true,encoding:"utf8",timeout:180000,maxBuffer:16*1024*1024,
      env:{...process.env,CI:"1",GEMINI_API_KEY:"",HTTP_PROXY:"http://127.0.0.1:9",HTTPS_PROXY:"http://127.0.0.1:9",ALL_PROXY:"http://127.0.0.1:9",NO_PROXY:"localhost,127.0.0.1,::1",npm_config_offline:"true",npm_config_ignore_scripts:"true"}
    });
    if (result?.error || result?.status !== 0) throw new Error(result?.error ? "catalog-snapshot-cli-start-failed" : `catalog-snapshot-cli-exit-${Number.isInteger(result?.status)?result.status:"unknown"}`);
    let envelope;
    try { envelope = JSON.parse(result.stdout || ""); } catch { throw new Error("catalog-snapshot-json-invalid"); }
    if (envelope?.ok !== true) throw new Error("catalog-snapshot-review-failed");
    const sheetPaths = snapshotSheetPaths(root,envelope);
    if (!sheetPaths.length) throw new Error("catalog-snapshot-sheets-missing");
    for (const relative of sheetPaths) {
      const sheet = path.resolve(root,relative), withinRoot = path.relative(root,sheet);
      if (!withinRoot || withinRoot.startsWith("..") || path.isAbsolute(withinRoot) || !fs.existsSync(sheet) || !fs.lstatSync(sheet).isFile() || fs.lstatSync(sheet).isSymbolicLink())
        throw new Error("catalog-snapshot-sheet-missing-or-unsafe");
    }
    evidence = {...evidence,status:"PASS",envelope,sheetPaths};
  } catch (error) {
    evidence.error = String(error?.message || "catalog-snapshot-failed").replace(/[^a-zA-Z0-9:_-]/g,"-").slice(0,120);
  }
  try {
    fs.mkdirSync(path.dirname(evidencePath),{recursive:true});
    fs.writeFileSync(evidencePath,`${JSON.stringify(evidence,null,2)}\n`);
  } catch { evidence.recordError = "catalog-snapshot-evidence-write-failed"; }
  return {...evidence,evidencePath:path.relative(root,evidencePath).replaceAll("\\","/")};
}

export function snapshotPChapterReview({context, chapterInput, composition = null, run = spawnSync} = {}) {
  if (!context?.root || !context.episode || !chapterInput?.chapterId) throw new TypeError("P11 review snapshot requires current chapter identity");
  const root = path.resolve(context.root), chapterDir = path.join(root, "videos", context.episode, "chapters", chapterInput.chapterId),
    outputDir = path.join(chapterDir, ".hyperframes", "review"), evidencePath = path.join(chapterDir, "review.snapshot.json"),
    compositionId = composition?.compositionId || `p11-${context.episode}-${chapterInput.chapterId}`;
  let evidence = {schemaVersion: "PChapterReviewSnapshotV1", episodeId: context.episode, runId: context.runId || null,
    chapterId: chapterInput.chapterId, compositionId, status: "FAILED", sheetPaths: [], sheets: []};
  try {
    const packageFile = path.join(root, "node_modules", "hyperframes", "package.json"), packageDoc = readJson(packageFile),
      expectedVersion = JSON.parse(fs.readFileSync(path.join(root, "build/config/hyperframes_registry_hashes.json"), "utf8")).pinnedHyperFramesVersion;
    if (!expectedVersion || packageDoc.version !== expectedVersion) throw new Error("chapter-review-snapshot-cli-version-mismatch");
    const bin = typeof packageDoc.bin === "string" ? packageDoc.bin : packageDoc.bin?.hyperframes || "bin/hyperframes.mjs", cli = path.resolve(root, "node_modules", "hyperframes", bin);
    fs.mkdirSync(outputDir, {recursive: true});
    const result = run(process.execPath, [cli, "snapshot", "--review", "--composition", compositionId, "--json", "--output", outputDir, chapterDir], {
      cwd: root, shell: false, windowsHide: true, encoding: "utf8", timeout: 180000, maxBuffer: 16 * 1024 * 1024,
      env: {...process.env, CI: "1", DO_NOT_TRACK: "1", HYPERFRAMES_NO_TELEMETRY: "1", GEMINI_API_KEY: "", HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", ALL_PROXY: "http://127.0.0.1:9", NO_PROXY: "localhost,127.0.0.1,::1", npm_config_offline: "true", npm_config_ignore_scripts: "true"}
    });
    if (result?.error || result?.status !== 0) throw new Error(result?.error ? "chapter-review-snapshot-cli-start-failed" : `chapter-review-snapshot-cli-exit-${Number.isInteger(result?.status) ? result.status : "unknown"}`);
    let envelope; try { envelope = JSON.parse(result.stdout || ""); } catch { throw new Error("chapter-review-snapshot-json-invalid"); }
    if (envelope?.ok !== true) throw new Error("chapter-review-snapshot-failed");
    const sheetPaths = snapshotSheetPaths(root, envelope);
    if (!sheetPaths.length) throw new Error("chapter-review-snapshot-sheets-missing");
    const sheets = sheetPaths.map(relative => {
      const file = projectFile(root, relative), relativeToRoot = path.relative(root, file);
      if (!relativeToRoot || relativeToRoot.startsWith("..") || path.isAbsolute(relativeToRoot) || !fs.existsSync(file) || !fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink()) throw new Error("chapter-review-snapshot-sheet-missing-or-unsafe");
      return {path: relative, sha256: sha256File(file)};
    });
    evidence = {...evidence, status: "PASS", sheets, sheetPaths, review: envelope.review || null};
  } catch (error) {
    evidence.error = String(error?.message || "chapter-review-snapshot-failed").replace(/[^a-zA-Z0-9:_-]/g, "-").slice(0, 140);
  }
  try { fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`); }
  catch { evidence.recordError = "chapter-review-snapshot-evidence-write-failed"; }
  return {...evidence, evidencePath: path.relative(root, evidencePath).replaceAll("\\", "/")};
}
export function verifyReusableChapterOutput({file,prior,identitySha256,hashFile=sha256File}){
  if(prior?.renderIdentity?.identitySha256!==identitySha256||!HASH.test(prior.outputSha256||""))return {reusable:false};
  const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||!stat.size)return {reusable:false};
  const metadataMatch=prior.bytes===stat.size&&prior.mtimeMs===stat.mtimeMs;
  if(!metadataMatch&&hashFile(file)!==prior.outputSha256)return {reusable:false};
  return {reusable:true,outputHash:prior.outputSha256,bytes:stat.size,mtimeMs:stat.mtimeMs,rehashed:!metadataMatch};
}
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
      if (evidence.gpu !== true || evidence.schemaVersion !== 2 || !HASH.test(evidence.renderIdentity?.identitySha256 || "") || evidence.renderIdentity?.components?.gpu !== true) errors.push(`chapter ${chapter.id} render provenance lacks current GPU-bound chunk identity`);
      if(evidence.renderIdentity?.components?.chapterDependencyHash){
        const marker=readJson(path.join(root,dir,"p"));
        if(!HASH.test(evidence.currentBindings?.chapterInputHash||"")||marker.inputHash!==evidence.currentBindings.chapterInputHash||marker.graphHash!==evidence.currentBindings.graphHash)errors.push(`chapter ${chapter.id} render audit bindings differ from its current P10 marker`);
      }
      if (renderGraph && (evidence.renderIdentity?.components?.chapterDependencyHash?evidence.currentBindings?.graphHash:evidence.renderIdentity?.components?.graphHash) !== renderGraph.graphHash) errors.push(`chapter ${chapter.id} render provenance uses a stale graph identity`);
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
  void renderGraph; void root; void episode; void runId; void stageRunId; void renderChild; void issueGrant;
  throw Object.assign(new Error("P11 no longer reads legacy chapter HTML manifests; current P10 PChapterInputIndexV1 is required"), {code: "MISSING_FIELD"});
}

export async function renderPChapterSet({context,compositions,renderSessionFactory=startHyperFramesRenderSession,issueGrant=issueAssemblyHandoff,consumeGrant=consumeAssemblyHandoff,probeChild=probeChapter}={}){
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
    let renderTail=Promise.resolve();
    const results=await mapChapters(compositions,async composition=>{
      const dir=path.join(context.root,"videos",context.episode,"chapters",composition.chapterId),index=path.join(dir,"index.html"),out=path.join(dir,"render.mp4"),fingerprint=chapterFingerprint(context.root,dir);
      if(!fingerprint)throw Object.assign(new Error(`P11 could not compute the render input closure for ${composition.chapterId}`),{code:"STALE_CHECKPOINT"});
      const profileBinding={id:context.deliveryProfile.id,sha256:context.deliveryProfile.sha256},provenancePath=path.join(dir,"render_provenance.json");
      const startMs=Number(composition.presentationStartMs??0),endMs=Number(composition.presentationEndMs??startMs+Number(composition.durationMs)),frameStart=Math.round(startMs*Number(fps)/1000),frameEnd=Math.max(frameStart,Math.round(endMs*Number(fps)/1000)-1);
      const chunk=renderChunkIdentity({root:context.root,chapterDir:dir,chapterInputHash:composition.inputFingerprint||composition.inputHash,graphHash:context.renderGraphHash,chapterDependencyHash:composition.chapterDependencyHash||null,deliveryProfileHash:profileBinding.sha256,rendererHash:session.cliSha256,gpu:true,frameStart,frameEnd,chapterId:composition.chapterId});
      let reused=false,probe=null,outputHash=null;
      if(fs.existsSync(out)&&fs.existsSync(provenancePath)){
        try{const prior=readJson(provenancePath),verified=verifyReusableChapterOutput({file:out,prior,identitySha256:chunk.identitySha256});if(verified.reusable){outputHash=verified.outputHash;const info=await probeChild(resolveHyperframesBinaries().ffprobePath,["-v","error","-show_streams","-show_format","-of","json",out],{cwd:context.root,shell:false,encoding:"utf8",windowsHide:true,timeout:30000});if(info?.status===0){probe=JSON.parse(info.stdout||"{}");const video=(probe.streams||[]).find(row=>row.codec_type==="video"),duration=Number(probe.format?.duration);reused=!!video&&Number.isFinite(duration)&&duration>0;}}}catch{reused=false;}
      }
      let renderResult=null;
      if(!reused){const previous=renderTail;let release;renderTail=new Promise(resolve=>{release=resolve;});await previous;try{renderResult=await session.render({projectDir:dir,outputPath:out,fps,quality,gpu:true,timeoutMs:Math.max(900000,Math.round(Number(composition.durationMs)*5))});}finally{release();}
        const measured=await probeChild(resolveHyperframesBinaries().ffprobePath,["-v","error","-show_streams","-show_format","-of","json",out],{cwd:context.root,shell:false,encoding:"utf8",windowsHide:true,timeout:30000});
        if(measured?.error||measured?.status!==0)throw Object.assign(new Error(`P11 output probe failed for ${composition.chapterId}`),{code:"RENDER_FAILURE"});probe=JSON.parse(measured.stdout||"{}");outputHash=sha256File(out);
        const video=(probe.streams||[]).find(row=>row.codec_type==="video"),durationSeconds=Number(probe.format?.duration);
        if(!video||!Number.isFinite(durationSeconds)||durationSeconds<=0)throw Object.assign(new Error(`P11 produced no valid output probe for ${composition.chapterId}`),{code:"QA_BLOCK"});
        const outputStat=fs.statSync(out);fs.writeFileSync(provenancePath,JSON.stringify({schemaVersion:2,episode:context.episode,chapter:composition.chapterId,outputSha256:outputHash,bytes:outputStat.size,mtimeMs:outputStat.mtimeMs,inputFingerprint:fingerprint,toolchainHash:session.cliSha256,durationSeconds,quality,fps:Number(fps),deliveryProfile:profileBinding,gpu:true,renderIdentity:chunk},null,2)+"\n");
      }
      // Rebind current audit metadata only after the semantic closure and output
      // bytes match. The media and original render identity remain untouched.
      const provenance=readJson(provenancePath),currentBindings={graphHash:context.renderGraphHash,chapterInputHash:composition.inputFingerprint||composition.inputHash};
      const outputStat=fs.statSync(out);
      if(provenance.inputFingerprint!==fingerprint||JSON.stringify(provenance.currentBindings)!==JSON.stringify(currentBindings)||provenance.bytes!==outputStat.size||provenance.mtimeMs!==outputStat.mtimeMs){
        const temp=`${provenancePath}.${crypto.randomUUID()}.tmp`;
        fs.writeFileSync(temp,JSON.stringify({...provenance,bytes:outputStat.size,mtimeMs:outputStat.mtimeMs,inputFingerprint:fingerprint,currentBindings},null,2)+"\n",{flag:"wx"});renameWithRetry(temp,provenancePath,{removeSourceOnFailure:true});
      }
      appendReuseLedgerRow({ledgerPath:path.join(context.root,"build/runtime/render_reuse.jsonl"),row:{step:"render",unitId:`chapter-${composition.chapterId}`,identitySha256:chunk.identitySha256,outcome:reused?"hit":"ran",missReason:null,componentDigests:chunk.componentDigests}});
      const video=(probe.streams||[]).find(row=>row.codec_type==="video"),audio=(probe.streams||[]).find(row=>row.codec_type==="audio"),measuredFps=Number(String(video?.r_frame_rate||"").split("/")[0])/Number(String(video?.r_frame_rate||"").split("/")[1]||1);
      const audioIdentity=await chapterMixBinding({root:context.root,episode:context.episode,chapterId:composition.chapterId,probe,fps:measuredFps||Number(fps),decodeAudioChild:context.services?.decodeAudioChild||spawnSync,ffmpegPath:context.services?.ffmpegPath});
      return {chapterId:composition.chapterId,path:`videos/${context.episode}/chapters/${composition.chapterId}/render.mp4`,sha256:outputHash,inputFingerprint:composition.inputFingerprint||composition.inputHash,durationMs:Math.round(Number(probe.format?.duration)*1000),expectedDurationMs:Number(composition.durationMs),fps:measuredFps,videoCodec:video?.codec_name||null,audioCodec:audio?.codec_name||null,width:Number(video?.width),height:Number(video?.height),probe,audioIdentity,reused,renderResult};
    });
    console.log(`P11 render reuse hit rate: ${results.filter(row=>row.reused).length}/${results.length} (${results.length?Math.round(results.filter(row=>row.reused).length/results.length*100):0}%)`);
    return results;
  }catch(error){
    const typed=error?.failureCause||classifyHyperFramesFailure({message:error?.message,code:error?.code,stderr:error?.stderrTail},{root:context.root}),cause=typed.cause||"unknown",failureIdentity=jsonHash({inputIdentity:compositions.map(row=>row.inputFingerprint||row.inputHash),cause,diagnosticTail:typed.diagnosticTail||""}),failureKey=`${context.runId}:${context.stageId||"P11"}`,priorIdentity=LAST_HF_FAILURE.get(failureKey)||context.services?.priorHyperFramesFailureIdentity||null;
    LAST_HF_FAILURE.set(failureKey,failureIdentity);
    let retryDecision=null;try{retryDecision=hyperFramesFailureRetryDecision({cause,attempt:context.attempt||1,failureIdentity,priorFailureIdentity:priorIdentity,root:context.root});}catch{}
    const retry=retryDecision?.retry===true,reason={kind:"hyperframes-render",cause,diagnosticTail:redactSecretText(typed.diagnosticTail||error?.message||"",{root:context.root}).slice(-1200),failureIdentity,identicalFailureRetry:false,retryEligible:retry,requiresFreshBrowser:retryDecision?.requiresFreshBrowser===true,...(!retryDecision?{retryPolicyUnavailable:true}:{})};
    throw Object.assign(new Error(`P11 chapter render set failed: ${redactSecretText(error.message,{root:context.root}).slice(0,420)}`),{code:p11RenderErrorCode(error.code),cause:error,reason,action:retry?"RETRY":"BLOCK_RUN",retryable:retry,failureCause:{cause,diagnosticTail:reason.diagnosticTail}});
  }
  finally{await session?.close?.();}
}

export async function runPinnedCompositionCheck(context,chapterInput){
  const dir=path.join(context.root,"videos",context.episode,"chapters",chapterInput.chapterId),isolated=createNetworkIsolatedHyperFramesCli(context.root);
  const result=spawnSync(process.execPath,[isolated.cli,"check",dir,"--json","--at-transitions"],{cwd:context.root,shell:false,windowsHide:true,encoding:"utf8",timeout:120000,maxBuffer:16*1024*1024,env:{...oneShotCheckEnv(process.env),HTTP_PROXY:"http://127.0.0.1:9",HTTPS_PROXY:"http://127.0.0.1:9",ALL_PROXY:"http://127.0.0.1:9",NO_PROXY:"localhost,127.0.0.1,::1",npm_config_offline:"true",npm_config_ignore_scripts:"true"}});
  let report;
  try{report=JSON.parse(result.stdout||"");}catch(error){return {status:"FAIL",errors:[result.error?.message||result.stderr||`pinned HyperFrames check returned invalid JSON: ${error.message}`],issues:[]};}
  const issues=[];const visit=value=>{if(Array.isArray(value)){for(const row of value)visit(row);return;}if(value&&typeof value==="object"){if(typeof value.code==="string")issues.push(value);for(const [key,child] of Object.entries(value))if(key!=="code")visit(child);}};visit(report);
  const errors=result.error||result.status!==0?[result.error?.message||result.stderr||`pinned HyperFrames check exited ${result.status}`]:[];
  return {status:errors.length?"FAIL":"PASS",errors,issues,report};
}

// W515: `generation` (>=1) publishes beside the first pass (render/g<N>/); `onlyChapterIds` prepares, renders and audits exactly those chapters and carries the
// other chapters' rows from the previous P11 manifest/audit (their render bytes are untouched). Both default to the unchanged whole-episode behaviour.
export async function produceP11(context,{generation=null,onlyChapterIds=null}={}){
  if(generation!==null&&(!Number.isInteger(generation)||generation<1))throw new TypeError("P11 generation must be a positive integer");
  const graph=readPArtifact({context,stageId:"P10",role:"graph",schema:"RenderGraphV2"});
  const closure=readPArtifact({context,stageId:"P10",role:"closure",schema:"AssetClosureV1"});
  const chapterIndex=readPArtifact({context,stageId:"P10",role:"chapter-input",schema:"PChapterInputIndexV1"});
  // W513: P10 publishes the canonical combined manifest after media enhancement (derivative path + sha for enhanced visuals;
  // audio rows are the P09 rows unchanged). Reading P08 here would disagree with the chapter inputs P10 bound.
  const manifest=readPArtifact({context,stageId:"P10",role:"enhanced-assets",schema:"AssetMaterializationManifestV1"});
  if(manifest.episodeId!==context.episode||manifest.runId!==context.runId)throw Object.assign(new Error("P11 enhanced asset manifest identity is stale"),{code:"STALE_CHECKPOINT"});
  const bound=await loadBoundP00Context({root:context.root,episode:context.episode,runId:context.runId});
  if(bound.contextHash!==context.contextHash)throw Object.assign(new Error("P11 loaded a different P00 contextHash"),{code:"STALE_CHECKPOINT"});
  if(chapterIndex.schemaVersion!=="PChapterInputIndexV1"||chapterIndex.contextHash!==bound.contextHash||chapterIndex.episodeId!==context.episode||chapterIndex.runId!==context.runId||chapterIndex.graphHash!==graph.graphHash)throw Object.assign(new Error("P10 PChapterInputIndex binding is stale"),{code:"STALE_CHECKPOINT"});
  const indexedChildren=readPChapterInputs({root:context.root,index:chapterIndex,context});
  const children=chapterIndex.chapters.map(row=>readPArtifact({context,stageId:"P10",role:`chapter-input:${row.chapterId}`,schema:"PChapterInputV1"}));
  if(JSON.stringify(children)!==JSON.stringify(indexedChildren))throw Object.assign(new Error("P11 P10 child artifacts differ from their indexed bytes"),{code:"STALE_CHECKPOINT"});
  const ready=validateGraphChapterInput({renderGraph:graph,chapterInput:chapterIndex,children,assetClosure:closure,narrationHash:chapterIndex.alignmentHash,deliveryProfileHash:context.deliveryProfile?.sha256,context});
  if(!ready.ok)throw Object.assign(new Error(`P11 chapter input is stale: ${ready.errors.join("; ")}`),{code:"STALE_CHECKPOINT"});
  if(chapterIndex.closureHash!==closure.closureHash||chapterIndex.profileHash!==context.deliveryProfile?.sha256||chapterIndex.retainedAudio.sha256!==sha256File(projectFile(context.root,chapterIndex.retainedAudio.path)))throw Object.assign(new Error("P11 chapter index closure/profile/audio bindings are stale"),{code:"STALE_CHECKPOINT"});
  const alignment=readPArtifact({context,stageId:"P02",role:"narration-alignment",schema:"NarrationAlignmentV1"});
  const alignmentBinding=readPArtifact({context,stageId:"P02",role:"alignment-binding",schema:"P02NarrationAlignmentV1"});
  if(String(alignment.provenance?.inputFingerprint||"").replace(/^sha256:/,"")!==chapterIndex.alignmentHash)throw Object.assign(new Error("P11 narration alignment differs from the P10 chapter input"),{code:"STALE_CHECKPOINT"});
  let dataValues=null;
  if(renderGraphNeedsDataValues({renderGraph:graph,capabilitySnapshot:context.capabilitySnapshot})){dataValues=readPArtifact({context,stageId:"P04",role:"data-values",schema:"DataValueSetV1"});const bound=verifyDataValueBindings({renderGraph:graph,dataValues,capabilitySnapshot:context.capabilitySnapshot,episodeId:context.episode,runId:context.runId});if(!bound.ok)throw Object.assign(new Error(`P11 data-value bindings are stale: ${bound.errors.join("; ")}`),{code:"STALE_CHECKPOINT"});}
  const chapterCrossref=chapterInput=>{
    const span=alignmentBinding.chapterWordSpans?.find(row=>row.chapterId===chapterInput.chapterId);
    if(span&&(span.startMs!==chapterInput.spokenStartMs||span.endMs!==chapterInput.spokenEndMs))throw Object.assign(new Error(`P11 chapter ${chapterInput.chapterId} narration span differs from P10`),{code:"STALE_CHECKPOINT"});
    const words=alignment.words||[],start=words.findIndex(row=>row.wordId===span?.startWordId),end=words.findIndex(row=>row.wordId===span?.endWordId);
    const narrationWords=start>=0&&end>=start?words.slice(start,end+1):null;
    const ids=new Set(graph.nodes.filter(row=>row.kind==="visual"&&row.wordStartMs<chapterInput.presentationEndMs&&row.wordEndMs>chapterInput.presentationStartMs).flatMap(row=>row.treatmentParameters?.dataValueBinding?.valueIds||[]));
    const boundDataValues=(dataValues?.values||[]).filter(row=>ids.has(row.valueId));
    return {narrationWords,boundDataValues};
  };
  const only=onlyChapterIds===null?null:new Set(onlyChapterIds);
  if(only){const known=new Set(children.map(row=>row.chapterId));if(!only.size||[...only].some(id=>!known.has(id)))throw Object.assign(new Error("P11 subset render names an unknown or empty chapter set"),{code:"STALE_CHECKPOINT"});}
  const targets=only?children.filter(row=>only.has(row.chapterId)):children;
  const preflight=context.services?.hyperframesPreflight
    ? await context.services.hyperframesPreflight({context})
    : runHyperFramesDoctor({root:context.root,env:context.services?.hyperframesEnv||process.env,run:context.services?.hyperframesDoctorRunner,cachePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/hyperframes_preflight.json`});
  requireHyperFramesPreflight(preflight);
  let mediaTreatmentGrades={};const lookIds=requiredMediaLookIds(graph);
  if(lookIds.length){try{mediaTreatmentGrades=context.services?.normalizeMediaTreatmentLooks
      ? await context.services.normalizeMediaTreatmentLooks({context,lookIds})
      : normalizeMediaTreatmentLooks({root:context.root,lookIds,run:context.services?.mediaTreatmentRunner});
    }catch(error){throw Object.assign(new Error(`P11 media treatment grading failed: ${redactSecretText(error?.message||error,{root:context.root}).slice(0,350)}`),{code:"CAPABILITY_BLOCK",action:"BLOCK_RUN",retryable:false,reason:{kind:"media-treatment-grading",cause:"lint",diagnosticTail:redactSecretText(error?.message||error,{root:context.root}).slice(-800)}});}}
  const stageContext={...context,renderGraphHash:graph.graphHash,hyperframesPreflight:preflight,mediaTreatmentGrades};
  const renderedReviewPolicy=loadRenderedReviewPolicy(context.root);
  const prepared=await mapChapters(targets,async chapterInput=>{
    const mixOptions=context.services?.mixOptions||{},baseMeasure=mixOptions.measure||undefined;
    const phrases=narrationPhraseWindows(alignment.words||[],{startMs:chapterInput.presentationStartMs,endMs:chapterInput.presentationEndMs})
      .map(row=>({...row,timelineStartMs:row.startMs,timelineEndMs:row.endMs,startMs:Math.max(0,row.startMs-chapterInput.presentationStartMs),endMs:Math.max(0,row.endMs-chapterInput.presentationStartMs)}));
    const musicPhrases=phrases.filter(row=>(chapterInput.audioCues||[]).some(cue=>cue.kind==="music"&&cue.timelineStartMs<row.timelineEndMs&&cue.timelineEndMs>row.timelineStartMs));
    let narrationMixReview={schemaVersion:"NarrationMixWindowReviewV1",status:"NOT_MEASURED",ok:false,reason:"bound voice/music stems were not emitted",findings:[],windows:[]};
    const measure= (file,options={})=>{
      if(/\.voice_stem\.[^\\/]+\.wav$/i.test(String(file))){
        const musicFile=String(file).replace(/\.voice_stem\./i,".music_stem.");
        if(fs.existsSync(musicFile)){
          if(musicPhrases.length)narrationMixReview=measureNarrationMixWindows({voiceFile:file,musicFile,windows:musicPhrases,policy:renderedReviewPolicy,
            ffmpegPath:options.ffmpegPath||mixOptions.ffmpegPath||resolveHyperframesBinaries().ffmpegPath,spawn:mixOptions.spawn||spawnSync,
            measureBand:mixOptions.measureBand,hashWindow:mixOptions.hashWindow});
          else narrationMixReview={schemaVersion:"NarrationMixWindowReviewV1",status:"NOT_NEEDED",ok:true,reason:"no-narration-overlap",findings:[],windows:[]};
        } else narrationMixReview={schemaVersion:"NarrationMixWindowReviewV1",status:"NOT_NEEDED",ok:true,reason:"no-music-stem",findings:[],windows:[]};
      }
      return (baseMeasure||measureRenderedAudio)(file,options);
    };
    const mix=await (context.services?.mixPChapterAudio||mixPChapterAudio)({context,chapterInput,assetManifest:manifest,...mixOptions,measure});
    if(narrationMixReview.status==="NOT_MEASURED"){
      const hasMusic=(mix.receipt?.applied?.cues||[]).some(row=>row.kind==="music");
      narrationMixReview=hasMusic&&musicPhrases.length
        ?{...narrationMixReview,status:"FAIL",ok:false,findings:[{code:"NARRATION_MIX_WINDOW_NOT_MEASURED",message:`music overlaps aligned narration in ${chapterInput.chapterId}, but no stem-window result was produced`}]}
        :{schemaVersion:"NarrationMixWindowReviewV1",status:"NOT_NEEDED",ok:true,reason:hasMusic?"no-narration-overlap":"no-music-cues",findings:[],windows:[]};
    }
    mix.narrationMixReview=narrationMixReview;
    const composition=await (context.services?.emitPChapter||emitPChapter)({context:stageContext,renderGraph:graph,chapterInput,assetManifest:manifest,rendererRegistry:context.services?.qualifiedRenderers||{},chapterAudio:mix});
    const check=context.services?.hyperframesCheck?await context.services.hyperframesCheck({context,chapterInput,composition}):await runPinnedCompositionCheck(context,chapterInput);
    const audit=auditPChapterComposition({root:context.root,context,renderGraph:graph,chapterInput,composition,hyperframesCheck:check,...chapterCrossref(chapterInput)});
    if(!audit.chapters[0].pass)throw Object.assign(new Error(`P11 pre-render audit failed for ${chapterInput.chapterId}: ${audit.findings.join("; ")}`),{code:"QA_BLOCK"});
    const catalogSnapshot=snapshotCatalogChapterReview({context,chapterInput,renderGraph:graph,composition,run:context.services?.snapshotCatalogReview||spawnSync});
    const reviewSnapshot=snapshotPChapterReview({context,chapterInput,composition,run:context.services?.snapshotChapterReview||spawnSync});
    if(reviewSnapshot.status!=="PASS")throw Object.assign(new Error(`P11 HyperFrames review sheets failed for ${chapterInput.chapterId}: ${reviewSnapshot.error||reviewSnapshot.recordError||"review sheets missing"}`),{code:"QA_BLOCK"});
    return {composition,mix,audit,catalogSnapshot,reviewSnapshot,check};
  });
  const compositions=prepared.map(row=>row.composition),mixes=prepared.map(row=>row.mix);
  const durations=targets.map(row=>row.presentationEndMs-row.presentationStartMs);
  const rendered=await renderPChapterSet({context:stageContext,compositions:targets.map((row,index)=>{
    const inputFingerprint=chapterIndex.chapters.find(entry=>entry.chapterId===row.chapterId)?.sha256;
    if(inputFingerprint!==compositions[index].inputHash)throw Object.assign(new Error(`P11 chapter input hash differs from the exact P10 child bytes for ${row.chapterId}`),{code:"STALE_CHECKPOINT"});
    return {...compositions[index],chapterId:row.chapterId,durationMs:durations[index],inputFingerprint,chapterDependencyHash:chapterRenderDependencyHash(row)};
  }),renderSessionFactory:context.services?.renderSessionFactory||startHyperFramesRenderSession,issueGrant:context.services?.issueRenderGrant||issueAssemblyHandoff,consumeGrant:context.services?.consumeRenderGrant||consumeAssemblyHandoff,probeChild:context.services?.probeChild||probeChapter});
  const prior=only?{manifest:readPArtifact({context,stageId:"P11",role:"chapter-render-manifest",schema:"ChapterRenderManifestV1"}),audit:readPArtifact({context,stageId:"P11",role:"chapter-audit",schema:"PChapterAuditV1"})}:null;
  const postAudits=await mapChapters(targets,async(chapterInput,i)=>{
    const chapterDir=path.join(context.root,"videos",context.episode,"chapters",chapterInput.chapterId),
      snapshotRunner=context.services?.renderedReviewSnapshotRunner||runRenderedReviewSnapshot,
      audioFile=projectFile(context.root,mixes[i].path), audioWindowHashes={};
    for(const node of graph.nodes.filter(row=>row.kind==="visual"&&row.wordStartMs<chapterInput.presentationEndMs&&row.wordEndMs>chapterInput.presentationStartMs)){
      const intent=node.treatmentParameters?.complianceEvidence?.renderedReviewIntent;
      if(!intent)continue;
      const start=Math.max(node.wordStartMs,chapterInput.presentationStartMs),end=Math.min(node.wordEndMs,chapterInput.presentationEndMs),windowId=`${node.nodeId}@${start}-${end}`;
      audioWindowHashes[windowId]=(context.services?.audioWindowHasher||hashRenderedAudioWindow)(audioFile,{startSec:(start-chapterInput.presentationStartMs)/1000,durationSec:(end-start)/1000,
        ffmpegPath:context.services?.audioFfmpegPath||resolveHyperframesBinaries().ffmpegPath,spawn:context.services?.renderedReviewAudioRunner||spawnSync});
    }
    const beatTiming=await auditRenderedBeatTiming({root:context.root,chapterDir,renderGraph:graph,chapterInput,alignment,frameRate:context.deliveryProfile.profile.video.frameRate,
      policy:renderedReviewPolicy,snapshotRunner,motionFindings:prepared[i].check?.issues||[],audioWindowHashes});
    const overlays=graph.nodes.filter(node=>node.kind==="visual"&&node.treatmentParameters?.complianceEvidence?.renderedReviewIntent?.overlay===true)
      .map(node=>({nodeId:node.nodeId,treatmentParameters:node.treatmentParameters,renderedReviewIntent:node.treatmentParameters.complianceEvidence.renderedReviewIntent}));
    const video=context.deliveryProfile.profile.video,overlayClearance=await auditOverlayClearance({root:context.root,chapterDir,chapterInput,overlays,
      frame:{width:Number(video.width),height:Number(video.height),fps:Number(video.frameRate)},policy:renderedReviewPolicy,snapshotRunner});
    const previousReview=prior?.audit?.measurements?.renderedReview?.[chapterInput.chapterId]||null;
    const changeManifest={schemaVersion:"RenderedCorrectionManifestV1",touchedWindows:[...new Map(graph.nodes.flatMap(node=>node.treatmentParameters?.complianceEvidence?.renderedReviewIntent?.correctionManifest?.touchedWindows||[])
      .map(row=>[`${row.startMs}:${row.endMs}`,row])).values()]};
    let correction={schemaVersion:"BoundedRenderCorrectionReportV1",status:"NOT_NEEDED",ok:true,findings:[],changeManifest};
    if(generation!==null){
      if(!previousReview?.beatTiming?.windows)throw Object.assign(new Error(`P11 repair has no prior rendered window hashes for ${chapterInput.chapterId}`),{code:"STALE_CHECKPOINT"});
      correction=auditBoundedRenderCorrection({currentWindows:beatTiming.windows,previousWindows:previousReview.beatTiming.windows,changeManifest});
    }
    const narrationMix=prepared[i].mix.narrationMixReview;
    const renderedReview={schemaVersion:"P11RenderedReviewV1",chapterId:chapterInput.chapterId,reviewSnapshot:prepared[i].reviewSnapshot,
      beatTiming,overlayClearance,narrationMix,correction};
    const extraFindings=[...beatTiming.findings,...overlayClearance.findings,...(narrationMix?.findings||[]),...correction.findings]
      .map(row=>({...row,message:row.message||`${row.code}${row.nodeId?` for ${row.nodeId}`:""}${row.windowId?` in ${row.windowId}`:""}${row.window?.startMs!==undefined?` at ${row.window.startMs}-${row.window.endMs} ms`:row.window?.startSec!==undefined?` at ${row.window.startSec}-${row.window.endSec} s`:""}`}));
    const rawOracle=await (context.services?.renderOracle||runChapterRenderOracle)({file:projectFile(context.root,`videos/${context.episode}/chapters/${chapterInput.chapterId}/render.mp4`),renderResult:rendered[i].renderResult,durationSeconds:rendered[i].durationMs/1000,profile:context.deliveryProfile.profile,staticSpanResolver:()=>resolveStaticSpanEvidence({root:context.root,runConfig:context.runConfig,renderGraph:graph,chapterInputs:[chapterInput],frameRate:context.deliveryProfile.profile.video.frameRate})});
    const oracle={...rawOracle,ok:rawOracle.ok!==false&&extraFindings.length===0,findings:[...(rawOracle.findings||[]),...extraFindings],renderedReview};
    return auditPChapterOutput({root:context.root,context:stageContext,renderGraph:graph,chapterInput,composition:compositions[i],audioReceipt:mixes[i].receipt,probe:rendered[i].probe,expectedDurationMs:chapterInput.presentationEndMs-chapterInput.presentationStartMs,spawn:context.services?.probeChild||spawnSync,oracle});
  });
  if(only){
    return writeP11IncrementalArtifacts({context,graph,closure,chapterIndex,children,targets,mixes,rendered,postAudits,prior,generation});
  }
  return writeP11RenderArtifacts({context,graph,closure,chapterIndex,children,mixes,rendered,postAudits,generation});
}

const sha256Json=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
function p11ChapterRow({rendered,child,mix,postAudit}){
  return {id:rendered.chapterId,path:rendered.path,sha256:rendered.sha256,inputFingerprint:rendered.inputFingerprint,durationMs:rendered.durationMs,expectedDurationMs:child.presentationEndMs-child.presentationStartMs,fps:rendered.fps,codec:{video:rendered.videoCodec,audio:rendered.audioCodec},canvas:{width:rendered.width,height:rendered.height},chapterAudioReceiptHash:sha256Json(mix.receipt),auditHash:sha256Json(postAudit)};
}
// Builds, validates and publishes the P11 manifest and audit from per-chapter rows (shared by the whole-episode and the subset writers).
function publishP11Artifacts({context,graph,closure,chapterIndex,chapterRows,audioHashes,auditChapters,findings,generation,measurements={}}){
  const renderManifest={schemaVersion:"ChapterRenderManifestV1",episodeId:context.episode,runId:context.runId,stageRunId:context.stageRunId,renderGraphHash:graph.graphHash,inputHashes:{renderGraph:graph.graphHash,closure:closure.closureHash,chapterIndex:sha256Json(chapterIndex),alignment:chapterIndex.alignmentHash,profile:chapterIndex.profileHash,assetManifest:chapterIndex.assetManifestHash,...Object.fromEntries(chapterIndex.chapters.map(row=>[`chapter.${row.chapterId}`,row.sha256])),...Object.fromEntries(Object.entries(audioHashes).map(([chapterId,hash])=>[`audio.${chapterId}`,hash]))},chapters:chapterRows};
  const audit={schemaVersion:"PChapterAuditV1",episodeId:context.episode,runId:context.runId,renderGraphHash:graph.graphHash,chapterManifestHash:p11ManifestContentHash(renderManifest),chapters:auditChapters,findings,measurements};
  renderManifest.auditHash=sha256Json(audit);
  const errs=validateSchema(renderManifest,JSON.parse(fs.readFileSync(path.join(context.root,"build/schemas/ChapterRenderManifestV1.schema.json"),"utf8")));
  if(errs.length)throw Object.assign(new Error(`P11 render manifest is invalid: ${errs.join("; ")}`),{code:"SCHEMA_MISMATCH"});
  const compatibility=projectFile(context.root,`videos/${context.episode}/chapters/render_manifest.json`),bytes=`${JSON.stringify(renderManifest,null,2)}\n`,temp=`${compatibility}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,bytes,{flag:"wx"});renameWithRetry(temp,compatibility,{removeSourceOnFailure:true});
  const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/render${generation?`/g${generation}`:""}`;
  return {outputs:[{role:"chapter-audit",relativePath:`${base}/audit.json`,payload:audit,schema:"PChapterAuditV1"},{role:"chapter-render-manifest",relativePath:`${base}/render_manifest.json`,payload:renderManifest,schema:"ChapterRenderManifestV1"}],workUnits:[]};
}

export function writeP11RenderArtifacts({context,graph,closure,chapterIndex,children,mixes,rendered,postAudits,generation=null}){
  return publishP11Artifacts({context,graph,closure,chapterIndex,generation,
    chapterRows:rendered.map((row,i)=>p11ChapterRow({rendered:row,child:children[i],mix:mixes[i],postAudit:postAudits[i]})),
    audioHashes:Object.fromEntries(mixes.map((row,i)=>[children[i].chapterId,row.sha256])),
    auditChapters:postAudits.flatMap(row=>row.chapters),findings:postAudits.flatMap(row=>row.findings),
    measurements:{audioIdentity:Object.fromEntries(rendered.map(row=>[row.chapterId,row.audioIdentity])),
      renderedReview:Object.fromEntries(postAudits.map(row=>[row.chapters[0].chapterId,row.measurements?.oracle?.renderedReview||null])),
      ...(context.hyperframesPreflight?{hyperframesPreflight:{identitySha256:context.hyperframesPreflight.identitySha256,cliVersion:context.hyperframesPreflight.cliVersion,required:context.hyperframesPreflight.required,optional:context.hyperframesPreflight.optional}}:{})}});
}

/**
 * W515 subset publication. `targets` were re-prepared, re-rendered and re-audited; every other chapter keeps its previous render bytes, so its manifest and
 * audit rows are carried forward with only the P10 child fingerprint rebound (the child JSON embeds the new graph hash; its render-dependency hash is
 * unchanged, which the chapter-scoped P10 recompile has already proven).
 */
export function writeP11IncrementalArtifacts({context,graph,closure,chapterIndex,children,targets,mixes,rendered,postAudits,prior,generation=null}){
  const targetAt=new Map(targets.map((row,i)=>[row.chapterId,i])),priorRows=new Map((prior?.manifest?.chapters||[]).map(row=>[row.id,row])),priorAudit=prior?.audit?.chapters||[];
  const chapterRows=[],auditChapters=[],audioHashes={};
  for(const child of children){
    const fingerprint=chapterIndex.chapters.find(entry=>entry.chapterId===child.chapterId)?.sha256;
    if(!fingerprint)throw Object.assign(new Error(`P11 subset publication lacks the P10 index row for ${child.chapterId}`),{code:"STALE_CHECKPOINT"});
    if(targetAt.has(child.chapterId)){
      const i=targetAt.get(child.chapterId);
      chapterRows.push(p11ChapterRow({rendered:rendered[i],child,mix:mixes[i],postAudit:postAudits[i]}));auditChapters.push(...postAudits[i].chapters);audioHashes[child.chapterId]=mixes[i].sha256;
      continue;
    }
    const carried=priorRows.get(child.chapterId),carriedAudit=priorAudit.filter(row=>row.chapterId===child.chapterId),audioSha=prior?.manifest?.inputHashes?.[`audio.${child.chapterId}`];
    if(!carried||carriedAudit.length!==1||!/^[a-f0-9]{64}$/.test(audioSha||""))throw Object.assign(new Error(`P11 subset publication cannot carry chapter ${child.chapterId}: the previous manifest or audit row is missing`),{code:"STALE_CHECKPOINT"});
    chapterRows.push({...carried,inputFingerprint:fingerprint});auditChapters.push({...carriedAudit[0],inputHash:fingerprint});audioHashes[child.chapterId]=audioSha;
  }
  const retouched=new Set(targets.map(row=>row.chapterId));
  const carriedFindings=(prior?.audit?.findings||[]).filter(text=>![...retouched].some(id=>String(text).includes(id)));
  const audioIdentity={...(prior?.audit?.measurements?.audioIdentity||{}),...Object.fromEntries(rendered.map(row=>[row.chapterId,row.audioIdentity]))};
  return publishP11Artifacts({context,graph,closure,chapterIndex,generation,chapterRows,audioHashes,auditChapters,findings:[...carriedFindings,...postAudits.flatMap(row=>row.findings)],measurements:{...(prior?.audit?.measurements||{}),audioIdentity,
    renderedReview:{...(prior?.audit?.measurements?.renderedReview||{}),...Object.fromEntries(postAudits.map(row=>[row.chapters[0].chapterId,row.measurements?.oracle?.renderedReview||null]))},
    ...(context.hyperframesPreflight?{hyperframesPreflight:{identitySha256:context.hyperframesPreflight.identitySha256,cliVersion:context.hyperframesPreflight.cliVersion,required:context.hyperframesPreflight.required,optional:context.hyperframesPreflight.optional}}:{})}});
}

export async function main(argv=process.argv.slice(2)){const result=await runPStage({stageId:"P11",argv,produce:produceP11});return result.status==="COMPLETE"?0:["DEFERRED","BACKOFF"].includes(result.status)?75:1;}
// No top-level await: libraries import helpers from stage entry files (p_stage_gates <- p03/p08/p09/p11, p_delivery_adapters <- p12/p13);
// a pending entry-module evaluation deadlocked any later dynamic import of those libraries (P03 exit 13, 2026-10-11).
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().then(code=>{process.exitCode=code;},error=>{console.error(error);process.exitCode=1;});
