import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {validate as validateSchema} from "./schema_check.mjs";
import {resolveHyperframesBinaries} from "./hyperframes_binaries.mjs";
import {canonicalJson} from "./provider_contracts.mjs";
import {sha256File} from "./render_fingerprint.mjs";
import {auditPPremiumGates} from "./p_premium_gates.mjs";

const checkNames=["structure","sequence","text","layout","content","media"];
const HASH=/^[a-f0-9]{64}$/i;
const TITLE_SAFE_ISSUE_CODES=new Set(["clipped_text","container_overflow","text_box_overflow","canvas_overflow"]);
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
function fail(code,message){throw Object.assign(new Error(message),{code});}

function textOutsideTitleSafeFindings(issues,chapterId){
  return (Array.isArray(issues)?issues:[]).filter(issue=>TITLE_SAFE_ISSUE_CODES.has(issue?.code)).map(issue=>{
    const selector=issue.selector||issue.elementSelector||issue.element||issue.target||"unknown element";
    const timestamp=issue.timestamp??issue.time??issue.timeMs??issue.sampleTime??"unknown time";
    return `TEXT_OUTSIDE_TITLE_SAFE chapter ${chapterId} element ${selector} timestamp ${timestamp} code ${issue.code}`;
  });
}

function motionIntentFindings(issues,chapterId){
  const findings=[],seen=new Set();
  const visit=value=>{
    if(Array.isArray(value)){for(const row of value)visit(row);return;}
    if(!value||typeof value!=="object"||seen.has(value))return;
    seen.add(value);
    if(typeof value.code==="string"&&value.code.startsWith("motion_")){
      const selector=value.selector||value.elementSelector||value.element||value.target||"unknown selector";
      const sampleTime=value.timestamp??value.sampleTime??value.sampledAt??value.timeSec??value.time??value.timeMs??"unknown time";
      const prefix=value.code==="motion_selector_missing"?"P10_EMITTER_MOTION_SELECTOR_MISSING":"MOTION_INTENT";
      findings.push(`${prefix} chapter ${chapterId} motionCode=${value.code} selector=${selector} sampleTime=${sampleTime}`);
    }
    for(const child of Object.values(value))visit(child);
  };
  visit(issues);return findings;
}

// P11 audit identity excludes only reverse audit bindings. Artifact receipts still
// bind the full serialized manifest bytes; P12 continues to use that full hash.
export function p11ManifestContentHash(manifest) {
  const {auditHash, chapters, ...content} = manifest;
  return hash(JSON.stringify(canonicalJson({...content, chapters: chapters.map(({auditHash, ...chapter}) => chapter)})));
}

// Muxing quantizes video to frames and audio to samples. Keep the existing
// forty-millisecond floor while rejecting invalid measurements and timebases.
export function chapterDurationMatches(measuredMs, expectedMs, {fps, sampleRateHz = 48000} = {}) {
  return [measuredMs, expectedMs, fps, sampleRateHz].every(value => Number.isFinite(value) && value > 0) &&
    Math.abs(measuredMs - expectedMs) <= Math.max(40, 1000 / fps, 1000 / sampleRateHz);
}

export function auditPChapterComposition({root,context,renderGraph,chapterInput,composition,hyperframesCheck={status:"PASS"},narrationWords,boundDataValues=[]}={}){
  const findings=[],chapterDir=path.join(root,"videos",context.episode,"chapters",chapterInput.chapterId),index=path.join(chapterDir,"index.html"),timelineFile=path.join(chapterDir,"timeline.json");
  if(!fs.existsSync(index)||!fs.existsSync(timelineFile))fail("QA_BLOCK","emitted chapter composition or timeline is missing");
  const html=fs.readFileSync(index,"utf8"),timeline=JSON.parse(fs.readFileSync(timelineFile,"utf8")),items=timeline.items;
  const hasMotionBinding=composition?.motion!==undefined||/href="\.\/index\.motion\.json"/i.test(html);
  if(composition?.schemaVersion==="PChapterManifestV1"&&hasMotionBinding){
    const motionFile=path.join(chapterDir,"index.motion.json"),expectedMotionPath=`videos/${context.episode}/chapters/${chapterInput.chapterId}/index.motion.json`;
    if(!fs.existsSync(motionFile))findings.push(`P10_EMITTER_MOTION_SIDECAR_MISSING chapter ${chapterInput.chapterId}`);
    else try{
      const motion=JSON.parse(fs.readFileSync(motionFile,"utf8"));
      if(composition.motion?.path!==expectedMotionPath||composition.motion?.sha256!==sha256File(motionFile)||!HASH.test(composition.motion?.sha256||""))findings.push(`P10_EMITTER_MOTION_SIDECAR_UNBOUND chapter ${chapterInput.chapterId}`);
      if(!Number.isFinite(motion.duration)||motion.duration!==(chapterInput.presentationEndMs-chapterInput.presentationStartMs)/1000||!Array.isArray(motion.assertions))findings.push(`P10_EMITTER_MOTION_SIDECAR_INVALID chapter ${chapterInput.chapterId}`);
    }catch(error){findings.push(`P10_EMITTER_MOTION_SIDECAR_INVALID chapter ${chapterInput.chapterId} reason=${error.message}`);}
  }
  const expected=renderGraph.nodes.filter(row=>row.kind==="visual"&&row.wordStartMs<chapterInput.presentationEndMs&&row.wordEndMs>chapterInput.presentationStartMs).map(row=>row.nodeId);
  const actual=[...html.matchAll(/data-node-id="([^"]+)"/g)].map(row=>row[1]);
  const offsetRows=(chapterInput.overlays||[]).filter(row=>Number.isInteger(row.sourceOffsetMs)&&Math.max(row.wordStartMs,chapterInput.presentationStartMs)<Math.min(row.wordEndMs,chapterInput.presentationEndMs));
  const sourceOffsetsValid=offsetRows.every(row=>{const start=html.indexOf(`data-node-id="${row.nodeId}"`);if(start<0)return false;const next=html.indexOf('<div class="clip"',start+1),slice=html.slice(start,next<0?undefined:next),mediaStart=row.sourceOffsetMs+(Math.max(row.wordStartMs,chapterInput.presentationStartMs)-row.wordStartMs);return slice.includes(`data-media-start="${(mediaStart/1000).toFixed(3)}"`);});
  const checks={
    structure:html.includes(`data-composition-id="p11-${context.episode}-${chapterInput.chapterId}"`)&&html.includes("<main")&&html.includes("</main>"),
    sequence:JSON.stringify(actual)===JSON.stringify(expected)&&items.every((row,index)=>!index||row.startMs>=items[index-1].startMs),
    text:!/<script\b[^>]*>\s*(?:undefined|null|\[object Object\])/i.test(html)&&!html.includes("NaN"),
    layout:/data-width="\d+"/.test(html)&&/data-height="\d+"/.test(html)&&/overflow:hidden/.test(html)&&expected.every(id=>{
      const marker=`data-node-id="${id}"`,start=html.indexOf(marker);if(start<0)return false;
      const next=html.indexOf('<div class="clip"',start+marker.length),fragment=html.slice(start,next<0?undefined:next);
      // A designed layer (map, chart, 3D) is a full-bleed graphic by design and is not inset; every other visual node's text sits in the title-safe zone.
      return /data-safe-zone="true"/.test(fragment)||/data-designed-asset="/.test(fragment);
    }),
    content:expected.every(id=>html.includes(`data-node-id="${id}"`))&&chapterInput.overlays.every(row=>html.includes(row.treatmentId))&&(chapterInput.assets||[]).filter(row=>row.credit&&Math.max(row.timelineStartMs,chapterInput.presentationStartMs)<Math.min(row.timelineEndMs,chapterInput.presentationEndMs)).every(row=>html.includes(`data-credit-for="${row.assetId}"`)),
    media:items.some(row=>row.kind==="audio"&&row.id===`chapter-mix-${chapterInput.chapterId}`)&&items.every(row=>Number.isInteger(row.startMs)&&Number.isInteger(row.durationMs)&&row.durationMs>=0),
  };
  checks.media=checks.media&&sourceOffsetsValid&&!new RegExp('<video\\b(?![^>]*\\bmuted\\b)[^>]*>','i').test(html);
  if(hyperframesCheck?.status!=="PASS")findings.push(`pinned HyperFrames check failed: ${hyperframesCheck?.errors?.join("; ")||"status not PASS"}`);
  findings.push(...textOutsideTitleSafeFindings(hyperframesCheck?.issues,chapterInput.chapterId));
  findings.push(...motionIntentFindings(hyperframesCheck?.issues,chapterInput.chapterId));
  for(const name of checkNames)if(!checks[name])findings.push(`${name} audit failed`);
  if(composition?.schemaVersion==="PChapterManifestV1"&&timeline.schemaVersion!=="PChapterTimelineV1")findings.push("premium audit requires current PChapterTimelineV1");
  if(timeline.schemaVersion==="PChapterTimelineV1"){
    try{
      const readConfig=(relative,fallback)=>{const file=path.join(root,relative);return fs.existsSync(file)?JSON.parse(fs.readFileSync(file,"utf8")):fallback;};
      const auditRules={...readConfig("build/audit_rules.json",{}),...readConfig(`videos/${context.episode}/audit_rules.json`,{})};
      const productionStrings=renderGraph.nodes.flatMap(row=>[row.rationale,row.spoken_summary,row.reuseRationale,row.thematicReason].filter(value=>typeof value==="string"));
      const readableIds=renderGraph.nodes.filter(row=>/stat|chart|comparison|list|quote|citation|designed-scene/i.test(row.treatmentId||"")).map(row=>row.nodeId);
      const premium=auditPPremiumGates({html,timeline,config:{auditRules,productionStrings,readableIds,renderSignature:readConfig("build/config/render_signature_profile.json",{}),spell:readConfig("build/spell_config.json",{langs:["en"],ignore:[]}),chapterId:chapterInput.chapterId,narrationWords,boundDataValues}});
      for(const [gate,issues] of Object.entries(premium))for(const issue of issues)findings.push(`premium ${gate}: ${issue}`);
    }catch(error){findings.push(`premium audit could not evaluate chapter: ${error.message}`);}
  }
  const rows=checkNames.map(id=>({id,status:checks[id]&&hyperframesCheck?.status==="PASS"?"PASS":"FAIL"}));
  return {schemaVersion:"PChapterAuditV1",episodeId:context.episode,runId:context.runId,renderGraphHash:renderGraph.graphHash,chapterManifestHash:hash(JSON.stringify(composition)),chapters:[{chapterId:chapterInput.chapterId,inputHash:composition.inputHash,checks:rows,pass:rows.every(row=>row.status==="PASS")&&findings.length===0}],findings};
}

export function auditPChapterOutput({root,context,renderGraph,chapterInput,composition,audioReceipt,expectedDurationMs=chapterInput?.presentationEndMs-chapterInput?.presentationStartMs,probe=null,spawn=spawnSync,ffprobePath=null,oracle=null}={}){
  const file=path.resolve(root,`videos/${context.episode}/chapters/${chapterInput.chapterId}/render.mp4`);
  if(!fs.existsSync(file)||!fs.statSync(file).isFile())fail("QA_BLOCK","rendered chapter output is missing");
  if(!audioReceipt||!HASH.test(audioReceipt.outputHash||"")||sha256File(path.resolve(root,audioReceipt.path))!==audioReceipt.outputHash)fail("STALE_CHECKPOINT","chapter audio mix receipt is stale");
  if(!probe){const result=spawn(ffprobePath||resolveHyperframesBinaries().ffprobePath,["-v","error","-show_streams","-show_format","-of","json",file],{cwd:root,shell:false,windowsHide:true,encoding:"utf8",timeout:30000});if(result?.error||result?.status!==0)fail("RENDER_FAILURE","render output probe failed");probe=JSON.parse(result.stdout||"{}");}
  const v=(probe.streams||[]).find(row=>row.codec_type==="video"),a=(probe.streams||[]).find(row=>row.codec_type==="audio"),durationMs=Math.round(Number(probe.format?.duration)*1000),profile=context.deliveryProfile?.profile;
  const timebase={fps:Number(profile.video.frameRate),sampleRateHz:audioReceipt.sampleRateHz};
  const mixDurationMatches=chapterDurationMatches(durationMs,audioReceipt.durationMs,timebase);
  const checks={
    duration:Number.isInteger(expectedDurationMs)&&chapterDurationMatches(durationMs,expectedDurationMs,timebase)&&mixDurationMatches,
    fps:Number(String(v?.r_frame_rate||"").split("/")[0])/Number(String(v?.r_frame_rate||"").split("/")[1]||1)===Number(profile.video.frameRate),
    codec:v?.codec_name===profile.video.codec&&a?.codec_name===profile.audio.codec,
    canvas:Number(v?.width)===profile.video.width&&Number(v?.height)===profile.video.height,
    audioSource:a?.codec_type==="audio"&&audioReceipt.outputHash===sha256File(path.resolve(root,audioReceipt.path)),
    mixEvidence:Number(a?.sample_rate)===audioReceipt.sampleRateHz&&Number(a?.channels)===audioReceipt.channels&&mixDurationMatches,
    renderOracle:oracle?.schemaVersion==="RenderOracleReportV1"&&oracle.scope==="chapter"&&oracle.ok===true,
  };
  const names=["structure","sequence","text","layout","content","media"],rows=names.map(id=>({id,status:(id==="media"?checks.duration&&checks.fps&&checks.codec&&checks.canvas&&checks.audioSource&&checks.mixEvidence&&checks.renderOracle:true)?"PASS":"FAIL"}));
  const findings=[...Object.entries(checks).filter(([,value])=>!value).map(([name])=>`measured render ${name} check failed`),...(Array.isArray(oracle?.findings)?oracle.findings:[]).map(row=>`render oracle ${row.code}: ${row.message}`)];
  const audit={schemaVersion:"PChapterAuditV1",episodeId:context.episode,runId:context.runId,renderGraphHash:renderGraph.graphHash,chapterManifestHash:hash(JSON.stringify(composition)),chapters:[{chapterId:chapterInput.chapterId,inputHash:composition.inputHash,checks:rows,pass:rows.every(row=>row.status==="PASS")}],findings,measurements:{durationMs,fps:profile.video.frameRate,videoCodec:v?.codec_name||null,audioCodec:a?.codec_name||null,width:v?.width||null,height:v?.height||null,audioMixHash:audioReceipt.outputHash,oracle:oracle??null}};
  const schema=JSON.parse(fs.readFileSync(path.resolve(root,"build/schemas/PChapterAuditV1.schema.json"),"utf8")),errors=validateSchema(audit,schema);if(errors.length)fail("SCHEMA_MISMATCH",errors.join("; "));if(!audit.chapters[0].pass)fail("QA_BLOCK",findings.join("; "));
  return audit;
}
