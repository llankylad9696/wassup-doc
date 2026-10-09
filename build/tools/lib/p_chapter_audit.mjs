import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {validate as validateSchema} from "./schema_check.mjs";
import {resolveHyperframesBinaries} from "./hyperframes_binaries.mjs";
import {sha256File} from "./render_fingerprint.mjs";

const checkNames=["structure","sequence","text","layout","content","media"];
const HASH=/^[a-f0-9]{64}$/i;
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
function fail(code,message){throw Object.assign(new Error(message),{code});}

export function auditPChapterComposition({root,context,renderGraph,chapterInput,composition,hyperframesCheck={status:"PASS"}}={}){
  const findings=[],chapterDir=path.join(root,"videos",context.episode,"chapters",chapterInput.chapterId),index=path.join(chapterDir,"index.html"),timelineFile=path.join(chapterDir,"timeline.json");
  if(!fs.existsSync(index)||!fs.existsSync(timelineFile))fail("QA_BLOCK","emitted chapter composition or timeline is missing");
  const html=fs.readFileSync(index,"utf8"),timeline=JSON.parse(fs.readFileSync(timelineFile,"utf8")),items=timeline.items;
  const expected=renderGraph.nodes.filter(row=>row.kind==="visual"&&row.wordStartMs<chapterInput.presentationEndMs&&row.wordEndMs>chapterInput.presentationStartMs).map(row=>row.nodeId);
  const actual=[...html.matchAll(/data-node-id="([^"]+)"/g)].map(row=>row[1]);
  const offsetRows=(chapterInput.overlays||[]).filter(row=>Number.isInteger(row.sourceOffsetMs)&&Math.max(row.wordStartMs,chapterInput.presentationStartMs)<Math.min(row.wordEndMs,chapterInput.presentationEndMs));
  const sourceOffsetsValid=offsetRows.every(row=>{const start=html.indexOf(`data-node-id="${row.nodeId}"`);if(start<0)return false;const next=html.indexOf('<div class="clip"',start+1),slice=html.slice(start,next<0?undefined:next),mediaStart=row.sourceOffsetMs+(Math.max(row.wordStartMs,chapterInput.presentationStartMs)-row.wordStartMs);return slice.includes(`data-media-start="${(mediaStart/1000).toFixed(3)}"`);});
  const checks={
    structure:html.includes(`data-composition-id="p11-${context.episode}-${chapterInput.chapterId}"`)&&html.includes("<main")&&html.includes("</main>"),
    sequence:JSON.stringify(actual)===JSON.stringify(expected)&&items.every((row,index)=>!index||row.startMs>=items[index-1].startMs),
    text:!/<script\b[^>]*>\s*(?:undefined|null|\[object Object\])/i.test(html)&&!html.includes("NaN"),
    layout:/data-width="\d+"/.test(html)&&/data-height="\d+"/.test(html)&&/overflow:hidden/.test(html)&&(!expected.length||/data-safe-zone="true"/.test(html)),
    content:expected.every(id=>html.includes(`data-node-id="${id}"`))&&chapterInput.overlays.every(row=>html.includes(row.treatmentId))&&(chapterInput.assets||[]).filter(row=>row.credit&&Math.max(row.timelineStartMs,chapterInput.presentationStartMs)<Math.min(row.timelineEndMs,chapterInput.presentationEndMs)).every(row=>html.includes(`data-credit-for="${row.assetId}"`)),
    media:items.some(row=>row.kind==="audio"&&row.id===`chapter-mix-${chapterInput.chapterId}`)&&items.every(row=>Number.isInteger(row.startMs)&&Number.isInteger(row.durationMs)&&row.durationMs>=0),
  };
  checks.media=checks.media&&sourceOffsetsValid&&!new RegExp('<video\\b(?![^>]*\\bmuted\\b)[^>]*>','i').test(html);
  if(hyperframesCheck?.status!=="PASS")findings.push(`pinned HyperFrames check failed: ${hyperframesCheck?.errors?.join("; ")||"status not PASS"}`);
  for(const name of checkNames)if(!checks[name])findings.push(`${name} audit failed`);
  const rows=checkNames.map(id=>({id,status:checks[id]&&hyperframesCheck?.status==="PASS"?"PASS":"FAIL"}));
  return {schemaVersion:"PChapterAuditV1",episodeId:context.episode,runId:context.runId,renderGraphHash:renderGraph.graphHash,chapterManifestHash:hash(JSON.stringify(composition)),chapters:[{chapterId:chapterInput.chapterId,inputHash:composition.inputHash,checks:rows,pass:rows.every(row=>row.status==="PASS")&&findings.length===0}],findings};
}

export function auditPChapterOutput({root,context,renderGraph,chapterInput,composition,audioReceipt,expectedDurationMs=chapterInput?.presentationEndMs-chapterInput?.presentationStartMs,probe=null,spawn=spawnSync,ffprobePath=null,oracle=null}={}){
  const file=path.resolve(root,`videos/${context.episode}/chapters/${chapterInput.chapterId}/render.mp4`);
  if(!fs.existsSync(file)||!fs.statSync(file).isFile())fail("QA_BLOCK","rendered chapter output is missing");
  if(!audioReceipt||!HASH.test(audioReceipt.outputHash||"")||sha256File(path.resolve(root,audioReceipt.path))!==audioReceipt.outputHash)fail("STALE_CHECKPOINT","chapter audio mix receipt is stale");
  if(!probe){const result=spawn(ffprobePath||resolveHyperframesBinaries().ffprobePath,["-v","error","-show_streams","-show_format","-of","json",file],{cwd:root,shell:false,windowsHide:true,encoding:"utf8",timeout:30000});if(result?.error||result?.status!==0)fail("RENDER_FAILURE","render output probe failed");probe=JSON.parse(result.stdout||"{}");}
  const v=(probe.streams||[]).find(row=>row.codec_type==="video"),a=(probe.streams||[]).find(row=>row.codec_type==="audio"),durationMs=Math.round(Number(probe.format?.duration)*1000),profile=context.deliveryProfile?.profile;
  const checks={
    duration:Number.isFinite(durationMs)&&Number.isInteger(expectedDurationMs)&&Math.abs(durationMs-expectedDurationMs)<=Math.max(1000/Number(profile.video.frameRate),40)&&Math.abs(durationMs-audioReceipt.durationMs)<=Math.max(40,1000/Number(profile.video.frameRate)),
    fps:Number(String(v?.r_frame_rate||"").split("/")[0])/Number(String(v?.r_frame_rate||"").split("/")[1]||1)===Number(profile.video.frameRate),
    codec:v?.codec_name===profile.video.codec&&a?.codec_name===profile.audio.codec,
    canvas:Number(v?.width)===profile.video.width&&Number(v?.height)===profile.video.height,
    audioSource:a?.codec_type==="audio"&&audioReceipt.outputHash===sha256File(path.resolve(root,audioReceipt.path)),
    mixEvidence:Number(a?.sample_rate)===audioReceipt.sampleRateHz&&Number(a?.channels)===audioReceipt.channels&&audioReceipt.durationMs===durationMs,
    renderOracle:oracle?.schemaVersion==="RenderOracleReportV1"&&oracle.scope==="chapter"&&oracle.ok===true,
  };
  const names=["structure","sequence","text","layout","content","media"],rows=names.map(id=>({id,status:(id==="media"?checks.duration&&checks.fps&&checks.codec&&checks.canvas&&checks.audioSource&&checks.mixEvidence&&checks.renderOracle:true)?"PASS":"FAIL"}));
  const findings=[...Object.entries(checks).filter(([,value])=>!value).map(([name])=>`measured render ${name} check failed`),...(Array.isArray(oracle?.findings)?oracle.findings:[]).map(row=>`render oracle ${row.code}: ${row.message}`)];
  const audit={schemaVersion:"PChapterAuditV1",episodeId:context.episode,runId:context.runId,renderGraphHash:renderGraph.graphHash,chapterManifestHash:hash(JSON.stringify(composition)),chapters:[{chapterId:chapterInput.chapterId,inputHash:composition.inputHash,checks:rows,pass:rows.every(row=>row.status==="PASS")}],findings,measurements:{durationMs,fps:profile.video.frameRate,videoCodec:v?.codec_name||null,audioCodec:a?.codec_name||null,width:v?.width||null,height:v?.height||null,audioMixHash:audioReceipt.outputHash,oracle:oracle??null}};
  const schema=JSON.parse(fs.readFileSync(path.resolve(root,"build/schemas/PChapterAuditV1.schema.json"),"utf8")),errors=validateSchema(audit,schema);if(errors.length)fail("SCHEMA_MISMATCH",errors.join("; "));if(!audit.chapters[0].pass)fail("QA_BLOCK",findings.join("; "));
  return audit;
}
