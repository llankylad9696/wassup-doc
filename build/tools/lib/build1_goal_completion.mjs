import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {evaluateExactRealEpisodeProof,loadCompletedProductionJobs,readProductionEngineIdentity} from "./production_proof.mjs";
import {verifyHostStartAcceptanceReceipt} from "./host_start_continuity.mjs";
import {validateOperatorUiAdoptionReceipt} from "./operator_ui_adoption.mjs";
import {verifyHostedExactHeadAcceptanceReceipt} from "./hosted_exact_head_acceptance.mjs";
import {verifyChannelPerformanceAcceptance} from "./channel_performance_acceptance.mjs";
import {ARCHIVE_ATLAS_ACCEPTANCE_RELATIVE,verifyArchiveAtlasPortabilityAcceptance} from "./archive_atlas_portability_acceptance.mjs";

export const BUILD1_GOAL_COMPLETION_GATE = "build1-full-goal-completion-v1";
export const BUILD1_GOAL_COMPLETION_GUARD = "BUILD1_GOAL_COMPLETION_GUARD_V1";
export const BUILD1_GOAL_COMPLETION_MARKER_PREFIX = "BUILD1_GOAL_COMPLETION_CONFIRMED:";
export const BUILD1_REAL_CHANNEL_NAME = "Grocery Verdict";
const SHA256_RE=/^[a-f0-9]{64}$/i;
const EXPECTED_FIXTURE_EPISODES=Object.freeze(Array.from({length:5},(_,index)=>`EP${String(901+index).padStart(3,"0")}`));
const EXPECTED_FAULTS=Object.freeze(["provider-429","provider-timeout","stale-cache","interrupted-checkpoint","worker-restart"]);
const RESTART_EPISODES=Object.freeze([EXPECTED_FIXTURE_EPISODES[1],EXPECTED_FIXTURE_EPISODES[3],EXPECTED_FIXTURE_EPISODES[4]]);
const CONCURRENT_EPISODES=Object.freeze([EXPECTED_FIXTURE_EPISODES[1],EXPECTED_FIXTURE_EPISODES[2]]);
const DEGRADE_EPISODE=EXPECTED_FIXTURE_EPISODES.at(-1);
const ACCEPTANCE_ROOT=path.join("build","runtime","acceptance","build1-goal");
const REAL_CANARY_EPISODE=`EP${String(2).padStart(3,"0")}`;
export const BUILD1_GOAL_REQUIRED_ROWS=Object.freeze([
  "protected-engine-current",
  "ep901-ep905-restart-fault-concurrency",
  "hosted-exact-head-full-five",
  "real-ep002-s0-s30",
  "operator-ui-usable-end-state",
  "host-start-continuity",
  "archive-atlas-ep777-portability",
  "ctr-avd-learning-integration",
]);

// Runtime receipts are evidence envelopes, not completion authority. A model or operator can write
// JSON and hash arbitrary local files, so status/check strings inside such a receipt cannot prove
// the semantic acceptance condition they name. Each acceptance kind must eventually register a
// code-owned deterministic verifier that recomputes its condition from authoritative state. Until
// then the whole-goal gate remains deliberately incomplete rather than allowing self-attestation.
const DETERMINISTIC_ACCEPTANCE_VERIFIERS=Object.freeze({
  "host-start-continuity-proof":verifyHostStartAcceptanceReceipt,
  "operator-ui-usable-end-state":(root,{doc,head})=>validateOperatorUiAdoptionReceipt({root,receipt:doc,head}),
  "hosted-exact-head-full-five":(root,{doc,head})=>verifyHostedExactHeadAcceptanceReceipt(root,{doc,head,phase1Validator:receipt=>validatePhase1GoalReceipt(receipt,{head})}),
  "ctr-avd-learning-integration":(root,{doc,head})=>{
    const checked=verifyChannelPerformanceAcceptance(root,{doc,head}), failures=[...(checked?.failures||[])];
    if(doc?.channelName!==BUILD1_REAL_CHANNEL_NAME) failures.push(`CTR/AVD acceptance receipt must belong to ${BUILD1_REAL_CHANNEL_NAME}`);
    if(checked?.live?.channelName!==BUILD1_REAL_CHANNEL_NAME) failures.push(`live CTR/AVD evidence must belong to ${BUILD1_REAL_CHANNEL_NAME}`);
    return {...checked,ok:failures.length===0,failures};
  },
});

const stable=value=>{
  if(Array.isArray(value)) return value.map(stable);
  if(value&&typeof value==="object") return Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])]));
  return value;
};
const sha=value=>crypto.createHash("sha256").update(value).digest("hex");
const fileSha=file=>sha(fs.readFileSync(file));
const norm=value=>String(value||"").replaceAll("\\","/");
function readJson(file){return JSON.parse(fs.readFileSync(file,"utf8").replace(/^\uFEFF/,""));}
function gitHead(root){
  const result=spawnSync("git",["-c",`safe.directory=${path.resolve(root)}`,"rev-parse","HEAD"],{cwd:root,encoding:"utf8",windowsHide:true,shell:false});
  return result.status===0?String(result.stdout||"").trim().toLowerCase():null;
}
function row(id,ok,detail,evidence={}){return {id,ok:ok===true,detail:String(detail||""),evidence:stable(evidence)};}
function exactSet(values,expected){return JSON.stringify([...new Set(values)].sort())===JSON.stringify([...expected].sort());}
const exactIdentity=value=>norm(value).trim().toLowerCase();
const validSha256=value=>SHA256_RE.test(String(value||""));
const RESTART_BOUNDARIES=new Map([
  [EXPECTED_FIXTURE_EPISODES[1],Object.freeze({afterStage:"S09",stopBefore:"S10"})],
  [EXPECTED_FIXTURE_EPISODES[3],Object.freeze({afterStage:"S25",stopBefore:"S26"})],
  [EXPECTED_FIXTURE_EPISODES[4],Object.freeze({afterStage:"S15",stopBefore:"S16"})],
]);
function restartProofPass(proof,episode){
  const expected=RESTART_BOUNDARIES.get(episode);
  return Boolean(expected&&proof?.status==="PASS"&&proof?.freshProcessProof===true&&proof?.afterStage===expected.afterStage&&proof?.stopBefore===expected.stopBefore&&
    String(proof?.path||"").trim()&&validSha256(proof?.sha256));
}
function mechanismProofPass(fault,{restartProof=null}={}){
  if(fault?.type==="worker-restart") return Boolean(restartProofPass(fault?.restartProof,DEGRADE_EPISODE)&&fault?.restartProof?.sha256===restartProof?.sha256&&fault?.restartProof?.path===restartProof?.path);
  const proof=fault?.mechanismProof;
  return Boolean((proof?.status==="PASS"||proof?.status==="PROVEN")&&String(proof?.path||"").trim()&&validSha256(proof?.sha256));
}
function validateConcurrencyPacket(concurrency,failures){
  const canonicalEpisodes=Array.isArray(concurrency?.canonicalEpisodes)?concurrency.canonicalEpisodes.map(String):[];
  if(concurrency?.status!=="PASS"||concurrency?.isolatedWorkspaceProof!==true||canonicalEpisodes.length!==2||!exactSet(canonicalEpisodes,CONCURRENT_EPISODES)) {
    failures.push("reserved two-row isolated concurrency packet is incomplete");
    return;
  }
  const workspaces=Array.isArray(concurrency?.workspaces)?concurrency.workspaces:[];
  const roots=workspaces.map(row=>exactIdentity(row?.root)).filter(Boolean), dataDirs=workspaces.map(row=>exactIdentity(row?.dataDir)).filter(Boolean);
  if(workspaces.length!==2||roots.length!==2||dataDirs.length!==2||new Set(roots).size!==2||new Set(dataDirs).size!==2) {
    failures.push("reserved two-row concurrency workspace/dataDir isolation proof is incomplete");
  }
  const rows=Array.isArray(concurrency?.rows)?concurrency.rows:[];
  const rowEpisodes=rows.map(row=>String(row?.canonicalEpisode||"").toUpperCase());
  if(rows.length!==2||!exactSet(rowEpisodes,CONCURRENT_EPISODES)) failures.push("reserved two-row concurrency child identity packet is incomplete");
  const overlap=concurrency?.temporalOverlapProof;
  const overlapRows=Array.isArray(overlap?.rows)?overlap.rows:[];
  const overlapEpisodes=overlapRows.map(row=>String(row?.canonicalEpisode||"").toUpperCase());
  if(overlap?.status!=="PASS"||overlapRows.length!==2||!exactSet(overlapEpisodes,CONCURRENT_EPISODES)) {
    failures.push("reserved two-row real temporal overlap is not machine-proven");
    return;
  }
  const validWindow=row=>Number.isInteger(Number(row?.pid))&&Number(row.pid)>0&&String(row?.processToken||"").trim()&&row?.observedChildWindow===true&&
    Number.isFinite(Number(row?.startedAtMs))&&Number.isFinite(Number(row?.finishedAtMs))&&Number(row.finishedAtMs)>Number(row.startedAtMs);
  if(!overlapRows.every(validWindow)) failures.push("reserved concurrency child lifetime/process identity proof is malformed");
  const pids=overlapRows.map(row=>Number(row.pid)), tokens=overlapRows.map(row=>String(row.processToken||""));
  if(new Set(pids).size!==2||new Set(tokens).size!==2) failures.push("reserved concurrency children do not have distinct PID/processToken identities");
  const recomputedOverlap=Math.min(...overlapRows.map(row=>Number(row.finishedAtMs)))-Math.max(...overlapRows.map(row=>Number(row.startedAtMs)));
  if(!(recomputedOverlap>0)||Number(overlap?.overlapMs)!==recomputedOverlap) failures.push("reserved two-row overlapMs is zero, stale, or inconsistent with child lifetimes");
  for(const episode of CONCURRENT_EPISODES){
    const row=rows.find(candidate=>String(candidate?.canonicalEpisode||"").toUpperCase()===episode);
    const proofRow=overlapRows.find(candidate=>String(candidate?.canonicalEpisode||"").toUpperCase()===episode);
    const window=row?.processWindow;
    if(!row||!proofRow||Number(row?.pid)!==Number(proofRow.pid)||String(row?.processToken||"")!==String(proofRow.processToken||"")||
      window?.observedChildWindow!==true||Number(window?.startedAtMs)!==Number(proofRow.startedAtMs)||Number(window?.finishedAtMs)!==Number(proofRow.finishedAtMs)) {
      failures.push(`${episode} concurrency row is stale or not bound to its observed final child process window`);
    }
  }
}

export function validatePhase1GoalReceipt(receipt,{head=null}={}){
  const failures=[];
  if(!receipt||receipt.schemaVersion!==1) failures.push("phase1 receipt missing or wrong schema");
  if(receipt?.status!=="PASS") failures.push("phase1 orchestrator has not passed");
  if(head&&String(receipt?.gitHead||"").toLowerCase()!==String(head).toLowerCase()) failures.push("phase1 receipt is not bound to current exact HEAD");
  const sequential=Array.isArray(receipt?.sequential)?receipt.sequential:[];
  const episodes=sequential.map(entry=>String(entry?.canonicalEpisode||"").toUpperCase());
  if(sequential.length!==5||!exactSet(episodes,EXPECTED_FIXTURE_EPISODES)||sequential.some(entry=>entry?.status!=="PASS")) failures.push("reserved sequential full-five terminal packet is incomplete");
  for(const episode of RESTART_EPISODES){
    const entry=sequential.find(candidate=>String(candidate?.canonicalEpisode||"").toUpperCase()===episode);
    if(!restartProofPass(entry?.restartProof,episode)) failures.push(`${episode} fresh-process restart proof is missing, stale, or malformed`);
  }
  const degrade=sequential.find(candidate=>String(candidate?.canonicalEpisode||"").toUpperCase()===DEGRADE_EPISODE);
  const faults=Array.isArray(degrade?.faults)?degrade.faults:[];
  const faultTypes=faults.map(fault=>String(fault?.type||""));
  if(faults.length!==EXPECTED_FAULTS.length||!exactSet(faultTypes,EXPECTED_FAULTS)) failures.push("degradation fixture complete five-fault matrix is missing or duplicated");
  for(const type of EXPECTED_FAULTS){
    const fault=faults.find(candidate=>candidate?.type===type);
    if(!fault||!mechanismProofPass(fault,{restartProof:degrade?.restartProof})) failures.push(`degradation fixture ${type} mechanism/recovery proof is missing`);
  }
  validateConcurrencyPacket(receipt?.concurrency,failures);
  return {ok:failures.length===0,failures};
}
function phase1Receipt(root){
  const explicit=path.join(root,ACCEPTANCE_ROOT,"phase1-orchestration-receipt.json");
  if(fs.existsSync(explicit)) return {file:explicit,doc:readJson(explicit)};
  const parent=path.join(root,"build","qualification","build1-multi-context-s0-s30-v1","phase1-orchestrator");
  if(!fs.existsSync(parent)) return null;
  const candidates=[];
  const walk=dir=>{
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      const file=path.join(dir,entry.name);
      if(entry.isDirectory()) walk(file);
      else if(entry.isFile()&&entry.name==="phase1-orchestration-receipt.json"){
        try{const doc=readJson(file);candidates.push({file,doc,at:Date.parse(doc.finishedAt||doc.startedAt||0)||0});}catch{/* malformed evidence is simply inadmissible */}
      }
    }
  };
  walk(parent);
  candidates.sort((a,b)=>b.at-a.at||a.file.localeCompare(b.file));
  return candidates[0]||null;
}

export function validateBuild1AcceptanceReceipt(root,relative,{kind,head}={}){
  const file=path.join(root,...relative.split("/"));
  if(!fs.existsSync(file)) return {ok:false,failures:[`${relative} is missing`]};
  let doc;
  try{doc=readJson(file);}catch(error){return {ok:false,failures:[`${relative} is unreadable: ${error.message}`]};}
  const failures=[];
  if(doc.schemaVersion!==1||doc.status!=="PASS") failures.push(`${relative} is not a PASS schema-1 acceptance receipt`);
  if(kind&&doc.kind!==kind) failures.push(`${relative} has the wrong acceptance kind`);
  if(head&&String(doc.gitHead||"").toLowerCase()!==String(head).toLowerCase()) failures.push(`${relative} is not bound to current exact HEAD`);
  const checks=Array.isArray(doc.checks)?doc.checks:[];
  if(!checks.length||checks.some(check=>check?.status!=="PASS")) failures.push(`${relative} does not contain an all-PASS deterministic check set`);
  const evidence=Array.isArray(doc.evidence)?doc.evidence:[];
  if(!evidence.length) failures.push(`${relative} has no hash-bound evidence`);
  for(const item of evidence){
    const declared=String(item?.path||"");
    const expected=String(item?.sha256||"").toLowerCase();
    if(!declared||path.isAbsolute(declared)||declared.split(/[\\/]+/).includes("..")||!SHA256_RE.test(expected)){failures.push(`${relative} has malformed evidence binding`);continue;}
    const bound=path.join(root,...declared.split(/[\\/]+/));
    if(!fs.existsSync(bound)||!fs.statSync(bound).isFile()||fileSha(bound)!==expected) failures.push(`${relative} evidence is stale or missing: ${declared}`);
  }
  if(kind&&!Object.prototype.hasOwnProperty.call(DETERMINISTIC_ACCEPTANCE_VERIFIERS,kind)) {
    failures.push(`${relative} has no registered deterministic verifier for acceptance kind ${kind}; self-attested PASS receipts are non-authoritative`);
  } else if(kind) {
    try {
      const verified=DETERMINISTIC_ACCEPTANCE_VERIFIERS[kind](root,{doc,head});
      if(!verified?.ok) failures.push(...(verified?.failures||[`${relative} deterministic verifier failed`]));
    } catch(error) { failures.push(`${relative} deterministic verifier failed: ${error.message}`); }
  }
  return {ok:failures.length===0,failures,doc,file:norm(path.relative(root,file))};
}

function registryState(root){
  try{return readJson(path.join(root,"build","audit","production_readiness_registry.json"));}catch{return null;}
}
function stateAtLeast(registry,id,allowed){return allowed.includes(String(registry?.capabilities?.[id]?.state||""));}
export function evaluateBuild1RealEp002Proof(jobs,currentEngine,{validator,channelName=BUILD1_REAL_CHANNEL_NAME}={}){
  const result=evaluateExactRealEpisodeProof(jobs,currentEngine,{episode:REAL_CANARY_EPISODE,channelName,...(validator?{validator}:{})});
  if(!result.ok||!result.passed?.jobId)return result;
  const selected=(jobs||[]).filter(job=>job?.jobId===result.passed.jobId&&String(job?.episode||"").toUpperCase()===REAL_CANARY_EPISODE);
  const proofSealSha256=selected.length===1&&validSha256(selected[0]?.state?.productionProof?.sealSha256)?String(selected[0].state.productionProof.sealSha256).toLowerCase():null;
  if(!proofSealSha256){
    const checked=(result.checked||[]).map(row=>row.jobId===result.passed.jobId?{...row,errors:[...(row.errors||[]),"selected Grocery Verdict EP002 proof is not uniquely bound to a valid production-proof seal"]}:row);
    return {...result,ok:false,checked,passed:null};
  }
  return {...result,passed:{...result.passed,proofSealSha256}};
}

export function finalizeBuild1GoalCompletion(rows,{head}={}){
  const normalized=rows.map(entry=>({id:String(entry.id),ok:entry.ok===true,detail:String(entry.detail||""),evidence:stable(entry.evidence||{})}));
  const rowIds=normalized.map(entry=>entry.id), rowSetExact=JSON.stringify(rowIds)===JSON.stringify(BUILD1_GOAL_REQUIRED_ROWS);
  const headExact=/^[a-f0-9]{40}$/i.test(String(head||""));
  const complete=headExact&&rowSetExact&&normalized.every(entry=>entry.ok);
  const proof={gate:BUILD1_GOAL_COMPLETION_GATE,head:head||null,rows:normalized};
  const digest=sha(JSON.stringify(stable(proof)));
  return {
    schemaVersion:1,
    gate:BUILD1_GOAL_COMPLETION_GATE,
    guard:BUILD1_GOAL_COMPLETION_GUARD,
    status:complete?"COMPLETE":"INCOMPLETE",
    complete,
    currentHead:head||null,
    marker:complete?`${BUILD1_GOAL_COMPLETION_MARKER_PREFIX}${digest}`:null,
    firstUnmet:normalized.find(entry=>!entry.ok)?.id||(!rowSetExact?BUILD1_GOAL_REQUIRED_ROWS.find((id,index)=>rowIds[index]!==id)||"goal-row-set-invalid":(!headExact?"protected-engine-current":null)),
    rows:normalized,
    proofSha256:digest,
    truthBoundary:"Only this deterministic all-row gate may authorize Chat On Steroids Goal Mode to stop the Wassup Doc Build-1 completion goal. Model NO_REPLY/goal-met output is never completion authority.",
  };
}

export function evaluateBuild1GoalCompletion({root=process.cwd(),archiveAcceptanceVerifier=verifyArchiveAtlasPortabilityAcceptance}={}){
  const head=gitHead(root);
  const rows=[];
  const engine=readProductionEngineIdentity(root);
  rows.push(row("protected-engine-current",Boolean(head&&engine?.manifestAligned===true&&engine?.manifestCommit===head),engine?.manifestAligned===true&&engine?.manifestCommit===head?"current HEAD matches protected engine manifest":"current protected engine is unaligned, unpinned, or not exact HEAD",{head,manifestCommit:engine?.manifestCommit||null}));

  const phase=phase1Receipt(root);
  const phaseCheck=phase?validatePhase1GoalReceipt(phase.doc,{head}):{ok:false,failures:["no canonical Phase-1 orchestration receipt found"]};
  rows.push(row("ep901-ep905-restart-fault-concurrency",phaseCheck.ok,phaseCheck.ok?"full-five, restart matrix, mechanism-level degradation faults, and reserved concurrency overlap are proven":phaseCheck.failures.join("; "),{receipt:phase?norm(path.relative(root,phase.file)):null,sha256:phase?fileSha(phase.file):null}));

  const hosted=validateBuild1AcceptanceReceipt(root,norm(path.join(ACCEPTANCE_ROOT,"hosted-exact-head.json")),{kind:"hosted-exact-head-full-five",head});
  rows.push(row("hosted-exact-head-full-five",hosted.ok,hosted.ok?"hosted exact-HEAD full-five acceptance is current":hosted.failures.join("; "),hosted.ok?{receipt:hosted.file,sha256:fileSha(path.join(root,...hosted.file.split("/")))}:{}));

  const ep002=evaluateBuild1RealEp002Proof(loadCompletedProductionJobs(root),engine);
  rows.push(row("real-ep002-s0-s30",ep002.ok,ep002.ok?`${BUILD1_REAL_CHANNEL_NAME} EP002 has valid prospective S0/S01-S30 proof on the exact current protected engine`:`no valid completed ${BUILD1_REAL_CHANNEL_NAME} EP002 proof exists on the exact current protected engine`,{checked:ep002.checked,passed:ep002.passed}));

  const registry=registryState(root);
  const operatorReceipt=validateBuild1AcceptanceReceipt(root,norm(path.join(ACCEPTANCE_ROOT,"operator-ui.json")),{kind:"operator-ui-usable-end-state",head});
  const operatorState=stateAtLeast(registry,"operator-read-model-ui",["TESTED","PRODUCTION_PROVEN","MEASURED","CLOSED"]);
  rows.push(row("operator-ui-usable-end-state",operatorState&&operatorReceipt.ok,operatorState&&operatorReceipt.ok?"operator projection/guarded-command UI has deterministic acceptance evidence":`${operatorState?"":"operator-read-model-ui lifecycle is not TESTED or stronger; "}${operatorReceipt.ok?"":operatorReceipt.failures.join("; ")}`,{lifecycle:registry?.capabilities?.["operator-read-model-ui"]?.state||null}));

  const startupReceipt=validateBuild1AcceptanceReceipt(root,norm(path.join(ACCEPTANCE_ROOT,"host-start-continuity.json")),{kind:"host-start-continuity-proof",head});
  rows.push(row("host-start-continuity",startupReceipt.ok,startupReceipt.ok?"installed startup path has an observed launch/reconcile proof":startupReceipt.failures.join("; ")));

  let archiveReceipt;
  if(!startupReceipt.ok) archiveReceipt={ok:false,failures:["Archive Atlas portability requires verified genuine host-start continuity first"]};
  else try{archiveReceipt=archiveAcceptanceVerifier(root,{head,notBefore:startupReceipt.doc.acceptedAt});}catch(error){archiveReceipt={ok:false,failures:[`Archive Atlas portability verifier failed: ${error.message}`]};}
  const archiveFile=path.join(root,...ARCHIVE_ATLAS_ACCEPTANCE_RELATIVE.split("/"));
  rows.push(row("archive-atlas-ep777-portability",archiveReceipt?.ok===true,archiveReceipt?.ok===true?"fresh non-Grocery Archive Atlas EP777 ProfilePack canary is exact-HEAD/current-engine bound":(archiveReceipt?.failures||["Archive Atlas EP777 portability is not proven"]).join("; "),archiveReceipt?.ok===true&&fs.existsSync(archiveFile)?{receipt:ARCHIVE_ATLAS_ACCEPTANCE_RELATIVE,sha256:fileSha(archiveFile),workspace:norm(archiveReceipt.archiveRoot||archiveReceipt.receipt?.archiveWorkspace||"")} : {}));

  const learningReceipt=validateBuild1AcceptanceReceipt(root,norm(path.join(ACCEPTANCE_ROOT,"ctr-avd-learning.json")),{kind:"ctr-avd-learning-integration",head});
  const learningState=stateAtLeast(registry,"adaptive-creative-director",["TESTED","PRODUCTION_PROVEN","MEASURED","CLOSED"]);
  rows.push(row("ctr-avd-learning-integration",learningState&&learningReceipt.ok,learningState&&learningReceipt.ok?`${BUILD1_REAL_CHANNEL_NAME} performance learning ingestion, attribution, durable reduction and future-decision consumption are accepted`:`${learningState?"":"adaptive-creative-director lifecycle is not TESTED or stronger; "}${learningReceipt.ok?"":learningReceipt.failures.join("; ")}`,{lifecycle:registry?.capabilities?.["adaptive-creative-director"]?.state||null,channel:learningReceipt.ok?BUILD1_REAL_CHANNEL_NAME:null}));

  return finalizeBuild1GoalCompletion(rows,{head});
}
