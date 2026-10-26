import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {validate as validateSchema} from "./schema_check.mjs";
import {probePSourceTechnicalAsync} from "./p_media_adapters.mjs";
import {rememberFileHash} from "./media_process.mjs";
import {parsePModelJson} from "./p_model_json.mjs";
import {validateLunaReceipt} from "./p_luna_routes.mjs";
import {createPRouteClients} from "./p_route_clients.mjs";
import {createGeminiPAudioAuditionServices} from "./gemini_p_audio_audition.mjs";
import {validateProtectedContextAssessment,protectedContextAssessmentSchema} from "./provider_protected_context.mjs";
import {materializePProviderTransfer} from "./p_provider_transfer.mjs";
import {loadProviderContract,contractHash} from "./provider_contracts.mjs";
import {isSupportedLicense,isFallbackRightsBasis,validateFairUseAdmission} from "./rights_licenses.mjs";
import {loadFairUsePolicy} from "./fair_use_fallback.mjs";
import {getEpisodeMedia,getEpisodeMediaSource,linkEpisodeMediaIntoRun,putEpisodeMedia,putEpisodeMediaSource} from "./episode_media_cas.mjs";
import {resolveHyperframesBinaries} from "./hyperframes_binaries.mjs";
import {withWatermarkMustAvoid} from "./p_media_enhance.mjs";
import {fingerprintVisualBuffer} from "./media_geometry.mjs";
import {classifyAudioSource,loadAudioSourceClassRegistry} from "./audio_source_classes.mjs";

const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const sha=value=>crypto.createHash("sha256").update(typeof value==="string"||Buffer.isBuffer(value)?value:JSON.stringify(canonical(value))).digest("hex");
/** The canonical hash relevance requests bind candidates and requirements with (also used to verify their assessments). */
export const relevanceEvidenceHash=value=>sha(value);
const kindOf=value=>({music:"audio",sfx:"audio","open-video":"video",still:"image",map:"image",document:"image",diagram:"image","open-photo":"image"}[value]||value);
const fail=(code,message)=>Object.assign(new Error(message),{code});
/** The audio route verdict P09 sourcing applied (classifyAudioSource, class license), read against the P00-frozen audio policy bytes. */
export function audioRouteApproval({context,providerId,kind}){
  const ref=context?.policy?.audioPolicyRef,root=path.resolve(context?.root||"."),file=ref&&typeof ref.path==="string"?path.resolve(root,ref.path):null;
  if(!file||!file.startsWith(`${root}${path.sep}`)||!fs.existsSync(file)||sha(fs.readFileSync(file))!==ref.sha256)return {ok:false,code:"AUDIO_POLICY_UNAVAILABLE"};
  const audioPolicy=JSON.parse(fs.readFileSync(file,"utf8")),{registry}=loadAudioSourceClassRegistry(),listed=(registry.classes||[]).find(row=>(row.providerIds||[]).includes(providerId));
  return {...classifyAudioSource({registry,audioPolicy,providerId,kind,license:listed?.licenses?.[0]||null}),acquisition:listed?.acquisition||null};
}

const VISUAL_VERDICTS=new Set(["MATCH","PARTIAL","MISMATCH","UNVIEWABLE"]);
const SHOT_SCALES=new Set(["wide","medium","close","detail"]);
function visualFallback(imageSha256=sha(""),model="gemma-4-26b-a4b-it",perceptualFingerprint=null){
  return {schemaVersion:"VisualAssessmentV1",verdict:"UNVIEWABLE",score:0,caption:"",shotScale:null,violated:[],imageSha256,model,requestId:null,...(perceptualFingerprint?{perceptualFingerprint}:{})};
}
const validFingerprint=value=>value?.algorithm==="dct-phash64+spatial-color-embedding-v1"&&/^[a-f0-9]{16}$/.test(value.perceptualHash||"")&&Array.isArray(value.embedding)&&value.embedding.length===195&&value.embedding.every(Number.isFinite);
/** Optional P05 appearance evidence, keyed by the exact first judge-frame bytes. */
export async function fingerprintP05Frame({root,episode,frame,compute=fingerprintVisualBuffer}){
  const imageSha256=sha(frame),directory=path.join(root,"build","runtime","pipeline",episode,"checks_cache","visual_fingerprints"),target=path.join(directory,`${imageSha256}.json`);
  if(fs.existsSync(target)){
    try{const cached=JSON.parse(fs.readFileSync(target,"utf8"));if(cached.imageSha256===imageSha256&&validFingerprint(cached.fingerprint))return cached.fingerprint;}catch{}
  }
  const fingerprint=await compute(frame);
  if(!validFingerprint(fingerprint))throw new Error("invalid P05 visual fingerprint");
  fs.mkdirSync(directory,{recursive:true});const temporary=`${target}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try{fs.writeFileSync(temporary,JSON.stringify({imageSha256,fingerprint})+"\n",{flag:"wx"});fs.renameSync(temporary,target);}finally{if(fs.existsSync(temporary))fs.unlinkSync(temporary);}
  return fingerprint;
}
function visualJpeg({file,timeSec=null,extract,context}){
  if(typeof extract==="function"){
    const bytes=extract({file,timeSec,longEdge:768,format:"jpeg"});
    if(!Buffer.isBuffer(bytes)||!bytes.length)throw fail("TECHNICAL_REJECT","visual frame extractor returned no JPEG bytes");
    return bytes;
  }
  const ffmpeg=resolveHyperframesBinaries().ffmpegPath;
  const args=["-hide_banner","-loglevel","error",...(timeSec==null?[]:["-ss",timeSec.toFixed(3)]),"-i",file,"-frames:v","1","-vf","scale=768:768:force_original_aspect_ratio=decrease:flags=lanczos","-f","image2pipe","-vcodec","mjpeg","-q:v","4","-"];
  const result=spawnSync(ffmpeg,args,{cwd:context.root,shell:false,windowsHide:true,encoding:"buffer",timeout:60000,maxBuffer:8*1024*1024});
  if(result.error||result.status!==0||!Buffer.isBuffer(result.stdout)||!result.stdout.length)throw fail("TECHNICAL_REJECT","visual JPEG extraction failed");
  return result.stdout;
}

// W729: how an original over the transfer ceiling is still fetched (bounded clip / downscaled rendition); absent config keeps the cap.
function oversizedMediaPolicy(root){
  const file=path.join(root,"build/config/p05_demand.json");
  const remote=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,"utf8")).remoteMedia:null;
  return remote&&Number(remote.videoClipSec)>0&&Number(remote.imageMaxEdge)>0?{videoClipStartShare:Number(remote.videoClipStartShare)||0,videoClipSec:Number(remote.videoClipSec),imageMaxEdge:Number(remote.imageMaxEdge)}:null;
}
function rightsReceiptHash(candidate,receipt){
  return sha({schemaVersion:"PRightsReceiptV1",candidateId:candidate.candidateId,contentSha256:candidate.contentHash,rights:candidate.rights,provenance:candidate.provenance,contractHash:candidate.provenance?.contractHash||null,checkHash:receipt?.checkHash||null});
}

/** The registered typed materializer for Sketchfab model3d candidates. */
export async function materializeSketchfabTypedModel({root,candidate,destination,maxBytes,env=null,requestJson=null,fetchArchiveImpl=null}={}){
  if(candidate?.providerId!=="sketchfab"||candidate?.mediaType!=="model3d")throw fail("CAPABILITY_UNAVAILABLE","Sketchfab typed materializer only accepts Sketchfab model3d candidates");
  const base=path.resolve(root||"."),target=path.resolve(destination||"");
  const relative=path.relative(base,target);
  if(!relative||relative.startsWith(`..${path.sep}`)||path.isAbsolute(relative))throw fail("TECHNICAL_REJECT","Sketchfab materialization target is outside the approved project root");
  const destinationDir=`${target}.bundle`;
  const {downloadSketchfabModel,SKETCHFAB_MAX_ARCHIVE_BYTES}=await import("./providers/sketchfab_media.mjs");
  const boundedBytes=Math.min(Number(maxBytes)||SKETCHFAB_MAX_ARCHIVE_BYTES,SKETCHFAB_MAX_ARCHIVE_BYTES);
  const result=await downloadSketchfabModel({
    candidate,root:base,destinationDir:path.relative(base,destinationDir),maxBytes:boundedBytes,
    ...(env?{env}:{}),...(requestJson?{requestJson}:{}),...(fetchArchiveImpl?{fetchArchiveImpl}:{}),
  });
  const modelFile=path.resolve(result.modelFile),bundleRelative=path.relative(path.dirname(destinationDir),modelFile);
  if(!bundleRelative||bundleRelative.startsWith(`..${path.sep}`)||path.isAbsolute(bundleRelative)||!fs.existsSync(modelFile)||!fs.lstatSync(modelFile).isFile()||fs.lstatSync(modelFile).isSymbolicLink())
    throw fail("TECHNICAL_REJECT","Sketchfab materializer did not return a safe local model file");
  const sidecarsVerified=result.extractedFiles.every(name=>{
    const file=path.join(destinationDir,...name.split("/"));
    return fs.existsSync(file)&&fs.lstatSync(file).isFile()&&!fs.lstatSync(file).isSymbolicLink();
  });
  if(!sidecarsVerified)throw fail("TECHNICAL_REJECT","Sketchfab glTF bundle is missing an extracted dependency");
  const attribution=String(candidate.requiredAttribution||candidate.attribution||candidate.rights?.statement||"").trim();
  const sourceUrl=String(candidate.sourceUrl||candidate.rights?.evidenceUri||"").trim();
  const license=String(candidate.rights?.license||candidate.license||"").trim();
  const author=String(candidate.author||candidate.creator||attribution.match(/\bby\s+([^,]+),\s+licensed\b/i)?.[1]||"").trim();
  if(!attribution||!sourceUrl||!license||!author)throw fail("UNKNOWN_RIGHTS","Sketchfab model credit requires licence, author attribution, and model URL");
  return {
    itemId:candidate.providerItemId,sidecarsVerified,rightsVerified:true,modelFile,modelFormat:result.modelFormat,
    archiveSizeBytes:result.archiveSizeBytes,bundleSha256:result.contentHash,modelSha256:result.modelSha256,
    extractedBytes:result.extractedBytes,extractedFiles:result.extractedFiles,
    credit:{license,author,attribution,sourceUrl},
  };
}

async function materialize({context,candidate,expectedMediaKind,rightsReceipt,runId,requirement,fairUseAdmission=null,clipWindow=null}){
  if(!candidate||!candidate.candidateId||!runId||runId!==context.runId)throw fail("MISSING_FIELD","candidate and current run identity are required");
  const mediaKind=kindOf(candidate.mediaType);
  if(mediaKind!==expectedMediaKind||!new Set(["video","image","audio","data","designed","model3d"]).has(mediaKind))throw fail("TECHNICAL_REJECT","candidate media kind does not match the requested kind");
  const expiry=candidate.rights?.expiresAt||candidate.rights?.expiryDate||candidate.rights?.validUntil;
  const fallback=isFallbackRightsBasis(candidate.rights?.license),fairPolicy=fallback?loadFairUsePolicy(context.root):null;
  if(candidate.rights?.status!=="KNOWN"||!candidate.rights.evidenceUri||!isSupportedLicense(candidate.rights?.license,{providerId:candidate.providerId,fairUseAdmission,candidateId:candidate.candidateId})||fallback&&!validateFairUseAdmission(fairUseAdmission,{candidateId:candidate.candidateId,requirementId:requirement?.opportunityId,candidateRights:candidate.rights,policySha256:fairPolicy.sha256}).ok||expiry&&(!Number.isFinite(Date.parse(expiry))||Date.parse(expiry)<=Date.now()))throw fail("UNKNOWN_RIGHTS",fallback?"fair-use fallback candidate requires a current admission for this requirement":"candidate requires current supported rights evidence before materialization");
  const suppliedRights=rightsReceipt?.rights||rightsReceipt;
  if(!suppliedRights||["status","license","statement","evidenceUri"].some(key=>suppliedRights[key]!==candidate.rights[key]))throw fail("STALE_CHECKPOINT","materialization rights receipt does not match the normalized candidate");
  const root=path.resolve(context.root),workspace=path.resolve(root,"videos",context.episode,"_work",runId);
  fs.mkdirSync(workspace,{recursive:true});
  const realRoot=fs.realpathSync(root),realWorkspace=fs.realpathSync(workspace);
  if(realWorkspace!==workspace||!realWorkspace.startsWith(`${realRoot}${path.sep}`))throw fail("TECHNICAL_REJECT","transient media workspace contains a symlink or escapes the project");
  const ownedPath=candidate.providerId==="owned-library"?candidate.providerItemId:candidate.provenance?.ownedPath||null;
  const recipe={providerId:candidate.providerId,providerItemId:candidate.providerItemId,sourceUrl:candidate.directUrl||null,ownedPath,contractHash:candidate.provenance?.contractHash||null};
  // The extension comes from the path only (a URL query such as ?utm_campaign once became ".orgutmcampa") and must be a known media type.
  const urlPath=value=>{try{return /^https?:\/\//i.test(value)?new URL(value).pathname:value;}catch{return value;}};
  const rawExtension=path.extname(urlPath(ownedPath||candidate.directUrl||"")).toLowerCase();
  const extension=/^\.(mp4|mov|m4v|webm|mkv|avi|mpg|mpeg|jpg|jpeg|png|webp|gif|tif|tiff|bmp|svg|mp3|wav|m4a|aac|ogg|flac|json|glb|gltf|pdf)$/.test(rawExtension)?rawExtension:({video:".mp4",image:".bin",audio:".bin",data:".json",model3d:".glb",designed:".bin"}[mediaKind]);
  const sourceObjectKey=sha(`${candidate.providerId}\0${candidate.providerItemId}\0${candidate.contentHash||sha(candidate)}`);
  // W730: a windowed request names its window, so a clip of one moment is never served as another beat's moment of the same film.
  const windowed=Number(clipWindow?.durationSec)>0?`-w${Math.round(clipWindow.startSec*1000)}-${Math.round(clipWindow.durationSec*1000)}`:"";
  let file=path.join(workspace,`${sourceObjectKey.slice(0,40)}${windowed}${extension}`);
  const derivativeFile=`${file}.derivative.json`;
  const sourceIdentity=!ownedPath&&mediaKind!=="model3d"&&/^https?:\/\//i.test(recipe.sourceUrl||"")&&/^[a-f0-9]{64}$/.test(String(recipe.contractHash||""))?{root,episode:context.episode,providerId:recipe.providerId,providerItemId:recipe.providerItemId,sourceUrl:recipe.sourceUrl,contractHash:recipe.contractHash,transferHash:sha({transferRecipe:candidate.transferRecipe||null,fairUsePolicyHash:fairPolicy?.sha256||null}),extension}:null;
  let bytes=null;
  if(fs.existsSync(file))bytes=fs.readFileSync(file);
  else if(/^[a-f0-9]{64}$/.test(String(candidate.contentHash||""))&&(bytes=getEpisodeMedia({root,episode:context.episode,sha256:candidate.contentHash,extension}))){}
  else if(sourceIdentity&&(bytes=getEpisodeMediaSource(sourceIdentity)?.bytes)&&(!candidate.contentHash||sha(bytes)===candidate.contentHash)){}
  else if(typeof context.services?.readOwnedCandidate==="function")bytes=await context.services.readOwnedCandidate({candidate,recipe});
  else if(typeof ownedPath==="string"){
    const rootsDoc=JSON.parse(fs.readFileSync(path.join(root,"build/config/media_library_roots.json"),"utf8"));
    const declared=rootsDoc.roots.map(row=>path.resolve(root,row.path));
    const source=path.resolve(root,ownedPath);
    if(!declared.some(base=>source===base||source.startsWith(`${base}${path.sep}`))||!fs.existsSync(source)||!fs.lstatSync(source).isFile()||fs.lstatSync(source).isSymbolicLink())throw fail("TECHNICAL_REJECT","owned candidate is outside a declared media root");
    for(let parent=path.dirname(source);parent.startsWith(root);parent=path.dirname(parent)){if(fs.lstatSync(parent).isSymbolicLink())throw fail("TECHNICAL_REJECT","owned candidate path contains a reparse point");if(parent===root)break;}
    bytes=fs.readFileSync(source);
  } else if(typeof context.services?.downloadProviderCandidate==="function")bytes=await context.services.downloadProviderCandidate({candidate,recipe,expectedMediaKind});
  else {
    if(!/^https?:\/\//i.test(candidate.directUrl||""))throw fail("AUTH_UNAVAILABLE","candidate has no registered provider refetch URL");
    // Audio (music/sfx) routes are approved by the audio source-class registry under the P00-frozen audio policy (paid Suno/AI33 and
    // Freesound included); the zero-cost visual provider qualification covers P04 visual routes only (2026-10-18 rehearsal: every
    // Freesound/AI33 audio candidate was refused here, which would have blocked the live P09).
    if(["music","sfx"].includes(candidate.mediaType)){
      const verdict=audioRouteApproval({context,providerId:candidate.providerId,kind:candidate.mediaType});
      if(!verdict.ok)throw fail("CAPABILITY_UNAVAILABLE",`audio route ${candidate.providerId} is not approved for ${candidate.mediaType}: ${verdict.code}`);
      // A generated bed is captured into the episode store at generation (p_audio_sourcing captureGeneratedAudio); it is never refetched.
      if(verdict.acquisition==="generated")throw fail("STALE_CHECKPOINT",`generated audio ${candidate.candidateId} (contentHash ${candidate.contentHash||"none"}, ext ${extension}) is not in the episode media store`);
      // Searched audio (Openverse/Freesound) carries its audio adapter contract (`<provider>-audio-v1`), not a visual transfer contract:
      // its approved route downloads the https clip directly, bounded (2026-10-18 rehearsal: every SFX failed the visual contract hash).
      if(!/^https:\/\//i.test(candidate.directUrl||""))throw fail("AUTH_UNAVAILABLE","audio candidate has no https clip URL");
      if(candidate.provenance?.contractHash!==sha(`${candidate.providerId}-audio-v1`))throw fail("STALE_CHECKPOINT",`audio candidate ${candidate.candidateId} was not produced by the current ${candidate.providerId} audio adapter`);
      const {download}=await import("./http.mjs"),part=`${file}.part`;
      try{await (context.services?.downloadAudio||context.services?.downloadMedia||download)(candidate.directUrl,part,{maxBytes:200*1024*1024,timeoutMs:Number(context.policy?.transferTimeoutMs)||120000,expectedKind:"audio"});}
      catch(error){fs.rmSync(part,{force:true});throw fail(error?.code&&/RATE|TIMEOUT|ECONN|TRANSPORT/.test(error.code)?error.code:"TRANSPORT_FAILURE",`audio download failed for ${candidate.candidateId}: ${String(error?.message||error).slice(0,300)}`);}
      bytes=fs.readFileSync(part);fs.rmSync(part,{force:true});
    }else{
      const {qualifyProviderRoutes}=await import("./p_media_adapters.mjs");
      if(!qualifyProviderRoutes({context}).eligibleProviderIds.includes(candidate.providerId))throw fail("CAPABILITY_UNAVAILABLE","provider route lost docs, probe, registration, enabled status, or zero-cost qualification");
    const {loadProviderContract,contractHash}=await import("./provider_contracts.mjs");
    if(contractHash(loadProviderContract(root,candidate.providerId))!==candidate.provenance?.contractHash)throw fail("STALE_CHECKPOINT","candidate provider contract hash is stale");
    const {readAdoptedProviderQualification}=await import("./provider_qualification_release.mjs");
    const adopted=readAdoptedProviderQualification({root,episodeId:context.episode});
    const qualification=adopted.snapshot.rows.find(row=>row.providerId===candidate.providerId);
    const contract=loadProviderContract(root,candidate.providerId);
    if(!qualification||qualification.status!=="qualified"||qualification.contractHash!==contractHash(contract))throw fail("CAPABILITY_UNAVAILABLE","current adopted provider qualification is required for transfer");
    const {download}=await import("./http.mjs");
    const fb=fallback?fairPolicy.policy.fallbackRightsBasis[candidate.rights.license]:null,P=Number(fb?.maximumPreviewSeconds),H=Number(fb?.maximumHeight),S=Number(fb?.maximumSourceDurationSec),durationSec=Math.floor(Number(candidate.technical?.durationMs||0)/1000);
    const transfer=await materializePProviderTransfer({context:{root,contract,qualification:{providerId:candidate.providerId,status:"QUALIFIED",contractHash:qualification.contractHash}},candidate,purpose:"editorial-check",destination:file,limits:{maxBytes:Number(contract.technical?.maxBytes)||100*1024*1024,maxDurationMs:Number(context.policy?.transferTimeoutMs)||120000,oversized:oversizedMediaPolicy(root)?{...oversizedMediaPolicy(root),window:clipWindow}:null,...(fallback&&candidate.providerId==="youtube"?{startSec:0,endSec:Math.max(1,Math.min(P,durationSec||P)),maxClipSec:P,maxHeight:Math.min(H,Number(candidate.technical?.height||H)),maxSourceDurationSec:S}:{})},services:{download:(url,destination,options)=>(context.services?.downloadMedia||download)(url,destination,{maxBytes:options.maxBytes,timeoutMs:options.timeoutMs,headers:options.headers}),materializeTyped:args=>materializeSketchfabTypedModel({root,...args}),spawn:async(file,args,options)=>{const r=spawnSync(file,args,{shell:false,windowsHide:true,encoding:"utf8",timeout:options.timeout,maxBuffer:options.maxBuffer});return {status:r.status,stdout:r.stdout,error:r.error||null};}}});
    if(transfer.destination!==file)file=transfer.destination;
    bytes=fs.readFileSync(file);
    if(transfer?.receipt?.derivativeWindow)fs.writeFileSync(derivativeFile,JSON.stringify({kind:transfer.receipt.transferKind,...transfer.receipt.derivativeWindow}));
    }
  }
  // A clip or rendition is not the source: it keeps its own identity and never enters the source store.
  let derivative=null;try{derivative=JSON.parse(fs.readFileSync(derivativeFile,"utf8"));}catch{derivative=null;}
  if(!Buffer.isBuffer(bytes))bytes=Buffer.from(bytes);
  const contentSha256=sha(bytes);
  if(!derivative&&candidate.contentHash&&candidate.contentHash!==contentSha256)throw fail("STALE_CHECKPOINT","refetched media does not match the candidate content hash");
  if(fs.existsSync(file)&&sha(fs.readFileSync(file))!==contentSha256)throw fail("STALE_CHECKPOINT","existing transient candidate bytes conflict with the current refetch");
  let storage=null;
  if(!derivative&&mediaKind!=="model3d"){
    let object;
    if(sourceIdentity)object=putEpisodeMediaSource({...sourceIdentity,bytes});
    else object=putEpisodeMedia({root,episode:context.episode,bytes,extension});
    storage=linkEpisodeMediaIntoRun({root,episode:context.episode,runId,destination:file,bytes,extension,object,link:context.services?.linkEpisodeMedia||fs.linkSync});
  }else if(!fs.existsSync(file))fs.writeFileSync(file,bytes,{flag:"wx"});
  const relativePath=path.relative(root,file).replaceAll("\\","/");
  // Owned files and generated audio have no search-provider contract; their technical probe uses the engine defaults.
  const generatedAudio=["music","sfx"].includes(candidate.mediaType)&&audioRouteApproval({context,providerId:candidate.providerId,kind:candidate.mediaType}).acquisition==="generated";
  const providerContract=candidate.providerId==="owned-library"||generatedAudio?{}:loadProviderContract(root,candidate.providerId);
  rememberFileHash(file,contentSha256);
  const probe=await probePSourceTechnicalAsync({file,kind:mediaKind,contract:providerContract,sourceRefs:[candidate.rights.evidenceUri]});
  if(storage)probe.storage=storage.mode==="copy"?{mode:"copy",linkFallback:storage.linkFallback}:{mode:"hardlink"};
  const result={schemaVersion:"PCandidateMaterializationV1",candidateId:candidate.candidateId,contentSha256,relativePath,mediaKind,probe,...(derivative?{derivative}:{}),rightsReceiptHash:rightsReceiptHash({...candidate,contentHash:contentSha256},rightsReceipt),recipeHash:sha(recipe),transient:true};
  const schema=JSON.parse(fs.readFileSync(new URL("../../schemas/PCandidateMaterializationV1.schema.json",import.meta.url),"utf8"));
  const errors=validateSchema(result,schema);if(errors.length)throw fail("SCHEMA_MISMATCH",errors.join("; "));
  return result;
}

export function createProductionMediaServices({context}={}){
  if(!context?.root||!context.episode||!context.runId)throw new TypeError("production media services require the current P stage context");
  const frozenContext=Object.freeze({...context,services:undefined});
  // Read on the first transfer, not at service creation: stages that never download need no P05 demand config.
  let p05Demand=null;
  const downloadMedia=async(url,destination,options={})=>{
    p05Demand??=JSON.parse(fs.readFileSync(path.join(context.root,"build/config/p05_demand.json"),"utf8"));
    const hostname=new URL(url).hostname.toLowerCase();
    const group=Object.entries(p05Demand.downloadHostGroups||{}).find(([,hosts])=>hosts.includes(hostname))?.[0];
    const bandwidth=group&&p05Demand.downloadHostBandwidth?.[group]?{key:group,...p05Demand.downloadHostBandwidth[group]}:null;
    const {download}=await import("./http.mjs");
    return download(url,destination,{...options,...(bandwidth?{bandwidth}:{})});
  };
  const raw=Object.freeze({...context.services,downloadMedia});
  const routeContext=Object.freeze({...context,services:raw});
  const routes=createPRouteClients({context:routeContext});
  const pAudio=createGeminiPAudioAuditionServices({context:routeContext});
  return {
    // P05 preview-first review downloads previews through this route; it was built here but never returned, so every preview
    // candidate deferred CAPABILITY_UNAVAILABLE "preview media download route is unavailable" (EP001 P05 met 3/379, 2026-10-23).
    downloadMedia,
    audioAuditionTransport:request=>pAudio.observe(request),
    audioAuditionReviewer:request=>pAudio.review(request),
    materializeCandidate:args=>materialize({context:routeContext,...args,runId:args?.runId||frozenContext.runId,expectedMediaKind:args?.expectedMediaKind||kindOf(args?.candidate?.mediaType)}),
    async p05VisualJudge({candidate,requirement,file,mediaKind}={}){
      let imageSha256=sha("");
      let perceptualFingerprint=null;
      try{
        if(!["image","video"].includes(mediaKind)||typeof file!=="string"||!fs.existsSync(file))return visualFallback();
        const durationMs=Number(candidate?.technical?.durationMs);
        if(mediaKind==="video"&&(!Number.isFinite(durationMs)||durationMs<=0))return visualFallback();
        const times=mediaKind==="video"?[0.2,0.5,0.8].map(fraction=>durationMs*fraction/1000):[null];
        const frames=times.map(timeSec=>visualJpeg({file,timeSec,extract:raw.extractP05VisualFrame,context}));
        try{perceptualFingerprint=await fingerprintP05Frame({root:context.root,episode:context.episode,frame:frames[0]});}
        catch(error){console.warn(`P05 optional visual fingerprint unavailable for ${candidate?.candidateId||"candidate"}: ${error.code||"FINGERPRINT_FAILED"}`);}
        const hashes=frames.map(sha);
        imageSha256=hashes.length===1?hashes[0]:sha(hashes.join(":"));
        const visualPlan=requirement?.visualPlan||null;
        // W515: every shot also forbids a persistent third-party watermark/source bug (the W513 exclusion, added exactly once), so a visible bug rejects the pair
        // here instead of surfacing at P10 as an un-removable overlay.
        const shot=visualPlan?{idealShot:visualPlan.idealShot,subject:visualPlan.subject,place:visualPlan.place,era:visualPlan.era,mustShow:visualPlan.mustShow,mustAvoid:withWatermarkMustAvoid(visualPlan.mustAvoid),visualRole:visualPlan.visualRole}:{context:requirement?.context||null,purpose:requirement?.purpose||null,mustAvoid:withWatermarkMustAvoid([])};
        const userText=JSON.stringify(canonical({shot,images:hashes.map((hash,index)=>({index:index+1,sha256:hash,timePercent:mediaKind==="video"?[20,50,80][index]:null})),instruction:"Judge what these actual images show against the shot. Report only visible facts. MISMATCH violated entries must name concrete subject, place, era, or mustAvoid conflicts; copy the exact mustAvoid text into violated for every forbidden item that is visibly present and list nothing that is absent. Return strict VisualAssessmentV1 JSON: verdict MATCH/PARTIAL/MISMATCH/UNVIEWABLE, integer score 0-100, caption <=160 chars, shotScale wide/medium/close/detail or null, violated string array."}));
        const media=frames.map(bytes=>({mimeType:"image/jpeg",base64:bytes.toString("base64")}));
        const invoke=raw.p05VisualJudgeTransport;
        const response=typeof invoke==="function"?await invoke({task:"media-triage-visual",userText,media,context:routeContext}):await (await import("./llm_client.mjs")).runLlmTask(context.root,"media-triage-visual",{episode:context.episode,requestId:`p05-visual-${sha({candidateId:candidate?.candidateId,requirementId:requirement?.opportunityId,imageSha256}).slice(0,24)}`,systemText:"Examine every attached image. Return one strict JSON object with verdict, score, caption, shotScale, violated. Do not infer unseen facts or select media.",userText,media,jsonMode:true,transmissionPurpose:"candidate-triage"});
        if(response?.fallback||typeof response?.text!=="string")return visualFallback(imageSha256,response?.authoredBy?.model,perceptualFingerprint);
        const value=JSON.parse(response.text);
        if(!value||typeof value!=="object"||Array.isArray(value)||!VISUAL_VERDICTS.has(value.verdict)||!Number.isInteger(value.score)||value.score<0||value.score>100||typeof value.caption!=="string"||value.caption.length>160||!(value.shotScale===null||SHOT_SCALES.has(value.shotScale))||!Array.isArray(value.violated)||value.violated.some(item=>typeof item!=="string"||!item.trim()))return visualFallback(imageSha256,response?.authoredBy?.model,perceptualFingerprint);
        return {schemaVersion:"VisualAssessmentV1",verdict:value.verdict,score:value.score,caption:value.caption,shotScale:value.shotScale,violated:value.violated,imageSha256,model:String(response?.authoredBy?.model||response?.routeProvenance?.requestedModel||"gemma-4-26b-a4b-it"),requestId:response?.requestId||null,...(perceptualFingerprint?{perceptualFingerprint}:{})};
      }catch{return visualFallback(imageSha256,"gemma-4-26b-a4b-it",perceptualFingerprint);}
    },
    async p05Relevance({candidate,requirement,rubric,stageId=context.stageId}={}){
      const taskName=stageId==="P05"?"p05-relevance":stageId==="P06"?"p06-relevance":null;
      if(!taskName||context.stageId!==stageId)return {status:"UNKNOWN",reason:"relevance route is not registered for the actual P stage",cause:"AUTH_UNAVAILABLE"};
      const invoke=stageId==="P06"?(raw.p06RelevanceTransport||raw.p06Relevance):(raw.p05RelevanceTransport||raw.p05Relevance);
      if(!rubric||!Number.isFinite(Number(rubric.minimumScore))||!Number.isFinite(Number(rubric.minimumCoverage)))return {status:"UNKNOWN",reason:"approved profile has no canonical frozen P05 relevance rubric"};
      const protectedContext=requirement?.inventoryQuery?.protectedContext||requirement?.protectedContext||null;
      const evidence={candidate,candidateHash:sha(candidate),requirement,requirementHash:sha(requirement),rubric,rubricHash:sha(rubric),...(protectedContext?{protectedContext,protectedContextHash:sha(protectedContext)}:{})};
      const userText=JSON.stringify(canonical(evidence));
      let response;
      const responseJsonSchema={type:"object",additionalProperties:false,required:["candidateHash","requirementHash","score","coverage","matchedTerms","queryTerms","warning",...(protectedContext?.mode==="structured"?["protectedContextAssessment"]:[])],properties:{candidateHash:{type:"string",const:evidence.candidateHash},requirementHash:{type:"string",const:evidence.requirementHash},score:{type:"number",minimum:0,maximum:100},coverage:{type:"number",minimum:0,maximum:1},matchedTerms:{type:"array",maxItems:64,items:{type:"string",maxLength:160}},queryTerms:{type:"array",maxItems:64,items:{type:"string",maxLength:160}},warning:{type:"boolean"},...(protectedContext?.mode==="structured"?{protectedContextAssessment:protectedContextAssessmentSchema({candidateHash:evidence.candidateHash,requirementHash:evidence.requirementHash,protectedContext})}:{})}};
      const systemText=`Score only the supplied candidate against the frozen requirement and rubric. Return strict JSON with candidateHash, requirementHash, score, coverage, matchedTerms, warning, and queryTerms.${protectedContext?.mode==="structured"?" Include protectedContextAssessment with one verdict/evidence row for each exact entity, place, era, and exclusion term, in supplied order; do not infer unobserved media facts.":""} Do not accept or select media.`;
      try{if(typeof invoke==="function")response=await invoke({task:taskName,userText,evidence,responseJsonSchema,context:routeContext});else response=await routes.lunaClient.call(taskName,{systemText,userText,jsonMode:true,responseJsonSchema,requestedOutputTokens:routes.getTaskSpec(taskName).maxTokens,logicalUnitId:`${evidence.candidateHash}:${evidence.requirementHash}`});}catch(error){return {status:"UNKNOWN",reason:`Luna relevance route unavailable: ${error.code||"provider-error"}; ${String(error.message||"").slice(0,240)}`,cause:error.code||"TRANSPORT_FAILURE",errorClass:error.errorClass||null};}
      const author=response?.authoredBy||{},receipt=response?.routeEvidence;let value;try{if(typeof response?.text!=="string")throw Object.assign(new Error("relevance response has no authenticated model text"),{code:"PROVIDER_SHAPE_ERROR"});value=parsePModelJson(response,{root:context.root,taskName}).value;}catch(error){return {status:"UNKNOWN",reason:`Luna relevance completion invalid: ${error.errorClass||error.code}; ${String(error.message||"").slice(0,240)}`,cause:error.code||"SCHEMA_MISMATCH",errorClass:error.errorClass||null};}
      const receiptCheck=validateLunaReceipt(receipt,{context,taskName,policyHash:context.policy?.productionLunaTransport?.policyHash});
      if(!receiptCheck.ok||!receipt.requestId||
         value?.candidateHash!==evidence.candidateHash||value?.requirementHash!==evidence.requirementHash||
         !Number.isFinite(value?.score)||!Number.isFinite(value?.coverage)||!Array.isArray(value?.matchedTerms))return {status:"UNKNOWN",reason:"Luna response envelope is unauthenticated or does not bind frozen candidate and requirement evidence"};
      let protectedContextAssessment=null;
      if(protectedContext?.mode==="structured"){
        protectedContextAssessment=value.protectedContextAssessment;
        const checked=validateProtectedContextAssessment({assessment:protectedContextAssessment,candidateHash:evidence.candidateHash,requirementHash:evidence.requirementHash,protectedContext});
        if(!checked.ok)return {status:"UNKNOWN",reason:`authenticated protected-context assessment is malformed: ${checked.errors.join("; ")}`,cause:"SCHEMA_MISMATCH",errorClass:"malformed-model-response",protectedContextAssessment};
      }
      const relevanceValue={queryTerms:Array.isArray(value.queryTerms)?value.queryTerms:(candidate.relevance?.queryTerms||[]),score:value.score,coverage:value.coverage,matchedTerms:value.matchedTerms,warning:value.warning===true,...(protectedContextAssessment?{protectedContextAssessment}:{})};
      const receiptCandidateHash=stageId==="P06"?sha({...candidate,relevance:{queryTerms:relevanceValue.queryTerms||[],matchedTerms:relevanceValue.matchedTerms||[],coverage:relevanceValue.coverage??null,score:relevanceValue.score??null,warning:relevanceValue.warning===true}}):evidence.candidateHash;
      return {status:"VALUE",value:relevanceValue,authoredBy:{...author,provider:receipt.provider,model:receipt.selectedModel,accountId:receipt.accountId},requestId:receipt.requestId,routeVersion:`${receipt.provider}/${receipt.selectedModel}`,relevanceReceipt:{candidateHash:receiptCandidateHash,requirementHash:evidence.requirementHash,envelope:receipt}};
    },
    async p05RelevanceBatch(rows=[]){
      if(context.stageId!=="P05"||!Array.isArray(rows)||!rows.length)throw fail("MISSING_FIELD","P05 relevance batch requires candidate rows");
      const requirement=rows[0].requirement,rubric=rows[0].rubric,protectedContext=requirement?.inventoryQuery?.protectedContext||requirement?.protectedContext||null;
      if(!rubric||!Number.isFinite(Number(rubric.minimumScore))||!Number.isFinite(Number(rubric.minimumCoverage))||rows.some(row=>sha(row.requirement)!==sha(requirement)||sha(row.rubric)!==sha(rubric)))throw fail("SCHEMA_MISMATCH","P05 relevance batch has mixed or missing frozen requirements");
      const evidence=rows.map(({candidate})=>({candidate,candidateHash:sha(candidate),requirementHash:sha(requirement)}));
      if(new Set(evidence.map(row=>row.candidateHash)).size!==evidence.length)throw fail("SCHEMA_MISMATCH","P05 relevance batch repeats candidate evidence");
      const input={requirement,requirementHash:sha(requirement),rubric,rubricHash:sha(rubric),...(protectedContext?{protectedContext,protectedContextHash:sha(protectedContext)}:{}),candidates:evidence},structured=protectedContext?.mode==="structured";
      const contract={type:"object",additionalProperties:false,required:["verdicts"],properties:{verdicts:{type:"array",minItems:rows.length,maxItems:rows.length,items:{type:"object",additionalProperties:false,required:["candidateHash","requirementHash","score","coverage","matchedTerms","queryTerms","warning",...(structured?["protectedContextAssessment"]:[])],properties:{candidateHash:{type:"string"},requirementHash:{type:"string"},score:{type:"number",minimum:0,maximum:100},coverage:{type:"number",minimum:0,maximum:1},matchedTerms:{type:"array",maxItems:64,items:{type:"string",maxLength:160}},queryTerms:{type:"array",maxItems:64,items:{type:"string",maxLength:160}},warning:{type:"boolean"},...(structured?{protectedContextAssessment:protectedContextAssessmentSchema({requirementHash:input.requirementHash,protectedContext})}:{})}}}}};
      const systemText="Score every candidate independently against the one frozen requirement and rubric. Return strict JSON with verdicts in candidate order, exactly one per supplied candidate. Bind both hashes."+(structured?" Include protectedContextAssessment bound to that verdict's candidateHash, with one verdict/evidence row for each exact entity, place, era, and exclusion term, in supplied order.":"")+" Do not infer unobserved media facts or select media.";
      const userText=JSON.stringify(canonical(input)),taskName="p05-relevance",maxTokens=routes.getTaskSpec(taskName).maxTokens;
      const ceiling=JSON.parse(fs.readFileSync(path.join(context.root,"build/config/llm_routing.json"),"utf8")).productionLunaTransport.boundedContextCeilingTokens;
      if(Buffer.byteLength(userText+JSON.stringify(contract)+systemText,"utf8")+maxTokens>ceiling)throw fail("output-budget-rejected","P05 relevance batch exceeds bounded context ceiling");
      let response;try{const invoke=raw.p05RelevanceBatchTransport||raw.p05RelevanceTransport;response=typeof invoke==="function"?await invoke({task:taskName,userText,evidence:input,responseJsonSchema:contract,context:routeContext}):await routes.lunaClient.call(taskName,{systemText,userText,jsonMode:true,responseJsonSchema:contract,requestedOutputTokens:maxTokens,logicalUnitId:`${input.requirementHash}:${sha(evidence.map(row=>row.candidateHash))}`});}
      catch(error){throw fail(error.code||"TRANSPORT_FAILURE",`Luna relevance batch unavailable: ${String(error.message||"").slice(0,160)}`);}
      if(typeof response?.text!=="string")throw fail("PROVIDER_SHAPE_ERROR","P05 relevance batch lacks model text");
      const parsed=parsePModelJson(response,{root:context.root,taskName}).value,receipt=response.routeEvidence;
      if(!validateLunaReceipt(receipt,{context,taskName,policyHash:context.policy?.productionLunaTransport?.policyHash}).ok||!Array.isArray(parsed?.verdicts)||parsed.verdicts.length!==rows.length)throw fail("SCHEMA_MISMATCH","P05 relevance batch lacks an authenticated complete census");
      return parsed.verdicts.map((value,index)=>{
        const bound=evidence[index];if(value?.candidateHash!==bound.candidateHash||value.requirementHash!==input.requirementHash||!Number.isFinite(value.score)||value.score<0||value.score>100||!Number.isFinite(value.coverage)||value.coverage<0||value.coverage>1||!Array.isArray(value.matchedTerms)||!Array.isArray(value.queryTerms)||typeof value.warning!=="boolean")throw fail("SCHEMA_MISMATCH","P05 relevance batch verdict does not bind its pair");
        let assessment=null;if(structured){
          // Same typed outcome as the single-pair route: a malformed assessment leaves this pair UNKNOWN (never accepted, rejudged next run) instead of failing the stage.
          assessment=value.protectedContextAssessment;
          const checked=validateProtectedContextAssessment({assessment,candidateHash:bound.candidateHash,requirementHash:input.requirementHash,protectedContext});if(!checked.ok)return {status:"UNKNOWN",reason:`authenticated protected-context assessment is malformed: ${checked.errors.join("; ")}`,cause:"SCHEMA_MISMATCH",errorClass:"malformed-model-response",protectedContextAssessment:assessment};
        }else if(Object.hasOwn(value,"protectedContextAssessment"))throw fail("SCHEMA_MISMATCH","P05 relevance batch has unexpected protected context");
        return {status:"VALUE",value:{queryTerms:value.queryTerms,score:value.score,coverage:value.coverage,matchedTerms:value.matchedTerms,warning:value.warning,...(assessment?{protectedContextAssessment:assessment}:{})},authoredBy:{...response.authoredBy,provider:receipt.provider,model:receipt.selectedModel,accountId:receipt.accountId},requestId:receipt.requestId,routeVersion:`${receipt.provider}/${receipt.selectedModel}`,relevanceReceipt:{candidateHash:bound.candidateHash,requirementHash:input.requirementHash,envelope:receipt}};
      });
    },
    async p06GapRecovery(request={}){
      const {context:requestContext,gaps,frontierHash,semanticRounds}=request;
      const invoke=raw.p06GapRecoveryTransport||raw.p06GapRecovery;
      if(typeof invoke==="function")return invoke({...request,context:requestContext||routeContext,gaps,frontierHash,semanticRounds});
      if((requestContext||routeContext).stageId!=="P06")return (gaps||[]).map(()=>({disposition:"DEFERRED",variantKeys:[],inputManifestHashes:[],outputManifestHashes:[],actualDecisionReceipt:null,error:{schemaVersion:"CommonErrorV1",code:"AUTH_UNAVAILABLE",action:"DEFER",message:"registered P06 recovery route is unavailable for the actual stage",retryable:true}}));
      const {recoverProductionPInventory}=await import("./p_inventory_recovery.mjs");return recoverProductionPInventory({...request,context:requestContext||routeContext,gaps,frontierHash,semanticRounds});
    },
  };
}
