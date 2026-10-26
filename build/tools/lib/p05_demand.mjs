import fs from "node:fs";
import path from "node:path";
import {acceptRateForClass,canonicalAssetIdentity} from "./p04_demand.mjs";
import {readChannelMediaMemory} from "./channel_media_memory.mjs";
import {isFallbackRightsBasis} from "./rights_licenses.mjs";
import {p03PlannerFields} from "./p_provider_requests.mjs";
import {contentClassFor} from "./sourcing_query_planner.mjs";
import {claimLevelOf} from "./p03_visual_plan.mjs";
import crypto from "node:crypto";
import {openCheckpointStore} from "./checkpoint_store.mjs";
import {computeWorkUnitKey} from "./work_unit_key.mjs";
import {coverageClassOf} from "./coverage_sections.mjs";
import {borrowAdmissible,homeUsable,placeShots,shotCapacity} from "./section_borrow.mjs";

const idOf=row=>row?.opportunityId||row?.requirementId||row?.id;
const slotsFor=row=>row.shotSlots??row.slotCount??row.shotCount??(Array.isArray(row.shots)?row.shots.length:1);
const footageRequired=row=>[row?.mediaType,row?.requestedMediaType,row?.inventoryQuery?.mediaKind,row?.context?.mediaType].some(value=>["video","open-video","footage"].includes(value));
const video=candidate=>["video","open-video"].includes(candidate?.mediaType);
const score=candidate=>Number.isFinite(candidate?.relevance?.score)?candidate.relevance.score:-Infinity;
const tier=(candidate,requirement,capabilities)=>{const contentClass=contentClassFor({...p03PlannerFields(requirement),...requirement,visualRole:requirement?.visualRole||requirement?.visualPlan?.visualRole});return capabilities?.mediaProviders?.profiles?.[candidate.providerId]?.tierOrder?.[contentClass]??Number.MAX_SAFE_INTEGER;};

export function loadP05DemandConfig(root){
  const value=JSON.parse(fs.readFileSync(path.join(root,"build/config/p05_demand.json"),"utf8"));
  const groups=value.downloadHostGroups||{},bandwidth=value.downloadHostBandwidth||{};
  const cascade=value.cascade,close=value.closeOnGoodEnough,warm=value.warmIndex;
  const validCascadeDtype=cascade?.dtype===undefined||["auto","fp16","q8"].includes(cascade.dtype);
  const validCascade=cascade===undefined||cascade&&typeof cascade==="object"&&!Array.isArray(cascade)&&typeof cascade.enabled==="boolean"&&validCascadeDtype&&Number.isSafeInteger(cascade.initialK)&&cascade.initialK>=1&&Array.isArray(cascade.widenTo)&&cascade.widenTo.every((number,index)=>Number.isSafeInteger(number)&&number>cascade.initialK&&(index===0||number>cascade.widenTo[index-1]))&&(!cascade.enabled||typeof cascade.modelId==="string"&&cascade.modelId.length>0&&typeof cascade.modelRevision==="string"&&/^[a-f0-9]{40}$/i.test(cascade.modelRevision));
  const validClose=close===undefined||close&&typeof close==="object"&&!Array.isArray(close)&&typeof close.enabled==="boolean";
  const validWarm=warm===undefined||warm&&typeof warm==="object"&&!Array.isArray(warm)&&typeof warm.enabled==="boolean"&&typeof warm.judgePolicy==="string"&&warm.judgePolicy.length>0;
  const validGroups=groups&&typeof groups==="object"&&!Array.isArray(groups)&&Object.entries(groups).every(([key,hosts])=>key&&Array.isArray(hosts)&&hosts.every(host=>typeof host==="string"&&/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/.test(host))&&Object.hasOwn(value.downloadHostConcurrency||{},key));
  const validBandwidth=bandwidth&&typeof bandwidth==="object"&&!Array.isArray(bandwidth)&&Object.entries(bandwidth).every(([key,limit])=>Object.hasOwn(groups,key)&&Number.isFinite(limit?.maxMbps)&&limit.maxMbps>0&&Number.isFinite(limit?.windowMs)&&limit.windowMs>=1000);
  if(value.schemaVersion!=="P05DemandV1"||!validCascade||!validClose||!validWarm||!(value.defaultAcceptRate>0&&value.defaultAcceptRate<=1)||!(value.minimumHistoricalAcceptRate>0&&value.minimumHistoricalAcceptRate<=1)||!Number.isSafeInteger(value.spareAccepted)||value.spareAccepted<0||!Number.isSafeInteger(value.maxWaveOptionsPerRequirement)||value.maxWaveOptionsPerRequirement<1||!Number.isSafeInteger(value.maxCandidatesPerJudgeCall)||value.maxCandidatesPerJudgeCall<1||!Number.isSafeInteger(value.judgeBatchWaitMs)||value.judgeBatchWaitMs<0||value.judgeBatchWaitMs>5000||!value.downloadHostConcurrency||!validGroups||!validBandwidth||!value.modelRouteConcurrency||![...Object.values(value.downloadHostConcurrency),...Object.values(value.modelRouteConcurrency)].every(number=>Number.isSafeInteger(number)&&number>0)||!Number.isSafeInteger(value.downloadHostConcurrency.default)||!Number.isSafeInteger(value.modelRouteConcurrency["p05-relevance"])||!Number.isSafeInteger(value.modelRouteConcurrency["media-triage-visual"])||!Number.isSafeInteger(value.modelRouteConcurrency["p05-claude-judge"])||value.modelRouteConcurrency["p05-claude-judge"]>12||(value.modelRouteConcurrency["p05-gemini-judge"]!==undefined&&(!Number.isSafeInteger(value.modelRouteConcurrency["p05-gemini-judge"])||value.modelRouteConcurrency["p05-gemini-judge"]<1||value.modelRouteConcurrency["p05-gemini-judge"]>96))||!Number.isSafeInteger(value.modelRouteConcurrency["p05-requirement-groups"])||!(value.metadataBands?.strongCoverage>0&&value.metadataBands.strongCoverage<=1)||!(Number.isSafeInteger(value.metadataTiebreak?.cap)&&value.metadataTiebreak.cap>=0))throw new TypeError("P05 demand config is malformed");
  return value;
}
export function requirementNeed(row,memory,config){
  const requirementId=idOf(row),slots=slotsFor(row);
  if(!requirementId||!Number.isSafeInteger(slots)||slots<1)throw new TypeError("P05 requirement identity or slots are malformed");
  const history=acceptRateForClass(memory,row?.mediaType||row?.requestedMediaType||"visual",config);
  return {requirementId,slots,needed:slots+config.spareAccepted,footageNeeded:footageRequired(row)?slots:0,acceptRate:history.rate,acceptRateSource:history.source};
}
export const readP05DemandMemory=root=>readChannelMediaMemory(root);
const requirementDurationMs=requirement=>Number.isFinite(requirement?.timing?.durationMs)&&requirement.timing.durationMs>0?requirement.timing.durationMs:Number.isFinite(requirement?.timing?.startMs)&&Number.isFinite(requirement?.timing?.endMs)&&requirement.timing.endMs>requirement.timing.startMs?requirement.timing.endMs-requirement.timing.startMs:Number.isFinite(requirement?.durationMs)&&requirement.durationMs>0?requirement.durationMs:null;
export function acceptedState(need,entries,config=null,requirement=null){
  const seen=new Set();let accepted=0,footage=0,strong=0,ideal=false,substituteDuration=0;
  for(const {pair,unit} of entries){if(unit?.status!=="COMPLETE"||unit.reviewed?.check?.decision!=="ELIGIBLE_FOR_EDITORIAL_REVIEW")continue;
    const identity=unit.reviewed?.check?.checkedPair?.sourceContentSha256||canonicalAssetIdentity(unit.reviewed?.checkedCandidate||pair.candidate)||pair.candidate.candidateId;
    if(seen.has(identity))continue;seen.add(identity);accepted++;if(video(pair.candidate))footage++;
    // W567: IDEAL/SUBSTITUTE grades are "strong"; GENERIC media fills the requirement but the wave keeps looking for a stronger one.
    {const grade=unit.reviewed?.check?.visualAssessment?.grade;if(grade!=="GENERIC")strong++;if(grade==="IDEAL")ideal=true;if(grade==="SUBSTITUTE"&&video(pair.candidate)){const duration=unit.reviewed?.checkedCandidate?.technical?.durationMs??pair.candidate?.technical?.durationMs;if(Number.isFinite(duration)&&duration>0)substituteDuration+=duration;}}
  }
  const state={...need,accepted,footage,strong,met:accepted>=need.needed&&footage>=need.footageNeeded};
  if(config?.closeOnGoodEnough?.enabled===true){const duration=requirementDurationMs(requirement);state.closed=ideal||Boolean(duration&&substituteDuration>=duration);}
  return state;
}
// W610 (user 2026-10-15): metadata matches are judged first; weaker candidates only fill gaps. The band comes from P04's
// discovery metadata relevance (never the P05 vision verdict): strong = no warning and coverage >= strongCoverage; weak = warning.
export const P05_METADATA_BANDS=Object.freeze(["strong","medium","weak"]);
export function p05MetadataBand(candidate,metadataBands){
  if(!(metadataBands?.strongCoverage>0))throw new TypeError("P05 metadata bands need build/config/p05_demand.json metadataBands.strongCoverage");
  const relevance=candidate?.relevance;if(relevance?.warning===true)return "weak";
  return Number.isFinite(relevance?.coverage)&&relevance.coverage>=metadataBands.strongCoverage?"strong":"medium";
}
const bandRank=(candidate,metadataBands)=>P05_METADATA_BANDS.indexOf(p05MetadataBand(candidate,metadataBands));
/** Yield tier of a measured provider/content-class accept rate: 0 = high (default and untested providers at the prior), higher = worse. */
export function p05YieldTier(rate,tiers){if(!Number.isFinite(rate)||!Array.isArray(tiers))return 0;const index=tiers.findIndex(floor=>rate>=floor);return index<0?tiers.length:index;}
// EP001 P05 2026-10-23: Internet Archive took 831 of 1,092 judgements at a 1.3% accept rate while Commons (11%) and DPLA (37%)
// waited, and the wall budget ended with 3 of 379 requirements met. `yieldOf` (measured rate with a prior, from the running
// stage) ranks a provider proven low-yield behind the others before the metadata band does.
export function orderP05Options(pairs,{capabilities=null,targets=null,metadataBands,yieldOf=null,yieldTiers=null,fallbackLast=true}={}){
  const moving=Number(targets?.minimumMovingFootageShare||0)>0,real=Number(targets?.minimumRealVisualShare||0)>0;
  const visual=candidate=>moving&&video(candidate)?2:real&&["image","open-photo","still","video","open-video"].includes(candidate?.mediaType)?1:0;
  const yieldTier=pair=>typeof yieldOf==="function"?p05YieldTier(yieldOf(pair.candidate,pair.requirement),yieldTiers):0;
  for(const pair of pairs)pair.metadataBand=p05MetadataBand(pair.candidate,metadataBands);
  const late=pair=>Number(fallbackLast&&isFallbackRightsBasis(pair.candidate.rights?.license));
  return [...pairs].sort((a,b)=>late(a)-late(b)||yieldTier(a)-yieldTier(b)||bandRank(a.candidate,metadataBands)-bandRank(b.candidate,metadataBands)||visual(b.candidate)-visual(a.candidate)||score(b.candidate)-score(a.candidate)||tier(a.candidate,a.requirement,capabilities)-tier(b.candidate,b.requirement,capabilities)||a.candidate.candidateId.localeCompare(b.candidate.candidateId));
}
export function selectP05Wave({requirements,queues,finished,config,allowFallback=true,coverage=null}){
  const coverageStates=p05CoverageStates(requirements,finished,config,coverage),selected=[],covered=new Map(coverageStates.filter(state=>["designed","section","section-pending"].includes(state.coverage)).map(state=>[state.requirementId,state]));
  // W715: a beat met only by a shot that other beats already fill (no placeable slot) keeps searching for a shot of its own.
  const unplaceable=new Set(coverageStates.filter(state=>state.coverage==="unplaceable").map(state=>state.requirementId));
  // W620 (EP001 2026-10-16: the wall budget ran out inside the first wave after 494 pairs, so 161 requirements got ~3 judgements and 305
  // got none): breadth first. A requirement with no judged pair yet takes only its strongest option this wave, and abstract shots (W619
  // claim level; a data/map treatment can fill them) are scheduled after literal and representative ones.
  const ordered=[...requirements].sort((a,b)=>(claimLevelOf(a)==="abstract")-(claimLevelOf(b)==="abstract"));
  // W712: a section-pending context beat (its section holds enough footage, none yet judged admissible for it) judges the section's
  // shared shots first; fresh search options open only once no shared shot is left to judge.
  const sharedOpen=id=>(queues.get(id)||[]).some(pair=>pair.shared&&!pair.dispatched);
  for(const row of ordered){const coverageState=covered.get(idOf(row));if(coverageState?.coverage==="designed")continue;const sharedOnly=coverageState?.coverage==="section"||coverageState?.coverage==="section-pending"&&sharedOpen(idOf(row));const id=idOf(row),need=requirementNeed(row,config.memory||{decisions:[]},config),judged=finished.get(id)||[],state=acceptedState(need,judged,config,row),shortOfShots=unplaceable.has(id);if(state.closed||state.met&&state.strong>0&&!shortOfShots)continue;
    // Met only by GENERIC media: one more option per wave while open options remain (the best grade available fills the beat).
    const remaining=shortOfShots?need.needed:state.met?1:Math.max(need.needed-state.accepted,need.footageNeeded-state.footage);
    const count=judged.length?Math.min(config.maxWaveOptionsPerRequirement,Math.max(1,Math.ceil(remaining/need.acceptRate))):1;
    // W610: a wave judges one metadata band per requirement (queues are band-ordered and waves finish before the next is chosen),
    // so medium/weak options are only judged once every stronger option was judged and the beat is still unmet.
    // A section-covered context beat judges only shared section shots, never fresh search options (W710 B).
    const open=(queues.get(id)||[]).filter(pair=>!pair.dispatched&&!(Number(pair.notBefore)>Date.now())&&(allowFallback||!isFallbackRightsBasis(pair.candidate.rights?.license))&&(!sharedOnly||pair.shared));
    const band=open[0]?.metadataBand;let picked=0;for(const pair of open){if(pair.metadataBand!==band)break;pair.dispatched=true;selected.push(pair);if(++picked>=count)break;}
  }
  return selected;
}
// W710 part B (user 2026-10-23): a beat is not a shot. A designed beat (data/map) is carried by a designed treatment and needs no
// literal footage; a context beat is covered once its section holds enough distinct accepted shots for the section's span at the
// planner's preferred hold (one shot per CONTEXT_HOLD_MS); an anchor keeps its own exact media. coverage = buildCoverageSections().
export const CONTEXT_HOLD_MS=6000;
export function p05CoverageStates(requirements,finished,config,coverage=null){
  const states=requirements.map(row=>acceptedState(requirementNeed(row,config.memory||{decisions:[]},config),finished.get(idOf(row))||[],config,row));
  if(!coverage)return states;
  // Section pool: distinct accepted shots, and how many of them are moving footage (a beat that needs footage counts only those).
  const pools=new Map(coverage.sections.map(section=>{const shots=new Set(),footage=new Set(),candidateIds=new Map();for(const id of [...section.context,...section.anchors])for(const {pair,unit} of finished.get(id)||[]){if(unit?.status!=="COMPLETE"||!homeUsable(unit.reviewed?.check))continue;const identity=unit.reviewed?.check?.checkedPair?.sourceContentSha256||canonicalAssetIdentity(unit.reviewed?.checkedCandidate||pair.candidate)||pair.candidate.candidateId;shots.add(identity);candidateIds.set(pair.candidate.candidateId,{home:id,capacity:Math.max(candidateIds.get(pair.candidate.candidateId)?.capacity||0,shotCapacity(unit.reviewed.check))});if(video(pair.candidate))footage.add(identity);}return [section.sectionId,{shots:shots.size,footage:footage.size,candidateIds}];}));
  // W712: no blind section verdict. A context beat is met by its section only once one of its own judged pairs is a section shot
  // admissible for it (applySectionBorrows makes that pair ELIGIBLE at the stage end); until then it stays open and the wave keeps
  // judging the section's shared shots for it. W713: and only when the section's beat-to-shot matching (the one applySectionBorrows
  // grants by) gives it a distinct shot slot; a still never covers two beats of one section.
  // W715: one episode-wide placement (the one applySectionBorrows grants by): every beat's own accepted shots (acceptedState's rule)
  // plus admissible section borrows; a still never twice in a section and no shot beyond its V10 reuse limit.
  const beats=[],sectionIdOf=new Map();
  for(const section of coverage.sections){const pool=pools.get(section.sectionId);
    for(const id of [...section.context,...section.anchors,...section.designed]){sectionIdOf.set(id,section.sectionId);const own=[],borrow=[];
      for(const {pair,unit} of finished.get(id)||[]){if(unit?.status!=="COMPLETE")continue;const check=unit.reviewed?.check,candidateId=pair.candidate.candidateId,home=pool.candidateIds.get(candidateId);
        if(check?.decision==="ELIGIBLE_FOR_EDITORIAL_REVIEW")own.push({shot:candidateId,capacity:shotCapacity(check),own:true});
        else if(home&&home.home!==id&&section.context.includes(id)&&borrowAdmissible(check).ok)borrow.push({shot:candidateId,capacity:home.capacity,own:false});}
      if(own.length||borrow.length)beats.push({id,edges:[...own,...borrow]});}}
  const placed=placeShots(beats,{sectionOf:id=>sectionIdOf.get(id),reuseMax:Number(config.exactAssetReuseMax)||2});
  const admitted=id=>placed.has(id)&&!placed.get(id).own;
  return states.map((state,index)=>{const coverageClass=coverageClassOf(requirements[index]),section=coverage.sectionOf.get(state.requirementId);
    if(coverageClass==="designed")return {...state,coverage:"designed",met:true,strong:Math.max(1,state.strong)};
    if(state.met&&state.accepted>0&&!placed.has(state.requirementId))return {...state,coverage:"unplaceable",met:false};
    const span=section&&Number.isFinite(section.startMs)?section.endMs-section.startMs:NaN;
    const pool=section?pools.get(section.sectionId):null,shotsNeeded=Math.max(1,Math.ceil(span/CONTEXT_HOLD_MS));
    if(coverageClass==="context"&&!state.met&&span>0&&pool&&(state.footageNeeded>0?pool.footage:pool.shots)>=shotsNeeded)
      return admitted(state.requirementId)?{...state,coverage:"section",met:true,strong:Math.max(1,state.strong)}:{...state,coverage:"section-pending"};
    return {...state,coverage:coverageClass};});
}
export function p05Handoff(requirements,queues,finished,config,reason,coverage=null){
  const states=p05CoverageStates(requirements,finished,config,coverage);
  const byId=new Map(states.map(row=>[row.requirementId,row]));
  const notNeeded=[...queues].flatMap(([id,pairs])=>pairs.filter(pair=>!pair.dispatched).map(pair=>({requirementId:id,candidateId:pair.candidate.candidateId,status:"not-needed",reason:byId.get(id).met?"requirement-met":"budget"})));
  const gaps=states.filter(row=>!row.met).map(row=>({code:"P05_REQUIREMENT_GAP",requirementId:row.requirementId,needed:row.needed,accepted:row.accepted,footageNeeded:row.footageNeeded,footageAccepted:row.footage,reason}));
  return {states,notNeeded,gaps,met:states.length-gaps.length,unmet:gaps.length};
}
export function p05Host(candidate){try{return new URL(candidate.directUrl||candidate.sourceUrl).hostname.toLowerCase();}catch{return "default";}}
export function p05HostKey(candidate,config){const host=p05Host(candidate);return Object.entries(config.downloadHostGroups||{}).find(([,hosts])=>hosts.includes(host))?.[0]||host;}
// W738 (EP001 P05 2026-10-24): a task whose run() returned null crashed the whole P05 process inside drain (TypeError reading
// 'then'); a task now starts on a promise, so a synchronous throw or non-promise return only rejects that task.
export function createP05Limiter(config,{mode="all",accountCount=Infinity}={}){const active=new Map(),waiting=[];
  const capacity=key=>key.startsWith("host:")?(config.downloadHostConcurrency[key.slice(5)]??config.downloadHostConcurrency.default):key==="route:p05-relevance"?Math.min(config.modelRouteConcurrency["p05-relevance"],accountCount):key==="route:p05-gemini-judge"?(config.modelRouteConcurrency["p05-gemini-judge"]??config.modelRouteConcurrency["p05-claude-judge"]):config.modelRouteConcurrency[key.slice(6)];
  const drain=()=>{for(let i=0;i<waiting.length;){const task=waiting[i];if(task.keys.every(key=>(active.get(key)||0)<capacity(key))){waiting.splice(i,1);for(const key of task.keys)active.set(key,(active.get(key)||0)+1);Promise.resolve().then(()=>task.run()).then(task.resolve,task.reject).finally(()=>{for(const key of task.keys)active.set(key,active.get(key)-1);drain();});}else i++;}};
  return (candidate,run)=>new Promise((resolve,reject)=>{const keys=mode==="materialize"?[`host:${p05HostKey(candidate,config)}`,"route:media-triage-visual"]:mode==="relevance"?["route:p05-relevance"]:mode==="judge"?["route:p05-gemini-judge"]:mode==="groups"?["route:p05-requirement-groups"]:[`host:${p05HostKey(candidate,config)}`,"route:p05-relevance","route:media-triage-visual"];waiting.push({keys,run,resolve,reject});drain();});
}

/** Complete a wave's candidate preparation before dispatching relevance for that requirement. */
export function createP05RelevanceCoordinator(wave,{config,judge,dispatch,contextCeilingTokens=Infinity,maxOutputTokens=0}={}){
  const groups=new Map(),ready=[];
  let timer=null;
  for(const pair of wave){const id=pair.requirement.opportunityId,group=groups.get(id)||{expected:new Set(),arrived:new Set(),pending:[],flushed:false};group.expected.add(pair.candidate.candidateId);groups.set(id,group);}
  const flush=force=>{
    if(timer){clearTimeout(timer);timer=null;}
    while(ready.length >= config.maxCandidatesPerJudgeCall || force && ready.length){
      const chunk=[];
      while(ready.length&&chunk.length<config.maxCandidatesPerJudgeCall){
        const next=ready[0];
        if(Buffer.byteLength(JSON.stringify([...chunk,next].map(row=>row.args)),"utf8")+maxOutputTokens>contextCeilingTokens){
          if(!chunk.length){next.reject(new RangeError("P05 single relevance pair exceeds bounded context ceiling"));ready.shift();}
          break;
        }
        chunk.push(ready.shift());
      }
      if(!chunk.length)continue;
      Promise.resolve().then(()=>dispatch(()=>judge(chunk.map(row=>row.args)))).then(values=>{
        if(!Array.isArray(values)||values.length!==chunk.length)throw new TypeError("P05 relevance batch returned an incomplete census");
        chunk.forEach((row,index)=>row.resolve(values[index]));
      }).catch(error=>chunk.forEach(row=>row.reject(error)));
    }
    if(ready.length && !timer)timer=setTimeout(()=>flush(true),config.judgeBatchWaitMs ?? 250);
  };
  const releaseGroup=group=>{
    if(group.flushed||group.arrived.size!==group.expected.size)return;
    group.flushed=true;ready.push(...group.pending);flush(false);
  };
  return {
    judge(args){const id=args.requirement?.opportunityId,candidateId=args.candidate?.candidateId,group=groups.get(id);
      if(!group||!group.expected.has(candidateId)||group.arrived.has(candidateId))throw new TypeError("P05 relevance arrival is absent or duplicated");
      group.arrived.add(candidateId);
      return new Promise((resolve,reject)=>{group.pending.push({args,resolve,reject});releaseGroup(group);});
    },
    complete(pair){const group=groups.get(pair.requirement.opportunityId),id=pair.candidate.candidateId;
      if(!group||!group.expected.has(id))throw new TypeError("P05 wave completion is unknown");
      group.arrived.add(id);releaseGroup(group);
    }
  };
}

export function createP05CandidateGate(){const pending=new Map();return async(candidate,run)=>{
  const id=candidate.candidateId,prior=pending.get(id)||Promise.resolve();let release;
  const hold=new Promise(resolve=>{release=resolve;});pending.set(id,hold);
  await prior;try{return await run();}finally{release();if(pending.get(id)===hold)pending.delete(id);}
};}

export function createP05WallBudget({root,runId,inputHashes,budgetMs,clock=Date.now}={}){
  if(!root||!runId||!inputHashes||!Number.isSafeInteger(budgetMs)||budgetMs<1)throw new TypeError("P05 wall budget identity is malformed");
  const identity=`sha256:${crypto.createHash("sha256").update(JSON.stringify({runId,inputHashes})).digest("hex")}`;
  const store=openCheckpointStore({root,runId,stageId:"P05"});
  const unit=computeWorkUnitKey({runId,stageId:"P05",unitType:"demand-wall-budget",unitId:"checks",producerVersion:"1",inputHashes});
  const prior=store.readCheckpoint(unit);
  if(prior&&(prior.budgetIdentity!==identity||!Number.isFinite(prior.budgetSpentMs)||prior.budgetSpentMs<0))throw Object.assign(new Error("P05 wall budget checkpoint is stale or malformed"),{code:"STALE_CHECKPOINT"});
  const priorSpentMs=prior?.budgetSpentMs||0,started=clock(),exhausted=priorSpentMs>=budgetMs;
  let spent=priorSpentMs;
  const save=()=>{if(!exhausted)spent=Math.max(spent,priorSpentMs+Math.max(0,clock()-started));store.writeCheckpoint(unit,{runId,workUnitId:unit,inputHashes,status:"pending",attempt:1,retryClass:"none",budgetIdentity:identity,budgetSpentMs:spent});return spent;};
  save();const heartbeat=setInterval(save,5000);heartbeat.unref();
  return {priorSpentMs,remaining:()=>Math.max(0,budgetMs-priorSpentMs-Math.max(0,clock()-started)),expired:()=>priorSpentMs+Math.max(0,clock()-started)>=budgetMs,save,close:()=>{clearInterval(heartbeat);return save();}};
}
