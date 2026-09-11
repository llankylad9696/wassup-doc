import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {validateProfilePackReceipt} from "./profile_pack_receipt.mjs";
import {isFixtureEpisode} from "./fixture_episode.mjs";

export const PRODUCTION_PROOF_SCHEMA_VERSION = 1;
export const PRODUCTION_PROOF_STAGE_IDS = Object.freeze(Array.from({length:30},(_,index)=>`S${String(index+1).padStart(2,"0")}`));
const SHA256_RE=/^[a-f0-9]{64}$/i, COMMIT_RE=/^[a-f0-9]{40}$/i;
const sha=value=>crypto.createHash("sha256").update(value).digest("hex");
const ENGINE_CONTROL_FILES=new Set([
  "AGENTS.md","CLAUDE.md","PRODUCTION_MASTER.md","frame.md","SESSION_START_PROMPT.md","BRIEF.md",
  "RUN_FAILURE_PLAYBOOK.md","SCRIPT_RESEARCH_CONTRACT.md","CAPABILITIES_FOR_CLAUDE.md","STORYBOARD_WORKFLOW.md",
]);
const isUniversalEngineFile=relative=>relative==="package.json"||relative==="package-lock.json"||
  relative.startsWith("build/tools/")||relative.startsWith("build/config/")||relative.startsWith("build/schemas/")||
  relative.startsWith("build/style_profiles/")||relative==="production/EXECUTION_MAP.json"||
  relative==="production/SUPERVISOR_POLICY.json"||relative==="build/audit/production_readiness_registry.json"||ENGINE_CONTROL_FILES.has(relative);
const stable=value=>{
  if(Array.isArray(value)) return value.map(stable);
  if(value && typeof value==="object") return Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])]));
  return value;
};
export const productionProofHash=value=>sha(JSON.stringify(stable(value)));

function readJson(file){ return JSON.parse(fs.readFileSync(file,"utf8").replace(/^\uFEFF/,"")); }
function projectedJob(job){
  const state={...(job?.state||{})}; delete state.productionProof;
  return {...job,state};
}
export const productionJobProjectionSha256=job=>productionProofHash(projectedJob(job));

export function isRealProductionProofCandidate(job){
  return Boolean(job && /^EP\d{3,}$/i.test(String(job.episode||"")) && !job.qualification && !isFixtureEpisode(job.episode));
}

function readPolicyIdentity(root){
  const file=path.join(root,"production","SUPERVISOR_POLICY.json");
  if(!fs.existsSync(file)) return null;
  const bytes=fs.readFileSync(file), doc=JSON.parse(bytes.toString("utf8"));
  if(!Number.isInteger(doc.retryLimit)||doc.retryLimit<0||!Number.isInteger(doc.noProgressLimit)||doc.noProgressLimit<1) return null;
  return {retryLimit:doc.retryLimit,noProgressLimit:doc.noProgressLimit,sha256:sha(bytes)};
}

export function readProductionEngineIdentity(root){
  const file=path.join(root,"build","gate_manifest.json");
  if(!fs.existsSync(file)) return null;
  try {
    const bytes=fs.readFileSync(file), doc=JSON.parse(bytes.toString("utf8"));
    if(!COMMIT_RE.test(String(doc.commit||""))||!doc.files||typeof doc.files!=="object"||Array.isArray(doc.files)) return null;
    const files=Object.fromEntries(Object.entries(doc.files).filter(([relative])=>isUniversalEngineFile(relative)).sort(([a],[b])=>a.localeCompare(b)));
    if(!Object.keys(files).length||Object.values(files).some(value=>!SHA256_RE.test(String(value||"")))) return null;
    const live={}; let manifestAligned=true;
    for(const [relative,expected] of Object.entries(files)){
      const source=path.join(root,...relative.split("/"));
      if(!fs.existsSync(source)||!fs.statSync(source).isFile()){manifestAligned=false;continue;}
      live[relative]=sha(fs.readFileSync(source));
      if(live[relative]!==String(expected).toLowerCase()) manifestAligned=false;
    }
    return {
      manifestCommit:String(doc.commit).toLowerCase(),manifestSha256:sha(bytes),fileCount:Object.keys(files).length,
      manifestUniversalFilesSha256:productionProofHash(files),universalFilesSha256:productionProofHash(live),manifestAligned,
    };
  } catch { return null; }
}

function readContextIdentity(root,job,{requireProfilePackReceipt=false}={}){
  const intakeFile=path.join(root,"build","intake",`${job.episode}.json`), intelligenceFile=path.join(root,"build","intelligence","channel_profile.json"), profileFile=path.join(root,"production","CHANNEL_PROFILE.md");
  if(!fs.existsSync(intelligenceFile)) return null;
  try {
    const intelligenceBytes=fs.readFileSync(intelligenceFile), intelligence=JSON.parse(intelligenceBytes.toString("utf8"));
    let profilePack=requireProfilePackReceipt?validateProfilePackReceipt(root):null;
    if(requireProfilePackReceipt&&!profilePack?.ok) return null;
    let receiptOutputs=profilePack?.ok?Object.fromEntries((profilePack.receipt.outputs||[]).map(row=>[String(row.path||"").replaceAll("\\","/"),String(row.sha256||"").toLowerCase()])):{};
    if(requireProfilePackReceipt&&receiptOutputs["build/intelligence/channel_profile.json"]!==sha(intelligenceBytes)) return null;
    let channel=null, profileSha256=null;
    if(fs.existsSync(intakeFile)){
      const intake=readJson(intakeFile);
      if(intake?.schemaVersion!==3||intake.episode!==job.episode||intake.supervisor?.jobId!==job.jobId||!SHA256_RE.test(String(intake.profile?.sha256||""))||!String(intake.channel||"").trim()) return null;
      channel=intake.channel;
      profileSha256=String(intake.profile.sha256).toLowerCase();
      if(requireProfilePackReceipt&&(channel!==profilePack.receipt.channelName||profileSha256!==receiptOutputs["production/CHANNEL_PROFILE.md"])) return null;
      // S04's intake producer already hash-binds production/CHANNEL_PROFILE.md. Historical proof
      // may continue from that intake identity, but a brand-new proof context may never be minted
      // from a pre-existing intake unless a live ProfilePack receipt independently binds it.
    } else {
      if(!profilePack){profilePack=validateProfilePackReceipt(root);receiptOutputs=profilePack?.ok?Object.fromEntries((profilePack.receipt.outputs||[]).map(row=>[String(row.path||'').replaceAll('\\','/'),String(row.sha256||'').toLowerCase()])):{};}
      // Fresh production must bind its channel/domain context before S01. S04 has not authored
      // the episode intake yet, so derive the same identity from the already-initialized
      // ProfilePack surface. S04 later proves that this exact profile became the episode intake;
      // any drift is detected by the branch above and permanently disqualifies the proof.
      if(!profilePack?.ok||!fs.existsSync(profileFile)) return null;
      const profileBytes=fs.readFileSync(profileFile), profileName=profileBytes.toString("utf8").match(/^[-*]\s*Name:\s*(.+?)\s*$/m)?.[1]?.trim();
      if(!profileName||profileName!==profilePack.receipt.channelName||sha(profileBytes)!==receiptOutputs["production/CHANNEL_PROFILE.md"]) return null;
      channel=profileName;
      profileSha256=sha(profileBytes);
    }
    const identity={
      channel,
      intakeProfileSha256:profileSha256,
      channelIntelligenceSha256:sha(intelligenceBytes),
      nicheId:String(intelligence.niche_id||""),
      domainStrategy:intelligence.domain_strategy==null?null:String(intelligence.domain_strategy),
      formatId:intelligence.format_id==null?null:String(intelligence.format_id),
      profileMix:stable(intelligence.profile_mix||{}),
      audience:{language:intelligence.audience?.language||null,region:intelligence.audience?.region||null},
    };
    return {...identity,contextId:productionProofHash(identity)};
  } catch { return null; }
}

function maxCounter(state,key){
  return Math.max(0,...Object.values(state?.counters||{}).map(row=>Number(row?.[key]||0)).filter(Number.isFinite));
}
function eventDigest(event){ const copy={...event}; delete copy.eventSha256; return productionProofHash(copy); }
function proofSealDigest(proof){ const copy={...proof}; delete copy.sealSha256; return productionProofHash(copy); }

/**
 * Extend prospective production-proof evidence during the supervisor's canonical atomic job write.
 * This is intentionally embedded in the existing durable job plane: no second database or writer
 * authority is introduced. Synthetic/fixture jobs are never eligible and receive no proof state.
 */
export function updateProductionProof({root,job,nextState,timestamp,closeValidation=null}={}){
  const nextJob={...job,state:nextState};
  if(!isRealProductionProofCandidate(nextJob)) return null;
  const beforeSha=productionJobProjectionSha256(job), afterSha=productionJobProjectionSha256(nextJob), prior=job.state?.productionProof;
  let proof=prior ? JSON.parse(JSON.stringify(prior)) : {
    schemaVersion:PRODUCTION_PROOF_SCHEMA_VERSION,
    evidenceClass:"real-production-candidate",
    truthBoundary:"Prospective per-episode machine evidence only. Final real-production eligibility is decided separately by the project-specific promotion gate; synthetic qualification never counts.",
    episode:nextJob.episode,jobId:nextJob.jobId,s0ObservedAt:timestamp,
    policy:readPolicyIdentity(root),engine:null,context:null,
    stagesObserved:[],events:[],continuityBreaches:0,sourceDrift:false,contextDrift:false,
    maxRetriesObserved:0,maxNoProgressObserved:0,retryCeilingExceeded:false,noProgressCeilingExceeded:false,
    acceptedProgressRegression:false,stageSequenceBreach:false,
  };
  if(proof.schemaVersion!==PRODUCTION_PROOF_SCHEMA_VERSION||proof.episode!==nextJob.episode||proof.jobId!==nextJob.jobId) {
    // Do not repair or overwrite foreign proof state. Preserve a permanent disqualifying breach.
    proof={...proof,continuityBreaches:Number(proof.continuityBreaches||0)+1,foreignProofState:true};
  }
  if(prior?.lastJobProjectionSha256 && prior.lastJobProjectionSha256!==beforeSha) proof.continuityBreaches=Number(proof.continuityBreaches||0)+1;

  const stage=PRODUCTION_PROOF_STAGE_IDS.includes(nextState.lastProgressStage)?nextState.lastProgressStage:null;
  const newStage=Boolean(stage&&!proof.stagesObserved.includes(stage));
  const stageIndex=stage?PRODUCTION_PROOF_STAGE_IDS.indexOf(stage):-1;
  const highestObservedStageIndex=Math.max(-1,...(proof.stagesObserved||[]).map(id=>PRODUCTION_PROOF_STAGE_IDS.indexOf(id)));
  if(stageIndex>=0&&stageIndex<highestObservedStageIndex) proof.acceptedProgressRegression=true;
  if(newStage&&stageIndex!==proof.stagesObserved.length) proof.stageSequenceBreach=true;
  const completing=nextState.status==="completed";
  // Universal-source hashing is intentionally checkpointed at S0, intake binding, every newly
  // observed mapped stage, and S30. Intermediate heartbeat/state writes reuse the last identity;
  // otherwise hashing the complete protected executable surface on every lease heartbeat would
  // turn proof collection into measurable production overhead without adding a new acceptance
  // boundary. A terminal job never qualifies, and every successful next stage rechecks the bytes.
  const identityCheckpoint=!prior||!prior?.engine||!prior?.context||newStage||completing;
  const engine=identityCheckpoint?readProductionEngineIdentity(root):proof.engine;
  const context=identityCheckpoint?readContextIdentity(root,nextJob):proof.context;
  const contextEstablished=!prior?.context&&Boolean(context);
  if(engine){
    if(!proof.engine) proof.engine=engine;
    else if(proof.engine.universalFilesSha256!==engine.universalFilesSha256) proof.sourceDrift=true;
    if(!engine.manifestAligned) proof.sourceDrift=true;
  }
  if(context){
    if(!proof.context) proof.context=context;
    else if(proof.context.contextId!==context.contextId) proof.contextDrift=true;
  }
  proof.maxRetriesObserved=Math.max(Number(proof.maxRetriesObserved||0),maxCounter(nextState,"retries"));
  proof.maxNoProgressObserved=Math.max(Number(proof.maxNoProgressObserved||0),maxCounter(nextState,"noProgress"));
  if(proof.policy && proof.maxRetriesObserved>proof.policy.retryLimit) proof.retryCeilingExceeded=true;
  if(proof.policy && proof.maxNoProgressObserved>proof.policy.noProgressLimit) proof.noProgressCeilingExceeded=true;

  if(newStage) proof.stagesObserved.push(stage);
  const shouldAppend=!prior||contextEstablished||newStage||completing||Number(proof.continuityBreaches||0)>Number(prior?.continuityBreaches||0)||proof.sourceDrift!==Boolean(prior?.sourceDrift)||proof.contextDrift!==Boolean(prior?.contextDrift)||proof.maxRetriesObserved>Number(prior?.maxRetriesObserved||0)||proof.maxNoProgressObserved>Number(prior?.maxNoProgressObserved||0)||proof.retryCeilingExceeded!==Boolean(prior?.retryCeilingExceeded)||proof.noProgressCeilingExceeded!==Boolean(prior?.noProgressCeilingExceeded)||proof.acceptedProgressRegression!==Boolean(prior?.acceptedProgressRegression)||proof.stageSequenceBreach!==Boolean(prior?.stageSequenceBreach);
  if(shouldAppend){
    const previous=proof.events.at(-1)?.eventSha256||null;
    const event={seq:proof.events.length+1,at:timestamp,kind:!prior?"S0-claimed":completing?"S30-completion":contextEstablished?"S0-intake-bound":"state-observation",stage,status:nextState.status||null,beforeJobProjectionSha256:beforeSha,afterJobProjectionSha256:afterSha,prevEventSha256:previous,engine:engine?{manifestCommit:engine.manifestCommit,universalFilesSha256:engine.universalFilesSha256,manifestAligned:engine.manifestAligned}:null,contextId:context?.contextId||null,maxRetriesObserved:proof.maxRetriesObserved,maxNoProgressObserved:proof.maxNoProgressObserved,retryCeilingExceeded:proof.retryCeilingExceeded===true,noProgressCeilingExceeded:proof.noProgressCeilingExceeded===true,acceptedProgressRegression:proof.acceptedProgressRegression===true,stageSequenceBreach:proof.stageSequenceBreach===true};
    if(closeValidation){
      event.closeValidation={
        status:"canonical-s30-validated",
        assemblyRunId:closeValidation.assemblyRunId||null,
        finalSha256:closeValidation.final?.sha256||null,
        projectCloseSha256:closeValidation.projectCloseSha256||null,
        deliveryCompleteSha256:closeValidation.deliveryCompleteSha256||null,
      };
    }
    event.eventSha256=eventDigest(event); proof.events.push(event);
  }
  proof.lastJobProjectionSha256=afterSha;
  if(closeValidation){
    proof.closeValidation={status:"canonical-s30-validated",assemblyRunId:closeValidation.assemblyRunId||null,finalSha256:closeValidation.final?.sha256||null,projectCloseSha256:closeValidation.projectCloseSha256||null,deliveryCompleteSha256:closeValidation.deliveryCompleteSha256||null,validatedAt:timestamp};
    proof.sealSha256=proofSealDigest(proof);
  }
  return proof;
}

export function validateProductionProofJob(job,{requirements={}}={}){
  const errors=[], proof=job?.state?.productionProof;
  if(!isRealProductionProofCandidate(job)) errors.push("job is synthetic, fixture, qualification, or lacks a real episode identity");
  if(!proof||proof.schemaVersion!==PRODUCTION_PROOF_SCHEMA_VERSION) errors.push("prospective production proof is missing or has the wrong schema");
  if(proof){
    if(proof.evidenceClass!=="real-production-candidate"||proof.episode!==job.episode||proof.jobId!==job.jobId) errors.push("proof identity is foreign or non-production");
    if(job.state?.status!=="completed") errors.push("job is not durably completed");
    if(productionJobProjectionSha256(job)!==proof.lastJobProjectionSha256) errors.push("completed job changed after its final proof observation");
    if(!SHA256_RE.test(String(proof.sealSha256||""))||proofSealDigest(proof)!==proof.sealSha256) errors.push("completed production proof seal is missing or invalid");
    let previous=null;
    for(let i=0;i<(proof.events||[]).length;i++){
      const event=proof.events[i];
      if(event.seq!==i+1||event.prevEventSha256!==previous||eventDigest(event)!==event.eventSha256){errors.push("proof event hash chain is invalid");break;}
      previous=event.eventSha256;
    }
    if(proof.events?.[0]?.kind!=="S0-claimed") errors.push("S0 supervisor/intake observation is missing");
    const intakeBoundIndex=(proof.events||[]).findIndex(event=>(event.kind==="S0-claimed"||event.kind==="S0-intake-bound")&&event.contextId===proof.context?.contextId);
    const s01Index=(proof.events||[]).findIndex(event=>event.stage==="S01");
    if(intakeBoundIndex<0||s01Index<0||intakeBoundIndex>s01Index) errors.push("S0 intake/context identity was not bound before S01 production progress");
    const missingStages=PRODUCTION_PROOF_STAGE_IDS.filter(id=>!proof.stagesObserved?.includes(id));
    if(missingStages.length) errors.push(`stage proof is incomplete: ${missingStages.join(",")}`);
    if(proof.stageSequenceBreach||proof.acceptedProgressRegression||JSON.stringify(proof.stagesObserved||[])!==JSON.stringify(PRODUCTION_PROOF_STAGE_IDS)) errors.push("accepted production progress regressed or did not traverse S01-S30 in canonical order");
    const completionFinalSha=job.state?.completion?.finalMp4Sha256,
      completionProjectCloseSha=job.state?.completion?.projectClose?.sha256,
      completionDeliveryCompleteSha=job.state?.completion?.deliveryComplete?.sha256,
      terminalClose=proof.events?.at(-1)?.closeValidation;
    if(proof.events?.at(-1)?.kind!=="S30-completion"||proof.closeValidation?.status!=="canonical-s30-validated"||
      !SHA256_RE.test(String(proof.closeValidation?.finalSha256||""))||proof.closeValidation?.finalSha256!==completionFinalSha||terminalClose?.finalSha256!==completionFinalSha||
      !SHA256_RE.test(String(proof.closeValidation?.projectCloseSha256||""))||proof.closeValidation?.projectCloseSha256!==completionProjectCloseSha||terminalClose?.projectCloseSha256!==completionProjectCloseSha||
      !SHA256_RE.test(String(proof.closeValidation?.deliveryCompleteSha256||""))||proof.closeValidation?.deliveryCompleteSha256!==completionDeliveryCompleteSha||terminalClose?.deliveryCompleteSha256!==completionDeliveryCompleteSha)
      errors.push("canonical S30 close validation is missing or does not match the immutable completion final/project-close/delivery bindings");
    if(Number(proof.continuityBreaches||0)!==0) errors.push("manual-state continuity is not clean");
    if(proof.sourceDrift||proof.engine?.manifestAligned!==true||!COMMIT_RE.test(String(proof.engine?.manifestCommit||""))||!SHA256_RE.test(String(proof.engine?.universalFilesSha256||""))||!SHA256_RE.test(String(proof.engine?.manifestUniversalFilesSha256||""))) errors.push("universal engine/source identity is missing, unpinned, or drifted");
    if(proof.contextDrift||!proof.context?.contextId) errors.push("episode context identity is missing or drifted");
    if(proof.retryCeilingExceeded) errors.push("bounded supervisor retry ceiling was exceeded");
    if(!proof.policy||proof.maxRetriesObserved>proof.policy.retryLimit) errors.push("retry policy evidence is missing or unbounded");
    if(proof.noProgressCeilingExceeded||!proof.policy||proof.maxNoProgressObserved>proof.policy.noProgressLimit) errors.push("bounded supervisor no-progress ceiling was exceeded");
    if(!job.state?.completion?.deliveryComplete?.sha256||!SHA256_RE.test(String(job.state.completion.deliveryComplete.sha256))||!SHA256_RE.test(String(job.state.completion?.projectClose?.sha256||""))) errors.push("immutable S30 completion bindings are missing");
  }
  return {ok:errors.length===0,errors,jobId:job?.jobId||null,episode:job?.episode||null,contextId:proof?.context?.contextId||null,engineCommit:proof?.engine?.manifestCommit||null,engineFingerprint:proof?.engine?.universalFilesSha256||null,completedAt:job?.state?.completion?.completedAt||proof?.closeValidation?.validatedAt||null,proof};
}

export function evaluateExactRealEpisodeProof(jobs,currentEngine,{episode,channelName,validator=validateProductionProofJob}={}){
  const expectedEpisode=String(episode||"").toUpperCase(), expectedChannel=String(channelName||"");
  if(!/^EP\d{3,}$/.test(expectedEpisode)) throw new Error("exact real-episode proof requires an EP### episode identity");
  if(!expectedChannel.trim()) throw new Error("exact real-episode proof requires a channel name");
  const checked=(jobs||[]).filter(job=>String(job?.episode||"").toUpperCase()===expectedEpisode).map(job=>{
    const result=validator(job), errors=[...(result?.errors||[])];
    const proofChannel=String(result?.proof?.context?.channel||"");
    const currentEngineMatch=Boolean(result?.ok&&currentEngine?.manifestAligned===true&&currentEngine?.universalFilesSha256&&result.engineFingerprint===currentEngine.universalFilesSha256&&result.engineCommit===currentEngine.manifestCommit);
    const channelMatch=proofChannel===expectedChannel;
    if(result?.ok&&!currentEngineMatch) errors.push(`valid ${expectedEpisode} proof belongs to a different protected engine revision`);
    if(result?.ok&&!channelMatch) errors.push(`valid ${expectedEpisode} proof belongs to a different channel; acceptance requires ${expectedChannel}`);
    return {result,ok:Boolean(result?.ok&&currentEngineMatch&&channelMatch),errors,proofChannel,currentEngineMatch,channelMatch};
  });
  const passed=checked.find(row=>row.ok);
  return {
    ok:Boolean(passed),episode:expectedEpisode,channelName:expectedChannel,
    checked:checked.map(row=>({jobId:row.result?.jobId||null,ok:row.ok,errors:row.errors,channel:row.proofChannel||null,engineCommit:row.result?.engineCommit||null,engineFingerprint:row.result?.engineFingerprint||null})),
    passed:passed?{jobId:passed.result.jobId,contextId:passed.result.contextId,channel:passed.proofChannel,engineCommit:passed.result.engineCommit,engineFingerprint:passed.result.engineFingerprint}:null,
  };
}

export function loadCompletedProductionJobs(root){
  const completed=path.join(root,"production","completed"); if(!fs.existsSync(completed)) return [];
  return fs.readdirSync(completed,{withFileTypes:true}).filter(entry=>entry.isDirectory()&&!entry.name.startsWith(".")).sort((a,b)=>a.name.localeCompare(b.name)).flatMap(entry=>{
    const file=path.join(completed,entry.name,"job.json");
    try{return fs.existsSync(file)?[readJson(file)]:[];}catch{return [];}
  });
}
