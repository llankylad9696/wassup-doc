import crypto from "node:crypto";
import {DESIGNED_PROVENANCE} from "./designed_candidate.mjs";
import {loadTreatmentCategories} from "./media_role_policy.mjs";
import fs from "node:fs";
import path from "node:path";
import {loadTreatmentRenderer,renderTreatmentFragment,resolveTreatment,stageTreatmentFragmentAssets,stageTreatmentVendors,treatmentVendorHead} from "./treatment_registry.mjs";
import {renameWithRetry} from "./files.mjs";
import {renderGraphHash} from "./render_graph.mjs";
import {validateRenderGraph} from "./render_graph.mjs";
import {validatePChapterInputIndex} from "./p_chapter_inputs.mjs";
import {validate as validateSchema} from "./schema_check.mjs";
import {loadFairUsePolicy,sourceCreditCss,sourceCreditHtml} from "./fair_use_fallback.mjs";
import {syntheticLabelCss,syntheticLabelHtml} from "./synthetic_labels.mjs";
import {applyLookGrade} from "./look_grade.mjs";
import {titleSafeInsets} from "./adaptive_contract.mjs";
import {mediaGradeAttribute} from "./media_treatment_grading.mjs";

// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — timeline audio IDs and data-color-grading use the current CLI contract.

export function pTitleSafeZoneCss(width,height){
  const safe=titleSafeInsets({width,height});
  return `.p-safe-zone{position:absolute;inset:${safe.top} ${safe.right} ${safe.bottom} ${safe.left};overflow:hidden}.p-safe-credit{pointer-events:none}.p-safe-credit .p-source-credit{left:0;bottom:0}.p-safe-label{pointer-events:none}.p-safe-label .p-synthetic-label{left:0;top:0}`;
}

const hashFile=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const HASH=/^[a-f0-9]{64}$/i;
function projectFile(root,relative){if(typeof relative!=="string"||path.isAbsolute(relative)||path.win32.isAbsolute(relative)||relative.replaceAll("\\","/").split("/").some(part=>!part||part==="."||part===".."))throw new TypeError("unsafe P render asset path");const base=path.resolve(root),file=path.resolve(base,relative);if(!file.startsWith(`${base}${path.sep}`))throw new TypeError("P render asset escapes project root");return file;}
const escape=value=>String(value).replaceAll("&","&amp;").replaceAll('"',"&quot;").replaceAll("<","&lt;").replaceAll(">","&gt;");
export function assertAudioIds(html){const tags=[...String(html).matchAll(/<audio\b([^>]*)>/gi)],ids=new Set();for(const [,attrs] of tags){const id=attrs.match(/\bid\s*=\s*(["'])(.*?)\1/i)?.[2];if(!id||ids.has(id))throw Object.assign(new TypeError("P10 chapter HTML requires a unique stable id on every audio element"),{code:"MISSING_FIELD"});ids.add(id);}return true;}

const MOTION_TEXT_PARAMETER_KEYS=new Set(["title","label","quote","quoteText","text","attribution","author","name","sourceLabel","caption","subtitle","headline","itemTitle","dateText","prefix","suffix","unit","reconstructionLabel"]);
function motionSelector(nodeId){
  if(typeof nodeId!=="string"||!/^[-A-Za-z_][A-Za-z0-9_-]*$/.test(nodeId))throw Object.assign(new TypeError("P10 emitter requires a stable CSS-safe graph node id for motion intent"),{code:"MISSING_FIELD"});
  return `#${nodeId}`;
}
function hasTextParameter(value){
  if(!value||typeof value!=="object")return false;
  for(const [key,child] of Object.entries(value)){
    if(MOTION_TEXT_PARAMETER_KEYS.has(key)&&typeof child==="string"&&child.trim())return true;
    if(child&&typeof child==="object"&&hasTextParameter(child))return true;
  }
  return false;
}
function hasRenderedText(html){
  const withoutLabels=String(html||"").replace(/<div\b[^>]*data-(?:source-credit|synthetic-label)="true"[^>]*>[\s\S]*?<\/div>/gi,"");
  const plain=withoutLabels.replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi,"").replace(/<[^>]*>/g," ").replace(/&(?:nbsp|#160);/gi," ");
  return /\S/.test(plain);
}
function labelWithMotionId(markup,id){
  if(!markup)return "";
  const safeId=motionSelector(id).slice(1);
  if(!/^<div\b/i.test(markup))throw Object.assign(new TypeError("P10 emitter could not bind a stable motion selector to a label"),{code:"MISSING_FIELD"});
  return markup.replace(/^<div\b/i,`<div id="${escape(safeId)}"`);
}

/** Motion assertions are derived only from rendered nodes, their bound text, and the locked graph order. */
export function buildPChapterMotionIntent({root,renderGraph,chapterInput,renderedNodes}={}){
  if(!root||!Array.isArray(renderGraph?.nodes)||!Array.isArray(renderGraph?.edges)||!chapterInput||!Array.isArray(renderedNodes))throw new TypeError("P10 motion intent requires the bound chapter graph and emitted nodes");
  const registry=JSON.parse(fs.readFileSync(path.join(root,"build/config/treatment_registry.json"),"utf8")),treatments=new Map((registry.treatments||[]).map(row=>[row.id,row]));
  const emitted=new Map(),assertions=[],duration=(chapterInput.presentationEndMs-chapterInput.presentationStartMs)/1000;
  for(const row of renderedNodes){motionSelector(row?.nodeId);if(emitted.has(row.nodeId))throw Object.assign(new TypeError(`P10 emitter emitted duplicate motion selector #${row.nodeId}`),{code:"MISSING_FIELD"});emitted.set(row.nodeId,row);}
  if(!Number.isFinite(duration)||duration<=0)throw new TypeError("P10 motion intent chapter duration is invalid");
  const add=(kind,fields)=>assertions.push({kind,...fields});
  const activeNodes=[];
  for(const node of renderGraph.nodes){
    if(node.kind!=="visual")continue;
    const selector=motionSelector(node.nodeId);
    const startMs=Math.max(node.wordStartMs,chapterInput.presentationStartMs),endMs=Math.min(node.wordEndMs,chapterInput.presentationEndMs);
    if(endMs<=startMs)continue;
    const emittedNode=emitted.get(node.nodeId);
    if(!emittedNode||typeof emittedNode.html!=="string"||!emittedNode.html.trim())throw Object.assign(new TypeError(`P10 emitter has no rendered node for motion selector ${selector}`),{code:"MISSING_FIELD"});
    activeNodes.push(node);
    const bySec=Number((((startMs-chapterInput.presentationStartMs)+(endMs-startMs)/2)/1000).toFixed(4));
    if(emittedNode.creditSelector){const creditSelector=motionSelector(emittedNode.creditSelector);add("appearsBy",{selector:creditSelector,bySec});add("staysInFrame",{selector:creditSelector});}
    if(emittedNode.syntheticSelector){const syntheticSelector=motionSelector(emittedNode.syntheticSelector);add("appearsBy",{selector:syntheticSelector,bySec});add("staysInFrame",{selector:syntheticSelector});}
    if(hasRenderedText(emittedNode.html)||hasTextParameter(node.treatmentParameters)){
      // No current treatment declares a parameter that takes its text across the canvas edge.
      add("appearsBy",{selector,bySec});add("staysInFrame",{selector});
    }
    const treatment=treatments.get(node.treatmentId);
    if(!treatment)throw Object.assign(new TypeError(`P10 emitter cannot resolve motion treatment ${String(node.treatmentId)}`),{code:"MISSING_FIELD"});
    const isVideo=emittedNode.isVideo===true;
    if(!isVideo&&!treatment.staticHold)add("keepsMoving",{withinSelector:selector,maxStaticSec:2});
  }
  for(const nodeId of emitted.keys())if(!activeNodes.some(node=>node.nodeId===nodeId))throw Object.assign(new TypeError(`P10 emitter produced motion content outside the chapter graph window: #${nodeId}`),{code:"MISSING_FIELD"});
  const outgoing=new Map();
  for(const edge of renderGraph.edges){
    if(!edge||typeof edge.from!=="string"||typeof edge.to!=="string")throw Object.assign(new TypeError("P10 render graph has a malformed timeline edge for motion intent"),{code:"MISSING_FIELD"});
    const next=outgoing.get(edge.from)||[];next.push(edge.to);outgoing.set(edge.from,next);
  }
  const precedes=(from,to)=>{
    const pending=[from],seen=new Set();
    while(pending.length){const current=pending.pop();if(current===to)return true;if(seen.has(current))continue;seen.add(current);pending.push(...(outgoing.get(current)||[]));}
    return false;
  };
  const byBeat=new Map();
  for(const node of activeNodes){const list=byBeat.get(node.beatId)||[];list.push(node);byBeat.set(node.beatId,list);}
  for(const nodes of byBeat.values())for(let index=1;index<nodes.length;index++){
    const previous=nodes[index-1],current=nodes[index];
    // The graph's directed timeline order declares a reveal only for same-beat nodes with distinct starts.
    if(previous.wordStartMs!==current.wordStartMs&&precedes(previous.nodeId,current.nodeId))add("before",{a:motionSelector(previous.nodeId),b:motionSelector(current.nodeId)});
  }
  return {duration:Number(duration.toFixed(4)),assertions};
}

/** Grade one bound source once per run; the derivative is transient and keyed by source and look. */
export function resolvePVisualSource({root,episode,runId,asset,node}={}){
  const source=projectFile(root,asset.path),grade=node?.treatmentParameters?.visualIntegrity?.grade;
  if(!grade?.applied)return source;
  if(asset.sourceHash!==node.sourceHash||hashFile(source)!==node.sourceHash)throw Object.assign(new Error(`visual source ${node.assetId} changed before grading`),{code:"STALE_CHECKPOINT"});
  const kind=asset.assetKind||asset.kind;if(!["image","video"].includes(kind))return source;
  const ext=kind==="video"?".mp4":".png";
  const key=renderGraphHash({sourceHash:node.sourceHash,grade,kind});
  const relative=`build/runtime/pipeline/${episode}/runs/${runId}/visual_grade/${key}${ext}`,target=projectFile(root,relative),receipt=`${target}.provenance.json`;
  if(fs.existsSync(target)&&fs.existsSync(receipt)){try{const row=JSON.parse(fs.readFileSync(receipt,"utf8"));if(row.originalSha256===node.sourceHash&&row.derivativeSha256===hashFile(target)&&row.grade?.look===grade.look)return target;}catch{}}
  fs.mkdirSync(path.dirname(target),{recursive:true});
  const outcome=applyLookGrade({inputFile:source,outputFile:target,look:grade.look,palette:grade.palette||{},mediaKind:kind,inputColorSpace:grade.inputColorSpace,outputColorSpace:kind==="video"?"bt709":"srgb",metadata:{mediaKind:kind,evidence:false},root,lutDirectory:path.dirname(target)});
  if(outcome.status!=="graded")throw Object.assign(new Error(`visual grade failed for ${node.assetId}: ${outcome.reason}`),{code:"COVERAGE_BLOCK"});
  return target;
}

export function pVisualFramingStyle(node){const framing=node?.treatmentParameters?.visualIntegrity?.framing||node?.geometry?.fit||"full-bleed";const fit=framing==="full-bleed"?"cover":"contain";return `object-fit:${fit};${framing==="inset-card"?"width:72%;height:72%;margin:14% auto;display:block;":""}`;}

/** Emit deterministic chapter HTML directly from the closed render graph and its frozen asset manifest. */
export async function emitGraphChapters({context,renderGraph,chapterInput,assetManifest}={}){
  const root=path.resolve(context?.root||""),episode=context?.episode;
  if(!root||renderGraph?.schemaVersion!=="RenderGraphV2"||chapterInput?.episodeId!==episode||chapterInput?.runId!==context?.runId||chapterInput?.graphHash!==renderGraph.graphHash||!Array.isArray(chapterInput.chapters)||!chapterInput.chapters.length)throw new TypeError("PChapterInput and closed graph identities are required");
  if(assetManifest?.episodeId!==episode||assetManifest?.runId!==context.runId||!Array.isArray(assetManifest.assets))throw new TypeError("current asset materialization manifest is required");
  const assets=new Map(assetManifest.assets.flatMap(asset=>[[asset.assetId,asset],...(asset.candidateId?[[asset.candidateId,asset]]:[])]));
  for(const ref of renderGraph.assetRefs){const asset=assets.get(ref.assetId);if(!asset||asset.sourceHash!==ref.sourceHash||asset.rightsReceiptHash!==ref.rightsReceipt)throw new TypeError(`render graph asset ${ref.assetId} is absent or stale in P08 closure`);const file=projectFile(root,asset.path);if(hashFile(file)!==asset.sourceHash)throw new TypeError(`render source bytes changed for ${ref.assetId}`);}
  const outputs=[];
  for(const chapter of chapterInput.chapters){
    if(typeof chapter.chapterId!=="string"||!/^[-a-zA-Z0-9_.]+$/.test(chapter.chapterId)||!Number.isInteger(chapter.startMs)||!Number.isInteger(chapter.endMs)||chapter.startMs<0||chapter.endMs<=chapter.startMs)throw new TypeError("chapter input has invalid locked word bounds");
    const dirRel=`videos/${episode}/chapters/${chapter.chapterId}`,dir=projectFile(root,dirRel);fs.mkdirSync(dir,{recursive:true});
    const nodes=renderGraph.nodes.filter(node=>node.wordStartMs<chapter.endMs&&node.wordEndMs>chapter.startMs);
    const css=[],clips=[];let track=10;
    for(const node of nodes){
      const asset=assets.get(node.assetId),assetFile=node.kind==="visual"?resolvePVisualSource({root,episode,runId:context.runId,asset,node}):projectFile(root,asset.path),src=path.relative(dir,assetFile).replaceAll("\\","/");
      const hold=node.kind==="visual"?chapter.presentationIntervals?.find(row=>row.beatId===node.beatId):null;
      const localStart=Math.max(hold?.startMs??node.wordStartMs,chapter.startMs),localEnd=Math.min(hold?.endMs??node.wordEndMs,chapter.endMs),startSec=(localStart-chapter.startMs)/1000,durationSec=(localEnd-localStart)/1000;
      let content="";
      if(node.kind==="visual"){
        const treatment=resolveTreatment(root,node.treatmentId,{id:node.nodeId,wordStartMs:node.wordStartMs,wordEndMs:node.wordEndMs});
        const loaded=await loadTreatmentRenderer(root,treatment);
        const fragment=renderTreatmentFragment(loaded,{beat:{id:node.nodeId},params:node.treatmentParameters,context:{node,asset,chapter,mediaTreatmentGrades:context.mediaTreatmentGrades||context.services?.mediaTreatmentGrades||{}}});
        css.push(fragment.css);
        const gradeId=node.treatmentParameters?.lookLayer?.gradeTarget==="media"&&node.treatmentParameters?.lookLayer?.gradeId&&node.treatmentParameters.lookLayer.gradeId!=="neutral-documentary"?`look:${node.treatmentParameters.lookLayer.gradeId}`:null,gradeAttr=gradeId?mediaGradeAttribute(context.mediaTreatmentGrades||context.services?.mediaTreatmentGrades,gradeId,{required:true}):"";
        content=`<img class="p-graph-asset" style="${pVisualFramingStyle(node)}" ${gradeAttr} src="${escape(src)}" alt=""/><div data-treatment="${escape(node.treatmentId)}">${fragment.html}</div>`;
      }else content=`<audio id="${escape(`${node.kind}-${node.nodeId}`)}" data-role="p-graph-audio" src="${escape(src)}"></audio>`;
      clips.push(`<div id="${escape(node.nodeId)}" class="clip" data-node-id="${escape(node.nodeId)}" data-treatment-id="${escape(node.treatmentId||node.kind)}" data-start="${startSec.toFixed(4)}" data-duration="${durationSec.toFixed(4)}" data-track-index="${track++}">${content}</div>`);
    }
    const narrationFile=projectFile(root,chapterInput.narrationPath),narrationSrc=path.relative(dir,narrationFile).replaceAll("\\","/");
    if(hashFile(narrationFile)!==chapterInput.narrationSha256)throw new TypeError("retained narration bytes changed before chapter emission");
    const narrationStart=Math.max(chapter.startMs,chapter.narrationStartMs??chapter.startMs),narrationEnd=Math.min(chapter.endMs,chapter.narrationEndMs??chapter.endMs);
    const narration=`<audio id="retained-narration-${escape(chapter.chapterId)}" class="clip" data-role="retained-narration" src="${escape(narrationSrc)}" data-start="${((narrationStart-chapter.startMs)/1000).toFixed(4)}" data-duration="${((narrationEnd-narrationStart)/1000).toFixed(4)}" data-track-index="0"></audio>`;
    const html=`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}.clip{position:absolute;inset:0}.p-graph-asset{width:100%;height:100%;object-fit:cover}</style><style>${css.join("\n")}</style></head><body>${narration}${clips.join("\n")}</body></html>\n`;assertAudioIds(html);
    const index=path.join(dir,"index.html"),temp=`${index}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,html,{flag:"wx"});renameWithRetry(temp,index,{removeSourceOnFailure:true});
    outputs.push({id:chapter.chapterId,dur:(chapter.endMs-chapter.startMs)/1000,startMs:chapter.startMs,endMs:chapter.endMs,indexPath:`${dirRel}/index.html`,indexSha256:hashFile(index),nodeIds:nodes.map(node=>node.nodeId)});
  }
  const manifest={schemaVersion:"PChapterManifestV1",episodeId:episode,runId:context.runId,stageRunId:context.stageRunId,renderGraphHash:renderGraph.graphHash,closureHash:chapterInput.closureHash,chapters:outputs};
  const target=projectFile(root,`videos/${episode}/chapters/manifest.json`),temp=`${target}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(manifest,null,2)}\n`,{flag:"wx"});renameWithRetry(temp,target,{removeSourceOnFailure:true});
  return manifest;
}

export function validateGraphChapterInput({renderGraph,chapterInput,assetClosure,narrationHash,deliveryProfileHash,children=null,context=null}={}){
  const errors=[];
  if(chapterInput?.schemaVersion==="PChapterInputIndexV1"){
    const checked=validatePChapterInputIndex(chapterInput,{children,context});errors.push(...checked.errors);
    if(chapterInput.graphHash!==renderGraph?.graphHash||chapterInput.closureHash!==assetClosure?.closureHash||chapterInput.alignmentHash!==narrationHash||chapterInput.profileHash!==deliveryProfileHash)errors.push("chapter input index bindings are stale");
    const graphCheck=validateRenderGraph(renderGraph);if(!graphCheck.ok)errors.push(...graphCheck.errors);
    return {ok:errors.length===0,errors};
  }
  if(chapterInput?.schemaVersion==="PChapterInputV1"){
    const result=validateRenderGraph(renderGraph);if(!result.ok)errors.push(...result.errors);
    if(chapterInput.graphHash!==renderGraph?.graphHash)errors.push("chapter input graph binding is stale");
    if(!chapterInput.narration||chapterInput.narration.sha256!==narrationHash)errors.push("chapter input narration binding is stale");
    return {ok:errors.length===0,errors};
  }
  if(chapterInput?.graphHash!==renderGraph?.graphHash)errors.push("chapter input graph binding is stale");
  if(chapterInput?.closureHash!==assetClosure?.closureHash||assetClosure?.graphHash!==renderGraph?.graphHash)errors.push("chapter input closure binding is stale");
  if(chapterInput?.narrationSha256!==narrationHash)errors.push("chapter input narration binding is stale");
  if(chapterInput?.deliveryProfileHash!==deliveryProfileHash)errors.push("chapter input delivery profile binding is stale");
  const graphPayload=renderGraph&&typeof renderGraph==="object"?{...renderGraph}:null;
  if(graphPayload)delete graphPayload.graphHash;
  if(!graphPayload||renderGraphHash(graphPayload)!==renderGraph?.graphHash)errors.push("chapter input graph content hash is invalid");
  return {ok:errors.length===0,errors};
}

const safeMs=(n)=>Number.isInteger(n)&&n>=0;
function validatePChapterInput(input, graph, contextHash) {
  const schema=JSON.parse(fs.readFileSync(new URL("../../schemas/PChapterInputV1.schema.json",import.meta.url),"utf8"));
  const errors=validateSchema(input,schema);
  if(input?.contextHash!==contextHash)errors.push("P00 contextHash binding is stale");
  if(input?.graphHash!==graph?.graphHash)errors.push("P10 graphHash binding is stale");
  for(const key of ["presentationStartMs","presentationEndMs","spokenStartMs","spokenEndMs"])
    if(!safeMs(input?.[key]))errors.push(`${key} must be a non-negative integer`);
  if(input?.presentationEndMs<=input?.presentationStartMs||input?.spokenEndMs<input?.spokenStartMs)errors.push("chapter timing bounds are invalid");
  if(!input?.narration||typeof input.narration.path!=="string"||! /^[a-f0-9]{64}$/.test(input.narration.sha256||"")||!safeMs(input.narration.sourceStartMs)||!safeMs(input.narration.durationMs))errors.push("retained narration trim is malformed");
  const graphCheck=validateRenderGraph(graph);if(!graphCheck.ok)errors.push(...graphCheck.errors);
  return {ok:errors.length===0,errors};
}

/** Build a deterministic, sized HyperFrames composition from a single immutable P10 chapter input. */
export async function emitPChapter({context,renderGraph,chapterInput,assetManifest,rendererRegistry={},chapterAudio=null}={}) {
  const root=path.resolve(context?.root||""),ep=context?.episode;
  const checked=validatePChapterInput(chapterInput,renderGraph,context?.contextHash);
  if(!checked.ok)throw Object.assign(new Error(checked.errors.join("; ")),{code:"STALE_CHECKPOINT"});
  if(assetManifest?.episodeId!==ep||assetManifest?.runId!==context.runId||!Array.isArray(assetManifest.assets))throw new TypeError("current canonical P10 asset manifest is required");
  const map=new Map(assetManifest.assets.map(a=>[a.assetId,a]));
  const declared=new Map((chapterInput.assets||[]).map(a=>[a.assetId,a]));
  for(const [id,row] of declared){const current=map.get(id);if(!current||current.path!==row.path||current.sourceHash!==row.sourceHash||((current.assetKind||current.kind)!==row.assetKind)||JSON.stringify(current.geometry||null)!==JSON.stringify(row.geometry||null))throw Object.assign(new Error(`PChapterInput asset ${id} differs from the current canonical asset manifest`),{code:"STALE_CHECKPOINT"});}
  const resolveAsset=(id,expectedHash)=>{const a=map.get(id);if(!a||a.sourceHash!==expectedHash)throw new TypeError(`P10 asset ${id} is absent or stale`);const file=projectFile(root,a.path);if(hashFile(file)!==expectedHash)throw new TypeError(`P10 asset bytes changed for ${id}`);return {asset:a,file};};
  const width=Number(context.deliveryProfile?.profile?.video?.width),height=Number(context.deliveryProfile?.profile?.video?.height);
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1)throw new TypeError("bound delivery profile canvas is invalid");
  const timeline=[],supportingAssets=[], styles=[], clips=[],motionNodes=[];
  if((chapterInput.assets||[]).some(row=>row.credit))styles.push(sourceCreditCss({width,height,policy:loadFairUsePolicy(root).policy}));
  if((chapterInput.assets||[]).some(row=>row.syntheticLabel))styles.push(syntheticLabelCss({width,height,policy:loadFairUsePolicy(root).policy}));
  if(!chapterAudio||!HASH.test(chapterAudio.sha256||"")||!chapterAudio.receipt||chapterAudio.receipt.outputHash!==chapterAudio.sha256)throw new TypeError("current measured chapter mix and receipt are required");
  const mixFile=projectFile(root,chapterAudio.path);if(hashFile(mixFile)!==chapterAudio.sha256)throw new TypeError("chapter mix bytes differ from its receipt");
  const narration=chapterInput.narration, narrationBound=projectFile(root,narration.path);
  if(hashFile(narrationBound)!==narration.sha256)throw Object.assign(new Error("retained narration bytes changed"),{code:"STALE_CHECKPOINT"});
  const mixRel=path.relative(path.join(root,"videos",ep,"chapters",chapterInput.chapterId),mixFile).replaceAll("\\","/");
  const mixReceiptHash=crypto.createHash("sha256").update(JSON.stringify(chapterAudio.receipt)).digest("hex"),mixId=`chapter-mix-${chapterInput.chapterId}`;
  timeline.push({id:mixId,kind:"audio",startMs:0,durationMs:chapterAudio.receipt.durationMs,sourceOffsetMs:0,gainDb:0,sourceHash:chapterAudio.sha256,receiptHash:mixReceiptHash});
  clips.push(`<audio id="${escape(mixId)}" class="clip" data-role="chapter-audio-mix" data-mix-sha256="${chapterAudio.sha256}" data-mix-receipt-sha256="${mixReceiptHash}" data-start="0" data-duration="${(chapterAudio.receipt.durationMs/1000).toFixed(3)}" data-media-start="0" data-volume="1" data-track-index="0" src="${escape(mixRel)}"></audio>`);
  const mediaTreatmentGrades=context.mediaTreatmentGrades||context.services?.mediaTreatmentGrades||{};
  const designedTimelines=[],designedFps=Number(context.deliveryProfile?.profile?.video?.fps)||30;let designedVendors=null;
  for(const node of renderGraph.nodes){
    if(["evidence-card","text-card"].includes(String(node.treatmentId||"").toLowerCase()))throw Object.assign(new Error(`P11 retired card fill ${node.treatmentId} is not renderable`),{code:"COVERAGE_BLOCK"});
    if(node.kind==="visual")motionSelector(node.nodeId);
    const declaredAsset=declared.get(node.assetId),nodeWindow=(chapterInput.overlays||[]).find(row=>row.nodeId===node.nodeId),windowBound=Number.isInteger(nodeWindow?.sourceOffsetMs);
    const start=Math.max(node.wordStartMs,chapterInput.presentationStartMs),end=Math.min(node.wordEndMs,chapterInput.presentationEndMs);if(end<=start)continue;
    const {asset,file}=resolveAsset(node.assetId,node.sourceHash),kind=asset.assetKind||asset.kind;
    const visualFile=node.kind==="visual"?resolvePVisualSource({root,episode:ep,runId:context.runId,asset,node}):file;
    const rel=path.relative(path.join(root,"videos",ep,"chapters",chapterInput.chapterId),visualFile).replaceAll("\\","/");let html="",renderKind=kind,sidecarRender=null;
    if(node.kind==="audio"||node.kind==="music"||node.kind==="sfx")continue;
    const sidecarLayer=node.treatmentParameters?.remotionSidecarLayer;
    if(sidecarLayer){
      if(kind!=="designed"||sidecarLayer.kind!=="video"||sidecarLayer.renderer!=="remotion-sidecar")throw Object.assign(new Error("P11 Remotion sidecar must replace a source-free designed visual"),{code:"COVERAGE_BLOCK"});
      const outputRel=`build/runtime/pipeline/${ep}/runs/${context.runId}/remotion_sidecars/${node.nodeId}.mp4`,chapterDir=projectFile(root,`videos/${ep}/chapters/${chapterInput.chapterId}`);
      fs.mkdirSync(chapterDir,{recursive:true});
      const {renderRemotionSidecar}=await import("./remotion_sidecar_render.mjs");
      sidecarRender=await renderRemotionSidecar({root,item:sidecarLayer.item,props:sidecarLayer.props,width,height,fps:sidecarLayer.fps,durationInFrames:sidecarLayer.durationInFrames,outputPath:outputRel});
      html=`<video class="p-asset" style="object-fit:cover" src="${escape(outputRel)}" muted playsinline></video>`;
      supportingAssets.push({path:outputRel,sha256:sidecarRender.sha256,extension:".mp4"});renderKind="video";
    }else if(kind==="designed"&&asset.recipe?.providerId===DESIGNED_PROVENANCE){
      // W626: a project-designed asset is a bound treatment with no source media; the staged treatment fragment is the whole full-frame layer.
      // Its assets (pmtiles, style, fonts), vendor bundles (maplibre, pmtiles, three) and GSAP timeline are staged into the chapter directory.
      const treatment=resolveTreatment(root,node.treatmentId,{id:node.nodeId,wordStartMs:node.wordStartMs,wordEndMs:node.wordEndMs}),loaded=await loadTreatmentRenderer(root,treatment),chapterDir=projectFile(root,`videos/${ep}/chapters/${chapterInput.chapterId}`);
      fs.mkdirSync(chapterDir,{recursive:true});
      const localStartSec=(start-chapterInput.presentationStartMs)/1000;
      let fragment=renderTreatmentFragment(loaded,{beat:{id:node.beatId,startSec:localStartSec,endSec:(end-chapterInput.presentationStartMs)/1000,durationSec:(end-start)/1000},params:node.treatmentParameters||{},media:null,look:{},canvas:{width,height,fps:designedFps},context:{node,asset,chapter:chapterInput,sourcePath:null,sourceHash:node.sourceHash,sourceGrade:asset.geometry||null,mediaTreatmentGrades}});
      fragment=stageTreatmentFragmentAssets(root,chapterDir,node.treatmentId,fragment);
      if(["maps","threeDimensional"].includes(loadTreatmentCategories(root)[node.treatmentId]?.category))designedVendors??=stageTreatmentVendors(root,chapterDir);
      designedTimelines.push(`{const t0=${localStartSec.toFixed(4)};${fragment.timeline}\n}`);
      html=`<div data-registered-treatment="${escape(node.treatmentId)}" data-designed-asset="${escape(asset.assetId)}" style="position:absolute;inset:0;overflow:hidden">${fragment.html}</div>`;if(fragment.css)styles.push(fragment.css);
      if(fragment.css)timeline.push({id:`treatment-${node.nodeId}`,kind:"treatment-css",startMs:start-chapterInput.presentationStartMs,durationMs:end-start,cssHash:crypto.createHash("sha256").update(fragment.css).digest("hex")});
    }else if(kind==="data"||kind==="designed"){
      const row=(node.rendererDependencies||[]).find(dep=>rendererRegistry[dep.rendererId]);
      if(!row)throw new TypeError(`no qualified renderer is registered for ${kind} asset ${node.assetId}`);
      const renderer=rendererRegistry[row.rendererId];
      const result=await renderer({beat:{id:node.beatId},media:asset,timing:{sourceStartMs:node.wordStartMs,timelineStartMs:start},canvas:{width,height},startMs:start,endMs:end,params:node.treatmentParameters||{},context:{...context,node}});
      if(!result||typeof result.html!=="string"||!Array.isArray(result.timeline)||!Array.isArray(result.supportingAssets))throw new TypeError("qualified renderer returned an invalid composition contract");
      html=`<div class="p-safe-zone" data-safe-zone="true">${result.html}</div>`;if(result.css)styles.push(result.css);timeline.push(...result.timeline.map(row=>({...row,nodeId:node.nodeId})));supportingAssets.push(...result.supportingAssets);
    }else if(["video","image"].includes(kind)){
      const treatment=resolveTreatment(root,node.treatmentId,{id:node.nodeId,wordStartMs:node.wordStartMs,wordEndMs:node.wordEndMs}),loaded=await loadTreatmentRenderer(root,treatment);
      const fragment=renderTreatmentFragment(loaded,{beat:{id:node.beatId},params:node.treatmentParameters||{},context:{node,asset,chapter:chapterInput,sourcePath:rel,sourceHash:node.sourceHash,sourceGrade:asset.sourceGrade||asset.geometry||null,mediaTreatmentGrades}});
      const windowRow=nodeWindow,hasWindow=kind==="video"&&Number.isInteger(windowRow?.sourceOffsetMs);
      const nodeStart=Math.max(node.wordStartMs,chapterInput.presentationStartMs),nodeEnd=Math.min(node.wordEndMs,chapterInput.presentationEndMs),mediaStartMs=hasWindow?windowRow.sourceOffsetMs+(nodeStart-node.wordStartMs):Number(declaredAsset?.sourceOffsetMs??asset.sourceOffsetMs??0);
      const gradeId=node.treatmentParameters?.lookLayer?.gradeTarget==="media"&&node.treatmentParameters?.lookLayer?.gradeId&&node.treatmentParameters.lookLayer.gradeId!=="neutral-documentary"?`look:${node.treatmentParameters.lookLayer.gradeId}`:null,gradeAttr=gradeId?mediaGradeAttribute(mediaTreatmentGrades,gradeId,{required:true}):"",framingStyle=pVisualFramingStyle(node),gradePrefix=gradeAttr?` ${gradeAttr}`:"";
      const source=kind==="video"?(hasWindow?`<video class="p-asset" style="${framingStyle}"${gradePrefix} src="${escape(rel)}" data-source-offset-ms="${mediaStartMs}" data-start="${((nodeStart-chapterInput.presentationStartMs)/1000).toFixed(3)}" data-duration="${((nodeEnd-nodeStart)/1000).toFixed(3)}" data-media-start="${(mediaStartMs/1000).toFixed(3)}" muted playsinline></video>`:`<video class="p-asset" style="${framingStyle}"${gradePrefix} src="${escape(rel)}" data-source-offset-ms="${Number(declaredAsset?.sourceOffsetMs??asset.sourceOffsetMs??0)}" muted playsinline></video>`):`<img class="p-asset" style="${framingStyle}"${gradePrefix} src="${escape(rel)}" alt=""/>`;
       const credit=["video","image"].includes(kind)&&declaredAsset?.credit?labelWithMotionId(sourceCreditHtml({assetId:node.assetId,text:declaredAsset.credit.text,rightsBasis:declaredAsset.credit.rightsBasis}),`source-credit-${node.nodeId}`):"";
       const syntheticLabel=["video","image"].includes(kind)&&declaredAsset?.syntheticLabel?labelWithMotionId(syntheticLabelHtml({assetId:node.assetId,text:declaredAsset.syntheticLabel.text}),`synthetic-label-${node.nodeId}`):"";
       html=`<div data-registered-treatment="${escape(node.treatmentId)}">${source}<div class="p-treatment p-safe-zone" data-safe-zone="true">${fragment.html}</div>${credit ? `<div class="p-safe-zone p-safe-credit" data-safe-zone="true">${credit}</div>` : ""}${syntheticLabel ? `<div class="p-safe-zone p-safe-label" data-safe-zone="true">${syntheticLabel}</div>` : ""}</div>`;if(fragment.css)styles.push(fragment.css);supportingAssets.push(...(fragment.supportingAssets||[]));
      if(fragment.css)timeline.push({id:`treatment-${node.nodeId}`,kind:"treatment-css",startMs:start-chapterInput.presentationStartMs,durationMs:end-start,cssHash:crypto.createHash("sha256").update(fragment.css).digest("hex")});
    }else throw new TypeError(`unknown materialized assetKind: ${kind}`);
    const overlayInput=(chapterInput.overlays||[]).find(row=>row.nodeId===node.nodeId);
    timeline.push({id:node.nodeId,kind:renderKind,startMs:start-chapterInput.presentationStartMs,durationMs:end-start,sourceOffsetMs:sidecarRender?0:kind==="video"&&Number.isInteger(overlayInput?.sourceOffsetMs)?overlayInput.sourceOffsetMs+(start-node.wordStartMs):Number(asset.sourceOffsetMs||0),...(sidecarRender?{sourceHash:sidecarRender.sha256,provenance:sidecarLayer.provenance,propsHash:sidecarLayer.propsHash}: {})});
    const creditSelector=/data-source-credit="true"/.test(html)?`source-credit-${node.nodeId}`:null,syntheticSelector=/data-synthetic-label="true"/.test(html)?`synthetic-label-${node.nodeId}`:null;
    motionNodes.push({nodeId:node.nodeId,html,isVideo:/<video\b/i.test(html),creditSelector,syntheticSelector});
    clips.push(`<div id="${escape(node.nodeId)}" class="clip" data-node-id="${escape(node.nodeId)}" data-start="${((start-chapterInput.presentationStartMs)/1000).toFixed(3)}" data-duration="${((end-start)/1000).toFixed(3)}" data-track-index="${timeline.length}">${html}</div>`);
  }
  const dirRel=`videos/${ep}/chapters/${chapterInput.chapterId}`,dir=projectFile(root,dirRel);fs.mkdirSync(dir,{recursive:true});
  const support=[],rewrite=[];for(const item of supportingAssets){if(!item||typeof item.path!=="string"||! /^[a-f0-9]{64}$/.test(item.sha256||""))throw new TypeError("support asset must include path and sha256");const source=projectFile(root,item.path);if(hashFile(source)!==item.sha256)throw new TypeError("renderer support asset hash mismatch");const extension=item.extension===".mp4"?".mp4":"",name=`support-${item.sha256}${extension}`;const target=path.join(dir,name);fs.copyFileSync(source,target);const local=path.relative(dir,target).replaceAll("\\","/");rewrite.push([item.path,local]);support.push({path:`${dirRel}/${name}`,sha256:item.sha256});}
  const compositionId=`p11-${ep}-${chapterInput.chapterId}`;
  const motionIntent=buildPChapterMotionIntent({root,renderGraph,chapterInput,renderedNodes:motionNodes}),motionPath=path.join(dir,"index.motion.json"),motionBytes=`${JSON.stringify(motionIntent,null,2)}\n`;
  fs.writeFileSync(motionPath,motionBytes);const motionSha256=hashFile(motionPath);
  let html=`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=${width},height=${height}"><link rel="alternate" type="application/json" href="./index.motion.json" title="HyperFrames motion intent"><style>html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden}.clip{position:absolute;inset:0}.p-asset{width:100%;height:100%;object-fit:cover}${pTitleSafeZoneCss(width,height)}</style><style>${styles.join("\n")}</style></head><body><main data-composition-id="${escape(compositionId)}" data-no-timeline data-duration="${((chapterInput.presentationEndMs-chapterInput.presentationStartMs)/1000).toFixed(3)}" data-width="${width}" data-height="${height}">${clips.join("\n")}</main></body></html>\n`;
  if(designedTimelines.length){
    // W626: a chapter with designed layers carries the staged vendor head, a local GSAP and one paused master timeline (the fixture-render contract).
    const gsapSource=fs.readFileSync(projectFile(root,"assets/vendor/gsap.min.js"),"utf8"),strictSafeGsap=gsapSource.replace("e((t=t||self).window=t.window||{})","e((t=t||self).window||{})");
    if(strictSafeGsap===gsapSource)throw new TypeError("designed chapter GSAP compatibility wrapper was not found");
    const gsapTarget=path.join(dir,"assets","vendor","gsap.min.js");fs.mkdirSync(path.dirname(gsapTarget),{recursive:true});fs.writeFileSync(gsapTarget,strictSafeGsap);
    const totalSec=((chapterInput.presentationEndMs-chapterInput.presentationStartMs)/1000).toFixed(4),vendorHead=designedVendors?treatmentVendorHead(designedVendors):"";
    html=html.replace(/<meta name="viewport"[^>]*>/,match=>match+vendorHead)
      .replace(" data-no-timeline",()=>` data-start="0" data-fps="${designedFps}"`)
      .replace("</main>",()=>`<script src="./assets/vendor/gsap.min.js"></script><script>(function(){var tl=window.gsap.timeline({paused:true});${designedTimelines.join("\n")}tl.set({},{},${totalSec});window.__timelines=window.__timelines||{};window.__timelines[${JSON.stringify(compositionId)}]=tl;if(window.__HF_RENDER_CAPTURE_MODE){const timer=window.__HF_VIRTUAL_TIME__?.originalSetTimeout||window.setTimeout.bind(window);Promise.all(Object.values(window.__hf?.buildReady||{})).then(()=>timer(()=>{tl.duration();window.dispatchEvent(new CustomEvent("hf-timelines-built"));window.__renderReady=true;},0));}})();</script></main>`);
    if(html.includes(" data-no-timeline"))throw new TypeError("designed chapter root still declares no timeline");
  }
  for(const [oldPath,newPath] of rewrite)html=html.replaceAll(escape(oldPath),escape(newPath));
  assertAudioIds(html);const index=path.join(dir,"index.html"),tmp=`${index}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(tmp,html,{flag:"wx"});renameWithRetry(tmp,index,{removeSourceOnFailure:true});
  const timelineDoc={schemaVersion:"PChapterTimelineV1",compositionId,canvas:{width,height},durationMs:chapterInput.presentationEndMs-chapterInput.presentationStartMs,items:timeline};
  const timelinePath=path.join(dir,"timeline.json"),timelineBytes=JSON.stringify(timelineDoc,null,2)+"\n";fs.writeFileSync(timelinePath,timelineBytes);
  // The validated P10 child carries transient run paths. Preserve its render-relevant
  // configuration with paths replaced by the content hashes already checked above.
  const {runId,contextHash,graphHash,closureHash,alignmentHash,assetManifestHash,...renderInput}=chapterInput;
  const portableInput={...renderInput,narration:{...renderInput.narration,path:`sha256:${renderInput.narration.sha256}`},assets:renderInput.assets.map(asset=>({...asset,path:`sha256:${asset.sourceHash}`})),audioMixSha256:chapterAudio.sha256};
  fs.writeFileSync(path.join(dir,"render-inputs.json"),`${JSON.stringify({...portableInput,motionIntentSha256:motionSha256})}\n`);
  const manifest={schemaVersion:"PChapterManifestV1",episodeId:ep,runId:context.runId,stageRunId:context.stageRunId,chapterId:chapterInput.chapterId,graphHash:renderGraph.graphHash,contextHash:context.contextHash,inputHash:crypto.createHash("sha256").update(`${JSON.stringify(chapterInput,null,2)}\n`).digest("hex"),audioMixHash:chapterAudio.sha256,audioReceipt:chapterAudio.receipt,html:{path:`${dirRel}/index.html`,sha256:hashFile(index)},motion:{path:`${dirRel}/index.motion.json`,sha256:motionSha256},timeline:{path:`${dirRel}/timeline.json`,sha256:hashFile(timelinePath)},supportingAssets:support,renderInputs:[{path:chapterAudio.path,sha256:chapterAudio.sha256}]};
  const fingerprintMarker=path.join(dir,"p");fs.writeFileSync(fingerprintMarker,`${JSON.stringify({inputHash:manifest.inputHash,audioMixHash:chapterAudio.sha256,graphHash:renderGraph.graphHash})}\n`);
  const target=projectFile(root,`videos/${ep}/chapters/${chapterInput.chapterId}/manifest.json`);fs.writeFileSync(target,JSON.stringify(manifest,null,2)+"\n");return manifest;
}

export function adaptS22RenderGraphInputs({context,allocation,overlays,audio,assets,census,capabilitySnapshot}={}){
  if(!Array.isArray(assets?.assets)||!Array.isArray(census?.allocations))throw Object.assign(new Error("P10 requires selected visual/audio asset and census manifests"),{code:"MISSING_FIELD"});
  const assetById=new Map(assets.assets.map(row=>[row.candidateId,row]));
  const cueAssets=[...(audio?.music?.cues||[]),...(audio?.sfx?.cues||[])].filter(row=>row.candidateId!==null);
  for(const cue of cueAssets)if(!assetById.has(cue.candidateId))throw Object.assign(new Error(`P10 non-silent audio asset ${cue.candidateId} is absent from current selected materializations`),{code:"COVERAGE_BLOCK"});
  const rows=[...census.allocations];for(const asset of assets.assets){if(!rows.some(row=>row.candidateId===asset.candidateId)){if(asset.kind!=="audio"&&(!asset.geometry||!Number.isInteger(asset.geometry.width)||!Number.isInteger(asset.geometry.height)))throw Object.assign(new Error(`P10 visual asset ${asset.candidateId} lacks measured geometry`),{code:"COVERAGE_BLOCK"});rows.push({allocationId:asset.assetId,candidateId:asset.candidateId,beatId:(allocation.beats.find(beat=>beat.candidateId===asset.candidateId)||allocation.beats[0])?.beatId,status:"ready",selectedFileSha256:asset.sourceHash,rightsReceipt:asset.rightsReceiptHash,geometry:asset.geometry||null});}}
  const readyCensus={...census,allocations:rows};delete readyCensus.censusHash;const hashPayload={...readyCensus};delete hashPayload.generatedAt;readyCensus.censusHash=crypto.createHash("sha256").update(JSON.stringify(hashPayload)).digest("hex");
  return readyCensus;
}

export async function adaptS23ChapterComposition({context,renderGraph,chapterInput,assetManifest}={}){
  return emitGraphChapters({context,renderGraph,chapterInput,assetManifest});
}
export function adaptS24ChapterAudit({context,renderGraph,chapterInput}){
  const chapters=[];for(const chapter of chapterInput.chapters){const file=projectFile(context.root,`videos/${context.episode}/chapters/${chapter.chapterId}/index.html`),html=fs.readFileSync(file,"utf8"),expected=renderGraph.nodes.filter(node=>node.wordStartMs<chapter.endMs&&node.wordEndMs>chapter.startMs).map(node=>node.nodeId),missing=expected.filter(id=>!html.includes(`id="${id}"`)),findings=missing.map(id=>`missing locked graph node ${id}`);if(!html.includes("retained-narration-")||!/data-duration="[1-9][0-9]*(?:\.[0-9]+)?"/.test(html))findings.push("retained narration or positive-duration clips are missing");chapters.push({chapterId:chapter.chapterId,indexSha256:hashFile(file),status:findings.length?"FAIL":"PASS",findings});}
  return {schemaVersion:"PChapterAuditV1",episodeId:context.episode,runId:context.runId,graphHash:renderGraph.graphHash,chapters,status:chapters.every(row=>row.status==="PASS")?"PASS":"FAIL"};
}
export async function adaptS25GuardedChapterRender({context,renderGraph,renderAdapter,renderChild,issueGrant}={}){
  if(typeof renderAdapter!=="function")throw new TypeError("P11 guarded render adapter is required");
  return renderAdapter({renderGraph,root:context.root,episode:context.episode,runId:context.runId,stageRunId:context.stageRunId,...(renderChild?{renderChild}:{}),...(issueGrant?{issueGrant}:{})});
}
