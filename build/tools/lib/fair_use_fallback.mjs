import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {buildInventorySummary} from "./inventory_summary.mjs";
import {FAIR_USE_RIGHTS_BASIS, fairUseAdmissionHash, isFallbackRightsBasis, isSupportedLicense, validateFairUseAdmission, youtubeRightsFor, parseYoutubeRightsStatement} from "./rights_licenses.mjs";
import {resolveHyperframesBinaries} from "./hyperframes_binaries.mjs";

const HASH=/^[a-f0-9]{64}$/;
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const hash=value=>crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const hashBytes=value=>crypto.createHash("sha256").update(value).digest("hex");
const fail=(code,message)=>Object.assign(new Error(message),{code});
const policyFile="build/config/credited_excerpt_policy.json";
const bounds=policy=>policy?.fallbackRightsBasis?.[FAIR_USE_RIGHTS_BASIS];
// "relevance" (user ruling 2026-10-23): fair-use competes with open licences on the judge grade. The earlier mode admitted it
// only where no open-licence candidate covered the requirement. Every reader asks fairUseFallbackOnly so the modes never mix.
export const FAIR_USE_ADMISSION_MODES=Object.freeze(["relevance","no-open-licence-candidate-for-requirement"]);
export const fairUseFallbackOnly=policy=>bounds(policy)?.admission==="no-open-licence-candidate-for-requirement";
// A root without the policy cannot admit any fair-use pair (buildFairUseAdmission fails closed), so the strict order applies.
export const fairUseFallbackOnlyAt=root=>!fs.existsSync(path.resolve(root,policyFile))||fairUseFallbackOnly(loadFairUsePolicy(root).policy);
const pick=(value,dotted)=>dotted.split(".").reduce((row,key)=>row?.[key],value);
const escapeRe=value=>value.replace(/[.*+?^${}()|[\]\\]/g,match=>"\\"+match);
// Strike guard: claimant identities whose footage draws Content ID claims or takedowns (networks, footage houses, studios,
// leagues, labels). A match refuses the fair-use basis; open-licence and public-domain records are never touched.
export function strikeGuardMatch(candidate,policy){
  const guard=policy?.strikeGuard;if(!guard||!guard.appliesTo?.includes(String(candidate?.rights?.license||"").toLowerCase()))return null;
  const text=(guard.matchFields||[]).map(field=>pick(candidate,field)).filter(value=>typeof value==="string"&&value.trim()).join("\n");
  for(const row of guard.classes||[])for(const term of row.terms||[])if(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(term)}(?![\\p{L}\\p{N}])`,"iu").test(text))return {classId:row.id,term,reason:row.reason};
  return null;
}

export function loadFairUsePolicy(root) {
  const bytes=fs.readFileSync(path.resolve(root,policyFile)),policy=JSON.parse(bytes.toString("utf8")),row=bounds(policy);
  if(!policy.allowedRightsBasis?.includes(FAIR_USE_RIGHTS_BASIS)||!FAIR_USE_ADMISSION_MODES.includes(row?.admission)||!Array.isArray(policy.strikeGuard?.classes)||!policy.strikeGuard.classes.length||policy.strikeGuard.classes.some(row=>!row?.id||!Array.isArray(row.terms)||!row.terms.length)||!Array.isArray(row.mediaTypes)||!row.mediaTypes.length||[policy.maximumClipSeconds,policy.maximumTotalSecondsPerSourcePerEpisode,policy.maximumEpisodeRuntimeShare,row.maximumPreviewSeconds,row.maximumSourceDurationSec,row.maximumHeight].some(value=>!Number.isFinite(value)||value<=0))throw fail("SCHEMA_MISMATCH","credited excerpt policy does not declare valid fair-use fallback bounds");
  return {policy,sha256:hashBytes(bytes)};
}
export function orderFallbackLast(items,licenseOf=value=>value?.rights?.license,{fallbackOnly=true}={}){if(!fallbackOnly)return [...items];return [...items].sort((a,b)=>Number(isFallbackRightsBasis(licenseOf(a)))-Number(isFallbackRightsBasis(licenseOf(b))));}
export function openEligibleCandidateIds({checks=[],candidatesById,requirementId}={}){
  return [...new Set(checks.filter(row=>row?.requirementId===requirementId&&row.decision==="ELIGIBLE_FOR_EDITORIAL_REVIEW"&&coversWithoutFallback(candidatesById?.get?.(row.candidateId))).map(row=>row.candidateId))].sort();
}
// Open licences plus owned/generated bases cover a requirement; the fair-use fallback never does.
const coversWithoutFallback=candidate=>isSupportedLicense(candidate?.rights?.license,{providerId:candidate?.providerId});
const STILL_MEDIA_TYPES=new Set(["image","still","open-photo"]);
export function buildFairUseAdmission({root,candidate,requirement,openEligibleCandidateIds:openIds=[]}={}){
  const {policy,sha256:policySha256}=loadFairUsePolicy(root),row=bounds(policy),reason=(number,message)=>({admitted:false,reason:message});
  if(!isFallbackRightsBasis(candidate?.rights?.license))return reason(1,"candidate is not a fair-use fallback candidate");
  if(candidate.rights.status!=="KNOWN"||!candidate.rights.evidenceUri)return reason(2,"fair-use candidate lacks a rights statement or source URL");
  if(!row.mediaTypes.includes(candidate.mediaType)&&!STILL_MEDIA_TYPES.has(candidate.mediaType))return reason(3,"fair-use fallback admits video and still-image excerpts only");
  const guarded=strikeGuardMatch(candidate,policy);if(guarded)return reason(8,`fair-use denied by the strike guard: ${guarded.classId} "${guarded.term}"`);
  if(fairUseFallbackOnly(policy)&&(!Array.isArray(openIds)||openIds.length))return reason(4,`fair-use fallback denied: open-licence candidates ${[...(openIds||[])].sort().join(", ")} cover requirement ${requirement?.opportunityId}`);
  const ms=requirement?.timing?.durationMs,cap=policy.maximumClipSeconds*1000;
  if(!Number.isSafeInteger(ms)||ms<=0||ms>cap)return reason(5,`fair-use fallback denied: requirement span ${ms} ms exceeds the ${cap} ms excerpt cap`);
  if(!requirement?.sourceSpan?.claimIds?.length)return reason(6,"fair-use fallback denied: requirement supports no script claim");
  if(typeof requirement.purpose!=="string"||!requirement.purpose.trim())return reason(7,"fair-use fallback denied: requirement has no commentary purpose");
  const admission={schemaVersion:"FairUseAdmissionV1",rightsBasis:FAIR_USE_RIGHTS_BASIS,candidateId:candidate.candidateId,requirementId:requirement.opportunityId,candidateRightsHash:hash(candidate.rights),requirementHash:hash(requirement),openLicenceCandidateIds:[],requirementSpanMs:ms,policySha256};
  admission.admissionHash=fairUseAdmissionHash(admission);return {admitted:true,admission};
}
export function applyFairUseFallbackFilter({root,candidates=[],checks=[],opportunities=[],capabilitySnapshot,checkContexts,summarize=buildInventorySummary}={}){
  if(!fairUseFallbackOnlyAt(root))return {checks:[...checks],denied:[],openCoveredRequirementIds:[]};
  const byId=new Map(candidates.map(row=>[row.candidateId,row])),openChecks=checks.filter(row=>coversWithoutFallback(byId.get(row.candidateId)));
  const openSummary=summarize({candidates,checks:openChecks,opportunities,capabilitySnapshot,checkContexts});
  const openCovered=new Set((openSummary.usable||[]).map(row=>row.opportunityId));
  const kept=[],denied=[];
  for(const check of checks){if(isFallbackRightsBasis(byId.get(check.candidateId)?.rights?.license)&&openCovered.has(check.requirementId)){denied.push({candidateId:check.candidateId,requirementId:check.requirementId,openCandidateIds:openEligibleCandidateIds({checks:openChecks,candidatesById:byId,requirementId:check.requirementId})});}else kept.push(check);}
  return {checks:kept,denied,openCoveredRequirementIds:[...openCovered].sort()};
}
export function sourceCreditText(candidate){
  if(candidate?.providerId==="youtube"){const parsed=parseYoutubeRightsStatement(candidate.rights?.statement||candidate.rights?.rawRights);if(!parsed)throw fail("MISSING_FIELD","YouTube source credit cannot be derived from the rights statement");return `CREDIT: ${parsed.sourceName} / YouTube`;}
  const providerId=String(candidate?.providerId||"unknown").trim(),provider=({"internet-archive":"Internet Archive",wikimedia:"Wikimedia Commons",loc:"Library of Congress",smithsonian:"Smithsonian",nara:"National Archives",dpla:"DPLA",dvids:"DVIDS"})[providerId]||providerId;
  const raw=candidate?.rights?.originalRights||{};
  const creator=[raw.creator,raw.institution,raw.originatingAgency,candidate?.creator].find(value=>typeof value==="string"&&value.trim()&&value.trim().toLowerCase()!=="unknown");
  return creator?`CREDIT: ${creator.trim().replace(/\s+/g," ").slice(0,96)} / ${provider}`:`CREDIT: ${provider}`;
}
export function sourceCreditCss({width,height,policy}={}){
  const c=policy?.creditOverlay||{},L=Math.round(Number(c.titleSafeInsetPx)*width/1920),B=Math.round(Number(c.bottomSafeInsetPx)*height/1080),F=Math.round(Number(c.minimumFontPxAt1080p)*height/1080);
  return `.p-source-credit{position:absolute;left:${L}px;bottom:${B}px;z-index:90;font-family:Arial,Helvetica,sans-serif;font-weight:${c.fontWeight};font-size:${F}px;line-height:1.2;color:${c.textColor};opacity:${c.opacity};text-shadow:${c.shadow};background:none;white-space:nowrap;pointer-events:none}`;
}
const esc=value=>String(value).replaceAll("&","&amp;").replaceAll('"',"&quot;").replaceAll("<","&lt;").replaceAll(">","&gt;");
export function sourceCreditHtml({assetId,text,rightsBasis}={}){return `<div class="p-source-credit" data-source-credit="true" data-credit-for="${esc(assetId)}" data-credit-position="bottom-left" data-rights-basis="${esc(rightsBasis)}">${esc(text)}</div>`;}
export function excerptCreditsForGraph({renderGraph,assetManifest,candidates=[]}={}){
  const assets=new Map((assetManifest?.assets||[]).map(row=>[row.assetId,row])),byId=new Map(candidates.map(row=>[row.candidateId,row])),out=new Map();
  for(const node of renderGraph?.nodes||[]){const asset=assets.get(node.assetId),kind=asset?.assetKind||asset?.kind;if(!["video","image"].includes(kind)||!asset.candidateId)continue;const candidate=byId.get(asset.candidateId);if(!candidate)throw fail("QA_BLOCK",`P10 cannot resolve the source candidate for ${kind} asset ${node.assetId}`);if(candidate.providerId==="owned-library")continue;if(kind==="image"&&!isFallbackRightsBasis(candidate.rights?.license))continue;out.set(node.assetId,{text:sourceCreditText(candidate),position:"bottom-left",rightsBasis:String(candidate.rights?.license||"")});}
  return out;
}
export function enforceFairUseCaps({root,renderGraph,assetManifest,candidates=[],alignment}={}){
  const runtimeMs=alignment?.audio?.durationMs;if(!Number.isSafeInteger(runtimeMs)||runtimeMs<=0)throw fail("MISSING_FIELD","P10 fair-use caps require measured narration runtime");
  const {policy}=loadFairUsePolicy(root),clip=policy.maximumClipSeconds*1000,per=policy.maximumTotalSecondsPerSourcePerEpisode*1000,episode=Math.floor(policy.maximumEpisodeRuntimeShare*runtimeMs),assets=new Map((assetManifest?.assets||[]).map(row=>[row.assetId,row])),byId=new Map(candidates.map(row=>[row.candidateId,row])),rows=[];
  for(const node of renderGraph?.nodes||[]){const asset=assets.get(node.assetId),candidate=byId.get(asset?.candidateId);if(!isFallbackRightsBasis(candidate?.rights?.license))continue;rows.push({nodeId:node.nodeId,assetId:node.assetId,candidateId:candidate.candidateId,sourceKey:`${candidate.providerId}:${candidate.providerItemId}`,durationMs:node.wordEndMs-node.wordStartMs});}
  const totals=new Map();for(const row of rows)totals.set(row.sourceKey,(totals.get(row.sourceKey)||0)+row.durationMs);const errors=[];
  for(const row of rows)if(!Number.isSafeInteger(row.durationMs)||row.durationMs<=0||row.durationMs>clip)errors.push(`fair-use excerpt ${row.nodeId} lasts ${row.durationMs} ms (cap ${clip} ms)`);
  for(const [key,total] of totals)if(total>per)errors.push(`fair-use source ${key} totals ${total} ms (cap ${per} ms)`);
  const totalMs=rows.reduce((sum,row)=>sum+row.durationMs,0);if(totalMs>episode)errors.push(`fair-use excerpts total ${totalMs} ms (cap ${episode} ms, ${policy.maximumEpisodeRuntimeShare} of runtime)`);
  if(errors.length)throw fail("QA_BLOCK","P10 fair-use excerpt caps exceeded: "+errors.join("; "));
  return {schemaVersion:"FairUseExcerptLedgerV1",runtimeMs,totalMs,capMs:{clip,perSource:per,episode},excerpts:rows};
}
export function buildFairUseClipFields({root,candidate,requirement,scriptPackage,usedMs,window}={}){
  if(!requirement||!requirement.purpose||!requirement.sourceSpan?.claimIds?.length||!scriptPackage?.claims||requirement.sourceSpan.claimIds.some(id=>!scriptPackage.claims.some(row=>row.claimId===id||row.id===id)))throw fail("MISSING_FIELD","fair-use clip record lacks a current commentary purpose or script claim");
  if(!window)throw fail("MISSING_FIELD","fair-use clip record lacks an excerpt window");
  const {policy}=loadFairUsePolicy(root),claimSupported=requirement.sourceSpan.claimIds.map(id=>{const row=scriptPackage.claims.find(claim=>claim.claimId===id||claim.id===id);return row.text||row.claim||row.statement;}).join(" | ");
  if(!claimSupported.trim())throw fail("MISSING_FIELD","fair-use script claim text is missing");
  const commentaryPurpose=requirement.purpose,observed=parseYoutubeRightsStatement(candidate?.rights?.statement||candidate?.rights?.rawRights)?.observedLicence||candidate?.rights?.statement||"not stated",still=STILL_MEDIA_TYPES.has(candidate?.mediaType),amount=`${(usedMs/1000).toFixed(3)} s on screen (source ${(window.sourceStartMs/1000).toFixed(3)}-${((window.sourceStartMs+usedMs)/1000).toFixed(3)} s); caps ${policy.maximumClipSeconds} s per excerpt, ${policy.maximumTotalSecondsPerSourcePerEpisode} s per source per episode, ${policy.maximumEpisodeRuntimeShare*100}% of runtime`;
  return {commentaryPurpose,claimSupported,fourFactors:{purpose:`Commentary and criticism: ${commentaryPurpose}. The excerpt evidences: ${claimSupported}`,nature:`Published ${still?"still image":"audiovisual work"} (${observed}) used for factual documentary context`,amount,marketEffect:`Short ${still?"on-screen still":"muted excerpt"} with on-screen credit and original narration; it does not substitute for the source work`}};
}

export const FAIR_USE_FRAME_STEP_MS=1000, FAIR_USE_SHEET_COLUMNS=5, FAIR_USE_SHEET_ROWS=4, FAIR_USE_WINDOW_TASK="semantic-frame-review", FAIR_USE_WINDOW_PURPOSE="p05-fair-use-excerpt-window";
export function chooseExcerptWindow({frameScores,spanMs,previewMs,minimumScore}={}){
  if(!Array.isArray(frameScores)||frameScores.some(n=>!Number.isInteger(n)||n<0||n>100)||!Number.isSafeInteger(spanMs)||spanMs<=0||!Number.isSafeInteger(previewMs)||previewMs<=0||!Number.isFinite(minimumScore)||minimumScore<0||minimumScore>100)return {ok:false,reason:"fair-use excerpt window inputs are malformed"};
  if(previewMs<spanMs)return {ok:false,reason:`fair-use preview ${previewMs} ms is shorter than the ${spanMs} ms requirement span`};
  let best=null;for(let start=0;start+spanMs<=previewMs;start+=FAIR_USE_FRAME_STEP_MS){const ids=frameScores.map((_,i)=>i).filter(i=>start<=i*1000&&i*1000<start+spanMs),scoreSum=ids.reduce((sum,i)=>sum+frameScores[i],0);if(ids.length&&(!best||scoreSum>best.scoreSum))best={sourceStartMs:start,sourceEndMs:start+spanMs,scoreSum,frameCount:ids.length};}
  if(!best||best.scoreSum<minimumScore*best.frameCount)return {ok:false,reason:`fair-use excerpt window denied: best ${spanMs} ms window scores ${best?(best.scoreSum/best.frameCount).toFixed(1):"0.0"} (minimum ${minimumScore})`};
  return {ok:true,...best};
}
export function fairUseExcerptWindowHash(window){if(!window||typeof window!=="object")return null;const {windowHash,...value}=window;return hash(value);}
const WINDOW_KEYS=["schemaVersion","candidateId","requirementId","admissionHash","sourceContentSha256","previewMs","spanMs","frameStepMs","frameScores","minimumScore","sourceStartMs","sourceEndMs","scoreSum","frameCount","observation","windowHash"];
export function validateFairUseExcerptWindow(window,{candidateId,requirementId,admissionHash,sourceContentSha256=null,spanMs,minimumScore,maximumPreviewMs}={}){
  const errors=[];const add=(condition,message)=>{if(condition)errors.push(message);};
  add(!window||typeof window!=="object"||Array.isArray(window)||JSON.stringify(Object.keys(window||{}).sort())!==JSON.stringify([...WINDOW_KEYS].sort()),"window has an invalid shape");
  if(errors.length)return {ok:false,errors};
  add(window.schemaVersion!=="FairUseExcerptWindowV1","window schemaVersion is invalid");
  add(window.candidateId!==candidateId||window.requirementId!==requirementId||window.admissionHash!==admissionHash,"window is bound to another pair");
  add(!HASH.test(String(window.sourceContentSha256||""))||sourceContentSha256!=null&&window.sourceContentSha256!==sourceContentSha256,"window is bound to other preview bytes");
  add([window.previewMs,window.spanMs,window.sourceStartMs,window.sourceEndMs,window.scoreSum,window.frameCount].some(n=>!Number.isSafeInteger(n)),"window times must be integer ms");
  add(window.spanMs!==spanMs||window.sourceEndMs-window.sourceStartMs!==window.spanMs,"window duration does not match the requirement span");
  add(window.sourceStartMs<0||window.sourceEndMs>window.previewMs||window.previewMs>maximumPreviewMs,"window lies outside the bounded preview");
  add(!Array.isArray(window.frameScores)||window.frameScores.length!==Math.ceil(window.previewMs/1000),"window frame scores do not cover the preview");
  add(window.minimumScore!==minimumScore,"window minimum score differs from the frozen rubric");
  const chosen=chooseExcerptWindow({frameScores:window.frameScores,spanMs:window.spanMs,previewMs:window.previewMs,minimumScore:window.minimumScore});
  add(!chosen.ok||chosen.sourceStartMs!==window.sourceStartMs||chosen.scoreSum!==window.scoreSum||chosen.frameCount!==window.frameCount,"window is not the rule-chosen window");
  const obs=window.observation||{};add([obs.task,obs.provider,obs.model,obs.requestId].some(v=>typeof v!=="string"||!v.trim())||!HASH.test(String(obs.responseSha256||""))||!Array.isArray(obs.sheetSha256s)||!obs.sheetSha256s.length||obs.sheetSha256s.some(v=>!HASH.test(String(v))),"window observation provenance is missing");
  add(window.windowHash!==fairUseExcerptWindowHash(window),"window hash is stale");return {ok:errors.length===0,errors};
}
export async function observeFairUseExcerptWindow({context,candidate,requirement,admission,materialization,probe}={}){
  const {policy}=loadFairUsePolicy(context.root),maxPreview=bounds(policy).maximumPreviewSeconds*1000,still=STILL_MEDIA_TYPES.has(candidate?.mediaType),previewMs=still?admission?.requirementSpanMs:Math.min(maxPreview,Math.floor(Number(probe?.measured?.durationMs)));
  if(!Number.isSafeInteger(previewMs)||previewMs<=0)return {window:null,reason:"fair-use preview has no measured duration"};
  const minimumScore=Number(context.policy?.relevanceRubric?.minimumScore);if(!Number.isFinite(minimumScore))throw fail("SCHEMA_MISMATCH","frozen P05 rubric has no minimumScore");const spanMs=admission.requirementSpanMs,frameCount=Math.ceil(previewMs/1000),sheets=still?1:Math.ceil(frameCount/20),dir=path.resolve(context.root,"videos",context.episode,"_work",context.runId,"fair-use-frames",String(materialization.sourceHash).slice(0,20));fs.mkdirSync(dir,{recursive:true});
  let sheetFiles=[];if(typeof context.services?.extractFairUseSheets==="function")sheetFiles=await context.services.extractFairUseSheets({file:materialization.file,previewMs,sheets,dir,still});else{const output=path.join(dir,"sheet-%02d.jpg"),ffmpeg=resolveHyperframesBinaries().ffmpegPath,result=spawnSync(ffmpeg,still?["-hide_banner","-loglevel","error","-y","-i",materialization.file,"-vf","scale=384:216:force_original_aspect_ratio=decrease,pad=384:216:(ow-iw)/2:(oh-ih)/2","-frames:v","1","-q:v","4",path.join(dir,"sheet-01.jpg")]:["-hide_banner","-loglevel","error","-y","-i",materialization.file,"-t",(previewMs/1000).toFixed(3),"-vf","fps=1,scale=384:216:force_original_aspect_ratio=decrease,pad=384:216:(ow-iw)/2:(oh-ih)/2,tile=5x4","-frames:v",String(sheets),"-q:v","4",output],{shell:false,windowsHide:true,encoding:"utf8",timeout:60000});if(result.error||result.status!==0)throw fail("RENDER_FAILURE","fair-use preview frame sheets could not be extracted");sheetFiles=Array.from({length:sheets},(_,i)=>path.join(dir,`sheet-${String(i+1).padStart(2,"0")}.jpg`));}
  const sheetBytes=sheetFiles.map(file=>Buffer.isBuffer(file)?file:fs.readFileSync(file));if(sheetBytes.length!==sheets||sheetBytes.some(bytes=>bytes.length<4||bytes[0]!==0xff||bytes[1]!==0xd8||bytes.at(-2)!==0xff||bytes.at(-1)!==0xd9))throw fail("RENDER_FAILURE","fair-use preview frame sheets could not be extracted");
  const claims=requirement.sourceSpan.claimIds.map(id=>requirement.context?.claims?.find(row=>row.claimId===id||row.id===id)?.text).filter(Boolean);
  const systemText="Observation only. Score each numbered frame 0-100 for how clearly it visibly shows the stated claim. Never accept, select or reject media. Return strict JSON.";
  const observedFrameCount=still?1:frameCount,userText=JSON.stringify(canonical({frameCount:observedFrameCount,sheetLayout:still?"one still image; score the single image at index 0":"each sheet is 5 columns x 4 rows read left-to-right, top-to-bottom; frame index = sheetIndex*20 + row*5 + column; frame i is source second i",purpose:requirement.purpose,claims}));
  const responseJsonSchema={type:"object",additionalProperties:false,required:["frames"],properties:{frames:{type:"array",minItems:observedFrameCount,maxItems:observedFrameCount,items:{type:"object",additionalProperties:false,required:["index","score"],properties:{index:{type:"integer",minimum:0},score:{type:"integer",minimum:0,maximum:100}}}}}};
  const request={systemText,userText,media:sheetBytes.map(bytes=>({mimeType:"image/jpeg",data:bytes.toString("base64")})),jsonMode:true,responseJsonSchema};let result;
  if(typeof context.services?.p05ExcerptObserver==="function")result=await context.services.p05ExcerptObserver(request);else{const {runLlmTask}=await import("./llm_client.mjs");result=await runLlmTask(context.root,FAIR_USE_WINDOW_TASK,{...request,episode:context.episode,transmissionPurpose:FAIR_USE_WINDOW_PURPOSE,requestedOutputTokens:4000});}
  if(result?.errorClass||typeof result?.text!=="string"){const klass=String(result?.errorClass||"unknown");throw fail(/rate|quota/i.test(klass)?"RATE_LIMIT":/credential|authoriz/i.test(klass)?"AUTH_UNAVAILABLE":"TRANSPORT_FAILURE",`fair-use window observer unavailable: ${klass}`);}
  let parsed;try{parsed=JSON.parse(result.text);}catch{return {window:null,reason:"fair-use excerpt window observation is malformed"};}
  if(!Array.isArray(parsed.frames)||parsed.frames.length!==observedFrameCount||parsed.frames.some((row,i)=>row?.index!==i||!Number.isInteger(row.score)||row.score<0||row.score>100))return {window:null,reason:"fair-use excerpt window observation is malformed"};
  const frameScores=still?Array(frameCount).fill(parsed.frames[0].score):parsed.frames.map(row=>row.score),chosen=chooseExcerptWindow({frameScores,spanMs,previewMs,minimumScore});if(!chosen.ok)return {window:null,reason:chosen.reason};
  const provenance=result.authoredBy||result.routeProvenance||{},observation={task:FAIR_USE_WINDOW_TASK,provider:String(provenance.provider||provenance.providerId||"unknown"),model:String(provenance.model||provenance.modelId||"unknown"),requestId:String(result.requestId||"unknown"),responseSha256:hashBytes(result.text),sheetSha256s:sheetBytes.map(hashBytes)};
  const window={schemaVersion:"FairUseExcerptWindowV1",candidateId:candidate.candidateId,requirementId:requirement.opportunityId,admissionHash:admission.admissionHash,sourceContentSha256:materialization.sourceHash,previewMs,spanMs,frameStepMs:1000,frameScores,minimumScore,sourceStartMs:chosen.sourceStartMs,sourceEndMs:chosen.sourceEndMs,scoreSum:chosen.scoreSum,frameCount:chosen.frameCount,observation};window.windowHash=fairUseExcerptWindowHash(window);return {window};
}
export function excerptWindowsForGraph({renderGraph,assetManifest,candidates=[],checks=[],allocation,overlays,policy}={}){
  const assets=new Map((assetManifest?.assets||[]).map(row=>[row.assetId,row])),byId=new Map(candidates.map(row=>[row.candidateId,row])),out=new Map(),maxPreview=bounds({fallbackRightsBasis:loadFairUsePolicy(process.cwd()).policy.fallbackRightsBasis}).maximumPreviewSeconds*1000;
  for(const node of renderGraph?.nodes||[]){const asset=assets.get(node.assetId),candidate=byId.get(asset?.candidateId);if(!isFallbackRightsBasis(candidate?.rights?.license))continue;let requirementIds=[];const base=(allocation?.beats||[]).find(row=>row.beatId===node.beatId&&row.candidateId===candidate.candidateId&&row.wordStartMs === node.wordStartMs);if(base)requirementIds=base.opportunityIds||[];else{const over=(overlays?.overlays||[]).find(row=>row.selectedCandidateId===candidate.candidateId&&row.beatId===node.beatId&&row.wordStartMs===node.wordStartMs);if(over)requirementIds=[over.opportunityId];}
    const matches=checks.filter(row=>row.candidateId===candidate.candidateId&&requirementIds.includes(row.requirementId)&&row.decision==="ELIGIBLE_FOR_EDITORIAL_REVIEW"&&row.checkedPair?.excerptWindow),unique=[...new Map(matches.map(row=>[row.checkedPair.excerptWindow.windowHash,row.checkedPair.excerptWindow])).values()];
    if(unique.length!==1)throw fail("QA_BLOCK",`P10 cannot resolve one excerpt window for fair-use node ${node.nodeId} (${unique.length} found)`);
    const window=unique[0],valid=validateFairUseExcerptWindow(window,{candidateId:candidate.candidateId,requirementId:window.requirementId,admissionHash:window.admissionHash,sourceContentSha256:asset.sourceHash,spanMs:window.spanMs,minimumScore:policy?.relevanceRubric?.minimumScore,maximumPreviewMs:maxPreview});if(!valid.ok)throw fail("QA_BLOCK",`P10 fair-use window for ${node.nodeId} is invalid: ${valid.errors[0]}`);
    const duration=node.wordEndMs-node.wordStartMs;if(duration>window.spanMs)throw fail("QA_BLOCK",`fair-use node ${node.nodeId} lasts ${duration} ms but its excerpt window is ${window.spanMs} ms`);
    out.set(node.nodeId,{sourceOffsetMs:window.sourceStartMs,sourceStartMs:window.sourceStartMs,sourceEndMs:window.sourceEndMs,windowHash:window.windowHash,requirementId:window.requirementId});
  }return out;
}
