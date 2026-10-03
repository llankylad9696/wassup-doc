import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {loadTreatmentRenderer,renderTreatmentFragment,resolveTreatment} from "./treatment_registry.mjs";
import {renameWithRetry} from "./files.mjs";
import {renderGraphHash} from "./render_graph.mjs";

const hashFile=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
function projectFile(root,relative){if(typeof relative!=="string"||path.isAbsolute(relative)||path.win32.isAbsolute(relative)||relative.replaceAll("\\","/").split("/").some(part=>!part||part==="."||part===".."))throw new TypeError("unsafe P render asset path");const base=path.resolve(root),file=path.resolve(base,relative);if(!file.startsWith(`${base}${path.sep}`))throw new TypeError("P render asset escapes project root");return file;}
const escape=value=>String(value).replaceAll("&","&amp;").replaceAll('"',"&quot;").replaceAll("<","&lt;").replaceAll(">","&gt;");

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
      const asset=assets.get(node.assetId),assetFile=projectFile(root,asset.path),src=path.relative(dir,assetFile).replaceAll("\\","/");
      const hold=node.kind==="visual"?chapter.presentationIntervals?.find(row=>row.beatId===node.beatId):null;
      const localStart=Math.max(hold?.startMs??node.wordStartMs,chapter.startMs),localEnd=Math.min(hold?.endMs??node.wordEndMs,chapter.endMs),startSec=(localStart-chapter.startMs)/1000,durationSec=(localEnd-localStart)/1000;
      let content="";
      if(node.kind==="visual"){
        const treatment=resolveTreatment(root,node.treatmentId,{id:node.nodeId,wordStartMs:node.wordStartMs,wordEndMs:node.wordEndMs});
        const loaded=await loadTreatmentRenderer(root,treatment);
        const fragment=renderTreatmentFragment(loaded,{beat:{id:node.nodeId},params:node.treatmentParameters,context:{node,asset,chapter}});
        css.push(fragment.css);
        content=`<img class="p-graph-asset" src="${escape(src)}" alt=""/><div data-treatment="${escape(node.treatmentId)}">${fragment.html}</div>`;
      }else content=`<audio data-role="p-graph-audio" src="${escape(src)}"></audio>`;
      clips.push(`<div id="${escape(node.nodeId)}" class="clip" data-node-id="${escape(node.nodeId)}" data-treatment-id="${escape(node.treatmentId||node.kind)}" data-start="${startSec.toFixed(4)}" data-duration="${durationSec.toFixed(4)}" data-track-index="${track++}">${content}</div>`);
    }
    const narrationFile=projectFile(root,chapterInput.narrationPath),narrationSrc=path.relative(dir,narrationFile).replaceAll("\\","/");
    if(hashFile(narrationFile)!==chapterInput.narrationSha256)throw new TypeError("retained narration bytes changed before chapter emission");
    const narrationStart=Math.max(chapter.startMs,chapter.narrationStartMs??chapter.startMs),narrationEnd=Math.min(chapter.endMs,chapter.narrationEndMs??chapter.endMs);
    const narration=`<audio id="retained-narration-${escape(chapter.chapterId)}" class="clip" data-role="retained-narration" src="${escape(narrationSrc)}" data-start="${((narrationStart-chapter.startMs)/1000).toFixed(4)}" data-duration="${((narrationEnd-narrationStart)/1000).toFixed(4)}" data-track-index="0"></audio>`;
    const html=`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}.clip{position:absolute;inset:0}.p-graph-asset{width:100%;height:100%;object-fit:cover}</style><style>${css.join("\n")}</style></head><body>${narration}${clips.join("\n")}</body></html>\n`;
    const index=path.join(dir,"index.html"),temp=`${index}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,html,{flag:"wx"});renameWithRetry(temp,index,{removeSourceOnFailure:true});
    outputs.push({id:chapter.chapterId,dur:(chapter.endMs-chapter.startMs)/1000,startMs:chapter.startMs,endMs:chapter.endMs,indexPath:`${dirRel}/index.html`,indexSha256:hashFile(index),nodeIds:nodes.map(node=>node.nodeId)});
  }
  const manifest={schemaVersion:"PChapterManifestV1",episodeId:episode,runId:context.runId,stageRunId:context.stageRunId,renderGraphHash:renderGraph.graphHash,closureHash:chapterInput.closureHash,chapters:outputs};
  const target=projectFile(root,`videos/${episode}/chapters/manifest.json`),temp=`${target}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(manifest,null,2)}\n`,{flag:"wx"});renameWithRetry(temp,target,{removeSourceOnFailure:true});
  return manifest;
}

export function validateGraphChapterInput({renderGraph,chapterInput,assetClosure,narrationHash,deliveryProfileHash}={}){
  const errors=[];
  if(chapterInput?.graphHash!==renderGraph?.graphHash)errors.push("chapter input graph binding is stale");
  if(chapterInput?.closureHash!==assetClosure?.closureHash||assetClosure?.graphHash!==renderGraph?.graphHash)errors.push("chapter input closure binding is stale");
  if(chapterInput?.narrationSha256!==narrationHash)errors.push("chapter input narration binding is stale");
  if(chapterInput?.deliveryProfileHash!==deliveryProfileHash)errors.push("chapter input delivery profile binding is stale");
  if(renderGraphHash(renderGraph)!==renderGraph?.graphHash)errors.push("chapter input graph content hash is invalid");
  return {ok:errors.length===0,errors};
}

export function adaptS22RenderGraphInputs({context,allocation,overlays,audio,assets,census,capabilitySnapshot}={}){
  if(!Array.isArray(assets?.assets)||!Array.isArray(census?.allocations))throw Object.assign(new Error("P10 requires selected visual/audio asset and census manifests"),{code:"MISSING_FIELD"});
  const assetById=new Map(assets.assets.map(row=>[row.candidateId,row]));
  const cueAssets=[...(audio?.music?.cues||[]),...(audio?.sfx?.cues||[])].filter(row=>row.candidateId!==null);
  for(const cue of cueAssets)if(!assetById.has(cue.candidateId))throw Object.assign(new Error(`P10 non-silent audio asset ${cue.candidateId} is absent from current selected materializations`),{code:"COVERAGE_BLOCK"});
  const rows=[...census.allocations];for(const asset of assets.assets){if(!rows.some(row=>row.candidateId===asset.candidateId)){if(asset.kind!=="audio"&&(!asset.geometry||!Number.isInteger(asset.geometry.width)||!Number.isInteger(asset.geometry.height)))throw Object.assign(new Error(`P10 visual asset ${asset.candidateId} lacks measured geometry`),{code:"COVERAGE_BLOCK"});rows.push({allocationId:asset.assetId,candidateId:asset.candidateId,beatId:allocation.beats[0]?.beatId,status:"ready",selectedFileSha256:asset.sourceHash,rightsReceipt:asset.rightsReceiptHash,geometry:asset.geometry||null});}}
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
