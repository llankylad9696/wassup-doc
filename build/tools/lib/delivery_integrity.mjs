// Pure, filesystem-rooted integrity checks shared by S26-S30 and their synthetic tests.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { validateAudioMetrics } from "./audio_qa.mjs";
import { loadChannelStandards, evaluatePackagingStandards } from "./channel_standards.mjs";

export const DELIVERY_FILES = Object.freeze({
  summary:"build/RUN_SUMMARY.md", identity:"build/run_summary_identity.json", route:"build/run_summary_route.json",
  media:"build/final_media_pass.json", semantic:"build/semantic_qa_pass.json", visual:"build/visual_qa_pass.json",
  metadata:"build/youtube_meta_pass.json", verification:"build/delivery_verification.json", complete:"build/delivery_complete.json",
  map:"production/EXECUTION_MAP.json"
});
export const sha256Buffer = value => crypto.createHash("sha256").update(value).digest("hex");
export const fullPath = (root, relative) => {
  if(typeof relative!=="string" || path.isAbsolute(relative) || relative.includes("..")) throw new Error(`unsafe evidence path: ${relative}`);
  return path.join(root, relative);
};
export const sha256File = (root, relative) => sha256Buffer(fs.readFileSync(fullPath(root,relative)));
export const readJson = (root, relative) => JSON.parse(fs.readFileSync(fullPath(root,relative),"utf8"));
export const requireFile = (root, relative) => { if(!fs.existsSync(fullPath(root,relative))) throw new Error(`missing required evidence: ${relative}`); };
export const binding = (root, relative) => ({path:relative,sha256:sha256File(root,relative)});
export function assertBinding(root, value, label) {
  if(!value?.path || !/^[a-f0-9]{64}$/i.test(String(value.sha256||""))) throw new Error(`${label} binding is malformed`);
  requireFile(root,value.path);
  if(sha256File(root,value.path)!==value.sha256) throw new Error(`${label} changed after it was bound`);
}
export function atomicJson(root, relative, doc) {
  const output=fullPath(root,relative), temporary=`${output}.${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.mkdirSync(path.dirname(output),{recursive:true}); fs.writeFileSync(temporary,`${JSON.stringify(doc,null,2)}\n`,{flag:"wx"}); fs.renameSync(temporary,output);
}

// JSON.parse intentionally permits a duplicate object member. This parser rejects that ambiguity.
export function assertNoDuplicateJsonKeys(text, source="JSON") {
  let i=0; const ws=()=>{while(/\s/.test(text[i]||""))i++;};
  const string=()=>{const start=i++; let escaped=false; while(i<text.length){const c=text[i++]; if(escaped){escaped=false;continue;} if(c==="\\"){escaped=true;continue;} if(c==='"') return JSON.parse(text.slice(start,i));} throw new Error(`${source}: unterminated string`);};
  const value=()=>{ws(); const c=text[i]; if(c==='{') return object(); if(c==='[') return array(); if(c==='"'){string();return;} const m=text.slice(i).match(/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/); if(!m)throw new Error(`${source}: invalid JSON token at ${i}`);i+=m[0].length;};
  const object=()=>{i++;ws();const keys=new Set();if(text[i]==='}'){i++;return;} for(;;){ws();if(text[i]!=='"')throw new Error(`${source}: object key expected at ${i}`);const key=string();if(keys.has(key))throw new Error(`${source}: duplicate key "${key}"`);keys.add(key);ws();if(text[i++]!==':')throw new Error(`${source}: colon expected`);value();ws();if(text[i]==='}'){i++;return;}if(text[i++]!==',')throw new Error(`${source}: comma expected`);}};
  const array=()=>{i++;ws();if(text[i]===']'){i++;return;}for(;;){value();ws();if(text[i]===']'){i++;return;}if(text[i++]!==',')throw new Error(`${source}: comma expected`);}};
  value();ws();if(i!==text.length)throw new Error(`${source}: trailing bytes`);
}
export function classifyRunSummary(text) {
  if(/producer=SEMANTIC_REVIEW|##\s+Semantic review required/i.test(text)) return {classification:"semantic-review-required",next:"S27"};
  if(/STOPPED EARLY|##\s+\w+[^\n]*FAIL/i.test(text)) { const producer=(text.match(/producer=([^\r\n]+)/i)||[])[1]?.trim(); if(!producer)throw new Error("failed run summary lacks an owning producer classification"); return {classification:"failed-producer",next:"repair-producing-artifact-then-S25",producer}; }
  if(["SLICE","AUDIT","RENDER","VISUALQA","CONCAT","YTMETA"].every(stage=>new RegExp(`##\\s+${stage}[^\\n]*PASS`,"i").test(text))) return {classification:"fresh-final-pass",next:"S28"};
  throw new Error("run summary is neither semantic yield, classified producer failure, nor fresh final pass");
}
export function validateRunSummaryIdentity(root, episode) {
  const summary=DELIVERY_FILES.summary,identityFile=DELIVERY_FILES.identity; requireFile(root,summary);requireFile(root,identityFile);
  const identity=readJson(root,identityFile),summarySha=sha256File(root,summary);
  if(identity.episode!==episode || identity.stage!=="S25" || identity.stageRunnerName!=="outer-supervisor-guarded-assembly" || !identity.assemblyRunId || identity.runSummary?.path!==summary || identity.runSummary?.sha256!==summarySha) throw new Error("RUN_SUMMARY is not bound to this episode's canonical S25 assembly run");
  const classified=classifyRunSummary(fs.readFileSync(fullPath(root,summary),"utf8"));
  if(identity.classification!==classified.classification) throw new Error("RUN_SUMMARY classification differs from its S25 identity");
  return {identity,summarySha,classified};
}
export function validateRoute(root, episode) {
  const current=validateRunSummaryIdentity(root,episode),route=readJson(root,DELIVERY_FILES.route);
  if(route.episode!==episode || route.assemblyRunId!==current.identity.assemblyRunId || route.runSummary?.path!==DELIVERY_FILES.summary || route.runSummary?.sha256!==current.summarySha || route.runSummaryIdentity?.path!==DELIVERY_FILES.identity || route.runSummaryIdentity?.sha256!==sha256File(root,DELIVERY_FILES.identity) || route.classification!==current.classified.classification || route.next!==current.classified.next) throw new Error("run-summary route is stale or not bound to the current S25 result");
  return {route,...current};
}
function validateSemantic(root, episode) {
  const pass=readJson(root,DELIVERY_FILES.semantic),sheetFile=`build/semantic_qa/${episode}/review_sheet.json`;requireFile(root,sheetFile);const sheet=readJson(root,sheetFile);
  if(pass.episode!==episode||sheet.episode!==episode||pass.reviewSheetSha256!==sha256File(root,sheetFile)||!pass.reviewerRunId||pass.reviewerRunId===sheet.producerRunId)throw new Error("semantic QA is not current/independent for this episode");
  const verdicts=Array.isArray(pass.verdicts)?pass.verdicts:[],byBeat=new Map(verdicts.map(v=>[v.beat,v])); if(byBeat.size!==verdicts.length||verdicts.length!==(sheet.frames||[]).length)throw new Error("semantic QA lacks complete current frame coverage");
  for(const [relative,expected] of Object.entries(sheet.sourceHashes||{}))if(!fs.existsSync(fullPath(root,relative))||sha256File(root,relative)!==expected)throw new Error(`semantic QA source is stale: ${relative}`);
  for(const frame of sheet.frames||[]){const verdict=byBeat.get(frame.beat);if(!verdict||verdict.verdict!=="PASS"||verdict.frame!==frame.frame||verdict.frameSha256!==frame.frameSha256||!fs.existsSync(fullPath(root,frame.frame))||sha256File(root,frame.frame)!==frame.frameSha256)throw new Error(`semantic QA is invalid for beat ${frame.beat}`);}
  return {pass,sheetFile};
}
function validateVisual(root, episode, semanticSha) {
  const visual=readJson(root,DELIVERY_FILES.visual);if(visual.episode!==episode||visual.status!=="PASS"||visual.semanticEvidence?.passSha256!==semanticSha)throw new Error("visual QA is not a current PASS for this episode");
  for(const item of visual.renderHashes||[])if(!item.file||!item.sha256||!fs.existsSync(fullPath(root,item.file))||sha256File(root,item.file)!==item.sha256)throw new Error(`visual QA render is stale: ${item.file||"unknown"}`);
  if(!(visual.renderHashes||[]).length)throw new Error("visual QA has no current render fingerprints"); return visual;
}
function validateFinalMediaPass(root,episode){
  const media=readJson(root,DELIVERY_FILES.media),final=String(media.final||"").replaceAll("\\","/");
  if(media.episode!==episode||!final||!fs.existsSync(fullPath(root,final))||media.finalSha256!==sha256File(root,final))throw new Error("final_media_pass does not bind the current final MP4");
  const mix={path:media.audio?.mixAttestation,sha256:media.audio?.mixAttestationSha256},music={path:media.audio?.musicManifest,sha256:media.audio?.musicManifestSha256},sfx={path:media.audio?.sfxManifest,sha256:media.audio?.sfxManifestSha256};assertBinding(root,mix,"audio mix attestation");assertBinding(root,music,"music manifest");assertBinding(root,sfx,"SFX manifest");
  const attestation=readJson(root,mix.path);if(attestation.episode!==episode||attestation.outputSha256!==media.finalSha256||attestation.musicManifest!==music.path||attestation.musicManifestSha256!==music.sha256||attestation.sfxManifest!==sfx.path||attestation.sfxManifestSha256!==sfx.sha256)throw new Error("audio mix attestation does not bind the current final and audio manifests");
  if(attestation.sotManifest){assertBinding(root,{path:attestation.sotManifest,sha256:attestation.sotManifestSha256},"SOT manifest");for(const clip of attestation.sotClips||[])assertBinding(root,{path:clip.path,sha256:clip.sha256},`SOT audio ${clip.id||"unknown"}`);}
  if (attestation.audioQa) { assertBinding(root, attestation.audioQa, "audio QA"); validateAudioMetrics(readJson(root, attestation.audioQa.path)); }
  for(const row of attestation.files||[])assertBinding(root,row,`audio source ${row.cueId||"unknown"}`);
  return {media,final,attestation,mix,music,sfx};
}
function validateRightsPacket(root,episode,meta){
  if(meta?.episode!==episode)throw new Error("metadata package does not bind the current episode's dispute packet");
  const rightsJson=meta.disputePacket?.json,rightsMarkdown=meta.disputePacket?.markdown;
  assertBinding(root,rightsJson,"YouTube dispute packet JSON");assertBinding(root,rightsMarkdown,"YouTube dispute packet Markdown");
  const rightsPacket=readJson(root,rightsJson.path);
  if(rightsPacket.episode!==episode||!Array.isArray(rightsPacket.clips)||rightsPacket.clips.length!==meta.disputePacket.clipCount)throw new Error("YouTube dispute packet is malformed, episode-mismatched, or stale");
  return {json:rightsJson,markdown:rightsMarkdown,clipCount:rightsPacket.clips.length};
}
export function validateDeliveryInputs(root, episode) {
  const routed=validateRoute(root,episode);if(routed.route.classification!=="fresh-final-pass"||routed.route.next!=="S28")throw new Error("delivery verification requires fresh-final-pass -> S28 route");
  for(const f of [DELIVERY_FILES.media,DELIVERY_FILES.semantic,DELIVERY_FILES.visual,DELIVERY_FILES.metadata,DELIVERY_FILES.map])requireFile(root,f);
  const finalMedia=validateFinalMediaPass(root,episode),{media,final}=finalMedia;
  const semantic=validateSemantic(root,episode),semanticSha=sha256File(root,DELIVERY_FILES.semantic);const visual=validateVisual(root,episode,semanticSha);const meta=readJson(root,DELIVERY_FILES.metadata);
  if(meta.episode!==episode||meta.finalSha256!==media.finalSha256||!meta.transcriptSha256||!meta.youtubeSha256||!meta.srtSha256)throw new Error("metadata package is failed, incomplete, or not bound to current final");
  validateRightsPacket(root,episode,meta);
  const profileFile="build/intelligence/channel_profile.json",profile=fs.existsSync(fullPath(root,profileFile))?readJson(root,profileFile):{};
  const standards=loadChannelStandards(root,profile,{required:Boolean(profile.channel_id)});
  let standardsAudit=null,packagingStandards=null,standardsInputs={};
  if(standards){
    const relative=`videos/${episode}/standards_audit.json`;requireFile(root,relative);
    const audit=readJson(root,relative);
    if(audit.episode!==episode||audit.status!=="PASS"||audit.channel?.slug!==standards.channel.slug||audit.standards?.version!==standards.version||audit.standards?.sha256!==standards.__sha256)throw new Error("channel standards audit is missing, failed, or stale");
    const bound=audit.inputHashes||{};if(bound[standards.__file]!==standards.__sha256)throw new Error("standards audit does not bind current channel standards");
    for(const [source,expected] of Object.entries(bound)){requireFile(root,source);if(sha256File(root,source)!==expected)throw new Error(`channel standards audit source changed: ${source}`);}
    const youtubeFile=`videos/${episode}/YOUTUBE.md`,thumbFile=`videos/${episode}/thumbnails/package.json`,chapterFile=`videos/${episode}/chapters/manifest.json`;
    for(const file of [youtubeFile,thumbFile,chapterFile])requireFile(root,file);
    const youtube=fs.readFileSync(fullPath(root,youtubeFile),"utf8"),titles=[...youtube.matchAll(/^\d+\.\s+(.+)$/gm)].map(row=>row[1].trim());
    const packaging=evaluatePackagingStandards({standards,titleVariants:titles,thumbnailManifest:readJson(root,thumbFile),chapterManifest:readJson(root,chapterFile),youtubeText:youtube});
    if(!packaging.ok)throw new Error("final channel packaging standards failed: "+packaging.errors.join("; "));
    packagingStandards=packaging;
    standardsInputs=Object.fromEntries([youtubeFile,thumbFile,chapterFile,DELIVERY_FILES.metadata].map(file=>[file,sha256File(root,file)]));
    standardsAudit={path:relative,sha256:sha256File(root,relative)};
  }
  return {routed,media,semantic,visual,meta,final,standardsAudit,packagingStandards,standardsInputs,audioMix:finalMedia.mix,musicManifest:finalMedia.music,sfxManifest:finalMedia.sfx};
}
export function validateFinalization(root, episode) {
  const verify=readJson(root,DELIVERY_FILES.verification);if(verify.episode!==episode||verify.status!=="delivery-verified"||!verify.assemblyRunId)throw new Error("delivery verification is not valid for this episode");
  for(const [label,value] of Object.entries({route:verify.route,runSummary:verify.runSummary,runSummaryIdentity:verify.runSummaryIdentity,finalMediaPass:verify.finalMediaPass,semanticQa:verify.semanticQa,semanticReviewSheet:verify.semanticQa?.reviewSheet,visualQa:verify.visualQa,metadata:verify.metadata,standardsAudit:verify.standardsAudit,final:verify.final,executionMap:verify.executionMap}))if(value)assertBinding(root,value,label);
  validateRightsPacket(root,episode,readJson(root,DELIVERY_FILES.metadata));validateFinalMediaPass(root,episode);return verify;
}
export function validateClose(root, episode) {
  const complete=readJson(root,DELIVERY_FILES.complete);if(complete.episode!==episode||complete.status!=="production-delivery-complete"||!complete.assemblyRunId)throw new Error("delivery completion is not current for this episode");
  for(const [label,value] of Object.entries({deliveryVerification:complete.deliveryVerification,route:complete.route,runSummary:complete.runSummary,runSummaryIdentity:complete.runSummaryIdentity,finalMediaPass:complete.finalMediaPass,semanticQa:complete.semanticQa,semanticReviewSheet:complete.semanticQa?.reviewSheet,visualQa:complete.visualQa,metadata:complete.metadata,standardsAudit:complete.standardsAudit,final:complete.final,executionMap:complete.executionMap}))if(value)assertBinding(root,value,label);
  validateRightsPacket(root,episode,readJson(root,DELIVERY_FILES.metadata));validateFinalMediaPass(root,episode);return complete;
}
