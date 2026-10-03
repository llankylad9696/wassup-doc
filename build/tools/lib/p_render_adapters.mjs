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
  const assets=new Map(assetManifest.assets.map(asset=>[asset.assetId,asset]));
  for(const ref of renderGraph.assetRefs){const asset=assets.get(ref.assetId);if(!asset||asset.sourceHash!==ref.sourceHash||asset.rightsReceiptHash!==ref.rightsReceipt)throw new TypeError(`render graph asset ${ref.assetId} is absent or stale in P08 closure`);const file=projectFile(root,asset.path);if(hashFile(file)!==asset.sourceHash)throw new TypeError(`render source bytes changed for ${ref.assetId}`);}
  const outputs=[];
  for(const chapter of chapterInput.chapters){
    if(typeof chapter.chapterId!=="string"||!/^[-a-zA-Z0-9_.]+$/.test(chapter.chapterId)||!Number.isInteger(chapter.startMs)||!Number.isInteger(chapter.endMs)||chapter.startMs<0||chapter.endMs<=chapter.startMs)throw new TypeError("chapter input has invalid locked word bounds");
    const dirRel=`videos/${episode}/chapters/${chapter.chapterId}`,dir=projectFile(root,dirRel);fs.mkdirSync(dir,{recursive:true});
    const nodes=renderGraph.nodes.filter(node=>node.wordStartMs<chapter.endMs&&node.wordEndMs>chapter.startMs);
    const css=[],clips=[];let track=10;
    for(const node of nodes){
      const asset=assets.get(node.assetId),assetFile=projectFile(root,asset.path),src=path.relative(dir,assetFile).replaceAll("\\","/");
      const localStart=Math.max(node.wordStartMs,chapter.startMs),localEnd=Math.min(node.wordEndMs,chapter.endMs),startSec=(localStart-chapter.startMs)/1000,durationSec=(localEnd-localStart)/1000;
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
