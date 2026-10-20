/**
 * P10 media enhancement (W513). Carries the S-era enhancement kit (letterbox crop, persistent
 * overlay treatment, archival restoration, still upscaling) into the P pipeline.
 *
 * Contract:
 *  - Original P08 evidence is never modified. Every change is a content-addressed derivative
 *    (key = source sha256 + recipe hash) kept in an episode-level workspace and REUSED across runs.
 *  - One probe per source hash (sampled frames, cached on disk), then one ffmpeg pass per derivative.
 *  - GPU-free ffmpeg filters only. Real-ESRGAN is used for stills only when the policy-named local
 *    binary already exists; it is never fetched and never run for video.
 *  - Evidentiary sources (W507: they keep original colour) receive crop / overlay handling only.
 *  - An overlay that cannot be removed without cutting the protected subject blocks the asset
 *    (replacement flag) instead of shipping it.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawn,spawnSync} from "node:child_process";
import sharp from "sharp";
import {
  detectLetterboxCrop,detectPersistentOverlays,chooseOverlayTreatment,registerDerivative,enhanceStillSync,loadMediaEnhancePolicy,
  WATERMARK_MUST_AVOID,withWatermarkMustAvoid as legacyWithWatermarkMustAvoid,
} from "./media_enhance.mjs";
import {resolveLookFfmpegPath} from "./look_grade.mjs";
import {resolveFraming,loadFramingPolicy,probeGeometry} from "./media_geometry.mjs";
import {renderGraphHash,buildAssetClosure,validateRenderGraph} from "./render_graph.mjs";
import {renameWithRetry} from "./files.mjs";
import {unitMediaError} from "./p_visual_integrity.mjs";

export const MEDIA_ENHANCEMENT_SCHEMA="MediaEnhancementV1";
export const EVIDENTIARY_REASON="evidentiary source remains truthful";
const PROBE_VERSION=3,RECIPE_VERSION=1,PW=160,PH=90,POOL_LIMIT=2;
const DEFAULT_LIMITS=Object.freeze({
  maxTotalCropFraction:0.35,   // letterbox + ticker crop may never remove more than this share of the picture
  minWideBandFraction:0.6,     // an overlay at least this wide is a ticker/bar: cropped away, never blurred
  logoMarginProbePx:1.5,       // margin added around a tightened logo box (probe pixels)
  stableRange:8,               // max per-pixel luma swing for a pixel to count as persistent
  edgeStep:20,                 // luma step that makes a pixel an edge
  minStablePixels:8,
  minStableDensity:0.006,
  minSceneMotion:1.5,          // pixel-level overlay evidence needs motion elsewhere in the frame
  lanczosFallbackMaxRatio:null // null -> framing policy upscaleFailRatio
});
const ARCHIVE_PROVIDER=/(^|[^a-z0-9])(archive|archives|archival|loc|nara|prelinger|newsreel|historical)([^a-z0-9]|$)/i;
const GENERATED=/gpt-image|ai-generated|generated|synthetic/i;

const fail=(code,message,extra={})=>Object.assign(new Error(message),{code},extra);
const hashFile=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const evenDown=n=>Math.floor(n/2)*2,evenUp=n=>Math.ceil(n/2)*2;
const rel=(root,file)=>path.relative(root,file).replaceAll("\\","/");
const hit=(a,b)=>a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y;
const insideRoot=(root,relative)=>{
  if(typeof relative!=="string"||path.isAbsolute(relative)||path.win32.isAbsolute(relative)||relative.replaceAll("\\","/").split("/").some(p=>!p||p==="."||p===".."))throw fail("MISSING_FIELD","unsafe enhancement asset path");
  const base=path.resolve(root),file=path.resolve(base,relative);
  if(!file.startsWith(base+path.sep))throw fail("MISSING_FIELD","enhancement asset escapes root");
  return file;
};
// W583: a Windows lock (AV/indexer/reader) on a rename is retried briefly; one that outlasts the retry is a retryable
// TRANSPORT_FAILURE for the stage, never a raw EPERM (unknown code -> SCHEMA_MISMATCH BLOCKED) and never a media replacement.
const LOCKED=new Set(["EPERM","EACCES","EBUSY"]);
const renameLocked=(from,to)=>{try{renameWithRetry(from,to,{removeSourceOnFailure:true});}catch(error){if(LOCKED.has(error?.code))throw fail("TRANSPORT_FAILURE",`enhancement file stayed locked (${error.code}): ${path.basename(to)}`,{retryable:true});throw error;}};
const writeAtomic=(file,text)=>{fs.mkdirSync(path.dirname(file),{recursive:true});const temp=`${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;fs.writeFileSync(temp,text);renameLocked(temp,file);};
// W583: ffmpeg that cannot start (spawn error other than a time-out) is an engine defect, never one asset's fault.
const spawnDefect=result=>result?.error&&result.error.code!=="ETIMEDOUT"?fail("CAPABILITY_BLOCK",`P10 enhancement ffmpeg failed to start: ${result.error.code||result.error.message}`,{engineDefect:true}):null;
const readJsonQuiet=file=>{try{return JSON.parse(fs.readFileSync(file,"utf8"));}catch{return null;}};
const assetKind=asset=>asset?.kind||asset?.assetKind||null;

/** The exact one-liner the P05 visual judge needs: append the watermark exclusion to a shot's mustAvoid list. */
export const withWatermarkMustAvoid=legacyWithWatermarkMustAvoid;
export {WATERMARK_MUST_AVOID};

/** Default async runner: real concurrency for the bounded pool, no shell. Tests inject their own (sync or async). */
export function spawnAsync(command,args,options={}){
  return new Promise(resolve=>{
    const out=[],err=[];let child;
    try{child=spawn(command,args,{windowsHide:true,shell:false,stdio:["ignore","pipe","pipe"]});}
    catch(error){resolve({status:null,error,stdout:Buffer.alloc(0),stderr:Buffer.from(String(error.message))});return;}
    child.stdout.on("data",c=>out.push(c));child.stderr.on("data",c=>err.push(c));
    child.on("error",error=>resolve({status:null,error,stdout:Buffer.concat(out),stderr:Buffer.concat(err)}));
    child.on("close",status=>resolve({status,stdout:Buffer.concat(out),stderr:Buffer.concat(err)}));
  });
}
const exec=async(runner,command,args,options={})=>runner(command,args,{windowsHide:true,shell:false,maxBuffer:64*1024*1024,...options});
const asText=value=>value==null?"":Buffer.isBuffer(value)?value.toString("utf8"):String(value);

// W583: a fatal error stops handing out new assets but lets in-flight siblings settle before it is rethrown.
async function mapBounded(rows,limit,worker){
  let cursor=0,firstError=null;const out=new Array(rows.length);
  await Promise.all(Array.from({length:Math.min(Math.max(1,limit),rows.length)},async()=>{while(!firstError){const i=cursor++;if(i>=rows.length)return;try{out[i]=await worker(rows[i],i);}catch(error){firstError??=error;}}}));
  if(firstError)throw firstError;
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Detection (probe space is 160x90 luma). Overlay detection runs on the letterbox-cropped view so bar edges are not
// mistaken for a logo; boxes are returned in full-frame probe coordinates.
// ---------------------------------------------------------------------------------------------------------------------
function cropFrames(frames,w,rect){
  return frames.map(frame=>{const out=new Uint8Array(rect.width*rect.height);for(let y=0;y<rect.height;y++)out.set(frame.subarray((rect.y+y)*w+rect.x,(rect.y+y)*w+rect.x+rect.width),y*rect.width);return out;});
}
const overlayRegions=(w,h)=>[
  {type:"corner-logo",corner:"top-left",x:0,y:0,width:Math.ceil(w*.22),height:Math.ceil(h*.18)},
  {type:"corner-logo",corner:"top-right",x:Math.floor(w*.78),y:0,width:Math.ceil(w*.22),height:Math.ceil(h*.18)},
  {type:"corner-logo",corner:"bottom-left",x:0,y:Math.floor(h*.82),width:Math.ceil(w*.22),height:Math.ceil(h*.18)},
  {type:"corner-logo",corner:"bottom-right",x:Math.floor(w*.78),y:Math.floor(h*.82),width:Math.ceil(w*.22),height:Math.ceil(h*.18)},
  {type:"news-ticker",corner:"bottom-band",x:0,y:Math.floor(h*.84),width:w,height:Math.ceil(h*.16)},
].map(r=>({...r,width:Math.min(r.width,w-r.x),height:Math.min(r.height,h-r.y)}));

function stableEdges(frames,w,region,limits){
  let count=0,minX=Infinity,minY=Infinity,maxX=-1,maxY=-1;const first=frames[0];
  for(let y=region.y;y<region.y+region.height;y++)for(let x=region.x;x<region.x+region.width;x++){
    const at=y*w+x,v=first[at];
    const step=Math.max(x+1<w?Math.abs(v-first[at+1]):0,x>0?Math.abs(v-first[at-1]):0,at+w<first.length?Math.abs(v-first[at+w]):0,at>=w?Math.abs(v-first[at-w]):0);
    if(step<=limits.edgeStep)continue;
    let low=255,high=0;for(const frame of frames){const v=frame[at];if(v<low)low=v;if(v>high)high=v;}
    if(high-low>limits.stableRange)continue;
    count++;if(x<minX)minX=x;if(y<minY)minY=y;if(x>maxX)maxX=x;if(y>maxY)maxY=y;
  }
  return {count,box:count?{x:minX,y:minY,width:maxX-minX+1,height:maxY-minY+1}:null};
}
function motionOutside(frames,w,h,region){
  const a=frames[0],b=frames[frames.length-1];let total=0,n=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){if(x>=region.x&&x<region.x+region.width&&y>=region.y&&y<region.y+region.height)continue;total+=Math.abs(a[y*w+x]-b[y*w+x]);n++;}
  return n?total/n:0;
}
const grow=(box,margin,region)=>{const x=Math.max(region.x,Math.floor(box.x-margin)),y=Math.max(region.y,Math.floor(box.y-margin)),x2=Math.min(region.x+region.width,Math.ceil(box.x+box.width+margin)),y2=Math.min(region.y+region.height,Math.ceil(box.y+box.height+margin));return {x,y,width:x2-x,height:y2-y};};

export function detectOverlaysInView(frames,w,h,offset={x:0,y:0},limits=DEFAULT_LIMITS){
  if(!Array.isArray(frames)||frames.length<2)return [];
  const regions=overlayRegions(w,h),legacy=detectPersistentOverlays(frames,w,h);
  const found=[];
  for(const region of regions){
    const prior=legacy.find(row=>row.corner===region.corner);
    const stable=stableEdges(frames,w,region,limits);
    const minPixels=Math.max(limits.minStablePixels,Math.ceil(limits.minStableDensity*region.width*region.height));
    let source=null;
    if(prior)source="region";
    else if(stable.count>=minPixels&&motionOutside(frames,w,h,region)>=limits.minSceneMotion)source="pixel";
    if(!source)continue;
    // Tighten corner logos to the persistent pixels so delogo smears the logo, not a fifth of the frame.
    const tight=stable.box&&stable.count>=4?(region.type==="corner-logo"?grow(stable.box,2,region):{...stable.box}):null;
    const box=tight||{x:region.x,y:region.y,width:region.width,height:region.height};
    found.push({
      type:region.type,corner:region.corner,source,
      x:box.x+offset.x,y:box.y+offset.y,width:box.width,height:box.height,
      region:{x:region.x+offset.x,y:region.y+offset.y,width:region.width,height:region.height},
      stableEdgePixels:stable.count,
      temporalDifference:prior?.temporalDifference??null,edgeDensity:prior?.edgeDensity??null,
    });
  }
  // A ticker band already covers the bottom corners; treat that as one overlay.
  return found.some(row=>row.type==="news-ticker")?found.filter(row=>row.type==="news-ticker"||!row.corner.startsWith("bottom-")):found;
}

function frameRateFromProbe(stderr){
  const videoLine=asText(stderr).match(/(?:^|\n)\s*Stream #\d+:\d+[^\r\n]*Video:[^\r\n]*/i)?.[0]||"";
  const match=videoLine.match(/\b(\d+(?:\.\d+)?)\s+(?:fps|tbr)\b/i),value=match?Number(match[1]):NaN;
  return Number.isFinite(value)&&value>0?value:null;
}

async function probeAsset({asset,source,kind,workspace,runner,ffmpeg}){
  const width=Number(asset.geometry?.width),height=Number(asset.geometry?.height);
  if(!(width>0&&height>0))throw fail("MISSING_FIELD",`visual ${asset.assetId} lacks measured geometry`);
  const file=path.join(workspace,"probes",`${asset.sourceHash}.json`);
  const saved=readJsonQuiet(file);
  if(saved&&saved.probeVersion===PROBE_VERSION&&saved.sourceHash===asset.sourceHash&&saved.kind===kind&&saved.width===width&&saved.height===height)return {...saved,probeCached:true};
  let frames=[],interlaced=false,frameRate=null;
  if(kind==="video"){
    const sample=async seek=>{
      const result=await exec(runner,ffmpeg,["-hide_banner","-loglevel","info",...(seek?["-ss","0.5"]:[]),"-i",source,"-vf",`fps=2,scale=${PW}:${PH}:flags=area,format=gray`,"-frames:v","6","-an","-f","rawvideo","pipe:1"],{encoding:null});
      const raw=result.stdout||Buffer.alloc(0),size=PW*PH,rows=[];
      for(let offset=0;offset+size<=raw.length;offset+=size)rows.push(Uint8Array.from(raw.subarray(offset,offset+size)));
      return {result,rows};
    };
    let attempt=await sample(true);const defect=spawnDefect(attempt.result);if(defect)throw defect;if(!attempt.rows.length)attempt=await sample(false);
    if(attempt.result.status!==0||!attempt.rows.length)throw fail("COVERAGE_BLOCK",`enhancement probe failed for ${asset.assetId}: ${attempt.result.error?.code||attempt.result.status}`);
    frames=attempt.rows;
    const stderr=asText(attempt.result.stderr);
    interlaced=/Stream #\d+:\d+[^\n]*Video:[^\n]*\((?:[^)]*,\s*)?(?:top first|bottom first)\)/i.test(stderr);
    frameRate=frameRateFromProbe(stderr);
  }else{
    const raw=await sharp(source).removeAlpha().toColourspace("b-w").resize(PW,PH,{fit:"fill"}).raw().toBuffer();
    if(raw.length!==PW*PH)throw fail("COVERAGE_BLOCK",`enhancement probe produced an unexpected sample size for ${asset.assetId}`);
    frames=[Uint8Array.from(raw)];
  }
  const crop=detectLetterboxCrop(frames,PW,PH,{threshold:kind==="video"?18:10});
  const view=crop.detected?{frames:cropFrames(frames,PW,crop.crop),width:crop.crop.width,height:crop.crop.height,offset:{x:crop.crop.x,y:crop.crop.y}}:{frames,width:PW,height:PH,offset:{x:0,y:0}};
  const overlays=kind==="video"?detectOverlaysInView(view.frames,view.width,view.height,view.offset):[];
  const record={probeVersion:PROBE_VERSION,sourceHash:asset.sourceHash,kind,width,height,frameCount:frames.length,frameRate,interlaced,crop,overlays};
  writeAtomic(file,JSON.stringify(record)+"\n");
  return {...record,probeCached:false};
}

// ---------------------------------------------------------------------------------------------------------------------
// Planning: probe-space findings -> source-pixel crop rectangle, delogo boxes, replacement flags.
// ---------------------------------------------------------------------------------------------------------------------
export function planGeometry({observed,limits=DEFAULT_LIMITS,protectedRegion=null}){
  const sw=observed.width,sh=observed.height,kx=sw/PW,ky=sh/PH;
  const rect={x:0,y:0,x2:sw,y2:sh};
  const c=observed.crop;
  if(c?.detected){
    const b=c.bars;
    // The probe's boundary cell mixes bar and picture, so each detected bar side is cropped one cell further in.
    const x=b.left>0?evenUp(Math.ceil((b.left+1)*kx)):0,y=b.top>0?evenUp(Math.ceil((b.top+1)*ky)):0;
    const x2=b.right>0?evenDown(Math.floor((PW-b.right-1)*kx)):sw,y2=b.bottom>0?evenDown(Math.floor((PH-b.bottom-1)*ky)):sh;
    if(x2-x>=32&&y2-y>=32){rect.x=x;rect.y=y;rect.x2=x2;rect.y2=y2;}
  }
  const letterboxed=rect.x>0||rect.y>0||rect.x2<sw||rect.y2<sh;
  // Default protected subject: the central part of the PICTURE area (after any letterbox crop), not of the padded frame.
  const pw=rect.x2-rect.x,ph=rect.y2-rect.y;
  const subject=protectedRegion||{x:rect.x+Math.round(pw*.22),y:rect.y+Math.round(ph*.18),width:Math.round(pw*.56),height:Math.round(ph*.64)};
  const findings=[],delogos=[];
  const fraction=()=>1-((rect.x2-rect.x)*(rect.y2-rect.y))/(sw*sh);
  for(const overlay of observed.overlays||[]){
    const choice=chooseOverlayTreatment(overlay,{crop:c?.detected?c.crop:null});
    const margin=Math.ceil(limits.logoMarginProbePx);
    const box={x:Math.max(0,Math.floor((overlay.x-margin)*kx)),y:Math.max(0,Math.floor((overlay.y-margin)*ky)),width:0,height:0};
    box.width=Math.min(sw,Math.ceil((overlay.x+overlay.width+margin)*kx))-box.x;box.height=Math.min(sh,Math.ceil((overlay.y+overlay.height+margin)*ky))-box.y;
    const finding=detail=>({detection:overlay,box,...detail});
    if(choice.action==="crop"){findings.push(finding({treatment:"crop",reason:choice.reason}));continue;}
    if(overlay.type==="news-ticker"||overlay.width>=limits.minWideBandFraction*PW){
      const cutY=evenDown(Math.floor(Math.max(overlay.region.y,overlay.y-1)*ky));
      const nextHeight=cutY-rect.y,before=rect.y2;
      const protectedHit=subject.y+subject.height>cutY;
      rect.y2=Math.min(rect.y2,cutY);
      if(protectedHit||nextHeight<32||fraction()>limits.maxTotalCropFraction){rect.y2=before;findings.push(finding({treatment:"replace",reason:protectedHit?"wide overlay band overlaps the protected subject region":"cropping away the wide overlay band would remove too much picture"}));}
      else findings.push(finding({treatment:"crop-edge",reason:"wide overlay band is cropped away from the bottom edge"}));
      continue;
    }
    if(hit(box,subject)){findings.push(finding({treatment:"replace",reason:"overlay intersects the protected subject region"}));continue;}
    delogos.push(box);findings.push(finding({treatment:"delogo",reason:choice.reason}));
  }
  const width=rect.x2-rect.x,height=rect.y2-rect.y;
  const boxes=[];
  for(const box of delogos){
    const x=Math.max(1,box.x-rect.x),y=Math.max(1,box.y-rect.y);
    const w=Math.min(box.x+box.width-rect.x,width-1)-x,h=Math.min(box.y+box.height-rect.y,height-1)-y;
    if(box.x+box.width<=rect.x||box.y+box.height<=rect.y||box.y>=rect.y2||box.x>=rect.x2)continue; // already outside the picture
    if(w<2||h<2){const finding=findings.find(f=>f.treatment==="delogo"&&f.box===box);if(finding){finding.treatment="replace";finding.reason="overlay treatment geometry is invalid";}continue;}
    boxes.push({x,y,w,h});
  }
  return {rect:{x:rect.x,y:rect.y,width,height},cropApplied:letterboxed||width<sw||height<sh,delogos:boxes,findings,fractionRemoved:Number(fraction().toFixed(4)),subject};
}

// ---------------------------------------------------------------------------------------------------------------------
// Rendering helpers
// ---------------------------------------------------------------------------------------------------------------------
const VIDEO_ARGS=["-c:v","libx264","-preset","veryfast","-crf","18","-pix_fmt","yuv420p","-c:a","aac","-b:a","192k","-movflags","+faststart"];
const VIDEO_ONLY_ARGS=["-c:v","libx264","-preset","veryfast","-crf","18","-pix_fmt","yuv420p","-movflags","+faststart"];
async function runFfmpeg({runner,ffmpeg,source,filters,filterComplex=null,stripAudio=false,kind,temp}){
  const visualFilters=filterComplex?["-filter_complex",filterComplex,"-map","[out]"]:filters.length?["-vf",filters.join(","),...(kind==="video"?["-map","0:v:0"]:[])]:[];
  const args=kind==="video"
    ?["-v","error","-i",source,...visualFilters,...(stripAudio?["-an"]:["-map","0:a?"]),...(stripAudio?VIDEO_ONLY_ARGS:VIDEO_ARGS),"-y",temp]
    :["-v","error","-i",source,...visualFilters,"-frames:v","1","-y",temp];
  const result=await exec(runner,ffmpeg,args,{encoding:"utf8"});
  const defect=spawnDefect(result);if(defect)throw defect;
  if(result.status!==0||!fs.existsSync(temp))throw fail("COVERAGE_BLOCK",`enhancement render failed: ${asText(result.stderr||result.error?.code||result.status).slice(-300)}`);
}
const relevantPolicy=(policy,limits)=>({enabled:policy.enabled===true,upscale:policy.upscale||null,filmRestore:policy.filmRestore||null,archivalConform:policy.archivalConform||null,limits,recipeVersion:RECIPE_VERSION,encoder:VIDEO_ARGS});

function archivalSource(asset,candidate){
  return ARCHIVE_PROVIDER.test([asset.recipe?.providerId,candidate?.providerId,asset.mediaKind,asset.sourceType].filter(Boolean).join(" "));
}
function generatedSource(asset,candidate){
  return GENERATED.test([asset.recipe?.providerId,candidate?.providerId].filter(Boolean).join(" "))||/(^|[\\/])generated([\\/]|$)/i.test(String(asset.path||""));
}

/**
 * Enhance every visual asset the P10 render graph uses. Returns a graph/manifest whose nodes point at derivative bytes
 * (path + sha swapped) plus a MediaEnhancementV1 provenance payload. Throws COVERAGE_BLOCK (with `findings`) when an
 * overlay cannot be removed without cutting the subject; the same findings are written to replacement_flags.json.
 */
export async function enhancePSelectedMedia({
  root,episodeId,runId,renderGraph,assetManifest,candidates=[],framingPolicy=null,policy=null,protectedRegions={},
  deliveryProfile=null,runner=spawnAsync,syncRunner=spawnSync,ffmpegPath=null,realEsrganPath=null,workspace=null,poolLimit=POOL_LIMIT,
}={}){
  if(!root||!Array.isArray(renderGraph?.nodes)||!Array.isArray(assetManifest?.assets)||!/^[a-zA-Z0-9_-]+$/.test(episodeId||"")||!/^[a-zA-Z0-9_-]+$/.test(runId||""))throw fail("MISSING_FIELD","P10 enhancement inputs are malformed");
  const base=path.resolve(root);
  const activePolicy=policy||loadMediaEnhancePolicy(base);
  if(deliveryProfile&&(!Number.isFinite(Number(deliveryProfile.fps))||Number(deliveryProfile.fps)<=0||!Number.isInteger(Number(deliveryProfile.width))||Number(deliveryProfile.width)<=0||!Number.isInteger(Number(deliveryProfile.height))||Number(deliveryProfile.height)<=0))throw fail("MISSING_FIELD","P10 enhancement delivery profile is malformed");
  const limits={...DEFAULT_LIMITS,...(activePolicy.overlay||{})};
  const space=workspace?path.resolve(workspace):path.join(base,"build","runtime","pipeline",episodeId,"media-enhancement");
  const unchanged={renderGraph,assetClosure:null,assetManifest,provenance:{schemaVersion:MEDIA_ENHANCEMENT_SCHEMA,episodeId,runId,policyHash:renderGraphHash(relevantPolicy(activePolicy,limits)),poolLimit:0,rows:[]},changed:false};
  if(activePolicy.enabled!==true)return unchanged;
  const ffmpeg=ffmpegPath||resolveLookFfmpegPath(base);
  const framing=framingPolicy||loadFramingPolicy(base);
  const failRatio=Number(limits.lanczosFallbackMaxRatio??framing.thresholds?.upscaleFailRatio??1.6);
  const esrgan=realEsrganPath||path.join(base,"build","runtime","tools",process.platform==="win32"?"realesrgan-ncnn-vulkan.exe":"realesrgan-ncnn-vulkan");
  const esrganReady=fs.existsSync(esrgan);
  const candidateById=new Map(candidates.map(c=>[c.candidateId,c]));
  const nodesByAsset=new Map();
  for(const node of renderGraph.nodes)if(node.kind==="visual"){if(!nodesByAsset.has(node.assetId))nodesByAsset.set(node.assetId,[]);nodesByAsset.get(node.assetId).push(node);}
  const originals=assetManifest.assets.filter(a=>nodesByAsset.has(a.assetId)&&["video","image"].includes(assetKind(a)));
  const probes=new Map(),builds=new Map(),policyHash=renderGraphHash(relevantPolicy(activePolicy,limits));

  const enhanceOne=async asset=>{
    const kind=assetKind(asset),nodes=nodesByAsset.get(asset.assetId),candidate=candidateById.get(asset.candidateId);
    const source=insideRoot(base,asset.path);
    if(!fs.existsSync(source)||hashFile(source)!==asset.sourceHash)throw fail("STALE_CHECKPOINT",`selected visual bytes differ for ${asset.assetId}`);
    const probeKey=`${asset.sourceHash}:${kind}`;
    if(!probes.has(probeKey))probes.set(probeKey,probeAsset({asset,source,kind,workspace:space,runner,ffmpeg}));
    const observed=await probes.get(probeKey);
    const evidentiary=nodes.some(n=>n.treatmentParameters?.visualIntegrity?.grade?.reason===EVIDENTIARY_REASON)||asset.evidenceBearing===true;
    const generated=generatedSource(asset,candidate),archive=kind==="video"&&!generated&&archivalSource(asset,candidate);
    const row={
      assetId:asset.assetId,candidateId:asset.candidateId||null,kind,sourcePath:asset.path,sourceSha256:asset.sourceHash,
      recipeHash:null,recipe:null,before:{width:observed.width,height:observed.height},after:{width:observed.width,height:observed.height},
      crop:{detected:Boolean(observed.crop?.detected),bars:observed.crop?.bars||{top:0,bottom:0,left:0,right:0},rect:null},
      overlayFindings:[],archivalRestoration:false,evidentiary,generated,upscale:null,disclosureFlags:[],
      replacementRequired:false,replacementReason:null,derivativePath:null,derivativeSha256:null,reused:false,probeCached:observed.probeCached===true,
      rights:{receiptHash:asset.rightsReceiptHash,carriedFromOriginal:true},
    };
    // Generated media is synthesized to spec: nothing to crop, de-logo, restore or upscale.
    if(generated){row.recipe={schemaVersion:MEDIA_ENHANCEMENT_SCHEMA,sourceSha256:asset.sourceHash,filters:[],steps:["skipped:generated"],kind};row.recipeHash=renderGraphHash(row.recipe);return {asset,row};}
    const planned=planGeometry({observed,limits,protectedRegion:protectedRegions[asset.assetId]||null});
    row.overlayFindings=planned.findings.map(f=>({detection:f.detection,treatment:f.treatment,reason:f.reason}));
    if(planned.findings.some(f=>f.treatment==="replace")){
      row.replacementRequired=true;
      row.replacementReason=planned.findings.filter(f=>f.treatment==="replace").map(f=>f.reason).join("; ");
      row.recipe={schemaVersion:MEDIA_ENHANCEMENT_SCHEMA,sourceSha256:asset.sourceHash,filters:[],steps:["blocked:replacement-required"],kind};row.recipeHash=renderGraphHash(row.recipe);
      return {asset,row};
    }
    const filters=[],steps=[];
    if(archive&&!evidentiary&&activePolicy.filmRestore?.enabled===true&&observed.interlaced){filters.push("bwdif=mode=send_frame");steps.push("deinterlace");}
    if(planned.cropApplied){filters.push(`crop=${planned.rect.width}:${planned.rect.height}:${planned.rect.x}:${planned.rect.y}`);steps.push("crop");row.crop.rect=planned.rect;}
    for(const box of planned.delogos){filters.push(`delogo=x=${box.x}:y=${box.y}:w=${box.w}:h=${box.h}:show=0`);}
    if(planned.delogos.length)steps.push("delogo");
    if(archive&&!evidentiary&&activePolicy.filmRestore?.enabled===true){
      for(const key of ["denoise","deflicker","sharpen"])if(typeof activePolicy.filmRestore[key]==="string"&&activePolicy.filmRestore[key])filters.push(activePolicy.filmRestore[key]);
      row.archivalRestoration=true;steps.push("restore");row.disclosureFlags.push("digitally-restored");
    }
    if(planned.delogos.length||planned.findings.some(f=>f.treatment==="crop-edge"))row.disclosureFlags.push("overlay-removed");
    const cropped={width:planned.rect.width,height:planned.rect.height};
    row.after=cropped;
    const conform=archive&&activePolicy.archivalConform?.enabled===true?activePolicy.archivalConform:null;
    if(conform&&deliveryProfile&&observed.frameRate!==null&&Math.abs(observed.frameRate-Number(deliveryProfile.fps))>0.01){filters.push(`fps=${deliveryProfile.fps}`);steps.push("fps-conform");}
    let filterComplex=null;
    if(conform&&deliveryProfile&&cropped.width/cropped.height<Number(conform.blurFillBelowAspect)){
      const width=Number(deliveryProfile.width),height=Number(deliveryProfile.height),sigma=Number(conform.blurSigma),brightness=Number(conform.blurBrightness);
      if(!(Number.isFinite(sigma)&&sigma>0&&Number.isFinite(brightness)))throw fail("MISSING_FIELD","P10 archival blur-fill policy is malformed");
      const prefix=filters.length?`${filters.join(",")},`:"";
      filterComplex=`[0:v]${prefix}split[fgsrc][bgsrc];[bgsrc]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},gblur=sigma=${sigma},eq=brightness=${brightness}[bg];[fgsrc]scale=${width}:${height}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2[out]`;
      steps.push("blur-fill");row.after={width,height};
    }
    const stripAudio=Boolean(conform&&kind==="video"&&conform.stripAudio===true);
    if(stripAudio)steps.push("audio-stripped");
    // Still upscale: only to the size the framing actually needs, never for evidentiary or generated sources.
    let upscale=null;
    if(kind==="image"&&!evidentiary&&activePolicy.upscale?.enabled===true){
      let need=1;
      for(const node of nodes){
        const vi=node.treatmentParameters?.visualIntegrity||{};
        const framed=resolveFraming({width:cropped.width,height:cropped.height,mediaKind:vi.framingKind||"image",textBearing:vi.textBearing,hasRegion:Boolean(node.treatmentParameters?.region),policy:framing});
        if(Number.isFinite(framed.upscaleRatio))need=Math.max(need,framed.upscaleRatio);
      }
      const textBearing=nodes.some(n=>n.treatmentParameters?.visualIntegrity?.textBearing===true);
      const min=Number(activePolicy.upscale.minRatioExclusive??1.25),max=Number(activePolicy.upscale.maxRatioInclusive??4),docMax=Number(activePolicy.upscale.documentMaxRatioInclusive??2);
      if(need>min&&need<=max&&(!textBearing||need<=docMax)){
        const engine=esrganReady?"realesrgan":need<failRatio?"lanczos":null;
        if(engine)upscale={engine,scale:Number(need.toFixed(4)),width:Math.round(cropped.width*need),height:Math.round(cropped.height*need)};
        else row.upscale={status:"skipped",reason:"needs more than a resample and the local Real-ESRGAN binary is not installed; framing keeps the native-size inset",scale:Number(need.toFixed(4))};
      }
    }
    const build=async upscalePlan=>{
      const recipe={schemaVersion:MEDIA_ENHANCEMENT_SCHEMA,sourceSha256:asset.sourceHash,kind,filters:[...filters,...(upscalePlan?.engine==="lanczos"?[`scale=${upscalePlan.width}:${upscalePlan.height}:flags=lanczos`,"unsharp=5:5:0.35:5:5:0"]:[])],...(filterComplex?{filterComplex}:{}),steps:[...steps,...(upscalePlan?[`upscale:${upscalePlan.engine}`]:[])],upscale:upscalePlan?{engine:upscalePlan.engine,scale:upscalePlan.scale}:null,policyHash};
      const recipeHash=renderGraphHash(recipe),key=renderGraphHash({source:asset.sourceHash,recipe}),ext=kind==="video"?".mp4":".png";
      if(!recipe.filters.length&&!filterComplex&&!upscalePlan&&!stripAudio)return {recipe,recipeHash,key,derivative:null};
      const destination=path.join(space,"derivatives",key+ext),sidecar=destination+".json";
      if(builds.has(key))return builds.get(key);
      const job=(async()=>{
        fs.mkdirSync(path.dirname(destination),{recursive:true});
        const prior=readJsonQuiet(sidecar);
        if(fs.existsSync(destination)&&prior?.key===key&&prior.sha256===hashFile(destination)&&prior.geometry?.width>0)return {recipe,recipeHash,key,destination,sidecar,reused:true,geometry:prior.geometry,sha256:prior.sha256,upscaleStatus:prior.upscaleStatus||null};
        const temp=`${destination}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp${ext}`,staged=`${destination}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.pre.png`;
        let upscaleStatus=null;
        try{
          const ffmpegFilters=recipe.filters;
          if(upscalePlan?.engine==="realesrgan"){
            let input=source;
            if(ffmpegFilters.length||filterComplex){await runFfmpeg({runner,ffmpeg,source,filters:ffmpegFilters,filterComplex,kind,temp:staged});input=staged;}
            const result=enhanceStillSync({sourceFile:input,sourceWidth:cropped.width,sourceHeight:cropped.height,targetWidth:upscalePlan.width,targetHeight:upscalePlan.height,upscaleRatio:upscalePlan.scale,mediaKind:textBearingKind(nodes),generated:false,root:base,outputFile:temp,policy:{...activePolicy,derivatives:{...(activePolicy.derivatives||{}),sidecar:false}},realEsrganPath:esrgan,ffmpegPath:ffmpeg,runner:syncRunner,originalRights:{receiptHash:asset.rightsReceiptHash}});
            if(result.status!=="enhanced")return {fallback:true,reason:result.reason||result.status};
            upscaleStatus="enhanced";
          }else await runFfmpeg({runner,ffmpeg,source,filters:ffmpegFilters,filterComplex,stripAudio,kind,temp});
          renameLocked(temp,destination);
        }finally{fs.rmSync(temp,{force:true});fs.rmSync(staged,{force:true});}
        const sha256=hashFile(destination);
        let geometry;
        if(kind==="image"){const meta=await sharp(destination).metadata();geometry={width:meta.width,height:meta.height};}
        else{const g=probeGeometry(destination);if(g.error)throw fail("COVERAGE_BLOCK",`enhanced derivative is unreadable for ${asset.assetId}: ${g.error}`);geometry={width:g.width,height:g.height};}
        writeAtomic(sidecar,JSON.stringify({key,sha256,recipe,geometry,upscaleStatus})+"\n");
        return {recipe,recipeHash,key,destination,sidecar,reused:false,geometry,sha256,upscaleStatus};
      })();
      builds.set(key,job);return job;
    };
    let built=await build(upscale);
    if(built.fallback){ // optional upscale engine failed: ship the cropped/de-logoed derivative without upscaling
      row.upscale={status:"unavailable",reason:built.reason};upscale=null;built=await build(null);
    }else if(upscale)row.upscale={status:"applied",engine:upscale.engine,scale:upscale.scale};
    row.recipe=built.recipe;row.recipeHash=built.recipeHash;
    if(upscale&&upscale.engine==="realesrgan")row.disclosureFlags.push("ai-upscaled");
    if(upscale&&upscale.engine==="lanczos")row.disclosureFlags.push("resampled");
    if(!built.destination)return {asset,row};
    row.reused=built.reused===true;row.derivativePath=rel(base,built.destination);row.derivativeSha256=built.sha256;row.after=built.geometry;
    const registered=registerDerivative({original:asset.path,derivative:{sourceSha256:asset.sourceHash,derivativeFile:row.derivativePath,provenance:{originalSha256:asset.sourceHash,derivativeSha256:built.sha256,rights:{receiptHash:asset.rightsReceiptHash},disclosureFlags:[...new Set(row.disclosureFlags)],retention:{lifetimeClass:"render-intermediate",evictAfter:"P13"}}},originalRights:{receiptHash:asset.rightsReceiptHash}});
    row.disclosureFlags=[...registered.disclosureFlags];row.rights=registered.provenance.rights;
    return {asset:{...asset,path:row.derivativePath,sourceHash:built.sha256,geometry:built.geometry,probeHash:built.sha256,lifetime:"render-intermediate",inputHashes:{...(asset.inputHashes||{}),originalSourceHash:asset.sourceHash,enhancementRecipe:row.recipeHash}},row};
  };
  // W583: one asset whose bytes cannot be probed, decoded, rendered or re-read is flagged for P08 replacement (the W515
  // replacement-flags -> reopen path) while its siblings finish; input-integrity, lock, engine and programming errors stay fatal.
  let unitErrors=0;
  const processed=await mapBounded(originals,poolLimit,async asset=>{
    try{return await enhanceOne(asset);}
    catch(error){if(!unitMediaError(error))throw error;unitErrors++;
      const kind=assetKind(asset),reason=`selected media is unusable for enhancement: ${String(error.message||error).replace(/[\r\n]+/g," ").slice(0,240)}`,recipe={schemaVersion:MEDIA_ENHANCEMENT_SCHEMA,sourceSha256:asset.sourceHash,filters:[],steps:["blocked:unit-media-error"],kind};
      return {asset,row:{assetId:asset.assetId,candidateId:asset.candidateId||null,kind,sourcePath:asset.path,sourceSha256:asset.sourceHash,recipeHash:renderGraphHash(recipe),recipe,before:null,after:null,crop:null,overlayFindings:[],archivalRestoration:false,evidentiary:asset.evidenceBearing===true,generated:false,upscale:null,disclosureFlags:[],replacementRequired:true,replacementReason:reason,derivativePath:null,derivativeSha256:null,reused:false,probeCached:false,rights:{receiptHash:asset.rightsReceiptHash,carriedFromOriginal:true}}};}
  });
  if(unitErrors>=3&&unitErrors*2>originals.length)throw fail("COVERAGE_BLOCK",`P10 media enhancement failed for ${unitErrors} of ${originals.length} visuals; engine defect suspected, nothing flagged for replacement`,{engineDefect:true});

  const rows=processed.map(p=>p.row),blocked=rows.filter(r=>r.replacementRequired);
  if(blocked.length){
    const findings=blocked.map(r=>({assetId:r.assetId,candidateId:r.candidateId,reason:r.replacementReason,overlays:r.overlayFindings}));
    writeAtomic(path.join(space,"runs",`${runId}.replacement_flags.json`),JSON.stringify({schemaVersion:"MediaReplacementFlagsV1",episodeId,runId,findings},null,2)+"\n");
    throw fail("COVERAGE_BLOCK",`P10 media enhancement: replacement required for ${blocked.map(r=>r.assetId).join(", ")} (${blocked[0].replacementReason})`,{findings,repairStage:"P08"});
  }
  const swapped=new Map(processed.filter(p=>p.row.derivativePath).map(p=>[p.asset.assetId,p.asset]));
  const provenance={schemaVersion:MEDIA_ENHANCEMENT_SCHEMA,episodeId,runId,policyHash,poolLimit:Math.max(1,poolLimit),rows};
  if(!swapped.size)return {...unchanged,provenance};
  const manifest={...assetManifest,assets:assetManifest.assets.map(a=>swapped.get(a.assetId)||a)};
  const byId=new Map(manifest.assets.map(a=>[a.assetId,a]));
  const graph={...renderGraph,
    nodes:renderGraph.nodes.map(n=>{const a=byId.get(n.assetId);if(!swapped.has(n.assetId)||n.kind!=="visual")return n;return {...n,sourceHash:a.sourceHash,geometry:{...n.geometry,width:a.geometry.width,height:a.geometry.height}};}),
    assetRefs:renderGraph.assetRefs.map(r=>swapped.has(r.assetId)?{...r,sourceHash:byId.get(r.assetId).sourceHash}:r)};
  delete graph.graphHash;graph.graphHash=renderGraphHash(graph);
  const check=validateRenderGraph(graph);if(!check.ok)throw fail("COVERAGE_BLOCK",`enhanced graph invalid: ${check.errors.join("; ")}`);
  return {renderGraph:graph,assetClosure:buildAssetClosure(graph),assetManifest:manifest,provenance,changed:true};
}

function textBearingKind(nodes){return nodes.some(n=>n.treatmentParameters?.visualIntegrity?.textBearing===true)?"document":"image";}

/** Episode-close eviction of transient derivatives (render-intermediate, evict after P13). Never follows links. */
export function evictPMediaDerivatives({root,episodeId}={}){
  if(!root||!/^[a-zA-Z0-9_-]+$/.test(episodeId||""))throw fail("MISSING_FIELD","derivative eviction needs a root and episode id");
  const base=path.resolve(root),dir=path.join(base,"build","runtime","pipeline",episodeId,"media-enhancement","derivatives");
  if(!fs.existsSync(dir))return {evicted:0,bytes:0};
  let probe=dir;while(probe.length>=base.length){if(fs.existsSync(probe)&&fs.lstatSync(probe).isSymbolicLink())throw fail("UNSAFE_PATH",`refusing to evict through a link: ${probe}`);const parent=path.dirname(probe);if(parent===probe)break;probe=parent;}
  let evicted=0,bytes=0;
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    if(!entry.isFile())continue; // links and directories are left alone
    const file=path.join(dir,entry.name);bytes+=fs.statSync(file).size;fs.rmSync(file,{force:true});evicted++;
  }
  return {evicted,bytes};
}
