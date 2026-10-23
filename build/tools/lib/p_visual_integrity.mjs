/** P10 visual checks consume only the selected P08 bytes and current P03/P06 metadata. */
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import sharp from "sharp";
import {fingerprintVisualFile,fingerprintVisualBuffer,compareVisualFingerprints,resolveFraming,probeGeometry} from "./media_geometry.mjs";
import {canonicalLookName,resolveLookFfmpegPath} from "./look_grade.mjs";
import {buildAssetClosure,renderGraphHash,validateRenderGraph} from "./render_graph.mjs";

const HASH=/^[a-f0-9]{64}$/;
const FETCHED=new Set(["pexels","pixabay","stock","openmedia","archive","nasa"]);
const DEFAULT_LOCATIONS=["kitchen","hospital","office","courtroom","street","laboratory","river","city","factory"];
const typed=(code,message,findings=[])=>Object.assign(new Error(message),{code,findings});
const visualKind=row=>row?.kind||row?.assetKind||null;
const safeFile=(root,relative)=>{const base=path.resolve(root);if(typeof relative!=="string"||path.isAbsolute(relative)||path.win32.isAbsolute(relative)||relative.replaceAll("\\","/").split("/").some(part=>!part||part==="."||part===".."))throw typed("MISSING_FIELD","unsafe materialized asset path");const file=path.resolve(base,relative);if(!file.startsWith(base+path.sep))throw typed("MISSING_FIELD","materialized asset path escapes root");return file;};
const sameIntent=(a,b)=>Boolean(a?.visualPlan?.subject&&b?.visualPlan?.subject&&a.visualPlan.subject===b.visualPlan.subject&&a.visualPlan.visualRole&&a.visualPlan.visualRole===b.visualPlan.visualRole);

export function auditPVisualSequence({renderGraph,allocation,assetManifest,candidates=[],opportunities=[],fingerprints=new Map(),policy={},locationKeywords=DEFAULT_LOCATIONS,heldUnitKeys=new Set()}={}){
  if(!Array.isArray(renderGraph?.nodes)||!Array.isArray(allocation?.beats)||!Array.isArray(assetManifest?.assets)||!Array.isArray(candidates)||!Array.isArray(opportunities))throw typed("MISSING_FIELD","P10 sequence audit inputs are malformed");
  if(!Array.isArray(locationKeywords)||!locationKeywords.length||locationKeywords.some(w=>typeof w!=="string"||!w.trim()))throw typed("MISSING_FIELD","sequence location keywords are malformed");
  const assets=new Map(assetManifest.assets.map(a=>[a.assetId,a])),candidateById=new Map(candidates.map(c=>[c.candidateId,c])),opById=new Map(opportunities.map(o=>[o.opportunityId,o]));
  // W710 D: a node that continues a held shot (lib/editorial_shots.mjs) is the same shot as its first node, not a reuse or a run.
  const rows=renderGraph.nodes.filter(n=>n.kind==="visual"&&!heldUnitKeys.has(`${n.beatId}@${n.wordStartMs}`)).map(n=>{
    const asset=assets.get(n.assetId);if(!asset)throw typed("MISSING_FIELD",`P10 sequence asset ${n.assetId} is absent`);
    const beat=allocation.beats.find(b=>b.beatId===n.beatId&&b.wordStartMs<=n.wordStartMs&&b.wordEndMs>=n.wordEndMs)||allocation.beats.find(b=>b.beatId===n.beatId);
    const opportunity=(beat?.opportunityIds||[]).map(id=>opById.get(id)).find(Boolean);
    const candidate=candidateById.get(asset.candidateId)||{};
    return {node:n,asset,beat,opportunity,candidate,kind:visualKind(asset),source:candidate.providerId||null,creator:candidate.creator||candidate.author||candidate.photographer||candidate.provenance?.creator||candidate.transferRecipe?.providerMetadata?.creator||candidate.transferRecipe?.providerMetadata?.author||null,plan:opportunity?.visualPlan||null};
  }).sort((a,b)=>a.node.wordStartMs-b.node.wordStartMs||a.node.nodeId.localeCompare(b.node.nodeId));
  const findings=[];const add=(type,a,b,detail)=>findings.push({type,repairStage:type==="near-duplicate"||type==="asset-reuse"?"P08/P07":"P07",nodeIds:[a.node.nodeId,...(b?[b.node.nodeId]:[])],beatIds:[a.node.beatId,...(b?[b.node.beatId]:[])],detail});
  for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length;j++){
    const a=rows[i],b=rows[j];if(sameIntent({visualPlan:a.plan},{visualPlan:b.plan}))continue;
    if(a.asset.sourceHash===b.asset.sourceHash){add("asset-reuse",a,b,"same source bytes recur without matching intentional subject and visual role");continue;}
    const fa=fingerprints.get(a.asset.sourceHash),fb=fingerprints.get(b.asset.sourceHash);
    if(fa&&fb){const similarity=compareVisualFingerprints(fa,fb);if(similarity.hammingDistance<=6&&similarity.cosineSimilarity>=0.97)add("near-duplicate",a,b,`perceptual distance ${similarity.hammingDistance}, similarity ${similarity.cosineSimilarity}`);}
  }
  const still=row=>row.kind==="image"&&!/animated-graphic/.test(row.node.treatmentId||"");
  const video=row=>row.kind==="video";
  const maxStill=Number(policy.sameVisualTypeConsecutiveMax??3);
  if(!Number.isInteger(maxStill)||maxStill<1)throw typed("MISSING_FIELD","still-run ceiling is malformed");
  for(let i=0;i<rows.length;){let j=i+1;while(j<rows.length&&still(rows[j])&&still(rows[i]))j++;if(still(rows[i])&&j-i>maxStill)add("long-still-run",rows[i],rows[j-1],`${j-i} consecutive stills exceed ${maxStill}`);i=j;}
  for(let i=0;i<rows.length;){let j=i+1;while(j<rows.length&&FETCHED.has(rows[i].source)&&rows[j].source===rows[i].source&&video(rows[j])===video(rows[i])&&still(rows[j])===still(rows[i]))j++;if(j-i>=3&&FETCHED.has(rows[i].source))add("repeated-media-tier",rows[i],rows[j-1],`${j-i} consecutive visuals from ${rows[i].source}`);i=j;}
  for(let i=1;i<rows.length;i++){
    const a=rows[i-1],b=rows[i],locations=row=>{const p=row.plan||{};const hay=[p.place,p.subject,p.idealShot,...(p.mustShow||[])].join(" ").toLowerCase();return locationKeywords.filter(w=>hay.includes(w.toLowerCase()));};
    const shared=locations(a).filter(w=>locations(b).includes(w));
    if(shared.length&&a.asset.sourceHash!==b.asset.sourceHash)add("location-adjacency",a,b,`adjacent visuals share ${shared.join(", ")}`);
    if(a.creator&&a.creator===b.creator&&a.asset.sourceHash!==b.asset.sourceHash)add("creator-adjacency",a,b,`adjacent visuals share creator ${a.creator}`);
  }
  return {ok:findings.length===0,findings,visualCount:rows.length};
}

// W583: one asset whose frame grab or decode fails loses only its fingerprint (auditPVisualSequence already skips a pair
// with a missing fingerprint); ffmpeg that cannot start, programming errors, or most visuals failing at once stay fatal.
export const unitMediaError=error=>error?.engineDefect!==true&&(error?.code==="COVERAGE_BLOCK"||error?.constructor===Error&&!error?.code);
export async function fingerprintSelectedAssets({root,assetManifest,ffmpegPath=resolveLookFfmpegPath(root),spawn=spawnSync}={}){
  const result=new Map();const base=path.resolve(root);const cache=path.join(base,"build/runtime/visual_fingerprints");const skipped=[];let considered=0;
  for(const asset of assetManifest?.assets||[]){if(!["image","video"].includes(visualKind(asset)))continue;if(!HASH.test(asset.sourceHash||""))throw typed("MISSING_FIELD","visual source hash is missing");if(result.has(asset.sourceHash)||skipped.some(row=>row.sourceHash===asset.sourceHash))continue;considered++;
    const target=path.join(cache,`${asset.sourceHash}.json`);let value=null;
    if(fs.existsSync(target)){try{const row=JSON.parse(fs.readFileSync(target,"utf8"));if(row.sourceHash===asset.sourceHash&&row.fingerprint?.algorithm==="dct-phash64+spatial-color-embedding-v1")value=row.fingerprint;}catch{}}
    if(!value){const file=safeFile(base,asset.path);if(!fs.existsSync(file))throw typed("MISSING_FIELD",`materialized visual asset is missing: ${asset.assetId}`);
      try{if(visualKind(asset)==="image")value=await fingerprintVisualFile(file);else{const grab=args=>{const frame=spawn(ffmpegPath,args,{encoding:null,maxBuffer:16*1024*1024,windowsHide:true,shell:false});if(frame?.error&&frame.error.code!=="ETIMEDOUT")throw Object.assign(typed("CAPABILITY_BLOCK",`P10 fingerprint ffmpeg failed to start: ${frame.error.code||frame.error.message}`),{engineDefect:true});return frame;};
        let frame=grab(["-v","error","-ss","1","-i",file,"-frames:v","1","-f","image2pipe","-vcodec","png","pipe:1"]);if(frame?.status!==0||!frame.stdout?.length)frame=grab(["-v","error","-i",file,"-frames:v","1","-f","image2pipe","-vcodec","png","pipe:1"]);if(frame?.status!==0||!frame.stdout?.length)throw typed("COVERAGE_BLOCK",`video fingerprint failed for ${asset.assetId}: ${frame?.error?.code||frame?.status}`);value=await fingerprintVisualBuffer(frame.stdout);}}
      catch(error){if(!unitMediaError(error))throw error;const reason=String(error.message||error).replace(/[\r\n]+/g," ").slice(0,200);skipped.push({assetId:asset.assetId,sourceHash:asset.sourceHash,reason});console.warn(`P10 W583 fingerprint skipped for ${asset.assetId}: ${reason}`);continue;}
      fs.mkdirSync(cache,{recursive:true});const temp=`${target}.${process.pid}.tmp`;fs.writeFileSync(temp,JSON.stringify({sourceHash:asset.sourceHash,fingerprint:value})+"\n");fs.renameSync(temp,target);
    }result.set(asset.sourceHash,value);
  }
  if(skipped.length>=3&&skipped.length*2>considered)throw Object.assign(typed("COVERAGE_BLOCK",`P10 fingerprints failed for ${skipped.length} of ${considered} visuals; engine defect suspected (${skipped[0].reason})`),{engineDefect:true});
  return Object.defineProperty(result,"skipped",{value:skipped,enumerable:false});
}

export async function bindPVisualIntegrity({renderGraph,assetManifest,allocation=null,opportunities=[],profile={},fingerprints=new Map(),framingPolicy,root=null}={}){
  if(!framingPolicy?.canvas||!Array.isArray(renderGraph?.nodes))throw typed("MISSING_FIELD","P10 visual framing policy or graph is missing");
  const assets=new Map(assetManifest.assets.map(a=>[a.assetId,a]));
  const reference=[...fingerprints.entries()].sort(([a],[b])=>a.localeCompare(b))[0]?.[1];
  const requested=profile?.visualStyle?.lookGrade||profile?.lookGrade||profile?.colourGrade?.look||profile?.colorGrade?.look||null;
  const look=canonicalLookName(requested||"neutral-documentary");if(!look)throw typed("MISSING_FIELD",`unknown channel look grade ${requested}`);
  const referenceHash=reference?renderGraphHash(reference):null;
  const clampByte=n=>Math.max(0,Math.min(255,Math.round(n*255)));
  const referencePalette=reference?{accent:"#"+[clampByte(reference.embedding[0]+reference.embedding[1]),clampByte(reference.embedding[0]),clampByte(reference.embedding[0]+reference.embedding[2])].map(x=>x.toString(16).padStart(2,"0")).join("")}:{};
  const palette=profile?.visualStyle?.palette||profile?.palette||referencePalette;
  const opById=new Map(opportunities.map(o=>[o.opportunityId,o]));
  const measuredColor=new Map();
  const nodes=await Promise.all(renderGraph.nodes.map(async node=>{if(node.kind!=="visual")return node;const asset=assets.get(node.assetId);if(!asset)throw typed("MISSING_FIELD",`visual asset ${node.assetId} is absent`);const kind=visualKind(asset),mediaKind=asset.mediaKind||asset.sourceType||kind;const geometry=asset.geometry||node.geometry;
    if(!geometry||!(geometry.width>0)||!(geometry.height>0))throw typed("COVERAGE_BLOCK",`visual asset ${node.assetId} lacks measured geometry`);
    const beat=allocation?.beats?.find(b=>b.beatId===node.beatId&&b.wordStartMs<=node.wordStartMs&&b.wordEndMs>=node.wordEndMs);
    const plan=(beat?.opportunityIds||[]).map(id=>opById.get(id)?.visualPlan).find(Boolean);
    const textKinds=new Set(framingPolicy.textBearingKinds||[]);
    const framingKind=[plan?.visualRole,node.treatmentId,mediaKind].find(value=>textKinds.has(String(value||"").toLowerCase()))||mediaKind;
    const textBearing=plan?.visualRole==="evidence"||framingPolicy.textBearingKinds?.includes(String(framingKind).toLowerCase())||false;
    const framing=resolveFraming({width:geometry.width,height:geometry.height,mediaKind:framingKind,textBearing,policy:framingPolicy,hasRegion:Boolean(node.treatmentParameters?.region)});if(!framing.framing)throw typed("COVERAGE_BLOCK",`framing unresolved for ${node.assetId}`);
    const evidence=/document|map|newspaper|screenshot|chart|evidence|reconstruction|blueprint/i.test([mediaKind,node.treatmentId,plan?.visualRole].join(" "))||asset.evidenceBearing===true;
    // W583: an undecodable still keeps an unmeasured colour space here; P10 media enhancement then flags it for P08 replacement.
    if(!measuredColor.has(asset.sourceHash))measuredColor.set(asset.sourceHash,kind==="image"?(root?sharp(safeFile(root,asset.path)).metadata().then(meta=>String(meta.space||"").toLowerCase(),error=>{if(!unitMediaError(error))throw error;return null;}):Promise.resolve("srgb")):Promise.resolve(kind==="video"&&root?probeGeometry(safeFile(root,asset.path)).colorSpace:null));
    const colorSpace=await measuredColor.get(asset.sourceHash);
    const colorSafe=kind==="image"||kind==="video"&&colorSpace==="bt709";
    const grade={look,palette,source:requested?"channel-profile":"measured-episode-reference",referenceHash,applied:!evidence&&colorSafe,reason:evidence?"evidentiary source remains truthful":!colorSafe?"source colour space is not measured as sRGB or BT.709":null,inputColorSpace:colorSpace};
    const parameters={...node.treatmentParameters,visualIntegrity:{framing:framing.framing,framingKind,textBearing,grade}};
    return {...node,geometry:{...node.geometry,fit:framing.framing},treatmentParameters:parameters,treatmentParametersHash:renderGraphHash(parameters)};
  }));
  const graph={...renderGraph,nodes};delete graph.graphHash;graph.graphHash=renderGraphHash(graph);const checked=validateRenderGraph(graph);if(!checked.ok)throw typed("COVERAGE_BLOCK",`visual integrity graph rejected: ${checked.errors.join("; ")}`);
  return {renderGraph:graph,assetClosure:buildAssetClosure(graph)};
}

export function requirePVisualSequence(result){if(!result?.ok){const first=result?.findings?.[0];throw typed("COVERAGE_BLOCK",`P10 visual sequence requires ${first?.repairStage||"P07"} repair: ${first?.type||"unknown"} ${first?.beatIds?.join(" -> ")||""} ${first?.detail||""}`,result?.findings||[]);}return result;}
