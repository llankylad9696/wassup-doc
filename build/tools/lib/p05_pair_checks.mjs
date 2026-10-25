// P05 pair checks: source technical probe, transient materialization, preview transfer and the S13-S15 candidate check
// adapter. Split out of p_media_adapters.mjs (2026-10-23) so the P05 pair checkpoint identity (P05_PAIR_IMPLEMENTATION_FILES)
// binds only the code that decides a pair: EP001 P05 lost every checkpoint to four P04 planner edits in that file on one day.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {probeMediaTechnical,probeMediaTechnicalAsync} from "./media_probe.mjs";
import {hashFileCached} from "./media_process.mjs";
import {currentMediaUrl} from "./media_url_migrations.mjs";
import {indexRemoteVideoScenes,remoteVideoDurationMs} from "./remote_media.mjs";
import {loadMomentPolicy} from "./p05_moment_index.mjs";
import {runCandidateChecks, buildCandidateCheckContext} from "./candidate_checks.mjs";
import {contractHash, sha256} from "./provider_contracts.mjs";
import {validate as validateSchema} from "./schema_check.mjs";
import {buildPCheckedPair} from "./p_candidate_evidence.mjs";
import {validateProtectedContextAssessment} from "./provider_protected_context.mjs";
import {isFallbackRightsBasis, validateFairUseAdmission} from "./rights_licenses.mjs";
import {observeFairUseExcerptWindow} from "./fair_use_fallback.mjs";
import {p05RelevanceFromVisual} from "./p05_claude_judge.mjs";

const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

const probeMediaKind=kind=>({music:"audio",sfx:"audio","open-video":"video",still:"image",map:"image",document:"image",diagram:"image","open-photo":"image"})[kind]||kind;
const frameGeometryChecked=probe=>probe.status==="PASS"&&(!Number.isSafeInteger(probe.measured?.width)||probe.measured.width<1||!Number.isSafeInteger(probe.measured?.height)||probe.measured.height<1)?{...probe,status:"UNKNOWN",reason:"media probe did not measure positive frame geometry"}:probe;
/** W722: video and image probes run through the shared media process pool (P05 candidate preparation); other kinds as below. */
export async function probePSourceTechnicalAsync(options={}) {
  const mediaKind=probeMediaKind(options.kind);
  if(!["video","image"].includes(mediaKind))return probePSourceTechnical(options);
  return frameGeometryChecked(await probeMediaTechnicalAsync({file:options.file,contract:options.contract||{}}));
}
export function probePSourceTechnical({file,kind,contract={},qualification=null,sourceRefs=[]}={}) {
  const mediaKind=probeMediaKind(kind);
  if (["video","image","audio"].includes(mediaKind)) {
    const probed=probeMediaTechnical({file,contract}),probe=["video","image"].includes(mediaKind)?frameGeometryChecked(probed):probed;
    if(probe.status!=="PASS"||mediaKind!=="audio")return probe;
    const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../../.."),bundled=path.join(root,"node_modules","ffprobe-static","bin",process.platform,process.arch,`ffprobe${process.platform==="win32"?".exe":""}`),binary=process.env.FFPROBE_PATH||(fs.existsSync(bundled)?bundled:"ffprobe");
    const extra=spawnSync(binary,["-v","error","-show_entries","stream=sample_rate,channels,codec_name:format=duration,size","-of","json",path.resolve(file)],{encoding:"utf8",timeout:30000,shell:false});
    if(extra.error||extra.status!==0)return {...probe,status:"UNKNOWN",reason:"audio sample-rate/channel probe is unavailable",measured:{...probe.measured,sampleRateHz:null,channels:null}};
    try{const parsed=JSON.parse(extra.stdout||""),stream=(parsed.streams||[]).find(row=>row.codec_type==="audio")||(parsed.streams||[])[0],sampleRateHz=Number(stream?.sample_rate),channels=Number(stream?.channels);if(!Number.isSafeInteger(sampleRateHz)||sampleRateHz<1||!Number.isSafeInteger(channels)||channels<1)return {...probe,status:"UNKNOWN",reason:"audio probe omitted sample rate or channel count",measured:{...probe.measured,sampleRateHz:null,channels:null}};return {...probe,measured:{...probe.measured,sampleRateHz,channels}};}catch{return {...probe,status:"UNKNOWN",reason:"audio probe returned malformed stream metadata",measured:{...probe.measured,sampleRateHz:null,channels:null}};}
  }
  if (kind === "data") {
    try { const bytes=fs.readFileSync(file); const payload=JSON.parse(bytes.toString("utf8")); if(!payload||typeof payload!=="object"||Array.isArray(payload))return {status:"INVALID",reason:"data source is not a JSON object",evidenceRef:null}; const schema=qualification?.schema;if(!schema)return {status:"UNKNOWN",reason:"data source has no declared schema",evidenceRef:null};const errors=validateSchema(payload,schema);return errors.length?{status:"INVALID",reason:"data source fails its declared schema",evidenceRef:null}:{status:"PASS",measured:{fileSha256:crypto.createHash("sha256").update(bytes).digest("hex"),bytes:bytes.length},evidenceRef:{kind:"data-source",sha256:crypto.createHash("sha256").update(bytes).digest("hex"),source:sourceRefs[0]||"declared-source"}}; } catch { return {status:"UNKNOWN",reason:"data payload or schema is unavailable",evidenceRef:null}; }
  }
  if (kind === "model3d") {
    // A materialized 3D model is a binary glTF (GLB v2) or a glTF JSON asset; anything else is not a usable model file.
    try {
      const bytes=fs.readFileSync(file),sha256=crypto.createHash("sha256").update(bytes).digest("hex");
      if(bytes.length>=12&&bytes.toString("latin1",0,4)==="glTF"){const version=bytes.readUInt32LE(4);if(version!==2)return {status:"INVALID",reason:`GLB version ${version} is not supported`,evidenceRef:null};return {status:"PASS",measured:{format:"glb",version,bytes:bytes.length},evidenceRef:{kind:"model3d-source",sha256,source:sourceRefs[0]||null}};}
      const payload=JSON.parse(bytes.toString("utf8"));
      if(!payload?.asset?.version)return {status:"INVALID",reason:"glTF JSON has no asset.version",evidenceRef:null};
      return {status:"PASS",measured:{format:"gltf",version:String(payload.asset.version),bytes:bytes.length},evidenceRef:{kind:"model3d-source",sha256,source:sourceRefs[0]||null}};
    } catch { return {status:"INVALID",reason:"model file is neither GLB nor glTF JSON",evidenceRef:null}; }
  }
  if (kind === "designed") {
    if(!file||!path.resolve(file).startsWith(`${path.resolve(qualification?.materializationRoot||path.dirname(file))}${path.sep}`)||!fs.existsSync(file))return {status:"UNKNOWN",reason:"designed renderer input is missing or outside episode storage",evidenceRef:null};
    if(!qualification?.rendererHash||!qualification?.measuredGeometry)return {status:"UNKNOWN",reason:"designed source qualification or measured frame geometry is missing",evidenceRef:null};
    return {status:"PASS",measured:{rendererHash:qualification.rendererHash,geometry:qualification.measuredGeometry},evidenceRef:{kind:"designed-source",sha256:qualification.rendererHash,source:sourceRefs[0]||"qualified-renderer"}};
  }
  return {status:"UNKNOWN",reason:"source kind has no technical checker",evidenceRef:null};
}

/** Resolve bytes only into the current run's transient episode workspace and bind their source recipe. */
export async function materializePSource({context,candidate,requirement,fairUseAdmission=null,clipWindow=null}={}) {
  if(candidate?.rights?.status!=="KNOWN"||!candidate.rights.evidenceUri)return {status:"INVALID",reason:"candidate has no supported current rights evidence",asset:null,file:null,qualification:null};
  const customMaterializer=context?.services?.materializeCandidate;
  let materializer=customMaterializer;
  if(typeof materializer!=="function"){
    const {createProductionMediaServices}=await import("./p_production_media_services.mjs");
    materializer=createProductionMediaServices({context}).materializeCandidate;
  }
  const expectedMediaKind=({music:"audio",sfx:"audio","open-video":"video",still:"image",map:"image",document:"image",diagram:"image","open-photo":"image"})[candidate?.mediaType]||candidate?.mediaType;
  let resolved;
  try{
    resolved=await materializer({context,candidate,requirement,fairUseAdmission,purpose:requirement?.purpose||"editorial-check",expectedMediaKind,rightsReceipt:candidate?.rights,runId:context.runId,...(clipWindow?{clipWindow}:{})});
    if(resolved?.schemaVersion==="PCandidateMaterializationV1")resolved={...resolved,file:path.resolve(context.root,resolved.relativePath),sourceHash:resolved.contentSha256,qualification:null};
    else if(typeof resolved?.file!=="string"&&typeof resolved?.relativePath==="string")resolved={...resolved,file:path.resolve(context.root,resolved.relativePath),sourceHash:resolved.contentSha256};
  }catch(error){if(error?.code==="AUTH_UNAVAILABLE")return {status:"UNKNOWN",reason:error.message,asset:null,file:null,qualification:null};throw error;}
  if(!resolved||typeof resolved!=="object"||typeof resolved.file!=="string"||!resolved.file.trim())return {status:"UNKNOWN",reason:"materializer returned no local file",asset:null,file:null,qualification:null};
  const file=path.resolve(resolved.file),root=path.resolve(context.root),workspace=path.resolve(root,"videos",context.episode,"_work",context.runId);
  if(!file.startsWith(`${workspace}${path.sep}`)||!fs.existsSync(file)||!fs.statSync(file).isFile())return {status:"INVALID",reason:"materialized bytes are outside the current transient run workspace",asset:null,file:null,qualification:null};
  for(let parent=path.dirname(file);parent.startsWith(workspace);parent=path.dirname(parent)){const stat=fs.lstatSync(parent);if(stat.isSymbolicLink())return {status:"INVALID",reason:"materialized media path contains a reparse point",asset:null,file:null,qualification:null};if(parent===workspace)break;}
  // W722: streamed and remembered per file identity (the production materializer already recorded the digest of these bytes).
  const sourceHash=await hashFileCached(file);
  if(candidate.contentHash&&candidate.contentHash!==sourceHash)return {status:"INVALID",reason:"materialized bytes do not match the candidate content hash",asset:null,file,qualification:null};
  if(!candidate.rights||candidate.rights.status!=="KNOWN"||!candidate.rights.evidenceUri)return {status:"INVALID",reason:"candidate lacks a current rights evidence reference",asset:null,file,qualification:null};
  const relative=path.relative(root,file).replaceAll("\\","/"),mediaKind=["video","open-video"].includes(candidate.mediaType)?"video":["audio","music","sfx"].includes(candidate.mediaType)?"audio":["image","still","map","document","diagram","open-photo"].includes(candidate.mediaType)?"image":candidate.mediaType;
  if(!["video","image","audio","data","designed","model3d"].includes(mediaKind))return {status:"INVALID",reason:"candidate media type has no materialization contract",asset:null,file,qualification:null};
  const exactRightsHash=resolved.rightsReceiptHash||crypto.createHash("sha256").update(JSON.stringify({schemaVersion:"PRightsReceiptV1",candidateId:candidate.candidateId,contentSha256:sourceHash,rights:candidate.rights,provenance:candidate.provenance,contractHash:candidate.provenance.contractHash,checkHash:null})).digest("hex");
  const recipe={providerId:candidate.providerId,sourceUrl:candidate.directUrl,providerItemId:candidate.providerItemId,contractHash:candidate.provenance.contractHash,parametersHash:resolved.recipeHash||null};
  const asset={assetId:`asset-v1-${crypto.createHash("sha256").update(`${candidate.candidateId}\0${sourceHash}`).digest("hex")}`,candidateId:candidate.candidateId,kind:mediaKind,path:relative,sourceHash,rightsReceiptHash:exactRightsHash,recipe,geometry:Number.isInteger(candidate.technical.width)&&Number.isInteger(candidate.technical.height)?{width:candidate.technical.width,height:candidate.technical.height}:null,probeHash:sourceHash,lifetime:"transient-candidate",inputHashes:{candidate:crypto.createHash("sha256").update(JSON.stringify(candidate)).digest("hex")}};
  return {status:"MATERIALIZED",file,sourceHash,asset,derivative:resolved.derivative||null,qualification:resolved.qualification||null,probe:resolved.probe||await probePSourceTechnicalAsync({file,kind:mediaKind,contract:resolved.probeContract||{},qualification:resolved.qualification||null,sourceRefs:[candidate.rights.evidenceUri]})};
}

async function materializeP05Preview({context,candidate,requirement,previewUrl:declaredPreviewUrl,index,maxBytes}={}){
  // Archives such as NASA SVS publish http:// record URLs for hosts that serve the same path over HTTPS; the transfer is
  // upgraded, never sent in clear (EP001 P05 2026-10-23 closed eleven Lake Mead SVS visuals on the scheme alone).
  const previewUrl=currentMediaUrl(String(declaredPreviewUrl||"").replace(/^http:\/\//i,"https://"));
  if(!/^https:\/\//i.test(String(previewUrl||"")))throw Object.assign(new Error("preview URL must use HTTPS"),{code:"PROVIDER_CONTENT_ERROR"});
  const work=path.resolve(context.root,"videos",context.episode,"_work",context.runId);
  fs.mkdirSync(work,{recursive:true});
  const extension=path.extname(new URL(previewUrl).pathname).toLowerCase();
  const safeExtension=/^\.(png|jpe?g|webp|gif)$/.test(extension)?extension:".jpg";
  const name=crypto.createHash("sha256").update(`${candidate.candidateId}\0${index}\0${previewUrl}`).digest("hex");
  const destination=path.join(work,`preview-${name}${safeExtension}`),part=`${destination}.part`;
  if(fs.existsSync(destination)&&fs.statSync(destination).size<=maxBytes)return destination;
  let downloader=context.services?.downloadMedia;
  if(typeof downloader!=="function")downloader=(await import("./p_production_media_services.mjs")).createProductionMediaServices({context}).downloadMedia;
  if(typeof downloader!=="function")throw Object.assign(new Error("preview media download route is unavailable"),{code:"CAPABILITY_UNAVAILABLE"});
  try{await downloader(previewUrl,part,{maxBytes,timeoutMs:Number(context.policy?.transferTimeoutMs)||120000,expectedKind:"image"});
    if(!fs.existsSync(part)||!fs.statSync(part).isFile()||fs.statSync(part).size<1||fs.statSync(part).size>maxBytes)throw Object.assign(new Error("preview image exceeded its transfer cap or was empty"),{code:"PROVIDER_CONTENT_TOO_LARGE"});
    fs.renameSync(part,destination);
  }catch(error){fs.rmSync(part,{force:true});throw error;}
  return destination;
}

/** W730: the judged scene with the highest score in a remote scan, or null when the judge named none. */
export function bestRemoteScene({index,assessment}){const row=[...(assessment?.bestScenes||[])].filter(item=>index.scenes[item.sceneIndex]).sort((a,b)=>b.score-a.score)[0];return row?index.scenes[row.sceneIndex]:null;}
/**
 * W730: the clip window around the judged scenes of a remote scan (film time) and the moments it carries (clip time). The best scene
 * anchors it; neighbouring scenes join, best first, while they score within the moment policy's continuation drop and the span plus
 * clipPadMs either side fits videoClipSec. No named scene leaves the window null (the transfer's fixed fallback applies).
 */
export function remoteClipWindow({index,assessment,remote,policy}){
  const ranked=[...(assessment?.bestScenes||[])].filter(row=>index.scenes[row.sceneIndex]).sort((a,b)=>b.score-a.score);
  if(!ranked.length)return {clipWindow:null,clipMoments:null};
  const film=Number(index.durationMs),cap=Number(remote.videoClipSec)*1000,pad=Number(remote.clipPadMs)||0,score=new Map(ranked.map(row=>[row.sceneIndex,row.score]));
  const best=ranked[0],floor=best.score-policy.continuationScoreDrop,fits=(a,b)=>index.scenes[b].endMs-index.scenes[a].startMs+2*pad<=cap;
  let lo=best.sceneIndex,hi=best.sceneIndex;
  for(;;){
    const left=lo-1,right=hi+1,options=[];
    if(left>=0&&(score.get(left)??-1)>=floor&&fits(left,hi))options.push({score:score.get(left),side:-1});
    if(right<index.scenes.length&&(score.get(right)??-1)>=floor&&fits(lo,right))options.push({score:score.get(right),side:1});
    if(!options.length)break;
    if(options.sort((a,b)=>b.score-a.score)[0].side<0)lo--;else hi++;
  }
  let startMs=Math.max(0,index.scenes[lo].startMs-pad),endMs=Math.min(film,index.scenes[hi].endMs+pad);
  if(endMs-startMs>cap){const anchor=index.scenes[best.sceneIndex],mid=(anchor.startMs+anchor.endMs)/2;startMs=Math.max(0,Math.round(mid-cap/2));endMs=Math.min(film,startMs+cap);startMs=Math.max(0,endMs-cap);}
  const clipMoments=[];
  for(let k=lo;k<=hi;k++){if(!score.has(k))continue;const scene=index.scenes[k],a=Math.max(scene.startMs,startMs)-startMs,b=Math.min(scene.endMs,endMs)-startMs;if(b>a)clipMoments.push({startMs:Math.round(a),endMs:Math.round(b),score:score.get(k),caption:String(assessment.caption||"").slice(0,160)});}
  clipMoments.sort((a,b)=>b.score-a.score||a.startMs-b.startMs);
  return {clipWindow:{startSec:startMs/1000,durationSec:(endMs-startMs)/1000},clipMoments:clipMoments.slice(0,policy.maximumMoments)};
}

const MIME_BY_CODEC=Object.freeze({png:"image/png",mjpeg:"image/jpeg",jpeg:"image/jpeg",webp:"image/webp",gif:"image/gif",h264:"video/mp4",hevc:"video/mp4",vp9:"video/webm",av1:"video/mp4",mp3:"audio/mpeg",aac:"audio/aac",flac:"audio/flac",vorbis:"audio/ogg",opus:"audio/ogg",pcm_s16le:"audio/wav",pcm_s24le:"audio/wav"});
const MIME_BY_EXTENSION=Object.freeze({".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".webp":"image/webp",".gif":"image/gif",".mp4":"video/mp4",".mov":"video/quicktime",".webm":"video/webm",".mkv":"video/x-matroska",".mp3":"audio/mpeg",".wav":"audio/wav",".m4a":"audio/mp4",".ogg":"audio/ogg",".flac":"audio/flac"});
export async function adaptS13S15CandidateChecks({context,candidate,requirement,capabilitySnapshot,observation=null,mediaProbe=null,fairUseAdmission=null,fairUseDenialReason=null}={}) {
  const custom=context?.services?.candidateChecks;
  const rubric=context.policy?.relevanceRubric||context.profile?.relevanceRubric||requirement.relevanceRubric;
  const checkContext=buildCandidateCheckContext({requirement,rubric,adjudicationReceipt:requirement.adjudicationReceipt||null});
  const demandFile=path.join(context.root,"build/config/p05_demand.json");
  if(!fs.existsSync(demandFile)&&fs.existsSync(path.join(context.root,"build/channel_project.json")))throw Object.assign(new Error("P05 demand config is missing before candidate transfer"),{code:"MISSING_FIELD"});
  const demand=fs.existsSync(demandFile)?JSON.parse(fs.readFileSync(demandFile,"utf8")):{transfer:{maxBytes:Number.MAX_SAFE_INTEGER},preview:{}};
  let maxBytes=demand.transfer?.maxBytes;
  if(!Number.isSafeInteger(maxBytes)||maxBytes<1){if(fs.existsSync(path.join(context.root,"build/channel_project.json")))throw Object.assign(new Error("P05 transfer.maxBytes is missing or malformed"),{code:"SCHEMA_MISMATCH"});maxBytes=Number.MAX_SAFE_INTEGER;}
  const knownBytes=candidate?.fieldStates?.bytes==="VALUE"&&Number.isFinite(candidate?.technical?.bytes)?candidate.technical.bytes:null;
  const remoteRoutable=["image","still","map","document","diagram","open-photo","video","open-video"].includes(candidate?.mediaType);
  if(knownBytes!==null&&knownBytes>maxBytes&&!remoteRoutable){
    const reason=`over transfer cap: ${candidate.technical.bytes} > ${maxBytes}`;
    const check=runCandidateChecks({candidate,requirement,checkContext,capabilitySnapshot,mediaProbe:{status:"REJECT",reason,evidenceRef:null},observation});
    check.decision="REJECT";const technical=check.checks.find(row=>row.type==="technical");if(technical)technical.reason=reason;
    return {check,checkContext,materialization:{status:"INVALID",reason,asset:null,file:null},checkedCandidate:candidate,adjudication:null};
  }
  const customResult=typeof custom==="function"?await custom({context,candidate,requirement,capabilitySnapshot,observation,mediaProbe,fairUseAdmission,fairUseDenialReason}):null;
  if(isFallbackRightsBasis(candidate?.rights?.license)&&!validateFairUseAdmission(fairUseAdmission,{candidateId:candidate.candidateId,requirementId:requirement.opportunityId,candidateRights:candidate.rights}).ok){
    const check=runCandidateChecks({candidate,requirement,checkContext,capabilitySnapshot,mediaProbe:{status:"REJECT",reason:"fair-use fallback was not admitted; media transfer skipped",evidenceRef:null},observation,fairUseAdmission:null});
    return {check,checkContext,materialization:{status:"INVALID",reason:fairUseDenialReason||"fair-use fallback not admitted",asset:null,file:null},checkedCandidate:candidate,adjudication:null,fairUseDenied:true};
  }
  if(customResult)return customResult;
  const expiry=candidate?.rights?.expiresAt||candidate?.rights?.expiryDate||candidate?.rights?.validUntil;
  if(candidate?.rights?.status!=="KNOWN"||!candidate.rights.evidenceUri||expiry&&(!Number.isFinite(Date.parse(expiry))||Date.parse(expiry)<=Date.now())){
    const check=runCandidateChecks({candidate,requirement,checkContext,capabilitySnapshot,mediaProbe:{status:"UNKNOWN",reason:"rights admission blocked media transfer and model review",evidenceRef:null},observation});
    return {check,checkContext,materialization:{status:"INVALID",reason:"candidate rights are unknown or expired",asset:null,file:null},checkedCandidate:candidate,adjudication:null};
  }
  const gate=context.stageId==="P05"?context.services?.p05MaterializationGate:null;
  const preview=demand.preview||{},remote=demand.remoteMedia||{},previewFrames=candidate?.transferRecipe?.providerMetadata?.previewFrames;
  // W729: a declared preview that is the candidate's own media is not a preview (DPLA/NARA declare the 21 MB scan, NASA SVS the MP4
  // itself). An image then skips the preview step (one transfer, not two); a video is previewed by keyframes read remotely by range.
  const mediaIdentity=value=>currentMediaUrl(String(value||"").trim().replace(/^http:\/\//i,"https://"));
  const ownMedia=mediaIdentity(candidate?.directUrl);
  const previewUrls=[...(Array.isArray(previewFrames)?previewFrames:[]),...(candidate?.fieldStates?.thumbnailUrl==="VALUE"&&candidate.thumbnailUrl?[candidate.thumbnailUrl]:[])].filter(value=>typeof value==="string"&&value.trim()&&mediaIdentity(value)!==ownMedia).slice(0,Number(preview.maxFrames)||0);
  // Remote review pays only when the original is big or of unknown size; a small film is cheaper to fetch and review whole.
  const remoteBytes=Number.isFinite(candidate?.technical?.bytes)?Number(candidate.technical.bytes):knownBytes;
  const remoteFrames=["video","open-video"].includes(candidate?.mediaType)&&!previewUrls.length&&/^https:\/\//i.test(ownMedia)&&Number(remote.scanMaxSegments)>0&&!(remoteBytes!==null&&remoteBytes<Number(preview.minCandidateBytes));
  const byteCount=knownBytes,qualifiesPreview=(previewUrls.length>0||remoteFrames)&&
    (candidate.mediaType==="video"||candidate.mediaType==="open-video"||byteCount===null||byteCount>=Number(preview.minCandidateBytes));
  let previewFiles=[],remoteIndex=null,clipWindow=null,clipMoments=null;
  if(context.stageId==="P05"&&qualifiesPreview){
    if(remoteFrames){
      // W730: the whole film is scanned remotely as equal time segments (one keyframe each) and judged as a numbered scene grid, so
      // the judge says WHERE the shot is; the clip is then cut around those scenes, never at a fixed offset.
      const filmMs=Number(candidate?.technical?.durationMs)>0?Number(candidate.technical.durationMs):await (context.services?.remoteVideoDurationMs||remoteVideoDurationMs)(ownMedia,{timeout:Number(remote.frameTimeoutMs)||60000});
      const segments=Math.max(1,Math.min(Number(remote.scanMaxSegments)||24,Math.ceil(filmMs/(Number(remote.scanIntervalMs)||10000))));
      const scan=()=>(context.services?.indexRemoteVideoScenes||indexRemoteVideoScenes)({root:context.root,episode:context.episode,url:ownMedia,durationMs:filmMs,segments,maxEdge:Number(remote.scanFrameMaxEdge)||256,timeout:Number(remote.frameTimeoutMs)||60000});
      remoteIndex=await (gate?gate(candidate,scan):scan());
    }else{
      // The preview transfer has no size limit of its own (user 2026-10-24); the engine transfer ceiling only guards memory, and a
      // preview over it falls through to the candidate's own transfer instead of deferring the pair.
      try{for(let i=0;i<previewUrls.length;i++){const previewCandidate={...candidate,directUrl:previewUrls[i],sourceUrl:previewUrls[i]};previewFiles.push(await (gate?gate(previewCandidate,()=>materializeP05Preview({context,candidate,requirement,previewUrl:previewUrls[i],index:i,maxBytes})):materializeP05Preview({context,candidate,requirement,previewUrl:previewUrls[i],index:i,maxBytes})));}}
      catch(error){if(error?.code!=="PROVIDER_CONTENT_TOO_LARGE")throw error;previewFiles=[];}
    }
  }
  if(context.stageId==="P05"&&qualifiesPreview&&(previewFiles.length||remoteIndex)){
    const services=await import("./p_production_media_services.mjs"),visualJudge=context.services?.p05VisualJudge||services.createProductionMediaServices({context}).p05VisualJudge;
    const previewAssessment=await visualJudge(remoteIndex?{candidate,requirement,remoteIndex}:{candidate,requirement,file:previewFiles[0],previewFiles,mediaKind:"image"});
    if(remoteIndex&&previewAssessment?.grade!=="REJECT"){
      // Coarse to fine: a best segment longer than the clip (a long film at 24 segments) is scanned again on its own and judged once more.
      let located={index:remoteIndex,assessment:previewAssessment};const best=bestRemoteScene(located),capMs=Number(remote.videoClipSec)*1000;
      if(best&&best.endMs-best.startMs>capMs){
        const fine=()=>(context.services?.indexRemoteVideoScenes||indexRemoteVideoScenes)({root:context.root,episode:context.episode,url:ownMedia,durationMs:remoteIndex.durationMs,startMs:best.startMs,endMs:best.endMs,segments:Math.max(2,Math.min(Number(remote.scanMaxSegments)||24,Math.ceil((best.endMs-best.startMs)/(Number(remote.scanIntervalMs)||10000)))),maxEdge:Number(remote.scanFrameMaxEdge)||256,timeout:Number(remote.frameTimeoutMs)||60000});
        const sub=await (gate?gate(candidate,fine):fine()),subAssessment=await visualJudge({candidate,requirement,remoteIndex:sub});
        if(subAssessment?.grade!=="REJECT"&&subAssessment?.bestScenes?.length)located={index:sub,assessment:subAssessment};
      }
      ({clipWindow,clipMoments}=remoteClipWindow({...located,remote,policy:loadMomentPolicy()}));
    }
    if(previewAssessment?.grade==="REJECT"){
      const reason=`preview-reject: ${previewAssessment.caption||previewAssessment.judgeReason||"judge rejected preview"}`;
      const check=runCandidateChecks({candidate,requirement,checkContext,capabilitySnapshot,mediaProbe:{status:"UNKNOWN",reason:"preview only; media not transferred",evidenceRef:null},observation,visualAssessment:previewAssessment});
      const relevance=check.checks.find(row=>row.type==="relevance");if(relevance){relevance.status="REJECT";relevance.reason=reason;}
      const technical=check.checks.find(row=>row.type==="technical");if(technical){technical.status="UNKNOWN";technical.reason="preview only; media not transferred";}
      check.decision="REJECT";
      const projected=(await import("./p05_claude_judge.mjs")).p05RelevanceFromVisual({visualAssessment:previewAssessment,candidate,requirement});
      return {check,checkContext,materialization:null,checkedCandidate:candidate,adjudication:null,relevanceReceipt:projected.relevanceReceipt?{...projected.relevanceReceipt,candidateHash:`sha256:${projected.relevanceReceipt.candidateHash}`,requirementHash:`sha256:${projected.relevanceReceipt.requirementHash}`} : null};
    }
  }
  const materialization=mediaProbe?null:await (gate?gate(candidate,()=>materializePSource({context,candidate,requirement,fairUseAdmission,clipWindow})):materializePSource({context,candidate,requirement,fairUseAdmission,clipWindow}));
  const probe=mediaProbe||materialization?.probe||probePSourceTechnical({file:null,kind:candidate.mediaType,contract:{}});
  const measured=probe?.measured||{};
  // The probe reports a codec, not a MIME type; derive it from the measured codec or the materialized file.
  const measuredMime=measured.mimeType||MIME_BY_CODEC[String(measured.codec||"").toLowerCase()]||MIME_BY_EXTENSION[path.extname(materialization?.file||"").toLowerCase()]||null;
  const technicalCandidate={...candidate,contentHash:measured.fileSha256||candidate.contentHash,technical:{...candidate.technical,mimeType:measuredMime??candidate.technical.mimeType,bytes:measured.bytes??candidate.technical.bytes,codec:measured.codec??candidate.technical.codec,width:measured.width??candidate.technical.width,height:measured.height??candidate.technical.height,durationMs:measured.durationMs??candidate.technical.durationMs,audioChannels:measured.channels??candidate.technical.audioChannels},fieldStates:{...candidate.fieldStates,mimeType:measuredMime?"VALUE":candidate.fieldStates.mimeType,contentHash:measured.fileSha256?"VALUE":candidate.fieldStates.contentHash,bytes:Number.isFinite(measured.bytes)?"VALUE":candidate.fieldStates.bytes,codec:measured.codec?"VALUE":candidate.fieldStates.codec,width:Number.isInteger(measured.width)?"VALUE":candidate.fieldStates.width,height:Number.isInteger(measured.height)?"VALUE":candidate.fieldStates.height,durationMs:Number.isFinite(measured.durationMs)?"VALUE":candidate.fieldStates.durationMs,audioChannels:Number.isInteger(measured.channels)?"VALUE":candidate.fieldStates.audioChannels}};
  const {createProductionMediaServices,relevanceEvidenceHash}=await import("./p_production_media_services.mjs");
  const services=createProductionMediaServices({context});
  if(probe?.status==="INFRASTRUCTURE")throw Object.assign(new Error(probe.reason||"media probe infrastructure failed"),{code:probe.errorClass==="MISSING_EXECUTABLE"?"CAPABILITY_UNAVAILABLE":"TRANSPORT_FAILURE",...(context.stageId==="P05"?{nextEligibleAt:probe.nextEligibleAt||null}:{})});
  let visualAssessment=null;
  if(context.stageId==="P05"&&materialization?.status==="MATERIALIZED"&&["image","video"].includes(materialization.asset?.kind)){
    try{const judge=()=>(context.services?.p05VisualJudge||services.p05VisualJudge)({candidate:technicalCandidate,requirement,file:materialization.file,mediaKind:materialization.asset.kind});/* W573: never judge inside the materialization gate: the gate holds a download slot, and a P05 judgement waits for its whole requirement batch (coordinator), so four waiting judges held every slot and deadlocked P05 (EP001 2026-10-14). */visualAssessment=await judge();}
    catch(error){
      // W567: the Claude judge's availability errors (desktop session absent, quota, budget split) defer the pair; they must not
      // become an UNVIEWABLE verdict that rejects media nobody looked at.
      if(context.services?.p05ClaudeJudgeActive===true)throw Object.assign(error instanceof Error?error:new Error(String(error)),{code:error?.code||"TRANSPORT_FAILURE"});
      visualAssessment={schemaVersion:"VisualAssessmentV1",verdict:"UNVIEWABLE",score:0,caption:"",shotScale:null,violated:[],imageSha256:crypto.createHash("sha256").update("").digest("hex"),model:"gemma-4-26b-a4b-it",requestId:null};}
  }
  const stageId=context.stageId;
  if(!["P05","P06"].includes(stageId))throw Object.assign(new Error("candidate relevance is not registered for this actual stage"),{code:"AUTH_UNAVAILABLE"});
  // W567: in P05 the Haiku visual verdict is the acceptance signal; its relevance row is projected from that verdict (no Luna
  // text call). A malformed verdict defers only this pair (rejudged next run); media with no viewable frames fails relevance.
  const claudeGraded=stageId==="P05"&&context.services?.p05ClaudeJudgeActive===true;
  if(claudeGraded&&visualAssessment&&!visualAssessment.grade)throw Object.assign(new Error(visualAssessment.judgeReason||"P05 visual judge verdict is malformed"),{code:"TRANSPORT_FAILURE",retryClass:"malformed-model-response"});
  const relevance=claudeGraded?(visualAssessment?p05RelevanceFromVisual({visualAssessment,candidate:technicalCandidate,requirement}):{status:"VALUE",value:{queryTerms:[],score:0,coverage:0,matchedTerms:[],warning:false},authoredBy:null,requestId:null,routeVersion:"no-viewable-media"}):await (context.services?.p05Relevance||services.p05Relevance)({candidate:technicalCandidate,requirement,rubric,stageId});
  if(relevance?.cause)throw Object.assign(new Error(relevance.reason||"relevance transport failed"),{code:relevance.cause,...(stageId==="P05"?{nextEligibleAt:relevance.nextEligibleAt||null}:{})});
  const assessment=relevance.status==="VALUE"?relevance.value.protectedContextAssessment:null;
  const protectedContext= requirement.inventoryQuery?.protectedContext||requirement.protectedContext||null;
  let assessmentCheck=null;
  if(protectedContext?.mode==="structured"){
    // Same canonical hash the Luna relevance request bound (a local non-canonical digest never matched).
    const candidateHash=relevanceEvidenceHash(technicalCandidate),requirementHash=relevanceEvidenceHash(requirement);
    assessmentCheck=validateProtectedContextAssessment({assessment,candidateHash,requirementHash,protectedContext});
  }
  const relevanceValue=relevance.status==="VALUE"?relevance.value:{queryTerms:candidate.relevance?.queryTerms||[],matchedTerms:[],coverage:null,score:null,warning:null};
  const scoredCandidate={...technicalCandidate,relevance:{queryTerms:relevanceValue.queryTerms||[],matchedTerms:relevanceValue.matchedTerms||[],coverage:relevanceValue.coverage??null,score:relevanceValue.score??null,warning:relevanceValue.warning===true},...(visualAssessment?.perceptualFingerprint?{perceptualFingerprint:visualAssessment.perceptualFingerprint}:{})};
  let windowResult={window:null,reason:"fair-use preview was not materialized and probed; no excerpt window"};
  if(isFallbackRightsBasis(candidate?.rights?.license)&&materialization?.status==="MATERIALIZED"&&probe?.status==="PASS")windowResult=await observeFairUseExcerptWindow({context,candidate:scoredCandidate,requirement,admission:fairUseAdmission,materialization,probe});
  if(materialization)materialization.excerptWindow=windowResult.window;
  const fairUseArgs=isFallbackRightsBasis(candidate?.rights?.license)?{fairUseAdmission,fairUseWindow:windowResult.window,fairUseWindowReason:windowResult.reason||null}:{};
  const initial=runCandidateChecks({candidate:scoredCandidate,requirement,checkContext,capabilitySnapshot,mediaProbe:probe,observation,visualAssessment,...fairUseArgs});
  if(protectedContext?.mode==="structured"){
    const row=initial.checks.find(item=>item.type==="relevance");
    // W567: a graded Haiku verdict rejects only a visibly VIOLATED term; an UNKNOWN place on SUBSTITUTE/GENERIC media is the grade itself.
    const gradedUnviolated=claudeGraded&&assessmentCheck?.ok&&!["entities","places","eras","exclusions"].some(key=>assessment?.[key]?.some(item=>item.verdict==="VIOLATED"));
    if((!assessmentCheck?.ok||!assessmentCheck.satisfied)&&row?.reason!=="visual-context-mismatch"&&!gradedUnviolated){const violated=assessmentCheck?.ok&&["entities","places","eras","exclusions"].some(key=>assessment?.[key]?.some(item=>item.verdict==="VIOLATED"));if(row){row.status=violated?"REJECT":"UNKNOWN";row.reason=violated?"protected-context assessment reports a violated required term":"protected-context assessment is missing, unknown, or malformed";row.evidenceRef={kind:"protected-context-assessment",sha256:crypto.createHash("sha256").update(JSON.stringify(assessment||null)).digest("hex"),source:"authenticated-luna-response"};}if(stageId==="P06")initial.decision="REJECT";}
  }
  if(materialization?.status==="MATERIALIZED"){
    const bind=()=>(context.services?.materializeCandidate||services.materializeCandidate)({context,candidate:scoredCandidate,requirement,fairUseAdmission,purpose:requirement?.purpose||"editorial-check",expectedMediaKind:({music:"audio",sfx:"audio","open-video":"video",still:"image",map:"image",document:"image","open-photo":"image"})[candidate.mediaType]||candidate.mediaType,rightsReceipt:candidate.rights,runId:context.runId,...(clipWindow?{clipWindow}:{})});
    const bound=await (gate?gate(candidate,bind):bind());/* asset rights are candidate+bytes scoped so one source can serve many requirements; the pair binding lives in PCheckedPairV1 */
    materialization.asset.rightsReceiptHash=bound.rightsReceiptHash;
    materialization.asset.recipe.parametersHash=bound.recipeHash;
    materialization.pcCandidate=bound;
  }
  let adjudication=null;
  const bindPair=(check,ctx)=>{check.checkedPair=buildPCheckedPair({candidate:scoredCandidate,requirement,check,checkContext:ctx,materialization,observation:visualAssessment?{geminiObservation:observation,visualAssessment}:observation,adjudicationReceipt:check.opusAdjudicationReceipt,routeVersion:relevance.routeVersion||null,rubricVersion:crypto.createHash("sha256").update(JSON.stringify(rubric||null)).digest("hex"),modelVersion:relevance.authoredBy?.model||null,excerptWindow:windowResult.window});if(visualAssessment)check.checkedPair.visualAssessment=visualAssessment;return check;};
  if(stageId==="P05"&&initial.checks.some(row=>row.type==="relevance"&&row.status==="UNKNOWN"))throw Object.assign(new Error("P05 relevance unresolved after the Gemini -> Haiku ladder"),{code:"TRANSPORT_FAILURE",retryClass:"ladder-unresolved"});
  const result=bindPair(initial,checkContext);
  if(clipMoments?.length&&materialization?.derivative?.kind==="clip"){result.moments=clipMoments;result.momentIndex={status:"INDEXED",sourceSha256:materialization.sourceHash,durationMs:materialization.derivative.sourceDurationMs,sceneCount:clipMoments.length,reason:null};}if(protectedContext?.mode==="structured"&&assessment)result.checkedPair.protectedContextAssessment=assessment;return {check:result,visualAssessment,checkContext,materialization,checkedCandidate:scoredCandidate,adjudication,relevanceReceipt:relevance.relevanceReceipt?{...relevance.relevanceReceipt,candidateHash:`sha256:${relevance.relevanceReceipt.candidateHash}`,requirementHash:`sha256:${relevance.relevanceReceipt.requirementHash}`}:null};
}
