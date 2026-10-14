/** Read-only W558 replay. This is a latency/acceptance scenario, never production evidence. */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";

const engineRoot=path.resolve(fileURLToPath(new URL("../..",import.meta.url)));
const args=process.argv.slice(2);
const argument=name=>{const at=args.indexOf(name);return at<0?null:args[at+1];};
const channelRoot=path.resolve(argument("--channel-root")||path.join(engineRoot,"..","..","..","channels","titanic-works"));
const read=file=>JSON.parse(fs.readFileSync(file,"utf8"));
const requireFile=file=>{if(!fs.existsSync(file))throw new Error(`missing replay input: ${file}`);return read(file);};
const pointerDir=path.join(channelRoot,"build","runtime","pipeline");
const episode=argument("--episode")||read(path.join(channelRoot,"build","production_mode.json")).episode;
if(!/^EP\d{3}$/.test(episode||""))throw new Error("active episode identity is missing");
const current=requireFile(path.join(pointerDir,episode,"current.json"));
if(current.episodeId!==episode)throw new Error("episode pointer differs from active episode");
const run=path.join(pointerDir,episode,"runs",current.runId);
const artifact=(relative,kind)=>{const value=requireFile(path.join(run,relative));if(value.runId!==current.runId||value.episodeId!==episode||kind&&value.kind!==kind)throw new Error(`stale replay artifact: ${relative}`);return value.items;};
const requirements=artifact("opportunities.json","opportunities");
const pages=artifact("discovery/query_ledger.json","queryLedger");
const edges=artifact("discovery/candidate_ledger.json","candidateLedger");
const candidates=artifact("discovery/candidates.json","candidates");
const options=artifact("discovery/motion_options.json","motionOptions");
const cacheDir=path.join(pointerDir,episode,"checks_cache");
const checks=new Map();
for(const file of fs.existsSync(cacheDir)?fs.readdirSync(cacheDir):[]){
  if(!file.endsWith(".json"))continue;
  const row=read(path.join(cacheDir,file));const check=row.reviewed?.check;
  if(check?.candidateId&&check?.requirementId)checks.set(`${check.requirementId}\0${check.candidateId}`,check.decision);
}
const p04Receipt=requireFile(path.join(run,"stages","P04","receipt.json"));
const p04Attempt=path.join(run,"stages","P04","attempts",p04Receipt.stageRunId,"wallclock_metrics.json");
const p04Review=requireFile(path.join(channelRoot,"build","runtime","stage_wallclock_reviews",episode,"P04",`${p04Receipt.stageRunId}.json`));
if(p04Review.episode!==episode||p04Review.runId!==p04Receipt.stageRunId||!Number.isFinite(p04Review.wallMs))throw new Error("P04 timing identity is stale");
const p04WallMs=p04Review.wallMs;
const p04Metrics=requireFile(p04Attempt);
const p04Demand=requireFile(path.join(run,"discovery","demand.json"));
if(p04Demand.episodeId!==episode||p04Demand.runId!==current.runId||!Number.isSafeInteger(p04Demand.summary?.requests)||!(p04Metrics.provider?.calls>0&&p04Metrics.provider?.latencyMs>0))throw new Error("P04 demand or timing evidence is malformed");
const requestCount=p04Demand.summary.requests;
const pageSeconds=Number(argument("--page-seconds")||(p04Metrics.provider.latencyMs/p04Metrics.provider.calls/1000));
const imageSeconds=Number(argument("--image-seconds")||20);
const videoSeconds=Number(argument("--video-seconds")||35);
const acceptance=Number(argument("--accept-rate")||0.5);
if(![pageSeconds,imageSeconds,videoSeconds].every(n=>Number.isFinite(n)&&n>0)||!(acceptance>0&&acceptance<=1))throw new Error("invalid latency or acceptance model");
const searchLimits=requireFile(path.join(channelRoot,"build","config","provider_rate_limits.json")).mediaAcquisition.searchConcurrency;
// W557 P05 demand config is in this engine checkout but has not yet been overlaid into the live channel.
const reviewLimits=requireFile(path.join(engineRoot,"build","config","p05_demand.json"));
const mixPolicy=requireFile(path.join(channelRoot,"build","config","media_review_policy.json")).visualMixTargets;
const channelId=path.basename(channelRoot).toLowerCase();
const targets=mixPolicy.byChannel?.[channelId]||mixPolicy.defaults;
if(!(targets?.minimumMovingFootageShare>=0&&targets.minimumMovingFootageShare<=1))throw new Error("resolved channel targets are missing");
const byCandidate=new Map(candidates.map(row=>[row.candidateId,row]));
const byRequirement=new Map(requirements.map(row=>[row.opportunityId,row]));
if(byRequirement.size!==requirements.length)throw new Error("duplicate requirement identity");
const optionPairs=new Set(options.flatMap(row=>row.options.map(option=>`${row.requirementId}\0${option.candidateId}`)));
const byPage=new Map();
let pageCandidatePairs=0;
for(const edge of edges){if(edge.status!=="completed")continue;const key=`${edge.requirementId}\0${edge.providerId}\0${edge.pageKey}`;byPage.set(key,edge.candidateIds||[]);pageCandidatePairs+=(edge.candidateIds||[]).length;}
const groups=new Map();
for(const row of pages){
  if(!["completed","terminal"].includes(row.status))continue;
  const key=row.requestKey||`${row.requirementId}\0${row.providerId}\0${row.pageKey}`;
  if(!groups.has(key))groups.set(key,{key,provider:row.providerId,at:row.completedAt||"",rows:[]});
  groups.get(key).rows.push(row);
}
const groupList=[...groups.values()].sort((a,b)=>a.at.localeCompare(b.at)||a.key.localeCompare(b.key));
for(const group of groupList)group.remote=group.rows.some(row=>Boolean(row.rawResponseHash));
const groupByKey=new Map(groupList.map(row=>[row.key,row]));
const demand=new Map();
for(const row of requirements){
  const id=row.opportunityId,slots=row.shotSlots??row.slotCount??row.shotCount??(Array.isArray(row.shots)?row.shots.length:1);
  if(!Number.isSafeInteger(slots)||slots<1)throw new Error(`invalid slots: ${id}`);
  demand.set(id,{row,beat:row.beatId||id,needed:slots+reviewLimits.spareAccepted,footageNeeded:[row.mediaType,row.requestedMediaType,row.inventoryQuery?.mediaKind,row.context?.mediaType].some(x=>["video","open-video","footage"].includes(x))?slots:0,accepted:[],acceptedPool:[],seen:new Set(),queued:[],pages:[],next:0});
}
for(const group of groupList)for(const row of group.rows)if(demand.has(row.requirementId))demand.get(row.requirementId).pages.push(group.key);
for(const state of demand.values())state.pages=[...new Set(state.pages)];
const hashScore=value=>parseInt(crypto.createHash("sha256").update(value).digest("hex").slice(0,8),16)/0x100000000;
const isVideo=c=>["video","open-video"].includes(c?.mediaType);
const isFallback=c=>c?.rights?.license==="fair-use-transformative-excerpt";
const metadataPass=(c,row)=>Boolean(c?.rights?.status==="KNOWN"&&c.rights.evidenceUri&&(c.directUrl||c.sourceUrl)&&
  (!["video","open-video","footage"].includes(row.mediaType||row.requestedMediaType||row.inventoryQuery?.mediaKind)||isVideo(c))&&
  !Object.values(c.technical||{}).some(v=>typeof v==="number"&&v<=0));
const metadataEligiblePairs=new Set();
for(const edge of edges)if(edge.status==="completed")for(const id of edge.candidateIds||[]){
  if(!byCandidate.has(id)||!byRequirement.has(edge.requirementId))throw new Error("completed page edge references a missing candidate or requirement");
  if(metadataPass(byCandidate.get(id),byRequirement.get(edge.requirementId)))metadataEligiblePairs.add(`${edge.requirementId}\0${id}`);
}
const candidateRank=(a,b)=>Number(isFallback(a))-Number(isFallback(b))||Number(isVideo(b))-Number(isVideo(a))||(b.relevance?.score||0)-(a.relevance?.score||0)||a.candidateId.localeCompare(b.candidateId);
const sourceIdentity=c=>c.contentHash||`${c.providerId}:${c.providerItemId||c.candidateId}`;
const usedBeats=new Map(),pairSeen=new Set(),groupDone=new Set(),groupBusy=new Set(),events=[];
const activeProviders=new Map(),activeHosts=new Map();let activeSearch=0,activeReview=0,now=0,requests=0,reviews=0,reusedObserved=0,acceptedProjected=0,rejectedObserved=0,overlap=0,reviewServiceSeconds=0;
const searchMax=searchLimits.maxGlobal,reviewMax=Math.min(...Object.values(reviewLimits.modelRouteConcurrency));
const totalPrimarySlots=[...demand.values()].reduce((sum,s)=>sum+s.needed-reviewLimits.spareAccepted,0);
const footageTarget=Math.ceil(totalPrimarySlots*targets.minimumMovingFootageShare);
const done=s=>s.accepted.length>=s.needed&&s.accepted.filter(c=>isVideo(c)).length>=s.footageNeeded;
const priority=(s,movingShortfall)=>{
  const available=s.queued.filter(c=>!pairSeen.has(`${s.row.opportunityId}\0${c.candidateId}`)).length;
  const footageDeficit=Math.max(0,s.footageNeeded-s.accepted.filter(c=>isVideo(c)).length);
  const contributesFootage=movingShortfall&&(s.footageNeeded>0||s.queued.some(isVideo));
  return [available,footageDeficit?-2:contributesFootage?-1:0,s.accepted.length,s.row.opportunityId];
};
const states=()=>{const movingShortfall=[...demand.values()].reduce((sum,item)=>sum+item.accepted.filter(isVideo).length,0)<footageTarget;
  return [...demand.values()].filter(s=>!done(s)).sort((a,b)=>{const x=priority(a,movingShortfall),y=priority(b,movingShortfall);for(let i=0;i<x.length;i++){if(x[i]<y[i])return -1;if(x[i]>y[i])return 1;}return 0;});};
const host=c=>{try{return new URL(c.directUrl||c.sourceUrl).hostname.toLowerCase();}catch{return "default";}};
const hostLimit=h=>reviewLimits.downloadHostConcurrency[h]??reviewLimits.downloadHostConcurrency.default;
function enqueueGroup(group){
  for(const row of group.rows){const state=demand.get(row.requirementId);if(!state)continue;
    for(const id of byPage.get(`${row.requirementId}\0${row.providerId}\0${row.pageKey}`)||[]){
      const candidate=byCandidate.get(id);if(!candidate)throw new Error(`missing candidate record: ${id}`);
      if(metadataPass(candidate,state.row)&&!state.seen.has(id)){state.seen.add(id);state.queued.push(candidate);}
    }
    state.queued.sort(candidateRank);
  }
}
function schedule(){let started=false;
  for(const state of states()){
    if(activeReview>=reviewMax)break;
    const next=state.queued.find(c=>!pairSeen.has(`${state.row.opportunityId}\0${c.candidateId}`)&&(!state.footageNeeded||state.accepted.filter(x=>isVideo(x)).length>=state.footageNeeded||isVideo(c))&&(activeHosts.get(host(c))||0)<hostLimit(host(c)));
    if(!next)continue;
    const pair=`${state.row.opportunityId}\0${next.candidateId}`;pairSeen.add(pair);const h=host(next);activeHosts.set(h,(activeHosts.get(h)||0)+1);activeReview++;reviews++;
    const cached=checks.get(pair);if(cached){reusedObserved++;if(cached!=="ELIGIBLE_FOR_EDITORIAL_REVIEW")rejectedObserved++;}
    const duration=cached?0:isVideo(next)?videoSeconds:imageSeconds;
    reviewServiceSeconds+=duration;
    events.push({time:now+duration,type:"review",state,candidate:next,host:h,cached});started=true;
  }
  for(const state of states()){
    if(activeSearch>=searchMax)break;
    // One page in flight per requirement. A reviewed option is tried before widening.
    if(state.queued.some(c=>!pairSeen.has(`${state.row.opportunityId}\0${c.candidateId}`))||events.some(e=>e.type==="review"&&e.state===state))continue;
    const key=state.pages[state.next++];if(!key)continue;
    if(groupDone.has(key)){enqueueGroup(groupByKey.get(key));started=true;continue;}
    if(groupBusy.has(key)){state.next--;continue;}
    const group=groupByKey.get(key);
    if(!group.remote){groupDone.add(key);enqueueGroup(group);started=true;continue;}
    const provider=group.provider,cap=searchLimits.perProvider[provider]??searchLimits.defaultPerProvider;
    if((activeProviders.get(provider)||0)>=cap){state.next--;continue;}
    groupBusy.add(key);activeSearch++;activeProviders.set(provider,(activeProviders.get(provider)||0)+1);requests++;
    if(activeReview)overlap++;
    events.push({time:now+pageSeconds,type:"page",group,provider});started=true;
  }
  return started;
}
const maxSeconds=Number(argument("--budget-seconds")||3600);
if(!Number.isFinite(maxSeconds)||maxSeconds<=0)throw new Error("invalid shadow wall budget");
let stopReason="frontier-exhausted";
for(let steps=0;steps<100000;steps++){
  const progressed=schedule();
  if(!events.length){if(!progressed)break;continue;}
  events.sort((a,b)=>a.time-b.time||a.type.localeCompare(b.type));const event=events.shift();
  if(event.time>maxSeconds){now=maxSeconds;stopReason="wall-budget";break;}
  now=event.time;
  if(event.type==="page"){
    activeSearch--;activeProviders.set(event.provider,activeProviders.get(event.provider)-1);groupBusy.delete(event.group.key);groupDone.add(event.group.key);enqueueGroup(event.group);
  }else{
    activeReview--;activeHosts.set(event.host,activeHosts.get(event.host)-1);
    const {state,candidate,cached}=event;
    const accepted=cached?cached==="ELIGIBLE_FOR_EDITORIAL_REVIEW":hashScore(`${state.row.opportunityId}\0${candidate.candidateId}`)<acceptance;
    if(accepted){
      state.acceptedPool.push(candidate);
      const source=sourceIdentity(candidate),beats=usedBeats.get(source)||new Set();
      if(beats.has(state.beat)||beats.size<2){beats.add(state.beat);usedBeats.set(source,beats);state.accepted.push(candidate);acceptedProjected++;}
    }
  }
}
// Deterministic final scarcity-first rebalance of accepted options. The production design requires
// an exact capacitated solver; this shadow deliberately reports only this heuristic projection.
const provisional=new Map([...demand].map(([id,s])=>[id,s.accepted.map(c=>c.candidateId).join("|")]));
usedBeats.clear();
for(const state of [...demand.values()].sort((a,b)=>a.acceptedPool.length-b.acceptedPool.length||a.row.opportunityId.localeCompare(b.row.opportunityId))){
  state.accepted=[];
  for(const candidate of [...state.acceptedPool].sort(candidateRank)){
    if(done(state))break;
    const source=sourceIdentity(candidate),beats=usedBeats.get(source)||new Set();
    if(!beats.has(state.beat)&&beats.size>=2)continue;
    beats.add(state.beat);usedBeats.set(source,beats);state.accepted.push(candidate);
  }
}
const rebalancedRequirements=[...demand].filter(([id,s])=>provisional.get(id)!==s.accepted.map(c=>c.candidateId).join("|")).length;
const filled=[...demand.values()].filter(done).length;
const acceptedFootage=[...demand.values()].reduce((sum,s)=>sum+s.accepted.filter(isVideo).length,0);
const gaps=[...demand.values()].filter(s=>!done(s)).map(s=>({requirementId:s.row.opportunityId,beatId:s.beat,need:s.needed,accepted:s.accepted.length,footageNeed:s.footageNeeded,footage:s.accepted.filter(isVideo).length}));
const todayP05Lower=reviewServiceSeconds/reviewMax;
const summary={mode:"read-only hypothetical replay",episode,runId:current.runId,inputs:{requirements:requirements.length,candidates:candidates.length,pageCandidatePairs,metadataEligiblePairs:metadataEligiblePairs.size,existingMotionOptionPairs:optionPairs.size,pages:pages.length,sharedPageUnits:groups.size,remotePageUnits:groupList.filter(row=>row.remote).length,cachedChecks:checks.size,observedP05Decisions:[...checks.values()].reduce((o,v)=>(o[v]=(o[v]||0)+1,o),{})},model:{pageSeconds:+pageSeconds.toFixed(2),imageSeconds,videoSeconds,acceptance,reviewConcurrency:reviewMax,searchConcurrency:searchMax,reviewConfigSource:"engine checkout (W557 not yet overlaid to channel)",sourceBeatCap:2,budgetSeconds:maxSeconds,minimumMovingFootageShare:targets.minimumMovingFootageShare,rebalance:"scarcity-first heuristic"},projected:{stopReason,wallSeconds:+now.toFixed(1),requests,reviews,reusedObserved,rejectedObserved,acceptedProjected,acceptedFootage,footageTargetProxy:footageTarget,rebalancedRequirements,filled,gaps:gaps.length,overlapSearchDispatches:overlap},today:{p04WallSeconds:+(p04WallMs/1000).toFixed(1),p04Requests:requestCount,p05Status:"FAILED before complete review; no measured full-stage duration",sameReviewWorkloadSequenceScenarioSeconds:+(p04WallMs/1000+todayP05Lower).toFixed(1)},sampleGaps:gaps.slice(0,8)};
console.log(JSON.stringify(summary,null,2));
