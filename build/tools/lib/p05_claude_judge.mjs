// W567/W600: P05 visual judge = Claude Haiku 5.5 on the actual frames, through the logged-in direct account with bridge fallback.
// User 2026-10-14 (DECISIONS W567): Haiku judges; grades IDEAL > SUBSTITUTE > GENERIC > REJECT so a beat fills from the best
// usable media instead of nothing ("wouldn't it be better to have a powerhouse image there instead of no image"); every
// request stays inside the Haiku cheap band. One evidence sheet per candidate (an image, three video frames side by side, or
// a scene grid for long videos) keeps tokens and answer-agent reads low. Judgements are cached by (sheet bytes, shot) so the
// same media judged against an identical shot for another requirement is never asked again.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {runMediaProcess,hashFileCached} from "./media_process.mjs";
import {resolveHyperframesBinaries} from "./hyperframes_binaries.mjs";
import {withWatermarkMustAvoid} from "./p_media_enhance.mjs";
import {protectedContextAssessmentSchema,validateProtectedContextAssessment,protectedContextRowsSchema,bindProtectedContextAssessment} from "./provider_protected_context.mjs";
import {claimLevelOf} from "./p03_visual_plan.mjs";
import {applyRecordEraGate,loadRecordDateSemantics,RECORD_ERA_GATE_VERSION} from "./record_era.mjs";
import {p05LunaJudgeConfig,createP05LunaJudgeTransport,strictAnswerSchema} from "./p05_luna_judge.mjs";

export const P05_JUDGE_MODEL="claude-haiku-5-5";
export const P05_JUDGE_VERSION="p05-claude-judge-v1";
// Per-candidate answer budget: protected-context rows made a 3-candidate Haiku answer ~5,300 output tokens (EP001 2026-10-15);
// the old 250/candidate cap forced CLI auto-continuation and fragment parses.
export const P05_JUDGE_EFFORT="low",P05_JUDGE_THINKING_TOKENS=3000,P05_JUDGE_TOKENS_PER_CANDIDATE=900;
// W602: Gemini 3.5 Flash-Lite judges first (route p05-gemini-judge); Haiku confirms accepts. Both models are valid P05 judges.
export const P05_GEMINI_JUDGE_MODEL="gemini-3.5-flash-lite",P05_GEMINI_JUDGE_TASK="p05-gemini-judge";
// W748 (user 2026-10-25: "lets rather do luna judges first and then haiku can be the decider"): gpt-6-luna (xhigh, Codex
// subscription, lib/p05_luna_judge.mjs) judges first; Haiku decides Luna's near-miss rejects and unparsed rows when a desktop
// answerer is live; Gemini Flash-Lite judges only when no Codex account can (declared fallback, recorded on the receipt).
export const P05_LUNA_JUDGE_MODEL="gpt-6-luna";
export const P05_JUDGE_PROVIDERS=Object.freeze({[P05_JUDGE_MODEL]:"claude-desktop",[P05_GEMINI_JUDGE_MODEL]:"gemini",[P05_LUNA_JUDGE_MODEL]:"codex-subscription"});
export const P05_JUDGE_MODELS=Object.freeze(Object.keys(P05_JUDGE_PROVIDERS));
// User 2026-10-15 (DECISIONS): Gemini on thinking high decides alone. W566C 80 pairs vs the director reference: Gemini-high alone
// 77/80 (1 false accept, 2 false rejects, 0 Claude calls); Gemini-high + Haiku confirming accepts 76/80 (0 FA, 4 FR - Haiku
// overturned 2 correct accepts to catch 1); Haiku alone 76/80. Haiku now judges only what Gemini could not (UNKNOWN) or when the
// Gemini route is down.
export const P05_CONFIRM_GRADES=new Set();
// Claude availability failures after which a Gemini accept stands unconfirmed (typed, recorded on the receipt).
export const P05_CLAUDE_UNAVAILABLE=new Set(["claude-usage-limit","claude-desktop-unavailable","claude-auth-required","claude-cli-missing","claude-timeout","claude-model-unavailable","AUTH_UNAVAILABLE","QUOTA_EXHAUSTED"]);
export const P05_GRADES=Object.freeze(["IDEAL","SUBSTITUTE","GENERIC","REJECT"]);
// Grade -> the rubric projection the existing CandidateCheckV1 relevance row reads (minimumScore 60 / minimumCoverage 0.5).
const GRADE_COVERAGE=Object.freeze({IDEAL:1,SUBSTITUTE:0.75,GENERIC:0.5,REJECT:0});
const GRADE_SCORE_RANGE=Object.freeze({IDEAL:[85,100],SUBSTITUTE:[70,84],GENERIC:[60,69],REJECT:[0,59]});
// Every flag the judge can emit must be in CandidateCheckV1 visualAssessment.flags (test_w688e_graphic_verdict).
export const P05_JUDGE_FLAGS=Object.freeze(["wrong-place","wrong-subject","must-avoid","ai-or-fabricated","clickbait-overlay","watermark","insufficient-evidence","graphic-content","graphic-content-focal"]);
const FLAGS=new Set(P05_JUDGE_FLAGS);
const HASH=/^[a-f0-9]{64}$/;
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const sha=value=>crypto.createHash("sha256").update(typeof value==="string"||Buffer.isBuffer(value)?value:JSON.stringify(canonical(value))).digest("hex");
const fail=(code,message,extra={})=>Object.assign(new Error(message),{code,...extra});
const p05Sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function p05RetryDelayMs(error){
  const source=error?.retryAfterMs??error?.cause?.retryAfterMs;
  const eligibleAt=error?.nextEligibleAt??error?.cause?.nextEligibleAt;
  const retryAfterMs=Number.isFinite(source)?source:eligibleAt?Date.parse(eligibleAt)-Date.now():0;
  return Math.min(Math.max(Number.isFinite(retryAfterMs)?retryAfterMs:0,5000),60000)+Math.floor(Math.random()*2000);
}
export const P05_GEMINI_ATTEMPTS=5,P05_GEMINI_RETRY_MAX_DELAY_MS=90000,P05_GEMINI_RETRY_BUDGET_MS=240000;
// A malformed (non-JSON) Gemini answer is re-asked at most twice, 2 s apart, then Haiku judges the batch.
export const P05_GEMINI_MALFORMED="GEMINI_MALFORMED_ANSWER",P05_GEMINI_MALFORMED_RETRIES=2,P05_GEMINI_MALFORMED_DELAY_MS=2000;
const P05_NOT_JSON="P05 judge answer is not JSON";
function p05Retryable(error){return Number.isFinite(error?.retryAfterMs??error?.cause?.retryAfterMs)||error?.retryable===true||error?.cause?.retryable===true||Boolean(error?.nextEligibleAt??error?.cause?.nextEligibleAt);}

export const P05_JUDGE_SYSTEM=`You are the visual editor for a factual documentary channel. Judge whether each candidate's real media can fill one storyboard beat, using only what is visible in its attached image.
Evidence: a still is one image; a short video is three frames side by side (20/50/80 percent); a long video is a grid of scene keyframes numbered in reading order (left to right, top to bottom, starting at 1); a YouTube thumbnail is weaker evidence.
Grades:
- IDEAL: shows the required subject at the required place and era, every mustShow item, nothing in mustAvoid.
- SUBSTITUTE: real footage of the right subject or place that serves the beat's purpose but misses part of the ideal shot.
- GENERIC: real footage of the beat's own subject type (the same kind of structure, machine, activity or landscape the beat is about - for example a dam face of the named dam's type for a dam beat, a powerhouse for a turbine beat) whose exact place cannot be verified, AND whose landscape, vegetation, climate, architecture and era are consistent with the named place. A viewer must not be misled about what or where they are seeing.
- REJECT: identifiably a different place or subject (a different named dam, lake, canal, city, country or landscape type; terrain, vegetation, climate or architecture inconsistent with the named place - for example lush green hills for an arid region, or snow peaks for a lowland delta; a different structural type than the one the beat names; a recognisable landmark of somewhere else), footage of a related but different subject (a stream or valley for a beat about a specific structure or machine; a generic meeting room presented as a named event), the wrong era, shows a mustAvoid item, AI-generated or fabricated imagery, a clickbait composite or text overlay covering the frame, a persistent watermark, or too little visible evidence.
Graphic-content assessment (required for every candidate): use "graphic" for focal blood, injury, dead or mutilated bodies, gore, or shocking imagery; use "mild" for a non-focal, non-graphic historical depiction of injury, death, or disaster; otherwise use "none". Set nonFocal to true only when any depicted injury, death, or disaster is not the image's focal point.
Under YouTube's advertiser-friendly rule, focal blood, violence, or injury without context limits ads; historical dead bodies are suitable only when non-graphic or obscured.
Never infer facts that are not visible; a title or caption is not evidence of place.`;

function ffmpegPath(){return resolveHyperframesBinaries().ffmpegPath;}
// W722: ffmpeg runs in the shared media process pool; the stage event loop keeps dispatching while a sheet renders.
async function run(args,{cwd}){const result=await runMediaProcess(ffmpegPath(),["-hide_banner","-loglevel","error",...args],{cwd,timeout:120000,maxBuffer:16*1024*1024});
  // W582: ffmpeg that cannot start is an engine defect; ffmpeg that cannot render this candidate's media (non-zero exit,
  // time-out) closes only this candidate's pair (p05_checks candidateContentCodes), never the stage.
  if(result.error&&result.error.code!=="ETIMEDOUT")throw fail("TECHNICAL_REJECT",`P05 judge sheet ffmpeg failed to start: ${String(result.error.message||"").slice(0,200)}`);
  if(result.error||result.status!==0)throw fail("PROVIDER_CONTENT_ERROR",`P05 judge sheet cannot be rendered from this candidate: ${String(result.stderr||result.error?.message||"").slice(0,200)}`);return result;}
function sheetDirectory(root,episode){return path.join(root,"build","runtime","pipeline",episode,"checks_cache","judge_sheets");}
function probeJpegSize(bytes){
  // Baseline/progressive JPEG SOF scan; the sheet geometry is needed for the cheap-band token estimate.
  for(let i=2;i<bytes.length-9;){if(bytes[i]!==0xff){i++;continue;}const marker=bytes[i+1],length=bytes.readUInt16BE(i+2);
    if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker))return {height:bytes.readUInt16BE(i+5),width:bytes.readUInt16BE(i+7)};i+=2+length;}
  // W582: EP001 P05 2026-10-15 02:49 was BLOCKED by one candidate whose sheet came out unreadable; that closes its pair only.
  throw fail("PROVIDER_CONTENT_ERROR","P05 judge sheet is not a readable JPEG");
}
function storeSheet(root,episode,bytes){
  // Probe before storing so an unreadable sheet is never cached.
  const {width,height}=probeJpegSize(Buffer.isBuffer(bytes)?bytes:Buffer.alloc(0));
  const sheetSha256=sha(bytes),dir=sheetDirectory(root,episode),file=path.join(dir,`${sheetSha256}.jpg`);
  fs.mkdirSync(dir,{recursive:true});
  if(!fs.existsSync(file)){const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,bytes,{flag:"wx"});fs.renameSync(temp,file);}
  return {path:file,sha256:sheetSha256,width,height};
}

// Sheet recipe cache (EP001 P05 2026-10-15): a pair re-produced after an identity change (its verdict already cached by sheet)
// re-ran ffmpeg for every sheet, ~10 pairs/min of pure replay. The same media bytes + recipe always yield the same sheet, so the
// recipe maps to the stored sheet; a missing or altered sheet file falls back to a rebuild.
const SHEET_RECIPE_VERSION=1;
function sheetRecipeFile(root,episode,key){return path.join(path.dirname(sheetDirectory(root,episode)),"judge_sheet_recipes",`${key}.json`);}
/** One evidence image per candidate: still (<=768 long edge), three-frame strip, or a scene grid (long video). */
export async function buildP05JudgeSheet(options={}){
  const {root,episode,file,mediaKind,durationMs=null,scenes=null,sceneDir=null,maxScenes=24,previewFiles=null}=options;
  if(typeof file!=="string"||!fs.existsSync(file))throw fail("MISSING_FIELD","P05 judge sheet needs the materialized media file");
  const sceneFiles=Array.isArray(scenes)&&scenes.length&&sceneDir?scenes.map((_,index)=>path.join(sceneDir,`${String(index).padStart(4,"0")}.jpg`)):[];
  let key=null;
  try{key=sha({v:SHEET_RECIPE_VERSION,media:previewFiles?await Promise.all(previewFiles.map(hashFileCached)):await hashFileCached(file),mediaKind,durationMs:mediaKind==="video"&&!sceneFiles.length?durationMs:null,maxScenes,scenes:await Promise.all(sceneFiles.map(scene=>fs.existsSync(scene)?hashFileCached(scene):null))});
    const recipe=JSON.parse(await fs.promises.readFile(sheetRecipeFile(root,episode,key),"utf8")),sheetFile=path.join(sheetDirectory(root,episode),`${recipe.sha256}.jpg`);
    if(fs.existsSync(sheetFile)&&sha(await fs.promises.readFile(sheetFile))===recipe.sha256)return {path:sheetFile,sha256:recipe.sha256,width:recipe.width,height:recipe.height,layout:recipe.layout,sceneIndexes:recipe.sceneIndexes};
  }catch{/* no usable recipe: build below */}
  const sheet=await buildP05JudgeSheetUncached(options);
  if(key){try{const target=sheetRecipeFile(root,episode,key);fs.mkdirSync(path.dirname(target),{recursive:true});const temp=`${target}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,JSON.stringify({sha256:sheet.sha256,width:sheet.width,height:sheet.height,layout:sheet.layout,sceneIndexes:sheet.sceneIndexes}),{flag:"wx"});fs.renameSync(temp,target);}catch{/* the cache is an optimisation */}}
  return sheet;
}
async function buildP05JudgeSheetUncached({root,episode,file,mediaKind,durationMs=null,scenes=null,sceneDir=null,maxScenes=24,previewFiles=null}={}){
  const cwd=root,fit=(w,h)=>`scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black`;
  const out=["-frames:v","1","-f","image2pipe","-vcodec","mjpeg","-q:v","5","-"];
  if(Array.isArray(previewFiles)&&previewFiles.length){
    const count=Math.min(6,previewFiles.length),cols=Math.min(3,count),rows=Math.ceil(count/cols),inputs=[],filters=[];
    for(let k=0;k<count;k++){inputs.push("-i",previewFiles[k]);filters.push(`[${k}:v]${fit(512,288)}[p${k}]`);}
    for(let k=count;k<rows*cols;k++){inputs.push("-f","lavfi","-i","color=c=black:s=512x288:d=1");filters.push(`[${k}:v]null[p${k}]`);}
    const rowLabels=[];for(let r=0;r<rows;r++){const cells=Array.from({length:cols},(_,c)=>`[p${r*cols+c}]`).join("");filters.push(cols>1?`${cells}hstack=inputs=${cols}[pr${r}]`:`${cells}null[pr${r}]`);rowLabels.push(`[pr${r}]`);}
    filters.push(rows>1?`${rowLabels.join("")}vstack=inputs=${rows}[preview]`:`${rowLabels[0]}null[preview]`);
    return {...storeSheet(root,episode,(await run([...inputs,"-filter_complex",filters.join(";"),"-map","[preview]",...out],{cwd})).stdout),layout:"preview",sceneIndexes:null};
  }
  if(mediaKind==="image")return {...storeSheet(root,episode,(await run(["-i",file,"-vf","scale=768:768:force_original_aspect_ratio=decrease:flags=lanczos",...out],{cwd})).stdout),layout:"still",sceneIndexes:null};
  if(mediaKind!=="video")throw fail("SCHEMA_MISMATCH",`P05 judge sheet cannot show media kind ${mediaKind}`);
  if(Array.isArray(scenes)&&scenes.length&&sceneDir){
    // Long video: evenly chosen scene keyframes (already extracted by the W510 scene index), 6 per row.
    const count=Math.min(maxScenes,scenes.length),picked=Array.from({length:count},(_,k)=>Math.floor(k*scenes.length/count));
    const cols=Math.min(6,count),rows=Math.ceil(count/cols),inputs=[],filters=[];
    picked.forEach((sceneIndex,k)=>{inputs.push("-i",path.join(sceneDir,`${String(sceneIndex).padStart(4,"0")}.jpg`));filters.push(`[${k}:v]${fit(256,144)}[s${k}]`);});
    for(let k=count;k<rows*cols;k++){inputs.push("-f","lavfi","-i","color=c=black:s=256x144:d=1");filters.push(`[${k}:v]null[s${k}]`);}
    const rowLabels=[];for(let r=0;r<rows;r++){const cells=Array.from({length:cols},(_,c)=>`[s${r*cols+c}]`).join("");filters.push(cols>1?`${cells}hstack=inputs=${cols}[r${r}]`:`${cells}null[r${r}]`);rowLabels.push(`[r${r}]`);}
    filters.push(rows>1?`${rowLabels.join("")}vstack=inputs=${rows}[grid]`:`${rowLabels[0]}null[grid]`);
    return {...storeSheet(root,episode,(await run([...inputs,"-filter_complex",filters.join(";"),"-map","[grid]",...out],{cwd})).stdout),layout:"scene-grid",sceneIndexes:picked};
  }
  const seconds=Number(durationMs)/1000;
  if(!Number.isFinite(seconds)||seconds<=0)throw fail("MISSING_FIELD","P05 judge sheet needs the measured video duration");
  const inputs=[],filters=[];[0.2,0.5,0.8].forEach((fraction,k)=>{inputs.push("-ss",(seconds*fraction).toFixed(3),"-i",file);filters.push(`[${k}:v]${fit(512,288)}[f${k}]`);});
  filters.push("[f0][f1][f2]hstack=inputs=3[strip]");
  return {...storeSheet(root,episode,(await run([...inputs,"-filter_complex",filters.join(";"),"-map","[strip]",...out],{cwd})).stdout),layout:"three-frames",sceneIndexes:null};
}

export function p05JudgeShot(requirement){
  const plan=requirement?.visualPlan;
  return plan?{purpose:requirement.purpose||null,visualRole:plan.visualRole,idealShot:plan.idealShot,subject:plan.subject,place:plan.place,era:plan.era,mustShow:plan.mustShow,mustAvoid:withWatermarkMustAvoid(plan.mustAvoid)}
    :{purpose:requirement?.purpose||null,context:requirement?.context||null,mustAvoid:withWatermarkMustAvoid([])};
}
const protectedOf=requirement=>{const value=requirement?.inventoryQuery?.protectedContext||requirement?.protectedContext||null;return value?.mode==="structured"?value:null;};

/** Cache key for one judgement: the exact sheet bytes and the exact shot (not the requirement id). */
// The rubric is part of a verdict: a changed system prompt must never reuse verdicts judged under the old one (W613, 2026-10-16).
export function p05JudgementKey({sheet,requirement}){return sha({version:P05_JUDGE_VERSION,model:P05_JUDGE_MODEL,rubric:sha(P05_JUDGE_SYSTEM),sheet:sheet.sha256,layout:sheet.layout,shot:p05JudgeShot(requirement),protectedContext:protectedOf(requirement)});}

/** Build one Haiku request; every candidate carries its own shot and protected context. */
export function buildP05JudgeRequest({requirement,items}){
  if(!Array.isArray(items)||!items.length)throw fail("MISSING_FIELD","P05 judge request has no candidates");
  const candidates=items.map((item,index)=>{const rowRequirement=item.requirement||requirement;if(!rowRequirement)throw fail("MISSING_FIELD","P05 candidate has no requirement");const protectedContext=protectedOf(rowRequirement),requirementHash=sha(rowRequirement);
    return {index:index+1,candidateId:item.candidateId,candidateHash:item.candidateHash,beat:p05JudgeShot(rowRequirement),evidence:item.sheet.layout,provider:item.providerId||null,...(item.sheet.sceneIndexes?{sceneCount:item.sheet.sceneIndexes.length}:{}),image:path.basename(item.sheet.path),...(protectedContext?{protectedContext,protectedContextAssessmentSchema:protectedContextAssessmentSchema({requirementHash,protectedContext})}:{})};});
  const answer={verdicts:[{index:"candidate index as given",candidateId:"<as given>",grade:"IDEAL|SUBSTITUTE|GENERIC|REJECT",score:"integer 0-100 (IDEAL 85-100, SUBSTITUTE 70-84, GENERIC 60-69, REJECT 0-59)",graphic:"none|mild|graphic",nonFocal:"boolean",flags:[...FLAGS],reason:"one short sentence of what is visible",...(items.some(item=>item.sheet.layout==="scene-grid")?{bestScenes:"scene-grid only: up to 5 {scene:number,score:0-100} best matching scene numbers"}:{}),...(candidates.some(row=>row.protectedContext)?{protectedContextAssessment:"required for a candidate with protectedContext, using its own schema"}:{})}]};
  const userText=JSON.stringify(canonical({candidates,answerFormat:answer,instruction:"Return only JSON {\"verdicts\":[...]} with exactly one verdict per candidate index in the given order. Judge each image against its own beat. Images are in candidate order. For protected context, one row per supplied term; SATISFIED only when visible, VIOLATED when visibly contradicted, otherwise UNKNOWN."}));
  return {systemText:P05_JUDGE_SYSTEM,userText,imageAttachments:items.map(item=>({path:item.sheet.path,sha256:item.sheet.sha256,width:item.sheet.width,height:item.sheet.height}))};
}

/** W602 Gemini request in Google's recommended layout (ai.google.dev 2026-10): the same candidate content as the Haiku request,
 * each candidate's sheet after its own text label (per-part media_resolution comes from the route), the instruction after media. */
export function buildP05GeminiJudgeRequest({items}){
  const base=buildP05JudgeRequest({items}),body=JSON.parse(base.userText);
  // One response schema per request cannot carry per-candidate const hashes: Gemini answers the term rows only (bindP05GeminiAnswer).
  const candidates=body.candidates.map(({image,protectedContextAssessmentSchema:_hashes,...row})=>row);
  const answerFormat={verdicts:body.answerFormat.verdicts.map(row=>row.protectedContextAssessment?{...row,protectedContextAssessment:"required for a candidate with protectedContext: {entities,places,eras,exclusions}, each one {term,verdict,evidence} row per supplied term of that list, same terms in the same order; SATISFIED only when visible, VIOLATED when visibly contradicted, otherwise UNKNOWN"}:row)};
  const media=items.map((item,index)=>({mimeType:"image/jpeg",base64:fs.readFileSync(item.sheet.path).toString("base64"),
    label:`Candidate ${index+1} (candidateId ${item.candidateId}; ${item.sheet.layout==="preview"?"preview sheet of provider images":item.sheet.layout==="scene-grid"?`scene grid, ${item.sheet.sceneIndexes?.length||0} numbered scenes`:item.sheet.layout==="three-frames"?"video, three frames left to right in time order":"still image"}):`}));
  const userText=`Based on the candidate images above, judge each candidate against its own beat.
${JSON.stringify(canonical({candidates,answerFormat}))}
Return only JSON {"verdicts":[...]} with exactly one verdict per candidate index (1..${items.length}) in order. IDEAL 85-100, SUBSTITUTE 70-84, GENERIC 60-69, REJECT 0-59.`;
  return {systemText:base.systemText,userText,media};
}
/** W748 Luna request: the Haiku request's candidate rows and images (attached in candidate order, codex --image), answering the
 * Gemini-style term rows the engine binds to each candidate's hashes (one strict schema per request cannot carry them). */
export function buildP05LunaJudgeRequest({items}){
  const base=buildP05JudgeRequest({items}),body=JSON.parse(base.userText);
  const candidates=body.candidates.map(({protectedContextAssessmentSchema:_hashes,...row})=>row);
  const answerFormat={verdicts:body.answerFormat.verdicts.map(row=>row.protectedContextAssessment?{...row,protectedContextAssessment:"required for a candidate with protectedContext: {entities,places,eras,exclusions}, each one {term,verdict,evidence} row per supplied term of that list, same terms in the same order; SATISFIED only when visible, VIOLATED when visibly contradicted, otherwise UNKNOWN; null for a candidate without protectedContext"}:row)};
  return {systemText:base.systemText,userText:JSON.stringify(canonical({candidates,answerFormat,instruction:body.instruction})),imageAttachments:base.imageAttachments};
}
export const P05_GEMINI_ANSWER_SCHEMA=Object.freeze({type:"object",properties:{verdicts:{type:"array",items:{type:"object",properties:{index:{type:"integer"},candidateId:{type:"string"},grade:{type:"string",enum:["IDEAL","SUBSTITUTE","GENERIC","REJECT"]},score:{type:"integer",minimum:0,maximum:100},graphic:{type:"string",enum:["none","mild","graphic"]},nonFocal:{type:"boolean"},flags:{type:"array",items:{type:"string"}},reason:{type:"string"},bestScenes:{type:"array",items:{type:"object",properties:{scene:{type:"integer"},score:{type:"integer"}}}},protectedContextAssessment:protectedContextRowsSchema()},required:["index","candidateId","grade","score","graphic","nonFocal","flags","reason"]}}},required:["verdicts"]});
export const P05_LUNA_ANSWER_SCHEMA=Object.freeze(strictAnswerSchema(P05_GEMINI_ANSWER_SCHEMA));
const LUNA_JUDGES=new Map();/* one transport per root: its account slots are shared by every batch judge in the process */
/** The process-wide Luna judge for a root ({config,transport}) or null when lunaJudge is off; P05 pool tasks share its account slots. */
export function p05LunaJudgeSetup(root){return defaultLunaJudge(root);}
function defaultLunaJudge(root){if(!LUNA_JUDGES.has(root)){const config=p05LunaJudgeConfig(demandConfig(root));LUNA_JUDGES.set(root,config?{config,transport:createP05LunaJudgeTransport({root,config})}:null);}return LUNA_JUDGES.get(root);}
/** What changes a P05 verdict (prompt, request/answer shapes, grades, judge models) - not transport. Pair identity binds this. */
export function p05JudgeSemanticsDigest(){return sha({version:P05_JUDGE_VERSION,system:P05_JUDGE_SYSTEM,tiebreak:{version:P05_TIEBREAK_VERSION,system:P05_TIEBREAK_SYSTEM,model:P05_TIEBREAK_MODEL,hardFlags:P05_HARD_REJECT_FLAGS},models:P05_JUDGE_MODELS,confirm:[...P05_CONFIRM_GRADES],
  code:[buildP05JudgeRequest,buildP05GeminiJudgeRequest,buildP05LunaJudgeRequest,bindP05GeminiAnswer,bindProtectedContextAssessment,parseP05JudgeAnswer,p05VisualAssessmentFromVerdict,p05CorroborationRule,stockProviderIds,corroborationReject,buildP05TiebreakRequest,corroborateP05Assessment,applyRecordEraGate].map(fn=>fn.toString().split(String.fromCharCode(13)).join("")),schema:P05_GEMINI_ANSWER_SCHEMA,recordEra:{version:RECORD_ERA_GATE_VERSION,semantics:loadRecordDateSemantics()}});}

const gradeOf=(grade,score)=>{const range=GRADE_SCORE_RANGE[grade];return Math.max(range[0],Math.min(range[1],Math.round(score)));};
/** Bind engine-held identity fields onto Gemini's term rows (matched by index + candidateId); unmatched rows stay unbound and fail validation. */
export function bindP05GeminiAnswer({text,items}){
  let parsed;try{const match=String(text||"").match(/\{[\s\S]*\}/);parsed=JSON.parse(match?match[0]:"");}catch{return text;}
  if(!Array.isArray(parsed?.verdicts))return text;
  parsed.verdicts=parsed.verdicts.map(row=>{const item=items[Number(row?.index)-1];if(!item||row.candidateId!==item.candidateId||!row.protectedContextAssessment)return row;const rowRequirement=item.requirement,protectedContext=protectedOf(rowRequirement);if(!protectedContext)return row;
    return {...row,protectedContextAssessment:bindProtectedContextAssessment({rows:row.protectedContextAssessment,candidateHash:item.candidateHash,requirementHash:sha(rowRequirement),protectedContext})};});
  return JSON.stringify(parsed);
}
/** Validate a Haiku answer; a malformed verdict becomes that candidate's typed UNKNOWN (never a stage failure). */
export function parseP05JudgeAnswer({text,requirement,items}){
  let parsed;try{const match=String(text||"").match(/\{[\s\S]*\}/);parsed=JSON.parse(match?match[0]:"");}catch{return items.map(()=>({status:"UNKNOWN",reason:"P05 judge answer is not JSON"}));}
  const verdicts=Array.isArray(parsed?.verdicts)?parsed.verdicts:[];
  return items.map((item,index)=>{
    const rowRequirement=item.requirement||requirement,protectedContext=protectedOf(rowRequirement),requirementHash=sha(rowRequirement);
    const value=verdicts.find(row=>row?.index===index+1 && row?.candidateId===item.candidateId)||verdicts.find(row=>row?.candidateId===item.candidateId && items.filter(other=>other.candidateId===item.candidateId).length===1)||(verdicts.length===items.length?verdicts[index]:null);
    if(!value||!P05_GRADES.includes(value.grade)||!Number.isFinite(Number(value.score))||typeof value.reason!=="string"||!["none","mild","graphic"].includes(value.graphic)||typeof value.nonFocal!=="boolean")return {status:"UNKNOWN",reason:"P05 judge verdict is missing or malformed"};
    const flags=Array.isArray(value.flags)?value.flags.filter(flag=>FLAGS.has(flag)):[];
    const graphicFlag=value.graphic==="graphic"?"graphic-content":value.graphic==="mild"&&!value.nonFocal?"graphic-content-focal":null;
    if(graphicFlag&&!flags.includes(graphicFlag))flags.push(graphicFlag);
    const grade=graphicFlag?"REJECT":value.grade;
    let assessment=null;
    if(protectedContext){const checked=validateProtectedContextAssessment({assessment:value.protectedContextAssessment,candidateHash:item.candidateHash,requirementHash,protectedContext});
      if(!checked.ok)return {status:"UNKNOWN",reason:`P05 judge protected-context assessment is malformed: ${checked.errors.join("; ")}`};assessment=value.protectedContextAssessment;}
    const scenes=item.sheet.sceneIndexes;let bestScenes=null;
    if(scenes){bestScenes=(Array.isArray(value.bestScenes)?value.bestScenes:[]).filter(row=>Number.isInteger(row?.scene)&&row.scene>=1&&row.scene<=scenes.length&&Number.isFinite(Number(row.score))).slice(0,5).map(row=>({sceneIndex:scenes[row.scene-1],score:Math.max(0,Math.min(100,Math.round(row.score)))}));}
    return {status:"VALUE",grade,score:gradeOf(grade,Number(value.score)),flags,reason:value.reason.slice(0,240),bestScenes,protectedContextAssessment:assessment};
  });
}

/** VisualAssessmentV1 (+grade) for candidate_checks: REJECT is a MISMATCH with concrete violated reasons. */
export function p05VisualAssessmentFromVerdict({verdict,sheet,requestId,judgementKey,model=P05_JUDGE_MODEL}){
  if(!P05_JUDGE_PROVIDERS[model])throw fail("ROUTE_DRIFT",`${model} is not a P05 judge model`);
  if(verdict.status!=="VALUE")return {schemaVersion:"VisualAssessmentV1",verdict:"UNVIEWABLE",score:0,caption:"",shotScale:null,violated:[],imageSha256:sheet.sha256,model,requestId:requestId||null,grade:null,judgeReason:verdict.reason,judgementKey};
  const violated=verdict.grade==="REJECT"?[...(verdict.flags.length?verdict.flags:["does not show the required shot"]),verdict.reason]:[];
  return {schemaVersion:"VisualAssessmentV1",verdict:verdict.grade==="IDEAL"?"MATCH":verdict.grade==="REJECT"?"MISMATCH":"PARTIAL",score:verdict.score,caption:verdict.reason.slice(0,160),shotScale:null,violated,imageSha256:sheet.sha256,model,requestId:requestId||null,grade:verdict.grade,flags:verdict.flags,judgementKey,...(verdict.protectedContextAssessment?{protectedContextAssessment:verdict.protectedContextAssessment}:{}),...(verdict.bestScenes?{bestScenes:verdict.bestScenes}:{})};
}

const judgeModel=visualAssessment=>P05_JUDGE_PROVIDERS[visualAssessment?.model]?visualAssessment.model:P05_JUDGE_MODEL;
const judgeProvider=visualAssessment=>P05_JUDGE_PROVIDERS[judgeModel(visualAssessment)];

/** P05 relevance projected from the visual verdict (the visual judge is the acceptance signal; no second model call). */
export function p05RelevanceFromVisual({visualAssessment,candidate,requirement}){
  if(!visualAssessment?.grade)return {status:"UNKNOWN",reason:visualAssessment?.judgeReason||"P05 visual judge returned no grade"};
  return {status:"VALUE",value:{queryTerms:candidate?.relevance?.queryTerms||[],score:visualAssessment.score,coverage:GRADE_COVERAGE[visualAssessment.grade],matchedTerms:[],warning:false,grade:visualAssessment.grade,...(visualAssessment.protectedContextAssessment?{protectedContextAssessment:visualAssessment.protectedContextAssessment}:{})},
    authoredBy:{provider:judgeProvider(visualAssessment),model:judgeModel(visualAssessment)},requestId:visualAssessment.requestId,routeVersion:`${judgeProvider(visualAssessment)}/${judgeModel(visualAssessment)}`,
    relevanceReceipt:{candidateHash:sha(candidate),requirementHash:sha(requirement),envelope:{provider:judgeProvider(visualAssessment),selectedModel:judgeModel(visualAssessment),requestId:visualAssessment.requestId||null,judgementKey:visualAssessment.judgementKey||null}}};
}

// W609 (user 2026-10-15: "We don't want wrong media showing up in the finished video"): defence in depth after the vision verdict.
// A false accept costs far more than a false reject (a reject only means more searching), so:
// - hard flags: an accept the judge itself flagged wrong-place / wrong-subject / must-avoid / ai-or-fabricated is rejected;
// - metadata corroboration: P04's catalogue relevance is an independent signal. GENERIC + a P04 metadata warning = neither the frames
//   nor the catalogue confirm the place, so it is rejected; IDEAL/SUBSTITUTE + a warning goes to one strict 3.8 Flash tie-break
//   (budgeted per episode); only a tie-break IDEAL/SUBSTITUTE keeps it, everything else (reject, unavailable, cap, unparsed) rejects.
// Measured: the one Gemini-high false accept on W566C (youtube:PhW2BjFQCZM) was the only accept carrying a P04 warning.
// GENERIC stays usable for named beats: all 463 EP001 beats are namedEntityRequired, so banning GENERIC there would drop 141/173 accepts.
export const P05_TIEBREAK_TASK="p05-gemini-tiebreak",P05_TIEBREAK_MODEL="gemini-3.8-flash",P05_TIEBREAK_VERSION="p05-tiebreak-v1";
export const P05_HARD_REJECT_FLAGS=Object.freeze(["wrong-place","wrong-subject","must-avoid","ai-or-fabricated"]);
export const P05_TIEBREAK_SYSTEM=P05_JUDGE_SYSTEM+String.fromCharCode(10,10)+"STRICT SECOND CHECK. The candidate's catalogue record (title/keywords) does not match this beat well, so a first look may have been fooled by a look-alike. Grade IDEAL or SUBSTITUTE only when the frames themselves clearly show the named subject or place and nothing visible contradicts it (landscape, vegetation, colour of water, structures, signage, era). When in doubt, REJECT: a wrong image in a factual documentary is worse than no image.";
const ACCEPT_GRADES=new Set(["IDEAL","SUBSTITUTE","GENERIC"]);
export function p05CorroborationRule({assessment,candidate,strongCoverage,stockProvider=false,claimLevel="literal"}){
  if(!(strongCoverage>0))throw fail("SCHEMA_MISMATCH","P05 corroboration needs p05_demand.json metadataBands.strongCoverage");
  if(!ACCEPT_GRADES.has(assessment?.grade))return {action:"keep"};
  if((assessment.flags||[]).some(flag=>P05_HARD_REJECT_FLAGS.includes(flag)))return {action:"reject",outcome:"hard-flag"};
  // W619: a literal shot shows the viewer THE named place, object or record; a GENERIC stand-in there misleads however well tagged.
  if(assessment.grade==="GENERIC"&&claimLevel==="literal")return {action:"reject",outcome:"generic-literal"};
  // W613 (EP001 label audit 2026-10-16, 40 kept accepts by a strict editor): GENERIC with only medium catalogue support was 1 correct
  // vs 21 wrong (Lake Hollywood, green European weirs, red-rock canyons for Mexico beats); with strong support 8 vs 3. GENERIC therefore
  // needs a strong catalogue match (no warning and coverage >= p05_demand.json metadataBands.strongCoverage).
  // Stock libraries (provider_registry tier stock-api) tag clips generically ("desert", "river"), so their catalogue never evidences a
  // place: label audit GENERIC stock with strong tags 3 correct vs 3 wrong, archives 5 vs 0. Stock must earn IDEAL/SUBSTITUTE visibly.
  if(assessment.grade==="GENERIC"&&stockProvider)return {action:"reject",outcome:"generic-uncorroborated"};
  if(assessment.grade==="GENERIC"&&!(candidate?.relevance?.warning!==true&&Number.isFinite(candidate?.relevance?.coverage)&&candidate.relevance.coverage>=strongCoverage))return {action:"reject",outcome:"generic-uncorroborated"};
  if(candidate?.relevance?.warning!==true)return {action:"keep"};
  return {action:"tiebreak"};
}
function corroborationReject(assessment,outcome,extra={}){
  const reason=outcome==="hard-flag"?"judge flagged the accept itself":outcome==="generic-uncorroborated"?"GENERIC grade and the catalogue metadata does not corroborate the place":"catalogue metadata conflicts and the strict tie-break did not confirm ("+outcome+")";
  return {...assessment,verdict:"MISMATCH",grade:"REJECT",score:Math.min(59,assessment.score),flags:[...new Set([...(assessment.flags||[]),"insufficient-evidence"])].slice(0,16),violated:[...(assessment.violated||[]),reason],
    corroboration:{rule:"metadata-corroboration",outcome,firstGrade:assessment.grade,...extra}};
}
const TIEBREAK_SPENT=new Map();/* one in-process counter per episode cache, so concurrent tie-breaks cannot overshoot the cap */
function tiebreakDir(root,episode){return path.join(root,"build","runtime","pipeline",episode,"checks_cache","tiebreaks");}
const STOCK_IDS=new Map();
/** Provider ids whose registry tier is stock-api (read from build/config/provider_registry.json, never a literal list). */
function stockProviderIds(root){if(!STOCK_IDS.has(root)){let ids=new Set();try{const registry=JSON.parse(fs.readFileSync(path.join(root,"build/config/provider_registry.json"),"utf8"));const rows=Array.isArray(registry.providers)?registry.providers:Object.entries(registry.providers||{}).map(([id,row])=>({id,...row}));ids=new Set(rows.filter(row=>row.tier==="stock-api").map(row=>row.id));}catch{/* no registry in this root: no stock providers */}STOCK_IDS.set(root,ids);}return STOCK_IDS.get(root);}
function demandConfig(root){return JSON.parse(fs.readFileSync(path.join(root,"build/config/p05_demand.json"),"utf8"));}
function tiebreakCap(root){const value=demandConfig(root).metadataTiebreak?.cap;
  if(!Number.isSafeInteger(value)||value<0)throw fail("SCHEMA_MISMATCH","build/config/p05_demand.json metadataTiebreak.cap must be a non-negative integer");return value;}
export function buildP05TiebreakRequest({candidate,requirement,sheet}){
  const base=buildP05GeminiJudgeRequest({items:[{candidateId:candidate.candidateId,candidateHash:sha(candidate),providerId:candidate.providerId,sheet,requirement}]});
  const catalogue={title:candidate.title??candidate.metadata?.title??null,queryTerms:candidate.relevance?.queryTerms||[],matchedTerms:candidate.relevance?.matchedTerms||[],coverage:candidate.relevance?.coverage??null};
  return {...base,systemText:P05_TIEBREAK_SYSTEM,userText:base.userText+String.fromCharCode(10)+"Catalogue record (does not match the beat well): "+JSON.stringify(canonical(catalogue))};
}
/** Apply the W609 corroboration rules to one vision assessment; tie-break answers are cached per judgement key and capped per episode. */
export async function corroborateP05Assessment({assessment,candidate,requirement,sheet,context,transport=null,haikuTransport=null,counter=null}){
  const rule=p05CorroborationRule({assessment,candidate,strongCoverage:demandConfig(context.root).metadataBands?.strongCoverage,stockProvider:stockProviderIds(context.root).has(candidate?.providerId),claimLevel:claimLevelOf(requirement)});
  if(rule.action==="keep")return assessment;
  if(rule.action==="reject")return corroborationReject(assessment,rule.outcome);
  const dir=tiebreakDir(context.root,context.episode),key=sha({version:P05_TIEBREAK_VERSION,judgementKey:assessment.judgementKey,metadata:candidate.relevance||null}),file=path.join(dir,key+".json");
  const decide=row=>row.grade==="IDEAL"||row.grade==="SUBSTITUTE"?{...assessment,corroboration:{rule:"metadata-corroboration",outcome:"tiebreak-confirmed",firstGrade:assessment.grade,tiebreakGrade:row.grade,tiebreakModel:row.model||P05_TIEBREAK_MODEL,tiebreakRequestId:row.requestId||null}}
    :corroborationReject(assessment,row.outcome||"tiebreak-rejected",{tiebreakGrade:row.grade??null,tiebreakModel:row.model||P05_TIEBREAK_MODEL,tiebreakRequestId:row.requestId||null});
  try{const cached=JSON.parse(fs.readFileSync(file,"utf8"));if(cached?.key===key)return decide(cached);}catch{}
  fs.mkdirSync(dir,{recursive:true});
  if(!counter){if(!TIEBREAK_SPENT.has(dir))TIEBREAK_SPENT.set(dir,{used:null});counter=TIEBREAK_SPENT.get(dir);}
  const spent=()=>fs.readdirSync(dir).filter(name=>name.endsWith(".json")).length;
  if(counter&&counter.used==null)counter.used=spent();
  if((counter?counter.used:spent())>=tiebreakCap(context.root))return corroborationReject(assessment,"tiebreak-cap",{tiebreakGrade:null,tiebreakModel:null,tiebreakRequestId:null});
  if(counter)counter.used++;
  const send=transport||context.services?.p05TiebreakTransport||(async input=>(await import("./llm_client.mjs")).runLlmTask(context.root,P05_TIEBREAK_TASK,input));
  const request=buildP05TiebreakRequest({candidate,requirement,sheet});
  // One retry: 3.8 Flash returns transient 503/empty answers (W566C live check 2026-10-15). Only a parsed verdict is cached, so a
  // transient failure rejects this attempt (fail closed) without poisoning the cache for a later run.
  const items=[{candidateId:candidate.candidateId,candidateHash:sha(candidate),sheet,requirement}];
  let row=null,outcome="tiebreak-unavailable",requestId=null,lastError=null,haikuTried=false;
  // W748: with Luna judging, the strict second check is Haiku (decider) -> Luna strict -> 3.8 Flash; each is another look at the same sheet.
  const lunaSetup=context.services?.p05LunaTransport!==undefined?(context.services.p05LunaTransport?{transport:context.services.p05LunaTransport}:null):defaultLunaJudge(context.root);
  if(lunaSetup){
    haikuTried=true;
    try{
      const send=haikuTransport||context.services?.p05TiebreakHaikuTransport||(await import("./claude_local_client.mjs")).callClaudeLocal;
      const base=buildP05JudgeRequest({items:[{candidateId:candidate.candidateId,candidateHash:sha(candidate),providerId:candidate.providerId,sheet,requirement}]});
      const response=await send({root:context.root,context,model:P05_JUDGE_MODEL,effort:P05_JUDGE_EFFORT,systemText:P05_TIEBREAK_SYSTEM,userText:request.userText,jsonMode:true,imageAttachments:base.imageAttachments,maxOutputTokens:P05_JUDGE_THINKING_TOKENS+P05_JUDGE_TOKENS_PER_CANDIDATE});
      let verdict;try{verdict=parseP05JudgeAnswer({text:String(response?.text||""),items})[0];}catch{verdict=null;}
      if(verdict?.status==="VALUE")row={key,grade:verdict.grade,requestId:response.requestId||null,outcome:null,model:P05_JUDGE_MODEL};
    }catch(error){if(error?.code==="route-config-invalid")throw error;lastError=error;}
    if(!row){
      try{
        const luna=buildP05LunaJudgeRequest({items:[{candidateId:candidate.candidateId,candidateHash:sha(candidate),providerId:candidate.providerId,sheet,requirement}]});
        const catalogue=request.userText.slice(request.userText.lastIndexOf("Catalogue record"));
        const response=await lunaSetup.transport({systemText:P05_TIEBREAK_SYSTEM,userText:luna.userText+String.fromCharCode(10)+catalogue,imageAttachments:luna.imageAttachments,schema:P05_LUNA_ANSWER_SCHEMA,episode:context.episode,task:"p05-luna-tiebreak"});
        let verdict;try{verdict=parseP05JudgeAnswer({text:bindP05GeminiAnswer({text:response.text,items}),items})[0];}catch{verdict=null;}
        if(verdict?.status==="VALUE")row={key,grade:verdict.grade,requestId:response.sessionId||null,outcome:null,model:P05_LUNA_JUDGE_MODEL};else outcome="tiebreak-unparsed";
      }catch(error){if(error?.code==="route-config-invalid")throw error;lastError=error;}
    }
  }
  for(let attempt=0;attempt<2&&!row;attempt++){
    let response,retryError=null;
    try{response=await send({episode:context.episode,systemText:request.systemText,userText:request.userText,media:request.media,jsonMode:true,responseJsonSchema:P05_GEMINI_ANSWER_SCHEMA,transmissionPurpose:"candidate-review",disableCache:true});}
    catch(error){if(error?.code==="route-config-invalid"||error?.errorClass==="route-config-invalid")throw error;retryError=error;lastError=error;outcome="tiebreak-unavailable";}
    if(!retryError&&(response?.ok===false||typeof response?.text!=="string"||!response.text)){retryError=response;outcome="tiebreak-unavailable";}
    if(retryError){if(attempt===0&&p05Retryable(retryError))await (context.services?.p05Sleep||p05Sleep)(p05RetryDelayMs(retryError));continue;}
    requestId=response.routeProvenance?.requestId||response.authoredBy?.requestId||null;
    let verdict;try{verdict=parseP05JudgeAnswer({text:bindP05GeminiAnswer({text:response.text,items}),items})[0];}catch{verdict=null;}
    if(verdict?.status==="VALUE")row={key,grade:verdict.grade,requestId,outcome:null,model:P05_TIEBREAK_MODEL};else outcome="tiebreak-unparsed";
  }
  // W724 (user rule 2026-10-18, P12 W648: "If 3.8 isn't available haiku can be used in place so as to not stop production"): Haiku 5.5,
  // another model family than the Flash-Lite judge, runs the same strict second check on the same sheet when 3.8 Flash gives no
  // verdict. EP001 2026-10-23/24: 3.8 Flash answered 503 (overloaded) on 70 of 89 escalations and each became a permanent REJECT.
  if(!row&&!haikuTried){
    try{
      const send=haikuTransport||context.services?.p05TiebreakHaikuTransport||(await import("./claude_local_client.mjs")).callClaudeLocal;
      const base=buildP05JudgeRequest({items:[{candidateId:candidate.candidateId,candidateHash:sha(candidate),providerId:candidate.providerId,sheet,requirement}]});
      const response=await send({root:context.root,context,model:P05_JUDGE_MODEL,effort:P05_JUDGE_EFFORT,systemText:P05_TIEBREAK_SYSTEM,userText:request.userText,jsonMode:true,imageAttachments:base.imageAttachments,maxOutputTokens:P05_JUDGE_THINKING_TOKENS+P05_JUDGE_TOKENS_PER_CANDIDATE});
      let verdict;try{verdict=parseP05JudgeAnswer({text:String(response?.text||""),items})[0];}catch{verdict=null;}
      if(verdict?.status==="VALUE")row={key,grade:verdict.grade,requestId:response.requestId||null,outcome:null,model:P05_JUDGE_MODEL};
    }catch(error){if(error?.code==="route-config-invalid")throw error;lastError??=error;}
  }
  // Neither model gave a verdict: the pair is deferred (retried later), never accepted and never turned into a permanent reject,
  // and the attempt does not spend the episode's tie-break cap.
  if(!row){
    if(counter)counter.used=Math.max(0,counter.used-1);
    const retryAfterMs=lastError?.retryAfterMs??lastError?.cause?.retryAfterMs,nextEligibleAt=lastError?.nextEligibleAt??lastError?.cause?.nextEligibleAt;
    throw fail("TRANSPORT_FAILURE",`P05 tie-break unavailable (${outcome}); pair deferred`,{tiebreakOutcome:outcome,...(Number.isFinite(retryAfterMs)?{retryAfterMs}:{}),...(nextEligibleAt?{nextEligibleAt}:{})});
  }
  const temp=file+"."+process.pid+"."+crypto.randomUUID()+".tmp";fs.writeFileSync(temp,JSON.stringify({...row,decidedAt:new Date().toISOString()})+String.fromCharCode(10),{flag:"wx"});fs.renameSync(temp,file);
  return decide(row);
}
export const P05_GRADE_RANK=Object.freeze({IDEAL:3,SUBSTITUTE:2,GENERIC:1,REJECT:0});

/** Cached, de-duplicated judgement store (checks_cache/judgements); an identical in-flight judgement is awaited, not re-asked. */
export function createP05JudgementCache({root,episode}){
  const dir=path.join(root,"build","runtime","pipeline",episode,"checks_cache","judgements"),inflight=new Map();
  const file=key=>path.join(dir,`${key}.json`);
  return {
    read(key){try{const row=JSON.parse(fs.readFileSync(file(key),"utf8"));return row?.judgementKey===key&&row.verdict?.status==="VALUE"?row:null;}catch{return null;}},
    write(key,row){fs.mkdirSync(dir,{recursive:true});const target=file(key),temp=`${target}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify({...row,judgementKey:key})}\n`,{flag:"wx"});fs.renameSync(temp,target);},
    inflight,
  };
}

/** Haiku cheap band: refuse a request whose estimated input exceeds the ceiling (callers split the batch). */
export function assertP05CheapBand({request,estimate,ceiling}){
  const tokens=estimate({systemText:request.systemText,userText:request.userText,imageAttachments:request.imageAttachments});
  if(!Number.isFinite(tokens)||!Number.isFinite(ceiling)||tokens>ceiling)throw fail("output-budget-rejected",`P05 judge request estimate ${tokens} exceeds the Haiku cheap band ${ceiling}`,{estimatedInputTokens:tokens});
  return tokens;
}
function judgeCeiling(root){const routing=JSON.parse(fs.readFileSync(path.join(root,"build/config/llm_routing.json"),"utf8"));const value=routing.claudeDesktop?.maxInputTokensPerRequest;
  if(!Number.isSafeInteger(value)||value<1||value>=100000)throw fail("SCHEMA_MISMATCH","llm_routing.json claudeDesktop.maxInputTokensPerRequest must be a positive integer below the 100k Haiku cheap band");return value;}

/**
 * Batch judge for one requirement's rows ({candidate,requirement,sheet,judgementKey}), called through the W564 coordinator.
 * Splits a batch that would leave the cheap band, caches every VALUE verdict by judgement key, returns assessments in order.
 */
export function createP05ClaudeBatchJudge({context,cache,transport=null,estimate=null,geminiTransport,lunaTransport,haikuConcurrency=Infinity}={}){
  // W718: Gemini judging is paced by shared admission (route p05-gemini-judge); Haiku fallback keeps its own cap (p05-claude-judge,
  // at most 12) so a Gemini outage never sends the whole judge concurrency to the Claude account at once.
  let haikuActive=0;const haikuWaiting=[];
  const withHaikuSlot=async fn=>{if(haikuActive>=haikuConcurrency)await new Promise(resolve=>haikuWaiting.push(resolve));haikuActive++;
    try{return await fn();}finally{haikuActive--;haikuWaiting.shift()?.();}};
  // W602: Gemini Flash-Lite judges first (Google request format, per-project key pacing in llm_client); Haiku confirms only
  // Gemini's accepts and its unparsed answers, and Haiku's grade wins. A test that injects only a Claude transport runs Haiku alone.
  const gemini=geminiTransport!==undefined?geminiTransport:context.services?.p05GeminiTransport!==undefined?context.services.p05GeminiTransport
    :(transport||context.services?.p05ClaudeTransport)?null:async input=>(await import("./llm_client.mjs")).runLlmTask(context.root,P05_GEMINI_JUDGE_TASK,input);
  // W748: an injected Luna transport needs the lunaJudge config; a test that injects only Claude/Gemini transports runs without Luna.
  const injectedLuna=lunaTransport!==undefined?lunaTransport:context.services?.p05LunaTransport;
  const injectedConfig=()=>{const config=p05LunaJudgeConfig(demandConfig(context.root));if(!config)throw fail("SCHEMA_MISMATCH","an injected Luna judge needs p05_demand.json lunaJudge");return config;};
  const lunaSetup=injectedLuna!==undefined?(injectedLuna?{config:injectedConfig(),transport:injectedLuna}:null)
    :(transport||context.services?.p05ClaudeTransport||geminiTransport!==undefined||context.services?.p05GeminiTransport!==undefined)?null:defaultLunaJudge(context.root);
  return async function judgeBatch(rows){
    const send=transport||context.services?.p05ClaudeTransport||(await import("./claude_local_client.mjs")).callClaudeLocal;
    const count=estimate||context.services?.estimateClaudeInputTokens||(await import("./claude_session_bridge.mjs")).estimateClaudeInputTokens;
    const ceiling=judgeCeiling(context.root);
    const haiku=async part=>{
      const items=part.map(row=>({candidateId:row.candidate.candidateId,candidateHash:sha(row.candidate),providerId:row.candidate.providerId,sheet:row.sheet,requirement:row.requirement}));
      const request=buildP05JudgeRequest({items});
      let estimatedInputTokens;try{estimatedInputTokens=assertP05CheapBand({request,estimate:count,ceiling});}
      catch(error){if(error.code!=="output-budget-rejected"||part.length<2)throw error;const half=Math.ceil(part.length/2);return [...await haiku(part.slice(0,half)),...await haiku(part.slice(half))];}
      // W600: effort low (measured 2026-10-15, 6 sheets: default effort thought 3940 tokens, overran the cap and returned a
      // fragment; low = 1375 thinking + ~90/candidate answer, 10.5 s API). The cap covers that thinking plus the answer.
      let response;
      try{response=await withHaikuSlot(()=>send({root:context.root,context,model:P05_JUDGE_MODEL,effort:P05_JUDGE_EFFORT,systemText:request.systemText,userText:request.userText,jsonMode:true,imageAttachments:request.imageAttachments,maxOutputTokens:P05_JUDGE_THINKING_TOKENS+P05_JUDGE_TOKENS_PER_CANDIDATE*part.length}));}
      catch(error){
        // A truncated or non-JSON answer splits the batch; a single candidate whose answer is still not JSON is judged UNKNOWN
        // (that pair is rejudged later) - one malformed answer never blocks the stage (EP001 P05 BLOCKED 2026-10-16).
        const malformed=error?.code==="claude-malformed-json";
        if(error?.code!=="claude-output-truncated"&&!malformed)throw error;
        if(part.length>=2){const half=Math.ceil(part.length/2);return [...await haiku(part.slice(0,half)),...await haiku(part.slice(half))];}
        if(!malformed)throw error;
        response={text:"",requestId:null,transport:"bridge",malformed:true};
      }
      if(typeof response?.text!=="string")throw fail("PROVIDER_SHAPE_ERROR","P05 judge transport returned no text");
      const requestId=response.requestId||response.rawEnvelope?.session_id||null;
      const verdicts=parseP05JudgeAnswer({text:response.text,items});
      return part.map((row,index)=>({verdict:verdicts[index],model:P05_JUDGE_MODEL,requestId,receipt:{provider:"claude-desktop",transport:response.transport||"bridge",fallbackReason:response.fallbackReason||null,accountEmail:response.accountEmail||null,usage:response.usage||{available:false},selectedModel:P05_JUDGE_MODEL,requestId,responseHash:sha(response.text),estimatedInputTokens,judgedAt:new Date().toISOString()}}));
    };
    const geminiJudge=async part=>{
      const items=part.map(row=>({candidateId:row.candidate.candidateId,candidateHash:sha(row.candidate),providerId:row.candidate.providerId,sheet:row.sheet,requirement:row.requirement}));
      const request=buildP05GeminiJudgeRequest({items});
      const response=await gemini({episode:context.episode,systemText:request.systemText,userText:request.userText,media:request.media,jsonMode:true,responseJsonSchema:P05_GEMINI_ANSWER_SCHEMA,transmissionPurpose:"candidate-review",disableCache:true});
      if(typeof response?.text!=="string")throw fail(response?.errorClass||"PROVIDER_SHAPE_ERROR","P05 Gemini judge returned no text",{geminiUnavailable:true,retryAfterMs:response?.retryAfterMs,nextEligibleAt:response?.nextEligibleAt,retryable:response?.retryable,cause:response});
      const requestId=response.routeProvenance?.requestId||response.authoredBy?.requestId||null,verdicts=parseP05JudgeAnswer({text:bindP05GeminiAnswer({text:response.text,items}),items});
      // EP001 P05 2026-10-23: 253 of 265 bridge requests in three hours were Gemini answers that did not parse as JSON, while a
      // live replay of the same pairs parsed. A whole unparseable answer is re-asked (Gemini is free; the bridge is not).
      if(verdicts.every(row=>row.status==="UNKNOWN"&&row.reason===P05_NOT_JSON))throw fail(P05_GEMINI_MALFORMED,"P05 Gemini judge answer is not JSON",{retryable:true,malformed:true,detail:`finish=${response.finishReason||"none"} chars=${response.text.length}`});
      return part.map((row,index)=>({verdict:verdicts[index],model:P05_GEMINI_JUDGE_MODEL,requestId,receipt:{provider:"gemini",selectedModel:P05_GEMINI_JUDGE_MODEL,requestId,usage:response.usage||{available:false},responseHash:sha(response.text),judgedAt:new Date().toISOString()}}));
    };
    const lunaJudge=async part=>{
      const items=part.map(row=>({candidateId:row.candidate.candidateId,candidateHash:sha(row.candidate),providerId:row.candidate.providerId,sheet:row.sheet,requirement:row.requirement}));
      const request=buildP05LunaJudgeRequest({items});
      const response=await lunaSetup.transport({systemText:request.systemText,userText:request.userText,imageAttachments:request.imageAttachments,schema:P05_LUNA_ANSWER_SCHEMA,episode:context.episode,task:"p05-luna-judge"});
      const requestId=response.sessionId||null,verdicts=parseP05JudgeAnswer({text:bindP05GeminiAnswer({text:response.text,items}),items});
      return part.map((row,index)=>({verdict:verdicts[index],model:P05_LUNA_JUDGE_MODEL,requestId,receipt:{provider:"codex-subscription",transport:"codex-exec",selectedModel:P05_LUNA_JUDGE_MODEL,reasoningEffort:lunaSetup.config.reasoningEffort,accountId:response.accountId||null,requestId,responseHash:response.responseHash||sha(response.text),durationMs:response.durationMs??null,judgedAt:new Date().toISOString()}}));
    };
    const finalize=(row,judged,confirmation)=>{
      const receipt={...judged.receipt,confirmation};
      if(judged.verdict.status==="VALUE")cache.write(row.judgementKey,{verdict:judged.verdict,sheet:row.sheet,receipt});
      return p05VisualAssessmentFromVerdict({verdict:judged.verdict,sheet:row.sheet,requestId:judged.requestId,judgementKey:row.judgementKey,model:judged.model});
    };
    // W748: Luna first. Haiku decides a near miss (Luna REJECT inside lunaJudge.secondOpinion's score band without a hard flag) and a row
    // Luna could not parse; with no Haiku answer Luna's verdict stands (a reject only means more searching). No Codex account -> Gemini.
    let lunaFallback=null;
    if(lunaSetup){
      let lunaFirst=null;
      try{lunaFirst=await lunaJudge(rows);}catch(error){if(error?.code==="route-config-invalid"||error?.code==="SCHEMA_MISMATCH")throw error;lunaFallback=String(error?.code||error?.errorClass||"LUNA_ERROR");}
      if(lunaFirst&&lunaFirst.every(judged=>judged.verdict.status!=="VALUE")){lunaFallback="LUNA_UNPARSED";lunaFirst=null;}
      if(lunaFirst){
        const band=lunaSetup.config.secondOpinion;
        const nearMiss=index=>{const v=lunaFirst[index].verdict;return v.status==="VALUE"&&v.grade==="REJECT"&&v.score>=band.minScore&&v.score<=band.maxScore&&!v.flags.some(flag=>band.hardFlags.includes(flag));};
        const decide=rows.map((_,index)=>lunaFirst[index].verdict.status!=="VALUE"||nearMiss(index)?index:-1).filter(index=>index>=0);
        const decided=new Map();let deciderUnavailable=null;
        if(decide.length){try{(await haiku(decide.map(index=>rows[index]))).forEach((judged,k)=>decided.set(decide[k],judged));}
          catch(error){if(!P05_CLAUDE_UNAVAILABLE.has(error?.code)&&!P05_CLAUDE_UNAVAILABLE.has(error?.errorClass))throw error;deciderUnavailable=String(error.code||error.errorClass);}}
        return rows.map((row,index)=>{
          const l=lunaFirst[index],h=decided.get(index),firstPass={model:l.model,grade:l.verdict.grade??null,score:l.verdict.score??null,requestId:l.requestId,...(l.verdict.status!=="VALUE"?{reason:String(l.verdict.reason||"no verdict").slice(0,240)}:{})};
          if(h&&h.verdict.status==="VALUE")return finalize(row,{...h,receipt:{...h.receipt,firstPass}},l.verdict.status!=="VALUE"?"haiku-after-luna-unknown":h.verdict.grade===l.verdict.grade?"haiku-agreed":"haiku-decided");
          if(l.verdict.status==="VALUE")return finalize(row,{...l,receipt:{...l.receipt,...(decide.includes(index)?{decider:deciderUnavailable?"unavailable":"no-verdict",...(deciderUnavailable?{deciderUnavailable}:{})}:{})}},"luna-decided");
          return finalize(row,h||l,"unknown");
        });
      }
    }
    let first=null,geminiFallback=null,geminiFallbackDetail=null;
    // Google's free tier throttles bursts with quota-less 429s and 503s while every key is far inside its own limits (EP001 P05
    // 2026-10-23: keys at 2-33 of 490 requests/day, 102 such 429s + 67 503s, 410 batches handed to Haiku after one retry).
    // Back off with jitter and retry Gemini within a bounded wait; Haiku stays the confirmer, not the capacity fallback.
    if(gemini){const sleep=context.services?.p05Sleep||p05Sleep;let waited=0,malformed=0;
      for(let attempt=0;;attempt++){
        try{first=await geminiJudge(rows);break;}
        catch(error){if(error?.code==="route-config-invalid"||error?.errorClass==="route-config-invalid")throw error;
          const delay=error?.malformed?P05_GEMINI_MALFORMED_DELAY_MS:Math.min(P05_GEMINI_RETRY_MAX_DELAY_MS,p05RetryDelayMs(error)*2**attempt);
          if(error?.malformed)malformed++;
          if(!p05Retryable(error)||attempt+1>=P05_GEMINI_ATTEMPTS||malformed>P05_GEMINI_MALFORMED_RETRIES||waited+delay>P05_GEMINI_RETRY_BUDGET_MS){geminiFallback=String(error?.errorClass||error?.code||"GEMINI_ERROR");geminiFallbackDetail=error?.detail||null;break;}
          await sleep(delay);waited+=delay;}}}
    if(!first)return (await haiku(rows)).map((judged,index)=>finalize(rows[index],{...judged,receipt:{...judged.receipt,geminiFallback,...(geminiFallbackDetail?{geminiFallbackDetail}:{}),...(lunaFallback?{lunaFallback}:{})}},gemini?"haiku-after-gemini-failure":"haiku-only"));
    const confirm=first.map((judged,index)=>judged.verdict.status!=="VALUE"||P05_CONFIRM_GRADES.has(judged.verdict.grade)?index:-1).filter(index=>index>=0);
    const second=new Map();let claudeUnavailable=null;
    if(confirm.length){try{(await haiku(confirm.map(index=>rows[index]))).forEach((judged,k)=>second.set(confirm[k],judged));}
      catch(error){if(!P05_CLAUDE_UNAVAILABLE.has(error?.code)&&!P05_CLAUDE_UNAVAILABLE.has(error?.errorClass))throw error;claudeUnavailable=String(error.code||error.errorClass);}}
    return rows.map((row,index)=>{
      const g=first[index],h=second.get(index),firstPass={model:g.model,grade:g.verdict.grade??null,requestId:g.requestId,...(g.verdict.status!=="VALUE"?{reason:String(g.verdict.reason||"no verdict").slice(0,240)}:{})};
      if(h&&h.verdict.status==="VALUE")return finalize(row,{...h,receipt:{...h.receipt,firstPass}},g.verdict.status!=="VALUE"?"haiku-after-gemini-unknown":h.verdict.grade===g.verdict.grade?"confirmed":"overridden");
      if(g.verdict.status==="VALUE")return finalize(row,{...g,receipt:{...g.receipt,claudeUnavailable,...(lunaFallback?{lunaFallback}:{})}},confirm.includes(index)?"unconfirmed":"gemini-decided");
      return finalize(row,h||g,"unknown");
    });
  };
}

/**
 * The P05 visual judge for one pair: builds the evidence sheet (scene grid for long videos), answers from the judgement cache,
 * otherwise sends the pair through `dispatch` (the requirement coordinator) to the batch judge. Long videos record moments
 * from Haiku's best scenes into `state.result` (same shape the W510 moment index wrote).
 */
export function createP05ClaudeVisualJudge({context,state,cache,dispatch,previewDispatch=dispatch,release,policy,indexScenes,selectMoments}={}){
  return async function p05ClaudeVisualJudge({candidate,requirement,file,mediaKind,previewFiles=null,remoteIndex=null}={}){
    // W730: a remote scene index (lib/remote_media.mjs) judges a film that is not downloaded; its scenes are film time, so the
    // caller turns bestScenes into the clip window and the pair's moments are never written here from film time.
    const durationMs=remoteIndex?Math.round(Number(remoteIndex.durationMs)):Math.round(Number(candidate?.technical?.durationMs));
    let index=remoteIndex?{scenes:remoteIndex.scenes,dir:remoteIndex.dir}:null,sourceHash=null;
    if(remoteIndex){file=path.join(remoteIndex.dir,"index.json");mediaKind="video";}
    else if(mediaKind==="video"&&Number.isSafeInteger(durationMs)&&durationMs>policy.minimumDurationMs){
      try{sourceHash=await hashFileCached(file);index=await indexScenes({root:context.root,episode:context.episode,file,sourceHash,durationMs,policy});}
      catch(error){state.result={moments:[],momentIndex:{status:"UNAVAILABLE",sourceSha256:null,durationMs,sceneCount:0,reason:String(error?.code||"ERROR")}};index=null;}
    }
    const sheet=await buildP05JudgeSheet({root:context.root,episode:context.episode,file,mediaKind,durationMs,scenes:index?.scenes||null,sceneDir:index?.dir||null,previewFiles});
    const judgementKey=p05JudgementKey({sheet,requirement});
    let assessment;
    // W748: Gemini Flash-Lite accepts were where its errors were (director check 2026-10-25: accepts describing things not in the
    // frame); with Luna on, a cached Gemini accept is judged again. Cached rejects stay (Luna agreed on 95 of 96).
    const lunaOn=context.services?.p05LunaTransport!==undefined?Boolean(context.services.p05LunaTransport):Boolean(defaultLunaJudge(context.root));
    const stored=cache.read(judgementKey),cached=stored&&lunaOn&&stored.receipt?.provider==="gemini"&&ACCEPT_GRADES.has(stored.verdict?.grade)?null:stored;
    // A pair answered from the cache or by an identical in-flight judgement never arrives at its coordinator: release it first so
    // the rest of its requirement's batch is not held waiting for it.
    if(cached||cache.inflight.has(judgementKey))release({candidate,requirement});
    if(cached)assessment=p05VisualAssessmentFromVerdict({verdict:cached.verdict,sheet,requestId:cached.receipt?.requestId,judgementKey});
    else if(cache.inflight.has(judgementKey))assessment=await cache.inflight.get(judgementKey);
    else{const send=remoteIndex||Array.isArray(previewFiles)&&previewFiles.length?previewDispatch:dispatch;/* W730: a remote scan is a pre-transfer judgement like a preview: never through the requirement coordinator the pair joins later */const pending=send({candidate,requirement,sheet,judgementKey});cache.inflight.set(judgementKey,pending);try{assessment=await pending;}finally{cache.inflight.delete(judgementKey);}}
    // W609: the corroboration rules run on cached and fresh verdicts alike (the cache keeps the raw vision verdict).
    assessment=await corroborateP05Assessment({assessment,candidate,requirement,sheet,context});
    // W707: era terms and the beat era are checked against the catalogue date (P04 record evidence), never against pixels alone.
    assessment=applyRecordEraGate({assessment,candidate,requirement,evidence:context.services?.p05RecordEvidence?.get(candidate?.candidateId)||null,semantics:loadRecordDateSemantics()});
    if(index&&assessment.grade&&!remoteIndex){
      const scores=index.scenes.map(()=>({score:0,caption:""}));for(const row of assessment.bestScenes||[])scores[row.sceneIndex]={score:row.score,caption:assessment.caption};
      const moments=assessment.grade==="REJECT"?[]:selectMoments({scenes:index.scenes,scores,policy,durationMs}).filter(row=>row.score>0);
      state.result={moments,momentIndex:{status:"INDEXED",sourceSha256:sourceHash,durationMs,sceneCount:index.scenes.length,reason:null}};
    }
    return assessment;
  };
}
export {HASH as P05_HASH};
