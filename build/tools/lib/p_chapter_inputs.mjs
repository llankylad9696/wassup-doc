import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {validate as validateSchema} from "./schema_check.mjs";
import {sha256File} from "./render_fingerprint.mjs";
import {reuseValueHash} from "./reuse_identity.mjs";
import {loadFramingPolicy,resolveFraming} from "./media_geometry.mjs";

/** Render dependencies, after the complete P10 child/index binding has been validated.
 * Global audit hashes remain in the child; they are not rendering inputs. */
export function chapterRenderDependencyHash(child) {
  const errors=validateSchema(child,schema());
  if(errors.length)throw new TypeError(`chapter render projection rejected: ${errors.join("; ")}`);
  const {runId,contextHash,graphHash,closureHash,alignmentHash,assetManifestHash,...inputs}=child;
  return reuseValueHash({contract:"p-chapter-render-v1",inputs});
}

const HASH=/^[a-f0-9]{64}$/i;
const sha=value=>crypto.createHash("sha256").update(`${JSON.stringify(value,null,2)}\n`).digest("hex");
const schemaDir=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../../schemas");
const schemaPath=path.join(schemaDir,"PChapterInputV1.schema.json");
const indexSchemaPath=path.join(schemaDir,"PChapterInputIndexV1.schema.json");
const schema=()=>JSON.parse(fs.readFileSync(schemaPath,"utf8"));
const indexSchema=()=>JSON.parse(fs.readFileSync(indexSchemaPath,"utf8"));
const safePath=value=>typeof value==="string"&&!path.isAbsolute(value)&&!path.win32.isAbsolute(value)&&!value.split(/[\\/]/).includes("..");

function actualDurationMs(alignment,binding){
  const n=Number(binding?.audioInput?.durationMs??binding?.audioInput?.audioDurationMs??alignment?.audio?.durationMs??alignment?.audio?.durationSeconds*1000);
  if(!Number.isFinite(n)||n<=0)throw new TypeError("retained audio envelope must carry its measured duration");
  return Math.round(n);
}
function hashReference(ref,label){const value=String(ref||"").replace(/^sha256:/,"");if(!HASH.test(value))throw new TypeError(`${label} must be a SHA-256 hash`);return value.toLowerCase();}

/** Build one strict child input for every retained chapter span and its index. */
export function buildPChapterInputIndex({context,renderGraph,assetClosure,alignment,alignmentBinding,deliveryProfile,assetManifest,allocation,overlays,audio,excerptCredits=new Map(),syntheticLabels=new Map(),excerptWindows=new Map(),chapterDir=null}={}){
  if(!context||!renderGraph||!assetClosure||!alignment||!alignmentBinding||!deliveryProfile||!Array.isArray(assetManifest?.assets))throw new TypeError("P10 chapter inputs require bound graph, retained alignment, profile, and canonical assets");
  const spans=alignmentBinding.chapterWordSpans;
  if(!Array.isArray(spans)||!spans.length)throw new TypeError("retained alignment must declare ordered chapter spans");
  const durationMs=actualDurationMs(alignment,alignmentBinding), sourceStart=Number(alignmentBinding.audioInput.sourceStartMs??0);
  if(!Number.isInteger(sourceStart)||sourceStart<0)throw new TypeError("retained audio source offset is invalid");
  const profileHash=hashReference(deliveryProfile.sha256,"delivery profile hash");
  const alignmentHash=hashReference(alignment.provenance?.inputFingerprint,"alignment hash");
  const manifestHash=sha(assetManifest.assets);
  const assetById=new Map();for(const asset of assetManifest.assets){if(!asset?.assetId||assetById.has(asset.assetId))throw new TypeError("canonical asset manifest has missing or duplicate asset IDs");assetById.set(asset.assetId,asset);}
  const ordered=[...spans].map((span,index)=>({span,index})).sort((a,b)=>Number(a.span.startMs)-Number(b.span.startMs)||a.index-b.index);
  const ids=new Set();let priorSpokenEnd=0;
  for(const {span} of ordered){if(!span?.chapterId||ids.has(span.chapterId)||!Number.isInteger(span.startMs)||!Number.isInteger(span.endMs)||span.startMs<priorSpokenEnd||span.endMs<=span.startMs||span.endMs>durationMs)throw new TypeError("retained chapter spans are missing, duplicated, overlapping, or outside audio duration");ids.add(span.chapterId);priorSpokenEnd=span.endMs;}
  const chapters=[];
  for(let i=0;i<ordered.length;i++){
    const {span}=ordered[i],presentationStartMs=i===0?0:Number(span.startMs),presentationEndMs=i===ordered.length-1?durationMs:Number(ordered[i+1].span.startMs);
    if(presentationEndMs<=presentationStartMs)throw new TypeError(`chapter ${span.chapterId} has an empty presentation partition`);
    const nodes=renderGraph.nodes.filter(node=>node.wordStartMs<presentationEndMs&&node.wordEndMs>presentationStartMs);
    const assets=[];
    for(const node of nodes){const asset=assetById.get(node.assetId);if(!asset||asset.sourceHash!==node.sourceHash||asset.rightsReceiptHash!==node.rightsReceipt)throw new TypeError(`graph asset ${node.assetId} is not backed by the canonical materialization`);if(node.kind==="visual"&&node.treatmentParameters?.visualIntegrity){const mediaKind=node.treatmentParameters.visualIntegrity.framingKind;const framing=resolveFraming({width:asset.geometry?.width,height:asset.geometry?.height,mediaKind,textBearing:node.treatmentParameters.visualIntegrity.textBearing,hasRegion:Boolean(node.treatmentParameters?.region),policy:loadFramingPolicy(context.root)});if(!framing.framing||framing.framing!==node.geometry?.fit||framing.framing!==node.treatmentParameters.visualIntegrity.framing)throw new TypeError(`chapter ${span.chapterId} framing differs from measured source ${node.assetId}`);}if(!assets.some(row=>row.assetId===asset.assetId)){const assetRow={assetId:asset.assetId,path:asset.path,sourceHash:asset.sourceHash,assetKind:asset.assetKind||asset.kind,geometry:asset.geometry||null,sourceOffsetMs:Number(asset.sourceOffsetMs||0),timelineStartMs:node.wordStartMs,timelineEndMs:node.wordEndMs};if(excerptCredits.has(asset.assetId))assetRow.credit=excerptCredits.get(asset.assetId);if(syntheticLabels.has(asset.assetId))assetRow.syntheticLabel=syntheticLabels.get(asset.assetId);assets.push(assetRow);}}
    const audioCues=[];
    for(const node of nodes.filter(row=>["music","sfx"].includes(row.kind))){const asset=assetById.get(node.assetId);audioCues.push({cueId:node.nodeId,kind:node.kind,assetId:asset.assetId,sourceHash:asset.sourceHash,timelineStartMs:Math.max(0,node.wordStartMs-presentationStartMs),timelineEndMs:Math.min(presentationEndMs,node.wordEndMs)-presentationStartMs,sourceOffsetMs:Number(asset.sourceOffsetMs||0),gainDb:Number(node.treatmentParameters?.levelDb??0),fadeInMs:Number(node.treatmentParameters?.fadeInMs||0),fadeOutMs:Number(node.treatmentParameters?.fadeOutMs||0),automation:[]});}
    const child={schemaVersion:"PChapterInputV1",episodeId:context.episode,runId:context.runId,contextHash:context.contextHash,chapterId:span.chapterId,presentationStartMs,presentationEndMs,spokenStartMs:span.startMs,spokenEndMs:span.endMs,narration:{path:alignmentBinding.audioInput.audioPath,sha256:hashReference(alignmentBinding.audioInput.audioSha256,"retained audio hash"),sourceStartMs:sourceStart+presentationStartMs,durationMs:presentationEndMs-presentationStartMs},assets:assets.filter(row=>!['audio'].includes(row.assetKind)),overlays:nodes.filter(row=>row.kind==="visual").map(row=>({nodeId:row.nodeId,beatId:row.beatId,assetId:row.assetId,sourceHash:row.sourceHash,rightsReceipt:row.rightsReceipt,treatmentId:row.treatmentId,treatmentParameters:row.treatmentParameters,rendererDependencies:row.rendererDependencies||[],wordStartMs:row.wordStartMs,wordEndMs:row.wordEndMs,...(excerptWindows.has(row.nodeId)?{sourceOffsetMs:excerptWindows.get(row.nodeId).sourceOffsetMs}:{})})),audioCues,graphHash:renderGraph.graphHash,closureHash:assetClosure.closureHash,alignmentHash,profileHash,assetManifestHash:manifestHash};
    const errors=validateSchema(child,schema());if(errors.length)throw new TypeError(`chapter ${span.chapterId} input rejected: ${errors.join("; ")}`);
    const relativePath=`${chapterDir||`build/runtime/pipeline/${context.episode}/runs/${context.runId}/compile/chapters`}/${span.chapterId}.json`;
    chapters.push({chapterId:span.chapterId,presentationStartMs,presentationEndMs,path:relativePath,sha256:sha(child),input:child});
  }
  if(chapters[0].presentationStartMs!==0||chapters.at(-1).presentationEndMs!==durationMs||chapters.some((row,i)=>i&&chapters[i-1].presentationEndMs!==row.presentationStartMs))throw new TypeError("chapter presentation intervals must partition retained audio exactly, including pauses");
  const index={schemaVersion:"PChapterInputIndexV1",episodeId:context.episode,runId:context.runId,contextHash:context.contextHash,graphHash:renderGraph.graphHash,closureHash:assetClosure.closureHash,alignmentHash,profileHash,assetManifestHash:manifestHash,retainedAudio:{path:alignmentBinding.audioInput.audioPath,sha256:hashReference(alignmentBinding.audioInput.audioSha256,"retained audio hash"),sourceStartMs:sourceStart,durationMs,sampleRateHz:Number(alignmentBinding.audioInput.sampleRateHz||alignment.audio.sampleRateHz||0),channels:Number(alignmentBinding.audioInput.channels||alignment.audio.channels||0)},chapters:chapters.map(({input,...row})=>row)};
  const checked=validatePChapterInputIndex({index,children:chapters.map(row=>({path:row.path,payload:row.input})),alignmentBinding});if(!checked.ok)throw new TypeError(`PChapterInputIndexV1 rejected: ${checked.errors.join("; ")}`);
  return {index,children:chapters.map(row=>({path:row.path,payload:row.input,schema:"PChapterInputV1"}))};
}

export function validatePChapterInputIndex(input,{children=null,context=null,alignmentBinding=null}={}){
  const wrapped=input&&Object.hasOwn(input,"index")?input:null;
  if(wrapped){children=wrapped.children??children;context=wrapped.context??context;alignmentBinding=wrapped.alignmentBinding??alignmentBinding;}
  const value=wrapped?wrapped.index:input;
  const errors=validateSchema(value,indexSchema());
  if(!safePath(value?.retainedAudio?.path))errors.push("retained audio path is unsafe");
  if(!Array.isArray(value?.chapters)||!value.chapters.length)return {ok:false,errors:[...errors,"chapter index must contain ordered children"]};
  const duration=value.retainedAudio?.durationMs,ids=new Set();let cursor=0;
  if(Array.isArray(children)&&children.length!==value.chapters.length)errors.push("chapter child census contains missing or extra children");
  const seenPaths=new Set();
  for(let i=0;i<value.chapters.length;i++){const row=value.chapters[i];if(ids.has(row.chapterId))errors.push(`duplicate chapter ${row.chapterId}`);ids.add(row.chapterId);if(row.presentationStartMs!==cursor||row.presentationEndMs<=row.presentationStartMs)errors.push(`chapter ${row.chapterId} does not continue the presentation partition`);cursor=row.presentationEndMs;if(!safePath(row.path))errors.push(`chapter ${row.chapterId} has an unsafe path`);if(seenPaths.has(row.path))errors.push(`duplicate chapter child path ${row.path}`);seenPaths.add(row.path);if(Array.isArray(children)){const entry=children[i],child=entry?.payload||entry;if(!child)errors.push(`chapter ${row.chapterId} child is missing`);else{if(entry?.path&&entry.path!==row.path)errors.push(`chapter ${row.chapterId} child path differs from index`);errors.push(...validateSchema(child,schema()).map(e=>`${row.chapterId}: ${e}`));if(!safePath(child.narration?.path)||(child.assets||[]).some(asset=>!safePath(asset.path)))errors.push(`chapter ${row.chapterId} contains an unsafe asset path`);if(child.chapterId!==row.chapterId||child.graphHash!==value.graphHash||child.contextHash!==value.contextHash||child.runId!==value.runId||child.presentationStartMs!==row.presentationStartMs||child.presentationEndMs!==row.presentationEndMs)errors.push(`chapter ${row.chapterId} child bindings differ from index`);if(sha(child)!==row.sha256)errors.push(`chapter ${row.chapterId} child hash differs from index`);}}}
  if(alignmentBinding){const audio=alignmentBinding.audioInput;if(value.retainedAudio?.path!==audio?.audioPath||value.retainedAudio?.sha256!==String(audio?.audioSha256||"").replace(/^sha256:/,""))errors.push("chapter index retained audio differs from P02 binding");}
  if(cursor!==duration)errors.push("chapter presentation does not end at measured retained audio duration");
  if(context&&(value.episodeId!==context.episode||value.runId!==context.runId||value.contextHash!==context.contextHash))errors.push("chapter index context identity is stale");
  return {ok:errors.length===0,errors};
}

export function readPChapterInputs({root,episode,index,context}={}){
  const base=path.resolve(root||process.cwd()),indexValue=typeof index==="string"?JSON.parse(fs.readFileSync(path.resolve(base,index),"utf8")):index;
  const children=[];
  for(const row of indexValue?.chapters||[]){if(!safePath(row.path))throw new TypeError("chapter input path escapes project root");const file=path.resolve(base,row.path);if(!file.startsWith(`${base}${path.sep}`))throw new TypeError("chapter input path escapes project root");const child=JSON.parse(fs.readFileSync(file,"utf8"));if(sha256File(file)!==row.sha256)throw Object.assign(new Error(`chapter input bytes are stale for ${row.chapterId}`),{code:"STALE_CHECKPOINT"});children.push(child);}
  const entries=(indexValue?.chapters||[]).map((row,i)=>({path:row.path,payload:children[i]}));
  const checked=validatePChapterInputIndex({index:indexValue,children:entries,context});if(!checked.ok)throw Object.assign(new Error(checked.errors.join("; ")),{code:"STALE_CHECKPOINT"});
  if(episode&&indexValue.episodeId!==episode)throw Object.assign(new Error("chapter index episode is stale"),{code:"STALE_CHECKPOINT"});
  return children;
}
