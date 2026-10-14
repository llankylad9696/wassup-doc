import fs from "node:fs";
import path from "node:path";
import {acceptRateForClass,canonicalAssetIdentity} from "./p04_demand.mjs";
import {readChannelMediaMemory} from "./channel_media_memory.mjs";
import {isFallbackRightsBasis} from "./rights_licenses.mjs";
import {p03PlannerFields} from "./p_provider_requests.mjs";
import {contentClassFor} from "./sourcing_query_planner.mjs";

const idOf=row=>row?.opportunityId||row?.requirementId||row?.id;
const slotsFor=row=>row.shotSlots??row.slotCount??row.shotCount??(Array.isArray(row.shots)?row.shots.length:1);
const footageRequired=row=>[row?.mediaType,row?.requestedMediaType,row?.inventoryQuery?.mediaKind,row?.context?.mediaType].some(value=>["video","open-video","footage"].includes(value));
const video=candidate=>["video","open-video"].includes(candidate?.mediaType);
const score=candidate=>Number.isFinite(candidate?.relevance?.score)?candidate.relevance.score:-Infinity;
const tier=(candidate,requirement,capabilities)=>{const contentClass=contentClassFor({...p03PlannerFields(requirement),...requirement,visualRole:requirement?.visualRole||requirement?.visualPlan?.visualRole});return capabilities?.mediaProviders?.profiles?.[candidate.providerId]?.tierOrder?.[contentClass]??Number.MAX_SAFE_INTEGER;};

export function loadP05DemandConfig(root){
  const value=JSON.parse(fs.readFileSync(path.join(root,"build/config/p05_demand.json"),"utf8"));
  if(value.schemaVersion!=="P05DemandV1"||!(value.defaultAcceptRate>0&&value.defaultAcceptRate<=1)||!(value.minimumHistoricalAcceptRate>0&&value.minimumHistoricalAcceptRate<=1)||!Number.isSafeInteger(value.spareAccepted)||value.spareAccepted<0||!Number.isSafeInteger(value.maxWaveOptionsPerRequirement)||value.maxWaveOptionsPerRequirement<1||!value.downloadHostConcurrency||!value.modelRouteConcurrency||![...Object.values(value.downloadHostConcurrency),...Object.values(value.modelRouteConcurrency)].every(number=>Number.isSafeInteger(number)&&number>0)||!Number.isSafeInteger(value.downloadHostConcurrency.default)||!Number.isSafeInteger(value.modelRouteConcurrency["p05-relevance"])||!Number.isSafeInteger(value.modelRouteConcurrency["media-triage-visual"]))throw new TypeError("P05 demand config is malformed");
  return value;
}
export function requirementNeed(row,memory,config){
  const requirementId=idOf(row),slots=slotsFor(row);
  if(!requirementId||!Number.isSafeInteger(slots)||slots<1)throw new TypeError("P05 requirement identity or slots are malformed");
  const history=acceptRateForClass(memory,row?.mediaType||row?.requestedMediaType||"visual",config);
  return {requirementId,slots,needed:slots+config.spareAccepted,footageNeeded:footageRequired(row)?slots:0,acceptRate:history.rate,acceptRateSource:history.source};
}
export const readP05DemandMemory=root=>readChannelMediaMemory(root);
export function acceptedState(need,entries){
  const seen=new Set();let accepted=0,footage=0;
  for(const {pair,unit} of entries){if(unit?.status!=="COMPLETE"||unit.reviewed?.check?.decision!=="ELIGIBLE_FOR_EDITORIAL_REVIEW")continue;
    const identity=unit.reviewed?.check?.checkedPair?.sourceContentSha256||canonicalAssetIdentity(unit.reviewed?.checkedCandidate||pair.candidate)||pair.candidate.candidateId;
    if(seen.has(identity))continue;seen.add(identity);accepted++;if(video(pair.candidate))footage++;
  }
  return {...need,accepted,footage,met:accepted>=need.needed&&footage>=need.footageNeeded};
}
export function orderP05Options(pairs,{capabilities=null,targets=null}={}){
  const moving=Number(targets?.minimumMovingFootageShare||0)>0,real=Number(targets?.minimumRealVisualShare||0)>0;
  const visual=candidate=>moving&&video(candidate)?2:real&&["image","open-photo","still","video","open-video"].includes(candidate?.mediaType)?1:0;
  return [...pairs].sort((a,b)=>Number(isFallbackRightsBasis(a.candidate.rights?.license))-Number(isFallbackRightsBasis(b.candidate.rights?.license))||visual(b.candidate)-visual(a.candidate)||score(b.candidate)-score(a.candidate)||tier(a.candidate,a.requirement,capabilities)-tier(b.candidate,b.requirement,capabilities)||a.candidate.candidateId.localeCompare(b.candidate.candidateId));
}
export function selectP05Wave({requirements,queues,finished,config,allowFallback=true}){
  const selected=[];
  for(const row of requirements){const id=idOf(row),need=requirementNeed(row,config.memory||{decisions:[]},config),state=acceptedState(need,finished.get(id)||[]);if(state.met)continue;
    const remaining=Math.max(need.needed-state.accepted,need.footageNeeded-state.footage);
    const count=Math.min(config.maxWaveOptionsPerRequirement,Math.max(1,Math.ceil(remaining/need.acceptRate)));
    let picked=0;for(const pair of queues.get(id)||[]){if(pair.dispatched||!allowFallback&&isFallbackRightsBasis(pair.candidate.rights?.license))continue;pair.dispatched=true;selected.push(pair);if(++picked>=count)break;}
  }
  return selected;
}
export function p05Handoff(requirements,queues,finished,config,reason){
  const states=requirements.map(row=>acceptedState(requirementNeed(row,config.memory||{decisions:[]},config),finished.get(idOf(row))||[]));
  const byId=new Map(states.map(row=>[row.requirementId,row]));
  const notNeeded=[...queues].flatMap(([id,pairs])=>pairs.filter(pair=>!pair.dispatched).map(pair=>({requirementId:id,candidateId:pair.candidate.candidateId,status:"not-needed",reason:byId.get(id).met?"requirement-met":"budget"})));
  const gaps=states.filter(row=>!row.met).map(row=>({code:"P05_REQUIREMENT_GAP",requirementId:row.requirementId,needed:row.needed,accepted:row.accepted,footageNeeded:row.footageNeeded,footageAccepted:row.footage,reason}));
  return {states,notNeeded,gaps,met:states.length-gaps.length,unmet:gaps.length};
}
export function p05Host(candidate){try{return new URL(candidate.directUrl||candidate.sourceUrl).hostname.toLowerCase();}catch{return "default";}}
export function createP05Limiter(config){const active=new Map(),waiting=[];
  const capacity=key=>key.startsWith("host:")?(config.downloadHostConcurrency[key.slice(5)]??config.downloadHostConcurrency.default):config.modelRouteConcurrency[key.slice(6)];
  const drain=()=>{for(let i=0;i<waiting.length;){const task=waiting[i];if(task.keys.every(key=>(active.get(key)||0)<capacity(key))){waiting.splice(i,1);for(const key of task.keys)active.set(key,(active.get(key)||0)+1);task.run().then(task.resolve,task.reject).finally(()=>{for(const key of task.keys)active.set(key,active.get(key)-1);drain();});}else i++;}};
  return (candidate,run)=>new Promise((resolve,reject)=>{const keys=[`host:${p05Host(candidate)}`,"route:p05-relevance","route:media-triage-visual"];waiting.push({keys,run,resolve,reject});drain();});
}
