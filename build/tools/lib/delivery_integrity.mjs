// Pure, filesystem-rooted integrity checks shared by S26-S30 and their synthetic tests.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { validateAudioMetrics } from "./audio_qa.mjs";
import { loadChannelStandards, evaluatePackagingStandards } from "./channel_standards.mjs";
import {readJson as readSharedJson, writeJson} from "./files.mjs";
import {inspectProfileProbe, loadDeliveryProfile} from "./delivery_profiles.mjs";
import {FINAL_WATCHTHROUGH_PASS, validateFinalWatchthroughBundle} from "./final_watchthrough.mjs";
import {validateCurrentAssetClosure, validateUploadMaster} from "./final_media_audit.mjs";
import {validateEpisodeMediaPurgeReceipt} from "./episode_media_retention.mjs";
import {packagingPatternsRelativePath, validatePackagingPatterns, validatePatternBoundTitles} from "./youtube_packaging.mjs";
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
export const readJson = (root, relative) => readSharedJson(fullPath(root,relative));
export const requireFile = (root, relative) => { if(!fs.existsSync(fullPath(root,relative))) throw new Error(`missing required evidence: ${relative}`); };
export const binding = (root, relative) => ({path:relative,sha256:sha256File(root,relative)});
export function assertBinding(root, value, label) {
  if(!value?.path || !/^[a-f0-9]{64}$/i.test(String(value.sha256||""))) throw new Error(`${label} binding is malformed`);
  requireFile(root,value.path);
  if(sha256File(root,value.path)!==value.sha256) throw new Error(`${label} changed after it was bound`);
}
export function atomicJson(root, relative, doc) {
  const output=fullPath(root,relative);
  writeJson(output,doc);}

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
function currentPipelinePointer(root, episode) {
  const file = fullPath(root, `build/runtime/pipeline/${episode}/current.json`);
  if (!fs.existsSync(file)) return null;
  const pointer = JSON.parse(fs.readFileSync(file, "utf8"));
  if (pointer.schemaVersion !== "PipelinePointerV1" || pointer.episodeId !== episode || !pointer.jobId || !pointer.runId || !pointer.runConfigPath || !/^(?:sha256:)?[a-f0-9]{64}$/.test(pointer.runConfigHash || "")) throw new Error("current P pipeline pointer is malformed");
  const runConfigPath=fullPath(root,pointer.runConfigPath),runConfigHash=pointer.runConfigHash.replace(/^sha256:/,"");
  if(!fs.existsSync(runConfigPath)||sha256Buffer(fs.readFileSync(runConfigPath))!==runConfigHash)throw new Error("current P RunConfig bytes do not match the pointer");
  const runConfig=JSON.parse(fs.readFileSync(runConfigPath,"utf8"));if(runConfig.runId!==pointer.runId||runConfig.episodeId!==episode)throw new Error("current P RunConfig identity is stale");
  return pointer;
}
export function validateRunSummaryIdentity(root, episode) {
  const summary=DELIVERY_FILES.summary,identityFile=DELIVERY_FILES.identity; requireFile(root,summary);requireFile(root,identityFile);
  const identity=readJson(root,identityFile),summarySha=sha256File(root,summary);
  const pointer=currentPipelinePointer(root,episode);
  if(pointer){
    const graphFile="build/render_graph.json",chapterFile=`videos/${episode}/chapters/render_manifest.json`,assemblyFile=`build/runtime/pipeline/${episode}/runs/${pointer.runId}/delivery/assembly.json`,receiptFile=`build/runtime/pipeline/${episode}/receipts/P12.json`;
    requireFile(root,graphFile);requireFile(root,chapterFile);requireFile(root,assemblyFile);
    const graph=readJson(root,graphFile),chapters=readJson(root,chapterFile),assembly=readJson(root,assemblyFile);
    const graphHash=graph.graphHash,chapterManifestHash=sha256File(root,chapterFile),assemblyHash=sha256File(root,assemblyFile);
    if(assembly.schemaVersion!=="PAssemblyIdentityV1"||assembly.episodeId!==episode||assembly.stage!=="P12"||assembly.runId!==pointer.runId||identity.episodeId!==episode||identity.stage!=="P12"||identity.runId!==pointer.runId||identity.stageRunId!==assembly.stageRunId||identity.assemblyRunId!==assembly.assemblyRunId||identity.graphHash!==graphHash||assembly.graphHash!==graphHash||identity.chapterManifestHash!==chapterManifestHash||assembly.chapterManifestHash!==chapterManifestHash||identity.summaryHash!==summarySha||assembly.summaryHash!==summarySha||identity.classification!=="fresh-final-pass"||identity.finalHash!==assembly.finalHash||chapters.episodeId!==episode||chapters.runId!==pointer.runId||chapters.renderGraphHash!==graphHash) throw new Error("RUN_SUMMARY is not bound to the current P12 pipeline run, graph, and chapter manifest");
    if(fs.existsSync(fullPath(root,receiptFile))){const p12=readJson(root,receiptFile),row=p12.outputs?.find(item=>item.role==="assembly");if(p12.episodeId!==episode||p12.jobId!==pointer.jobId||p12.runId!==pointer.runId||p12.stageId!=="P12"||p12.gate?.status!=="PASS"||p12.stageRunId!==assembly.stageRunId||row?.path!==assemblyFile||row.sha256!==assemblyHash)throw new Error("committed P12 receipt does not bind its assembly identity");}
    return {identity,summarySha,classified:{classification:"fresh-final-pass",next:"P13"},pipeline:pointer};
  }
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
function validateFinalMediaPass(root,episode,{purgeReceipt=null}={}){
  const media=readJson(root,DELIVERY_FILES.media),final=String(media.final||"").replaceAll("\\","/");
  if(media.episode!==episode||!final||!fs.existsSync(fullPath(root,final))||media.finalSha256!==sha256File(root,final))throw new Error("final_media_pass does not bind the current final MP4");
  if(media.audio?.ownership==="P11_CHAPTER_RENDER"){
    const pointer=currentPipelinePointer(root,episode),mix={path:media.audio.mixAttestation,sha256:media.audio.mixAttestationSha256};
    assertBinding(root,mix,"chapter-owned audio continuity attestation");
    const attestation=readJson(root,mix.path);
    if(!pointer||attestation.schemaVersion!==2||attestation.episode!==episode||attestation.pipelineRunId!==pointer.runId||attestation.runId!==media.runId||attestation.stageRunId!==media.runId||attestation.ownership!=="P11_CHAPTER_RENDER"||attestation.outputSha256!==media.finalSha256||attestation.continuity!=="byte-identical-chapter-owned-audio"||attestation.cueMixAppliedInP11!==true||attestation.additionalCueMixApplied!==false||!Array.isArray(attestation.audioStreams)||!attestation.audioStreams.length)throw new Error("P12 chapter-owned audio continuity evidence is missing, stale, or indicates a second mix");
    if(media.audio.narrationContinuity!=="byte-identical-concat"||media.audio.p09CueMixing!=="applied-once-in-P11"||!Array.isArray(media.audio.chapterAudio)||!media.audio.chapterAudio.length)throw new Error("P12 audio ownership does not bind P09 cue application and the P11 chapter audio set");
    const concatPath=media.concatManifest,concatSha=media.concatManifestSha256;
    assertBinding(root,{path:concatPath,sha256:concatSha},"P12 chapter concat manifest");
    const concat=readJson(root,concatPath),rows=media.audio.chapterAudio;
    if(concat.episode!==episode||concat.runId!==media.runId||concat.orderedChapterIds?.length!==rows.length||concat.entries?.length!==rows.length||concat.entries.some((entry,index)=>entry.file!==rows[index].path||entry.sha256!==rows[index].sha256))throw new Error("P12 chapter-owned audio set does not match the frozen P11 concat inputs");
    const pointerPath=`build/runtime/pipeline/${episode}/runs/${pointer.runId}/finalization/run_media_purge.json`,purgeFile=fullPath(root,pointerPath);
    const tombstones=fs.existsSync(purgeFile)?(readJson(root,pointerPath).artifacts||[]):[];
    for(const row of rows){
      const file=fullPath(root,row.path);
      if(fs.existsSync(file)){if(sha256File(root,row.path)!==row.sha256)throw new Error(`P12 chapter audio changed after mix: ${row.path}`);}
      else if(!tombstones.some(item=>item.path===row.path&&item.sha256===row.sha256))throw new Error(`P12 chapter audio is missing without a current P13 tombstone: ${row.path}`);
    }
    const profileEntry=loadDeliveryProfile(root),profile={...profileEntry.profile,id:profileEntry.id,sha256:profileEntry.sha256};
    if(media.deliveryProfile?.id!==profileEntry.id||media.deliveryProfile?.path!==profileEntry.path||media.deliveryProfile?.sha256!==profileEntry.sha256)throw new Error("final_media_pass is not bound to the current approved delivery profile");
    const qa=media.finalFileQa,metrics=qa?.metrics;
    if(qa?.schemaVersion!==1||qa.status!=="PASS"||qa.finalSha256!==media.finalSha256||qa.profileSha256!==profileEntry.sha256||metrics?.ok!==true||metrics?.cadence?.constantFrameRate!==true||metrics?.audioMetrics?.clipping!==false||metrics?.textOverflow?.status!=="PASS"||metrics?.textOverflow?.finalSha256!==media.finalSha256||!Array.isArray(metrics.blackRunsSeconds)||!Array.isArray(metrics.freezeRunsSeconds))throw new Error("final-file QA is missing, failed, or stale");
    if(metrics.blackRunsSeconds.some(value=>Number(value)>profile.quality.maximumBlackRunSeconds+0.001)||metrics.freezeRunsSeconds.some(value=>Number(value)>profile.quality.maximumFreezeRunSeconds+0.001))throw new Error("final-file QA records black frames or freezes beyond profile thresholds");
    const observedProbe={format:metrics.probe?.format,streams:[metrics.probe?.video,metrics.probe?.audio].filter(Boolean)},profileProbe=inspectProfileProbe(observedProbe,profile);
    if(!profileProbe.ok)throw new Error(`final-file ffprobe evidence does not meet the current delivery profile: ${profileProbe.issues.join("; ")}`);
    return {media,final,attestation,mix,music:null,sfx:null,profile:profileEntry,uploadMaster:media.uploadMaster||null,watchthrough:null};
  }
  const mix={path:media.audio?.mixAttestation,sha256:media.audio?.mixAttestationSha256},music={path:media.audio?.musicManifest,sha256:media.audio?.musicManifestSha256},sfx={path:media.audio?.sfxManifest,sha256:media.audio?.sfxManifestSha256};assertBinding(root,mix,"audio mix attestation");assertBinding(root,music,"music manifest");assertBinding(root,sfx,"SFX manifest");
  const attestation=readJson(root,mix.path);if(attestation.episode!==episode||attestation.outputSha256!==media.finalSha256||attestation.musicManifest!==music.path||attestation.musicManifestSha256!==music.sha256||attestation.sfxManifest!==sfx.path||attestation.sfxManifestSha256!==sfx.sha256)throw new Error("audio mix attestation does not bind the current final and audio manifests");
  if(attestation.sotManifest){assertBinding(root,{path:attestation.sotManifest,sha256:attestation.sotManifestSha256},"SOT manifest");for(const clip of attestation.sotClips||[])assertBinding(root,{path:clip.path,sha256:clip.sha256},`SOT audio ${clip.id||"unknown"}`);}
  if (attestation.audioQa) { assertBinding(root, attestation.audioQa, "audio QA"); validateAudioMetrics(readJson(root, attestation.audioQa.path)); }
  for(const row of attestation.files||[])assertBinding(root,row,`audio source ${row.cueId||"unknown"}`);
  const profileEntry=loadDeliveryProfile(root),profile={...profileEntry.profile,id:profileEntry.id,sha256:profileEntry.sha256};
  if(media.deliveryProfile?.id!==profileEntry.id||media.deliveryProfile?.path!==profileEntry.path||media.deliveryProfile?.sha256!==profileEntry.sha256)throw new Error("final_media_pass is not bound to the current approved delivery profile");
  const qa=media.finalFileQa,metrics=qa?.metrics;
  if(qa?.schemaVersion!==1||qa.status!=="PASS"||qa.finalSha256!==media.finalSha256||qa.profileSha256!==profileEntry.sha256||metrics?.ok!==true||metrics?.cadence?.constantFrameRate!==true||metrics?.audioMetrics?.clipping!==false||metrics?.textOverflow?.status!=="PASS"||metrics?.textOverflow?.finalSha256!==media.finalSha256||!Array.isArray(metrics.blackRunsSeconds)||!Array.isArray(metrics.freezeRunsSeconds))throw new Error("final-file QA is missing, failed, or stale");
  if(metrics.blackRunsSeconds.some(value=>Number(value)>profile.quality.maximumBlackRunSeconds+0.001)||metrics.freezeRunsSeconds.some(value=>Number(value)>profile.quality.maximumFreezeRunSeconds+0.001))throw new Error("final-file QA records black frames or freezes beyond profile thresholds");
  const observedProbe={format:metrics.probe?.format,streams:[metrics.probe?.video,metrics.probe?.audio].filter(Boolean)};
  const profileProbe=inspectProfileProbe(observedProbe,profile);
  if(!profileProbe.ok)throw new Error(`final-file ffprobe evidence does not meet the current delivery profile: ${profileProbe.issues.join("; ")}`);
  const closure=qa.assetClosure,concatFile=`build/concat_manifest_${episode}.json`;
  assertBinding(root,{path:closure?.manifest,sha256:closure?.manifestSha256},"final concat asset closure");
  if(closure.manifest!==concatFile||Number(closure.chapterCount)<1)throw new Error("final-file QA has no complete current concat asset closure");
  const currentClosure=validateCurrentAssetClosure({root,episode,mediaPass:media,profile});
  if(!currentClosure.ok)throw new Error(`final-file QA asset closure changed after S28: ${currentClosure.errors.join("; ")}`);
  const watchthrough=validateFinalWatchthroughBundle({root,episode,finalSha256:media.finalSha256,purgedFrameHashes:purgeReceipt?.purgedFrameHashes||{}});
  if(qa.finalWatchthrough?.path!==FINAL_WATCHTHROUGH_PASS||qa.finalWatchthrough?.sha256!==watchthrough.passSha256||qa.finalWatchthrough?.sampleCount!==watchthrough.pass.sampleCount)throw new Error("final-file QA is not bound to the current independent final watch-through pass");
  if(metrics.textOverflow.sampleCount!==watchthrough.pass.sampleCount||metrics.textOverflow.reviewSha256!==watchthrough.reviewSha256||metrics.cadence.packetFrameCount!==Number(metrics.probe?.video?.nb_read_frames))throw new Error("final-file QA text-overflow or packet-cadence evidence is incomplete");
  const upload=media.uploadMaster,uploadFile=`videos/${episode}/${episode}_UPLOAD_1440P.mp4`,uploadFull=fullPath(root,uploadFile),uploadExists=fs.existsSync(uploadFull),purgedUpload=purgeReceipt?.expectedArtifacts?.some(row=>row.path===uploadFile&&row.sha256===upload?.sha256)===true;
  if(upload?.path!==uploadFile||upload?.sourceSha256!==media.finalSha256||upload?.profileSha256!==profileEntry.sha256||! /^[a-f0-9]{64}$/i.test(String(upload?.sha256||"")))throw new Error("1440p upload master is missing, stale, or not bound to the current 1080p final");
  if(uploadExists){
    if(upload.sha256!==sha256File(root,uploadFile)||Number(upload.bytes)!==fs.statSync(uploadFull).size)throw new Error("1440p upload master bytes changed after QA");
    const checkedUpload=validateUploadMaster({root,episode,outputFile:uploadFull,sourceSha256:upload.sourceSha256,profile,probe:upload.probe});
    if(checkedUpload.sha256!==upload.sha256||checkedUpload.profileSha256!==profileEntry.sha256)throw new Error("1440p upload master profile evidence is stale");
  }else{
    if(!purgedUpload)throw new Error("1440p upload master is missing without a current S30 purge receipt");
    const storedProbe=inspectProfileProbe(upload.probe,profile,{uploadMaster:true});
    if(!storedProbe.ok||Number(upload.videoBitRateKbps)<profile.uploadMaster.videoBitRateKbps*0.8||Number(upload.videoBitRateKbps)>profile.uploadMaster.videoBitRateKbps*1.2)throw new Error("purged 1440p upload master lacks current profile-conformance evidence");
  }
  return {media,final,attestation,mix,music,sfx,profile:profileEntry,uploadMaster:{path:uploadFile,sha256:upload.sha256,sourceSha256:upload.sourceSha256,profileSha256:upload.profileSha256},watchthrough};
}
function validateRightsPacket(root,episode,meta){
  if(meta?.episode!==episode)throw new Error("metadata package does not bind the current episode's dispute packet");
  const rightsJson=meta.disputePacket?.json,rightsMarkdown=meta.disputePacket?.markdown;
  assertBinding(root,rightsJson,"YouTube dispute packet JSON");assertBinding(root,rightsMarkdown,"YouTube dispute packet Markdown");
  const rightsPacket=readJson(root,rightsJson.path);
  if(rightsPacket.episode!==episode||!Array.isArray(rightsPacket.clips)||rightsPacket.clips.length!==meta.disputePacket.clipCount)throw new Error("YouTube dispute packet is malformed, episode-mismatched, or stale");
  return {json:rightsJson,markdown:rightsMarkdown,clipCount:rightsPacket.clips.length};
}
function validatePackagingOutputs(root,episode,finalSha256,meta,media){
  const pack=meta?.packaging;
  if(pack?.schemaVersion!==1||pack?.captions?.accuracy?.status!=="PASS"||Number(pack.captions.accuracy.score)<Number(pack.captions.accuracy.minimumScore)||Number(pack.captions.cueCount)<1)throw new Error("SRT/VTT caption package is incomplete or failed its script accuracy check");
  const profile=readJson(root,"build/intelligence/channel_profile.json"),patternsPath=packagingPatternsRelativePath(profile);
  requireFile(root,patternsPath);
  const patterns=readJson(root,patternsPath),patternData=validatePackagingPatterns(patterns,{nicheId:profile.niche_id}),patternSha=sha256File(root,patternsPath);
  const patternBinding={path:patternsPath,sha256:patternSha,nicheId:profile.niche_id};
  const packagePatternBinding=pack.packagingPatterns;
  if(packagePatternBinding?.path!==patternBinding.path||packagePatternBinding?.sha256!==patternBinding.sha256||packagePatternBinding?.nicheId!==patternBinding.nicheId)throw new Error("S28 packaging evidence is not bound to the current channel pattern research");
  const expected={
    srt:`videos/${episode}/${episode}.srt`,vtt:`videos/${episode}/${episode}.vtt`,chapters:`videos/${episode}/chapters.json`,
    endScreen:`videos/${episode}/end_screen.json`,cards:`videos/${episode}/cards.json`,youtubeMetadata:`videos/${episode}/youtube_metadata.json`,
    thumbnailPackage:`videos/${episode}/thumbnails/package.json`,rightsJson:`videos/${episode}/rights/rights_packet.json`,rightsMarkdown:`videos/${episode}/rights/rights_packet.md`,
    creditsMarkdown:`videos/${episode}/delivery/credits.md`,creditsDocx:`videos/${episode}/delivery/credits.docx`,pinnedCommentDraft:`videos/${episode}/delivery/pinned_comment_draft.md`,
  };
  const bindings={srt:pack.captions.srt,vtt:pack.captions.vtt,chapters:pack.chapters,endScreen:pack.endScreen,cards:pack.cards,youtubeMetadata:pack.youtubeMetadata,thumbnailPackage:pack.thumbnailPackage,rightsJson:pack.rightsPacket?.json,rightsMarkdown:pack.rightsPacket?.markdown,creditsMarkdown:pack.creditsDocuments?.markdown,creditsDocx:pack.creditsDocuments?.docx,pinnedCommentDraft:pack.creditsDocuments?.pinnedCommentDraft};
  for(const [key,bindingValue] of Object.entries(bindings)){
    if(bindingValue?.path!==expected[key])throw new Error(`packaging ${key} path does not match the current episode contract`);
    assertBinding(root,bindingValue,`YouTube ${key}`);
  }
  if(meta.srtSha256!==pack.captions.srt.sha256||meta.vttSha256!==pack.captions.vtt.sha256||meta.youtubeSha256!==sha256File(root,`videos/${episode}/YOUTUBE.md`))throw new Error("SRT/VTT/YouTube description hashes do not match the packaging pass");
  const srt=fs.readFileSync(fullPath(root,expected.srt),"utf8"),vtt=fs.readFileSync(fullPath(root,expected.vtt),"utf8");
  const srtCount=(srt.match(/^\d+$/gm)||[]).length,vttCount=(vtt.match(/^\d{2}:\d{2}:\d{2}\.\d{3} --> /gm)||[]).length;
  if(!srtCount||srtCount!==vttCount||srtCount!==Number(pack.captions.cueCount)||!vtt.startsWith("WEBVTT\n"))throw new Error("SRT and VTT cues are malformed or do not match the bound caption count");
  const chapters=readJson(root,expected.chapters),rows=chapters.chapters;
  if(chapters.episode!==episode||chapters.finalSha256!==finalSha256||!Array.isArray(rows)||!rows.length||rows[0].startSec!==0||rows[0].timestamp!=="0:00")throw new Error("YouTube chapters are missing, stale, or do not begin at 0:00");
  const chapterTitles=rows.map(row=>String(row.title||"").trim().toLocaleLowerCase());
  if(rows.some((row,index)=>!row.title||!Number.isFinite(Number(row.startSec))||(index>0&&Number(row.startSec)-Number(rows[index-1].startSec)<10))||new Set(chapterTitles).size!==rows.length)throw new Error("YouTube chapters contain an empty/duplicate title or starts less than ten seconds apart");
  const screen=readJson(root,expected.endScreen),duration=Number(screen.durationSec);
  if(screen.episode!==episode||screen.finalSha256!==finalSha256||!Number.isFinite(duration)||Math.abs(Number(screen.window?.startSec)-(duration-20))>0.002||Number(screen.window?.endSec)!==duration||Number(screen.window?.durationSec)!==20||screen.safeZoneVisualReviewRequired!==true)throw new Error("last-twenty-second end-screen safe-zone plan is missing or stale");
  if(!Array.isArray(screen.reservedSlots)||!screen.reservedSlots.length||screen.reservedSlots.some(slot=>![slot.x,slot.y,slot.width,slot.height].every(Number.isFinite)||slot.x<0||slot.y<0||slot.width<=0||slot.height<=0||slot.x+slot.width>1||slot.y+slot.height>1))throw new Error("end-screen slots escape the normalized safe frame");
  const cards=readJson(root,expected.cards);
  if(cards.episode!==episode||cards.finalSha256!==finalSha256||!Array.isArray(cards.recommended)||cards.destinationBindingRequired!==true||cards.recommended.some(row=>!Number.isFinite(Number(row.atSec))||Number(row.atSec)<0||Number(row.atSec)>=duration-20||row.destinationId!==null&&typeof row.destinationId!=="string"))throw new Error("YouTube cards plan is malformed or falls inside the reserved end-screen window");
  const seo=readJson(root,expected.youtubeMetadata);
  if(seo.episode!==episode||seo.finalSha256&&seo.finalSha256!==finalSha256||!seo.language||seo.language!==seo.locale||!String(seo.description||"").trim()||!Array.isArray(seo.tags)||!seo.tags.length||!Array.isArray(seo.hashtags)||!seo.hashtags.length||!Array.isArray(seo.thumbnailVariants)||seo.thumbnailVariants.length!==3||typeof seo.captionDelivery?.burnedInCaptions!=="boolean")throw new Error("YouTube SEO metadata is incomplete or not bound to this package");
  if(Boolean(pack.captions.burnedIn)!==seo.captionDelivery.burnedInCaptions||seo.captionDelivery.srt!==true||seo.captionDelivery.vtt!==true||!String(seo.captionDelivery.keyTermEmphasis||"").trim())throw new Error("caption delivery policy does not match the packaged SRT/VTT and channel profile");
  if(JSON.stringify(seo.packagingPatterns)!==JSON.stringify(patternBinding))throw new Error("SEO metadata is missing its proven title-pattern binding");
  const creditPack=pack.creditsDocuments,creditsMarkdown=fs.readFileSync(fullPath(root,expected.creditsMarkdown),"utf8"),pinnedComment=fs.readFileSync(fullPath(root,expected.pinnedCommentDraft),"utf8"),creditsDocx=fs.readFileSync(fullPath(root,expected.creditsDocx));
  if(!creditPack||Number(creditPack.clipCount)<0||Number(creditPack.inDescription)+Number(creditPack.inPinnedComment)!==Number(creditPack.clipCount)||Number(creditPack.inDescription)!==Number(seo.sourceCredits?.includedCount)||Number(creditPack.inPinnedComment)!==Number(seo.sourceCredits?.overflowCount)||Number(seo.sourceCredits?.maxChars)!==5000||seo.description.length>5000||!seo.description.includes("## Sources & credits")||!creditsMarkdown.includes("Sources and credits")||creditsDocx.subarray(0,2).toString("ascii")!=="PK"||creditsPackHasOverflow(creditPack)!==pinnedComment.includes("## Sources & credits"))throw new Error("source credits metadata, delivery documents, or pinned-comment overflow are incomplete or inconsistent");
  const creditLines=creditsMarkdown.split(/\r?\n/).filter(line=>/^## \d{2}:\d{2}:\d{2}\.\d{3}-/.test(line));
  if(creditLines.length!==Number(creditPack.clipCount))throw new Error("credits.md does not contain one timestamped source row per credited excerpt");
  const provenTitles=validatePatternBoundTitles(seo.titleVariants,patterns);
  if(patternData.keywordSet.size===0||seo.tags.some(tag=>!patternData.keywordSet.has(String(tag).toLocaleLowerCase()))||![...patternData.keywordSet].some(keyword=>seo.description.toLocaleLowerCase().includes(keyword)))throw new Error("SEO metadata does not use measured channel keyword research");
  const measuredHashtags=new Set([...patternData.keywordSet].map(value=>`#${String(value).toLocaleLowerCase().replace(/[^a-z0-9]/g,"")}`));
  if(!Array.isArray(seo.hashtags)||seo.hashtags.some(tag=>!measuredHashtags.has(String(tag).toLocaleLowerCase())))throw new Error("SEO hashtags are not channel-measured keywords");
  const thumbnails=readJson(root,expected.thumbnailPackage),thumbnailRows=thumbnails.thumbnails||[];
  if(thumbnails.schemaVersion!==3||thumbnails.episode!==episode||thumbnailRows.length!==3||new Set(thumbnailRows.map(row=>row.concept)).size!==3||thumbnailRows.some(row=>row.width!==1280||row.height!==720||row.format!=="jpeg"||row.legibleAt168x94!==true||!row.sha256)||JSON.stringify(thumbnails.packagingPatterns)!==JSON.stringify(patternBinding))throw new Error("thumbnail package does not contain three verified, mobile-legible, pattern-bound concepts");
  const patternById=new Map(patterns.patterns.map(row=>[row.id,row]));
  const expectedLayouts={"object-hero":"A","contrast-versus":"B","text-led-curiosity":"C"};
  if(new Set(thumbnailRows.map(row=>row.patternId)).size!==3||thumbnailRows.some(row=>{const pattern=patternById.get(row.patternId),sourceIds=row.sourceVideoIds;return !pattern||row.concept!==pattern.thumbnailAnatomy.composition||row.layout!==expectedLayouts[row.concept]||JSON.stringify(row.patternAnatomy)!==JSON.stringify(pattern.thumbnailAnatomy)||!Array.isArray(sourceIds)||!sourceIds.length||sourceIds.some(id=>!pattern.sourceVideos.some(source=>source.videoId===id))||String(row.text||"").trim().split(/\s+/u).length>pattern.thumbnailAnatomy.textWordCountMax||Number(row.keyWordContrast)<4.5||Number(row.textWidthRatio)<.4||Number(row.textWidthRatio)>.55||row.subjectTextOverlap!==false||row.textGraphicOverlap!==false||JSON.stringify(row.patternRef)!==JSON.stringify(patternBinding)}))throw new Error("thumbnail concept does not match its measured pattern anatomy or source");
  const heroFrames=Array.isArray(thumbnails.episodeHeroFrames)?thumbnails.episodeHeroFrames:[];
  if(!heroFrames.length&&!thumbnails.generatedBackground)throw new Error("thumbnail concepts are not derived from a locked episode hero or approved generated image");
  for(const hero of heroFrames){const file=fullPath(root,hero.file);if(!fs.existsSync(file)||sha256File(root,hero.file)!==hero.sha256)throw new Error(`thumbnail hero frame changed after storyboard lock: ${hero.file}`);}
  for(const row of thumbnailRows){
    const image=fullPath(root,row.path);if(sha256File(root,row.path)!==row.sha256)throw new Error(`thumbnail image is stale: ${row.path}`);
    if(row.heroBeatId&&!heroFrames.some(hero=>hero.file===row.source&&hero.beatId===row.heroBeatId))throw new Error(`thumbnail variant is not bound to a locked hero frame: ${row.variantId}`);
    if(!row.heroBeatId&&(!thumbnails.generatedBackground||row.source!==thumbnails.generatedBackground.file||!thumbnails.generatedBackground.reviewAttestation))throw new Error(`thumbnail variant lacks a locked hero frame or reviewed generated source: ${row.variantId}`);
  }
  const rights=readJson(root,expected.rightsJson);
  if(rights.episode!==episode||rights.finalSha256!==finalSha256||!Array.isArray(rights.assets)||rights.status!==pack.rightsPacket.status||rights.publishable!==true||rights.unresolvedAssetIds?.length)throw new Error("delivery rights packet has unresolved, incomplete, or stale asset evidence");
  for(const bindingValue of rights.manifestBindings||[])assertBinding(root,bindingValue,"rights source manifest");
  const measuredDuration=Number(media.durationSec??media.ffprobe?.format?.duration??media.probe?.durationSec);
  if(Number.isFinite(measuredDuration)&&Math.abs(Number(chapters.totalDurationSec)-measuredDuration)>0.5)throw new Error("YouTube chapter duration does not reconcile with final media duration");
  return {bindings:pack,captionCueCount:srtCount,chapterCount:rows.length,cardCount:cards.recommended.length,thumbnailConcepts:thumbnailRows.map(row=>row.concept),provenTitleCount:provenTitles.length,packagingPatterns:patternBinding,rightsStatus:rights.status,rightsPublishable:rights.publishable};
}

function creditsPackHasOverflow(pack){return Number(pack?.inPinnedComment||0)>0;}
function validateP12DeliveryPackage(root,episode,finalSha256){
  const pointer=currentPipelinePointer(root,episode);
  if(!pointer)return null;
  const relative=`build/runtime/pipeline/${episode}/runs/${pointer.runId}/delivery/package.json`;
  requireFile(root,relative);
  const value=readJson(root,relative),roles=["metadata","chapters","thumbnails","standards","semanticQa","visualQa","actualMediaReviews","finalWatchthrough","finalWatchthroughReview","uploadMaster","rightsJson","rightsMarkdown","creditsMarkdown","creditsDocx","pinnedCommentDraft"];
  if(value.schemaVersion!=="P12DeliveryPackageV1"||value.episodeId!==episode||value.runId!==pointer.runId||value.stageRunId!==value.producerIdentity?.sessionId||value.finalSha256!==finalSha256)throw new Error("P12 delivery package is stale or not bound to the current run and final");
  for(const role of roles){const item=value.artifacts?.[role];if(!item?.path||!/^[a-f0-9]{64}$/i.test(String(item.sha256||"")))throw new Error(`P12 delivery package lacks current ${role} evidence`);
    if(role==="uploadMaster"&&!fs.existsSync(fullPath(root,item.path))){
      const retentionPath=`build/retention/receipts/${episode}.json`,media=readJson(root,DELIVERY_FILES.media);
      if(!fs.existsSync(fullPath(root,retentionPath))||readJson(root,retentionPath).status!=="PURGED"||media.uploadMaster?.sha256!==item.sha256)throw new Error("P12 upload-master package artifact is missing without current purge evidence");
    }else assertBinding(root,item,`P12 ${role}`);
  }
  const metadata=readJson(root,value.artifacts.metadata.path),chapters=readJson(root,value.artifacts.chapters.path),thumbnail=readJson(root,value.artifacts.thumbnails.path),watchthrough=readJson(root,value.artifacts.finalWatchthrough.path),watchReview=readJson(root,value.artifacts.finalWatchthroughReview.path),semantic=readJson(root,value.artifacts.semanticQa.path),visual=readJson(root,value.artifacts.visualQa.path),actualReviews=readJson(root,value.artifacts.actualMediaReviews.path),media=readJson(root,DELIVERY_FILES.media);
  if(metadata.status!=="PASS"||metadata.episode!==episode||metadata.pipelineRunId!==pointer.runId||metadata.runId!==value.stageRunId||metadata.stageRunId!==value.stageRunId||metadata.finalSha256!==finalSha256||chapters.runId!==pointer.runId||chapters.episodeId!==episode||thumbnail.runId!==pointer.runId||thumbnail.producerRunId!==value.stageRunId||
      watchthrough.episode!==episode||watchthrough.status!=="PASS"||watchthrough.runId!==pointer.runId||watchthrough.pipelineRunId!==pointer.runId||!watchthrough.stageRunId||watchthrough.finalSha256!==finalSha256||watchthrough.producerRunId===watchReview.reviewerRunId||
      semantic.schemaVersion!=="P12SemanticQaV1"||semantic.episode!==episode||semantic.runId!==pointer.runId||semantic.status!=="PASS"||semantic.finalSha256!==finalSha256||
      semantic.reviewerIdentity?.sessionId===semantic.producerIdentity?.sessionId||visual.schemaVersion!=="P12VisualQaV1"||visual.episode!==episode||visual.runId!==pointer.runId||visual.status!=="PASS"||
      !Number.isInteger(visual.chapterCount)||visual.chapterCount<1||visual.reviewerIdentity?.sessionId===visual.producerIdentity?.sessionId||media.finalSha256!==finalSha256)throw new Error("P12 delivery package contains stale or dummy producer/reviewer evidence");
  const reviews=actualReviews.reviews||[];
  if(actualReviews.schemaVersion!=="P12ActualMediaReviewSetV1"||actualReviews.episodeId!==episode||actualReviews.runId!==pointer.runId||reviews.length!==2||
      reviews.some(row=>row.episodeId!==episode||row.runId!==pointer.runId||row.verdict!=="PASS"||row.route?.provider!=="codex-subscription"||row.route?.model!=="gpt-6-luna"||row.route?.reasoningEffort!=="high"||
        row.reviewerIdentity?.provider!=="codex-subscription"||row.reviewerIdentity?.model!=="gpt-6-luna"||!row.requestId||!row.responseId||!Array.isArray(row.observedMediaHashes)||!row.observedMediaHashes.length||
        row.producerIdentity?.sessionId===row.reviewerIdentity?.sessionId||row.producerIdentity?.requestId===row.reviewerIdentity?.requestId)||
      reviews[0].reviewerIdentity?.sessionId===reviews[1].reviewerIdentity?.sessionId||reviews[0].reviewerIdentity?.requestId===reviews[1].reviewerIdentity?.requestId)throw new Error("P12 actual-media review set is missing, stale, non-independent, or failed");
  return {path:relative,sha256:sha256File(root,relative),artifacts:value.artifacts};
}
export function validateDeliveryInputs(root, episode) {
  const routed=validateRoute(root,episode),expectedNext=routed.pipeline?"P13":"S28";if(routed.route.classification!=="fresh-final-pass"||routed.route.next!==expectedNext)throw new Error(`delivery verification requires fresh-final-pass -> ${expectedNext} route`);
  for(const f of [DELIVERY_FILES.media,DELIVERY_FILES.metadata,DELIVERY_FILES.map,...(routed.pipeline?[]:[DELIVERY_FILES.semantic,DELIVERY_FILES.visual])])requireFile(root,f);
  const finalMedia=validateFinalMediaPass(root,episode),{media,final}=finalMedia;
  const p12Package=validateP12DeliveryPackage(root,episode,media.finalSha256);
  const semantic=p12Package?{pass:readJson(root,p12Package.artifacts.semanticQa.path),passFile:p12Package.artifacts.semanticQa.path,sheetFile:p12Package.artifacts.actualMediaReviews.path}:validateSemantic(root,episode);
  const visual=p12Package?readJson(root,p12Package.artifacts.visualQa.path):validateVisual(root,episode,sha256File(root,DELIVERY_FILES.semantic));
  const meta=readJson(root,DELIVERY_FILES.metadata);
  if(meta.episode!==episode||meta.finalSha256!==media.finalSha256||!meta.transcriptSha256||!meta.youtubeSha256||!meta.srtSha256)throw new Error("metadata package is failed, incomplete, or not bound to current final");
  validateRightsPacket(root,episode,meta);
  const packaging=validatePackagingOutputs(root,episode,media.finalSha256,meta,media);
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
  return {routed,media,semantic,visual,meta,final,packaging,standardsAudit,packagingStandards,standardsInputs,p12Package,audioMix:finalMedia.mix,musicManifest:finalMedia.music,sfxManifest:finalMedia.sfx,uploadMaster:finalMedia.uploadMaster,watchthrough:finalMedia.watchthrough};
}
export function validateFinalization(root, episode) {
  const verify=readJson(root,DELIVERY_FILES.verification);if(verify.episode!==episode||verify.status!=="delivery-verified"||!verify.assemblyRunId)throw new Error("delivery verification is not valid for this episode");
  for(const [label,value] of Object.entries({route:verify.route,runSummary:verify.runSummary,runSummaryIdentity:verify.runSummaryIdentity,finalMediaPass:verify.finalMediaPass,semanticQa:verify.semanticQa,semanticReviewSheet:verify.semanticQa?.reviewSheet,visualQa:verify.visualQa,metadata:verify.metadata,standardsAudit:verify.standardsAudit,uploadMaster:verify.uploadMaster,finalWatchthrough:verify.finalWatchthrough?.pass,finalWatchthroughReviewSheet:verify.finalWatchthrough?.reviewSheet,finalWatchthroughReview:verify.finalWatchthrough?.review,final:verify.final,executionMap:verify.executionMap}))if(value)assertBinding(root,value,label);
  const meta=readJson(root,DELIVERY_FILES.metadata),finalMedia=validateFinalMediaPass(root,episode),p12Package=validateP12DeliveryPackage(root,episode,finalMedia.media.finalSha256);
  validateRightsPacket(root,episode,meta);
  validatePackagingOutputs(root,episode,finalMedia.media.finalSha256,meta,finalMedia.media);
  if(p12Package&&JSON.stringify(verify.packaging?.p12Package)!==JSON.stringify(p12Package))throw new Error("P13 verification does not bind the current P12 producer package");
  if(JSON.stringify(verify.packaging?.bindings)!==JSON.stringify(meta.packaging))throw new Error("S28 verification does not bind the current caption, SEO, thumbnail, chapter, card, end-screen, and rights artifacts");
  return verify;
}
export function validateClose(root, episode,{purgeReceipt=null}={}) {
  const complete=readJson(root,DELIVERY_FILES.complete);if(complete.episode!==episode||complete.status!=="production-delivery-complete"||!complete.assemblyRunId)throw new Error("delivery completion is not current for this episode");
  const retainedPurge=purgeReceipt?validateEpisodeMediaPurgeReceipt({root,episode,completion:complete,receipt:purgeReceipt,deliveryCompleteSha256:sha256File(root,DELIVERY_FILES.complete)}):null;
  const bindings={deliveryVerification:complete.deliveryVerification,route:complete.route,runSummary:complete.runSummary,runSummaryIdentity:complete.runSummaryIdentity,finalMediaPass:complete.finalMediaPass,semanticQa:complete.semanticQa,semanticReviewSheet:complete.semanticQa?.reviewSheet,visualQa:complete.visualQa,metadata:complete.metadata,standardsAudit:complete.standardsAudit,uploadMaster:complete.uploadMaster,finalWatchthrough:complete.finalWatchthrough?.pass,finalWatchthroughReviewSheet:complete.finalWatchthrough?.reviewSheet,finalWatchthroughReview:complete.finalWatchthrough?.review,final:complete.final,executionMap:complete.executionMap};
  for(const [label,value] of Object.entries(bindings))if(value){if(label==="uploadMaster"&&!fs.existsSync(fullPath(root,value.path))&&retainedPurge?.expectedArtifacts?.some(row=>row.path===value.path&&row.sha256===value.sha256))continue;assertBinding(root,value,label);}
  const meta=readJson(root,DELIVERY_FILES.metadata),finalMedia=validateFinalMediaPass(root,episode,{purgeReceipt:retainedPurge}),p12Package=validateP12DeliveryPackage(root,episode,finalMedia.media.finalSha256);
  validateRightsPacket(root,episode,meta);
  validatePackagingOutputs(root,episode,finalMedia.media.finalSha256,meta,finalMedia.media);
  if(p12Package&&JSON.stringify(complete.packaging?.p12Package)!==JSON.stringify(p12Package))throw new Error("P13 completion does not retain the current P12 producer package binding");
  const verification=readJson(root,DELIVERY_FILES.verification);
  if(JSON.stringify(complete.packaging)!==JSON.stringify(verification.packaging)||JSON.stringify(complete.packaging?.bindings)!==JSON.stringify(meta.packaging))throw new Error("S30 completion does not retain the current S28 packaging bindings");
  return complete;
}
