import crypto from "node:crypto";
import {computeRegistryHash} from "./capability_registry.mjs";
import {adaptiveValue} from "./adaptive_contract.mjs";
import {SHOT_SECTIONS} from "./shot_measure.mjs";
import {buildEditorialShots,heldUnits} from "./editorial_shots.mjs";

export const VARIETY_LIMITS=Object.freeze({minDistinctCameraMovesPerChapter:3,minRationaleChars:12,minCreditHoldMs:2500});
export const VARIETY_CODES=Object.freeze(["VARIETY_ADJACENT_REPEAT","VARIETY_MAX_CONSECUTIVE","VARIETY_MAX_PER_CHAPTER","VARIETY_MAX_PER_EPISODE","VARIETY_MIN_SPACING","VARIETY_CAMERA_MOVES","VARIETY_SIGNATURE_REPEAT","VARIETY_CREDIT_HOLD","VARIETY_RATIONALE","VARIETY_ASSET_OVERUSE"]);
export const SHOT_PACING_DEFAULTS=Object.freeze({
  hook_0_30s:Object.freeze({targetShotMs:3000,maxShotMs:5000}),
  build_30_120s:Object.freeze({targetShotMs:4000,maxShotMs:7000}),
  body:Object.freeze({targetShotMs:5000,maxShotMs:9000}),
  final_60s:Object.freeze({targetShotMs:4500,maxShotMs:8000}),
});
const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
function shotSectionBounds(episodeDurationMs){
  if(!Number.isFinite(episodeDurationMs)||episodeDurationMs<=0)throw new TypeError("episodeDurationMs must be positive and finite");
  const duration=episodeDurationMs,finalStart=Math.max(120_000,duration-60_000);
  return {
    hook_0_30s:[0,Math.min(30_000,duration)],
    build_30_120s:[Math.min(30_000,duration),Math.min(120_000,duration)],
    body:[Math.min(120_000,duration),Math.min(finalStart,duration)],
    final_60s:[Math.min(finalStart,duration),duration],
  };
}
export function sectionOf(timeMs,episodeDurationMs){
  if(!Number.isFinite(timeMs)||timeMs<0)throw new TypeError("timeMs must be non-negative and finite");
  const bounds=shotSectionBounds(episodeDurationMs);
  return SHOT_SECTIONS.find(section=>timeMs>=bounds[section][0]&&timeMs<bounds[section][1])||null;
}
export function pacingBands({benchmark,episodeDurationMs}={}){
  shotSectionBounds(episodeDurationMs);
  return Object.fromEntries(SHOT_SECTIONS.map(section=>{
    const measured=benchmark?.shotLenMs?.[section];
    // competitor_benchmark.mjs quantileBands writes {n,p25,p50,p75}; median is accepted for older fixtures.
    const mid=Number.isFinite(measured?.p50)?measured.p50:measured?.median;
    if(Number.isFinite(mid)&&Number.isFinite(measured?.p75)){
      const targetShotMs=clamp(mid,2000,8000);
      return [section,{targetShotMs,maxShotMs:clamp(measured.p75*1.5,targetShotMs+1000,12000)}];
    }
    return [section,{...SHOT_PACING_DEFAULTS[section]}];
  }));
}
const STILL_MOTION_VARIANTS=Object.freeze(["push-in","pull-out","pan","parallax"]);
export const VARIETY_PROMPT_TEXT="Storyboard variety rules (the engine checks them and rejects violations): (1) never give two consecutive units the same candidateId with the same treatmentId and the same camera move; (2) obey each treatment's variationCaps in variety.caps: at most maxConsecutive units in a row, at most maxPerSection uses per chapter, at most maxPerEpisode uses (variety.episodeUses counts earlier uses), and at least minSpacingSec seconds between non-consecutive uses; (3) a treatment may serve a signature opportunity at most once per chapter; (4) when a chapter has three or more camera-move units (still-motion or a still-camera treatment), use at least three distinct camera moves there, setting still-motion's move with parameterOptions {\"name\":\"variant\",\"value\":\"push-in|pull-out|pan|parallax\"}; (5) a candidate listed in variety.fairUseCandidateIds needs a unit of at least 2500 ms so its credit stays readable; (6) every rationale says in at least twelve characters why the option fits the narration. variety.priorUnits are already allocated and count toward these rules. (7) one still or one video moment appears at most 2 times in the episode, and a repeat (callback) is at least 60 seconds after its previous use; a long video may serve several beats only through different moments.";

export function buildAssetUse({inventory,checks,contract}={}){
  if(!Array.isArray(inventory?.usable)||!Array.isArray(checks))throw new TypeError("buildAssetUse requires P06 inventory usable rows and P05 checks");
  const assetUse=new Map(),eligible=new Map();
  for(const row of inventory.usable){
    if(typeof row?.candidateId!=="string"||!row.candidateId)continue;
    const prior=assetUse.get(row.candidateId);
    assetUse.set(row.candidateId,{kind:prior?.kind||row.kind||null,distinctMoments:1});
  }
  for(const check of checks){
    if(check?.decision!=="ELIGIBLE_FOR_EDITORIAL_REVIEW"||!assetUse.has(check.candidateId)||!Array.isArray(check.moments))continue;
    if(!eligible.has(check.candidateId))eligible.set(check.candidateId,[]);
    for(const moment of check.moments)if(Number.isSafeInteger(moment?.startMs)&&Number.isSafeInteger(moment?.endMs)&&moment.endMs>moment.startMs)eligible.get(check.candidateId).push({startMs:moment.startMs,endMs:moment.endMs});
  }
  for(const [candidateId,moments] of eligible){
    const selected=[];
    for(const moment of moments.sort((a,b)=>a.startMs-b.startMs||a.endMs-b.endMs))if(selected.every(prior=>moment.startMs>=prior.endMs||moment.endMs<=prior.startMs))selected.push(moment);
    const asset=assetUse.get(candidateId);
    if(["video","open-video"].includes(asset.kind))asset.distinctMoments=Math.max(1,selected.length);
  }
  assetUse.retention={exactAssetReuseMax:adaptiveValue(contract,"retention.exactAssetReuseMax",2),callbackMinSpacingSec:adaptiveValue(contract,"retention.callbackMinSpacingSec",60)};
  Object.defineProperty(assetUse,"toJSON",{value(){return {candidates:Object.fromEntries([...this.entries()].sort(([a],[b])=>a.localeCompare(b))),retention:this.retention};}});
  return assetUse;
}

export function unitKeyOf(row){return `${row.beatId}@${row.wordStartMs}`;}
export function chapterIdFor(ms,chapters=[]){if(!Array.isArray(chapters)||!chapters.length)return "all";const sorted=[...chapters].sort((a,b)=>a.startMs-b.startMs);let id=sorted[0].chapterId;for(const chapter of sorted)if(chapter.startMs<=ms)id=chapter.chapterId;return id;}
export function paramsOf(row){return Object.fromEntries((Array.isArray(row?.parameterOptions)?row.parameterOptions:[]).filter(item=>item&&typeof item.name==="string").map(item=>[item.name,item.value]));}
export function cameraMoveOf(row,profile){
  if(row?.treatmentId==="still-motion"){const p=paramsOf(row),raw=String(p.variant||p.motionTreatment||"").trim().toLowerCase();if(["slow-push","detail-push"].includes(raw))return "push-in";if(raw==="lateral-drift")return "pan";if(raw==="parallax-2.5d")return "parallax";return STILL_MOTION_VARIANTS.includes(raw)?raw:"push-in";}
  if(row?.treatmentId==="push-in")return "push-in";if(row?.treatmentId==="pull-back-reveal")return "pull-out";if(profile?.treatments?.[row?.treatmentId]?.family==="still-camera")return row.treatmentId;return null;
}
export function buildVarietyProfile({registry,fitPolicy,capabilitySnapshot}={}){
  if(!registry||!Array.isArray(registry.treatments))throw new TypeError("variety profile requires the treatment registry");
  if(computeRegistryHash(registry)!==capabilitySnapshot?.registryHash)throw Object.assign(new Error("treatment registry does not match the capability snapshot"),{code:"STALE_CHECKPOINT"});
  const treatments={};for(const t of [...registry.treatments].sort((a,b)=>a.id.localeCompare(b.id)))treatments[t.id]={family:t.family||fitPolicy?.legacyFamilies?.[t.id]||null,variationCaps:t.variationCaps?{...t.variationCaps}:null};
  const limits={...VARIETY_LIMITS};return Object.freeze({schemaVersion:"StoryboardVarietyProfileV1",treatments,limits,profileHash:crypto.createHash("sha256").update(JSON.stringify({treatments,limits})).digest("hex")});
}
export function varietyPromptContext({profile,priorRows=[],chapters=[],options=[],fairUseCandidateIds=[]}={}){
  const optionTreatments=new Set(options.flatMap(group=>(group.options||[]).map(option=>option.treatmentId))),optionCandidates=new Set(options.flatMap(group=>(group.options||[]).map(option=>option.candidateId)));
  const caps=Object.fromEntries([...optionTreatments].sort().filter(id=>profile.treatments?.[id]?.variationCaps).map(id=>[id,profile.treatments[id].variationCaps]));
  const firstStart=Math.min(...options.map(group=>group.wordStartMs)),currentChapters=new Set(options.map(group=>chapterIdFor(group.wordStartMs,chapters)));
  const priorUnits=priorRows.filter(row=>currentChapters.has(chapterIdFor(row.wordStartMs,chapters))||row.wordEndMs>=firstStart-60000).map(row=>({unitKey:unitKeyOf(row),chapterId:chapterIdFor(row.wordStartMs,chapters),wordStartMs:row.wordStartMs,wordEndMs:row.wordEndMs,candidateId:row.candidateId,treatmentId:row.treatmentId,cameraMove:cameraMoveOf(row,profile)}));
  const episodeUses=Object.fromEntries(Object.keys(caps).map(id=>[id,priorRows.filter(row=>row.treatmentId===id).length]));
  return {caps,fairUseCandidateIds:fairUseCandidateIds.filter(id=>optionCandidates.has(id)).sort(),priorUnits,episodeUses};
}
export function evaluateStoryboardVariety({rows=[],priorRows=[],chapters=[],profile,signatureOpportunityIds=[],fairUseCandidateIds=[],alternatives=null,assetUse=null,bands=null,episodeDurationMs=null,holds=null}={}){
  if(!profile||profile.schemaVersion!=="StoryboardVarietyProfileV1")throw new TypeError("evaluateStoryboardVariety requires a StoryboardVarietyProfileV1");
  const current=new Set(rows.map(unitKeyOf)),all=[...priorRows,...rows].sort((a,b)=>a.wordStartMs-b.wordStartMs||a.beatId.localeCompare(b.beatId)),signature=new Set(signatureOpportunityIds),fairUse=new Set(fairUseCandidateIds),capsOf=id=>profile.treatments?.[id]?.variationCaps||null,moveOf=row=>cameraMoveOf(row,profile),chapterOf=row=>chapterIdFor(row.wordStartMs,chapters),violations=[];
  // A violation is the editor's to fix only when some alternative treatment of the unit would itself satisfy the same cap; otherwise no
  // allocation of this unit can (2026-10-17 EP001 rehearsal: every alternative of b_318dc18ca406@29662 sat inside its own minSpacingSec).
  const others=row=>all.filter(other=>unitKeyOf(other)!==unitKeyOf(row));
  const alternativeFits=(code,row,t)=>{const caps=capsOf(t)||{},rest=others(row);
    if(code==="VARIETY_MIN_SPACING")return !Number.isFinite(caps.minSpacingSec)||rest.filter(other=>other.treatmentId===t).every(other=>Math.max(other.wordStartMs-row.wordEndMs,row.wordStartMs-other.wordEndMs)>=caps.minSpacingSec*1000);
    if(code==="VARIETY_MAX_PER_CHAPTER")return !Number.isInteger(caps.maxPerSection)||rest.filter(other=>other.treatmentId===t&&chapterOf(other)===chapterOf(row)).length<caps.maxPerSection;
    if(code==="VARIETY_MAX_PER_EPISODE")return !Number.isInteger(caps.maxPerEpisode)||rest.filter(other=>other.treatmentId===t).length<caps.maxPerEpisode;
    if(code==="VARIETY_SIGNATURE_REPEAT")return !rest.some(other=>other.treatmentId===t&&chapterOf(other)===chapterOf(row)&&(other.opportunityIds||[]).some(id=>signature.has(id)));
    if(code==="VARIETY_MAX_CONSECUTIVE"){const i=all.findIndex(other=>unitKeyOf(other)===unitKeyOf(row));return all[i-1]?.treatmentId!==t||all[i+1]?.treatmentId!==t;}
    return true;};
  const fixable=(code,row)=>{if(alternatives===null)return true;const alts=alternatives.get(unitKeyOf(row))||[];if(code==="VARIETY_ADJACENT_REPEAT")return row.treatmentId==="still-motion"||alts.some(o=>o.candidateId!==row.candidateId||o.treatmentId!==row.treatmentId);if(["VARIETY_MAX_CONSECUTIVE","VARIETY_MAX_PER_CHAPTER","VARIETY_MAX_PER_EPISODE","VARIETY_MIN_SPACING","VARIETY_SIGNATURE_REPEAT"].includes(code))return alts.some(o=>o.treatmentId!==row.treatmentId&&alternativeFits(code,row,o.treatmentId));if(code==="VARIETY_CREDIT_HOLD")return alts.some(o=>!fairUse.has(o.candidateId));if(code==="VARIETY_ASSET_OVERUSE")return alts.some(o=>o.candidateId!==row.candidateId);if(code==="VARIETY_CAMERA_MOVES")return row.treatmentId==="still-motion"||alts.some(o=>o.treatmentId!==row.treatmentId&&profile.treatments?.[o.treatmentId]?.family==="still-camera");return true;};
  const add=(ruleId,code,units,chapterId,treatmentId,message)=>{const keys=units.filter(row=>current.has(unitKeyOf(row))&&fixable(code,row)).map(unitKeyOf);if(keys.length)violations.push({ruleId,code,chapterId,treatmentId,unitKeys:keys,message});};
  // W710 D: a unit that continues the previous unit's footage inside its section is a hold (one continuing shot), not a repeat.
  const shots=buildEditorialShots(all,holds),held=heldUnits(shots);
  // Treatment caps, spacing and camera-move variety count a held shot once (its first unit).
  const counted=all.filter(row=>!held.has(unitKeyOf(row)));
  for(let i=1;i<all.length;i++){const a=all[i-1],b=all[i];if(a.candidateId===b.candidateId&&a.treatmentId===b.treatmentId&&moveOf(a)===moveOf(b)&&!held.has(unitKeyOf(b)))add("V1","VARIETY_ADJACENT_REPEAT",[b],chapterOf(b),b.treatmentId,`units ${unitKeyOf(a)} and ${unitKeyOf(b)} repeat candidate ${b.candidateId} with ${b.treatmentId} and the same camera move`);}
  for(let i=0;i<counted.length;){const t=counted[i].treatmentId,caps=capsOf(t),k=caps?.maxConsecutive;let j=i+1;while(j<counted.length&&counted[j].treatmentId===t)j++;if(Number.isInteger(k)&&j-i>k)add("V2","VARIETY_MAX_CONSECUTIVE",counted.slice(i+k,j),chapterOf(counted[i+k]),t,`${t} runs ${j-i} consecutive units; variationCaps.maxConsecutive is ${k}`);i=j;}
  const chapterIds=[...new Set(counted.map(chapterOf))];for(const chapterId of chapterIds){const ts=[...new Set(counted.filter(row=>chapterOf(row)===chapterId).map(row=>row.treatmentId))];for(const t of ts){const m=capsOf(t)?.maxPerSection,rowsOfT=counted.filter(row=>chapterOf(row)===chapterId&&row.treatmentId===t);if(Number.isInteger(m)&&rowsOfT.length>m)add("V3","VARIETY_MAX_PER_CHAPTER",rowsOfT.slice(m),chapterId,t,`${t} appears ${rowsOfT.length} times in chapter ${chapterId}; variationCaps.maxPerSection is ${m}`);}}
  for(const t of [...new Set(counted.map(row=>row.treatmentId))]){const e=capsOf(t)?.maxPerEpisode,rowsOfT=counted.filter(row=>row.treatmentId===t);if(Number.isInteger(e)&&rowsOfT.length>e)add("V4","VARIETY_MAX_PER_EPISODE",rowsOfT.slice(e),chapterOf(rowsOfT[e]),t,`${t} appears ${rowsOfT.length} times in the episode; variationCaps.maxPerEpisode is ${e}`);}
  for(const t of [...new Set(counted.map(row=>row.treatmentId))]){const s=capsOf(t)?.minSpacingSec;if(!Number.isFinite(s))continue;const indices=counted.map((row,index)=>row.treatmentId===t?index:-1).filter(index=>index>=0);for(let n=1;n<indices.length;n++){const p=indices[n-1],q=indices[n];if(q-p>1){const gap=counted[q].wordStartMs-counted[p].wordEndMs;if(gap<s*1000)add("V5","VARIETY_MIN_SPACING",[counted[q]],chapterOf(counted[q]),t,`${t} returns after ${gap} ms; variationCaps.minSpacingSec is ${s} s`);}}}
  for(const chapterId of chapterIds){const moveRows=counted.filter(row=>chapterOf(row)===chapterId&&moveOf(row)!==null),n=moveRows.length,required=Math.min(VARIETY_LIMITS.minDistinctCameraMovesPerChapter,n),distinct=new Set(moveRows.map(moveOf)).size;if(n&&distinct<required)add("V6","VARIETY_CAMERA_MOVES",moveRows,chapterId,null,`chapter ${chapterId} has ${distinct} distinct camera moves across ${n} camera-move units; at least ${required} are required`);}
  for(const chapterId of chapterIds)for(const t of [...new Set(counted.filter(row=>chapterOf(row)===chapterId).map(row=>row.treatmentId))]){const sigRows=counted.filter(row=>chapterOf(row)===chapterId&&row.treatmentId===t&&(row.opportunityIds||[]).some(id=>signature.has(id)));if(sigRows.length>1)add("V7","VARIETY_SIGNATURE_REPEAT",sigRows.slice(1),chapterId,t,`${t} serves ${sigRows.length} signature opportunities in chapter ${chapterId}; at most one is allowed`);}
  for(const row of all)if(fairUse.has(row.candidateId)){const ms=row.wordEndMs-row.wordStartMs;if(ms<VARIETY_LIMITS.minCreditHoldMs)add("V8","VARIETY_CREDIT_HOLD",[row],chapterOf(row),row.treatmentId,`fair-use excerpt ${row.candidateId} is on screen for ${ms} ms; its credit needs at least ${VARIETY_LIMITS.minCreditHoldMs} ms`);}
  for(const row of all)if(String(row.rationale??"").trim().length<VARIETY_LIMITS.minRationaleChars)add("V9","VARIETY_RATIONALE",[row],chapterOf(row),row.treatmentId,`unit ${unitKeyOf(row)} rationale is shorter than ${VARIETY_LIMITS.minRationaleChars} characters`);
  if(assetUse){
    const reuse=assetUse.retention||{},max=Number(reuse.exactAssetReuseMax??2),spacing=Number(reuse.callbackMinSpacingSec??60);
    for(const candidateId of new Set(all.map(row=>row.candidateId))){
      const uses=all.filter(row=>row.candidateId===candidateId&&!held.has(unitKeyOf(row))).sort((a,b)=>a.wordStartMs-b.wordStartMs||a.beatId.localeCompare(b.beatId)),distinct=Math.max(1,Number(assetUse.get(candidateId)?.distinctMoments)||1),allowed=distinct+(max-1),offenders=[];
      for(let index=0;index<uses.length;index++)if(index>=allowed||(index>=distinct&&uses[index].wordStartMs<(uses[index-1].wordEndMs+spacing*1000)))offenders.push(uses[index]);
      if(offenders.length)add("V10","VARIETY_ASSET_OVERUSE",offenders,chapterOf(offenders[0]),null,`candidate ${candidateId} exceeds its asset reuse limit of ${allowed} uses or the ${spacing} second callback spacing`);
    }
  }
  if(bands!==null){
    shotSectionBounds(episodeDurationMs);
    for(const section of SHOT_SECTIONS)if(!Number.isFinite(bands?.[section]?.maxShotMs)||bands[section].maxShotMs<=0)throw new TypeError(`pacing bands require a positive maxShotMs for ${section}`);
    for(const row of all){const section=sectionOf(row.wordStartMs,episodeDurationMs);if(!section)throw new TypeError(`pacing row ${unitKeyOf(row)} starts outside the episode sections`);const maxShotMs=bands[section].maxShotMs,ms=row.wordEndMs-row.wordStartMs;if(ms>maxShotMs)add("V11","VARIETY_SHOT_TOO_LONG",[row],chapterOf(row),row.treatmentId,`unit ${unitKeyOf(row)} lasts ${ms} ms in ${section}; maxShotMs is ${maxShotMs} ms`);}
  }
  return {ok:violations.length===0,violations};
}
export function varietyRepairText(violations){return "Your previous allocation broke these storyboard variety rules. Return the complete corrected allocation for the same options, fixing every listed violation and keeping every other rule:\n"+violations.map(v=>`- ${v.code} [${v.unitKeys.join(", ")}]: ${v.message}`).join("\n");}
