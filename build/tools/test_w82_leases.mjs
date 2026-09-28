#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {performance} from "node:perf_hooks";
import {
  capabilityLeasePath,
  getOrProbeCapability,
  getOrProbeProviderLease,
  readCapabilityLease,
  writeCapabilityLease,
} from "./lib/capability_lease.mjs";
import {assertProductionModeMatchesEpisode,resolveEpisodeAuthority,resolveLaneEpisodeAuthority} from "./lib/episode_arbitration.mjs";
import {episodeFrom} from "./lib/stage_journal.mjs";
import {AutopilotSupervisor,packageFailure,startupFailureDisposition} from "./lib/autopilot_supervisor.mjs";
import {runChannelDoctor} from "./channel_doctor.mjs";
import {createAutopilotExecutor} from "./autopilot.mjs";
import {jobStoreDirectory,jobDirectoryForEpisode,jobStructureFile,completedJobDirectoryForEpisode,jobWorkOrderFile} from "./lib/job_store.mjs";
import {resolveWorkflowInputs} from "./lib/autopilot_supervisor.mjs";
import {computeStageInputFingerprint} from "./lib/stage_input_fingerprint.mjs";
import {environmentFingerprint} from "./lib/failure_policy.mjs";

const roots=[];
const temp=label=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),`w82-${label}-`));roots.push(root);return root;};
const write=(root,relative,value)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2));return file;};
const copySupervisorPolicy=root=>{
  for(const relative of ["production/SUPERVISOR_POLICY.json","build/schemas/creative_author_policy.schema.json","build/config/llm_routing.json"]){
    const target=path.join(root,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(process.cwd(),relative),target);
  }
  return JSON.parse(fs.readFileSync(path.join(root,"production/SUPERVISOR_POLICY.json"),"utf8"));
};
const pause=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);
const episodeId=n=>`EP${String(n).padStart(3,"0")}`;
const now=new Date("2026-09-26T03:00:00.000Z"), fingerprint="a".repeat(64), changedFingerprint="b".repeat(64);
const fixtureProbeNow=()=>now;

try {
  {
    const root=temp("capability");let probes=0;
    const probe=()=>{probes+=1;return {status:"PASS",probeId:probes};};
    const first=getOrProbeCapability({root,kind:"startup-maintenance",fingerprint,ttlSeconds:60,probe,now});
    assert.equal(first.status,"probed");
    const reused=getOrProbeCapability({root,kind:"startup-maintenance",fingerprint,ttlSeconds:60,probe,now:new Date(now.getTime()+1000)});
    assert.equal(reused.status,"reused");assert.equal(probes,1,"a restart reuses a current dependency lease");
    const changed=getOrProbeCapability({root,kind:"startup-maintenance",fingerprint:changedFingerprint,ttlSeconds:60,probe,now:new Date(now.getTime()+2000)});
    assert.equal(changed.status,"probed");assert.equal(probes,2,"a changed dependency fingerprint forces a probe");
    const expired=getOrProbeCapability({root,kind:"startup-maintenance",fingerprint:changedFingerprint,ttlSeconds:60,probe,now:new Date(now.getTime()+62_000)});
    assert.equal(expired.status,"probed");assert.equal(probes,3,"an expired TTL forces a probe");
    fs.writeFileSync(capabilityLeasePath(root,"startup-maintenance"),"{unreadable");
    assert.throws(()=>readCapabilityLease(root,"startup-maintenance",changedFingerprint,now),/unreadable/,"an unreadable lease fails closed");
    fs.rmSync(capabilityLeasePath(root,"startup-maintenance"));
    const missingHash=getOrProbeCapability({root,kind:"startup-maintenance",fingerprint,ttlSeconds:60,probe,now});
    const leaseFile=capabilityLeasePath(root,"startup-maintenance"),lease=JSON.parse(fs.readFileSync(leaseFile,"utf8"));
    delete lease.resultSha256;fs.writeFileSync(leaseFile,JSON.stringify(lease));
    assert.throws(()=>readCapabilityLease(root,"startup-maintenance",fingerprint,now),/result hash mismatch/,"leases without their integrity binding fail closed");
    assert.equal(missingHash.status,"probed");
  }

  {
    const root=temp("provider");let sharedCalls=0,otherCalls=0;
    let probeClock=now;
    const probeNow=()=>probeClock;
    const pass=await getOrProbeProviderLease({root,provider:"fixture-archive",fingerprint,ttlSeconds:14_400,now,probeNow,probe:async()=>{sharedCalls+=1;return {ok:true,shape:"query.general.sitename"};}});
    assert.equal(pass.status,"probed");
    const acrossStage=await getOrProbeProviderLease({root,provider:"fixture-archive",fingerprint,ttlSeconds:14_400,now:new Date(now.getTime()+1000),probeNow,probe:async()=>{sharedCalls+=1;return {ok:true};}});
    assert.equal(acrossStage.status,"reused");assert.equal(sharedCalls,1,"S08/S12/S14 share one provider-health lease");
    await getOrProbeProviderLease({root,provider:"fixture-video",fingerprint,ttlSeconds:14_400,now,probeNow:fixtureProbeNow,probe:async()=>{otherCalls+=1;return {ok:true,shape:"fixture"};}});
    assert.equal(otherCalls,1,"provider health leases remain isolated by provider");
    let retryCalls=0;
    probeClock=now;
    const deferred=await getOrProbeProviderLease({root,provider:"fixture-rate",fingerprint,ttlSeconds:14_400,maxRetryMs:900_000,now,probeNow,probe:async()=>{retryCalls+=1;probeClock=new Date(now.getTime()+100);return {ok:false,status:429,error:"rate limit",retryAfterMs:5000};}});
    assert.equal(deferred.status,"deferred");assert.equal(deferred.result.deferClass,"rate-limit");
    assert.equal(Date.parse(deferred.result.observedAt),now.getTime()+100,"provider lease TTL starts when the probe response was observed");
    assert.equal(Date.parse(deferred.result.eligibleAt)-Date.parse(deferred.result.observedAt),5000,"the typed defer keeps its exact Retry-After eligibility");
    probeClock=new Date(now.getTime()+2000);
    const parked=await getOrProbeProviderLease({root,provider:"fixture-rate",fingerprint,ttlSeconds:14_400,maxRetryMs:900_000,now:new Date(now.getTime()+2000),probeNow,probe:async()=>{retryCalls+=1;return {ok:true};}});
    assert.equal(parked.status,"deferred");assert.equal(parked.reused,true);assert.equal(retryCalls,1,"a provider is not re-probed before its defer expires");
    probeClock=new Date(now.getTime()+5100);
    const eligible=await getOrProbeProviderLease({root,provider:"fixture-rate",fingerprint,ttlSeconds:14_400,maxRetryMs:900_000,now:new Date(now.getTime()+5100),probeNow,probe:async()=>{retryCalls+=1;return {ok:true,shape:"fixture"};}});
    assert.equal(eligible.status,"probed");assert.equal(retryCalls,2,"one probe becomes eligible after the stored defer");
    const capped=await getOrProbeProviderLease({root,provider:"fixture-long-retry",fingerprint,ttlSeconds:14_400,maxRetryMs:900_000,now,probeNow:fixtureProbeNow,probe:async()=>({ok:false,status:429,error:"rate limit",retryAfterMs:1_200_000})});
    assert.equal(Date.parse(capped.result.eligibleAt)-now.getTime(),900_000,"a long Retry-After remains within the W68/W77 provider circuit probe cap");
    for(const [provider,observed,expected] of [["fixture-quota",{ok:false,error:"daily quota exhausted"},"quota"],["fixture-transport",{ok:false,error:"socket timeout"},"transport"],["fixture-transport-status",{ok:false,status:503,error:"service unavailable"},"transport"]]){
      const result=await getOrProbeProviderLease({root,provider,fingerprint,ttlSeconds:60,now,probeNow:fixtureProbeNow,probe:async()=>observed});
      assert.equal(result.result.deferClass,expected,`${expected} remains a typed provider defer`);
    }
    const quotaFile=capabilityLeasePath(root,"provider-fixture-quota"),quotaLease=JSON.parse(fs.readFileSync(quotaFile,"utf8"));
    quotaLease.result.eligibleAt=new Date(Date.parse(quotaLease.expiresAt)+1000).toISOString();quotaLease.resultSha256=crypto.createHash("sha256").update(JSON.stringify(quotaLease.result)).digest("hex");fs.writeFileSync(quotaFile,JSON.stringify(quotaLease));
    assert.throws(()=>readCapabilityLease(root,"provider-fixture-quota",fingerprint,now),/defer lease is malformed/,"a defer cannot expire before its circuit eligibility time");
    const saved=readCapabilityLease(root,"provider-fixture-rate",fingerprint,new Date(now.getTime()+6000));
    assert.equal(saved.status,"current");
    let hardFailureCalls=0;
    for(let attempt=0;attempt<2;attempt++){
      const hardFailure=await getOrProbeProviderLease({root,provider:"fixture-auth",fingerprint,ttlSeconds:14_400,now:new Date(now.getTime()+attempt*1000),probeNow:fixtureProbeNow,probe:async()=>{hardFailureCalls+=1;return {ok:false,status:401,error:"credential rejected"};}});
      assert.equal(hardFailure.status,"fail","permanent credential failures stay a hard failure, not a health lease");
    }
    assert.equal(hardFailureCalls,2,"a prior 401 cannot suppress a later probe after credentials rotate under the same credential name");
    assert.equal(fs.existsSync(capabilityLeasePath(root,"provider-fixture-auth")),false,"only passes and typed cooldowns become provider leases");
  }

  {
    const root=temp("episode-idle");
    write(root,"build/episode_cursor.json",{schemaVersion:2,episode:null});
    write(root,"build/production_mode.json",{mode:"codex-only",episode:episodeId(2)});
    assert.deepEqual(resolveEpisodeAuthority(root,{source:"resume"}),{episode:null,authority:"idle",jobId:null},"an engine checkout with no channel remains idle despite stale mode metadata");
    assert.equal(episodeFrom(root),null);
    assert.throws(()=>resolveEpisodeAuthority(root,{explicit:episodeId(1),additionalExplicit:episodeId(2),source:"stage"}),/conflicting explicit/,"command and environment selectors cannot silently disagree");
    assert.throws(()=>assertProductionModeMatchesEpisode(episodeId(1),{episode:episodeId(2)}),/does not match current episode authority/,"a stale production-mode declaration cannot authorize an active episode");
    assert.deepEqual(assertProductionModeMatchesEpisode(null,{episode:episodeId(2)}),{episode:null,modeEpisode:episodeId(2)},"stale mode metadata cannot turn a neutral engine checkout into an episode");
  }
  {
    const root=temp("active-job"),episode=episodeId(1),jobId="job-001";
    write(root,"build/episode_cursor.json",{schemaVersion:2,episode});
    write(root,`production/jobs/${jobId}/job.json`,{jobId,episode,state:{status:"running"}});
    write(root,`production/reservations/${episode}/reservation.json`,{jobId,episode,status:"active"});
    const authority=resolveEpisodeAuthority(root,{source:"stage"});
    assert.equal(authority.episode,episode);assert.match(authority.authority,/active-job\+reservation\+cursor/);
    assert.throws(()=>resolveEpisodeAuthority(root,{explicit:episodeId(2),source:"lane"}),/does not match/);
  }
  {
    const root=temp("ambiguity");
    write(root,"build/episode_cursor.json",{schemaVersion:2,episode:null});
    write(root,"production/jobs/job-a/job.json",{jobId:"job-a",episode:episodeId(1),state:{status:"running"}});
    write(root,"production/jobs/job-b/job.json",{jobId:"job-b",episode:episodeId(2),state:{status:"running"}});
    assert.throws(()=>resolveEpisodeAuthority(root,{source:"resume"}),/ambiguous/);
    assert.throws(()=>resolveEpisodeAuthority(root,{jobId:"job-b",explicit:episodeId(2),source:"lane"}),/ambiguous/,"an exact lane selector cannot mask another active job");
  }
  {
    const root=temp("retired");
    const retiredEpisode=episodeId(2);
    write(root,"build/episode_cursor.json",{schemaVersion:2,episode:retiredEpisode});
    write(root,`production/reservations/${retiredEpisode}/reservation.json`,{jobId:"old-job",episode:retiredEpisode,status:"retired"});
    assert.throws(()=>resolveEpisodeAuthority(root,{source:"resume"}),/retired/);
  }
  {
    const root=temp("reservation-authority");
    write(root,`production/reservations/${episodeId(3)}/reservation.json`,{jobId:"reserved-003",episode:episodeId(3)});
    assert.equal(resolveEpisodeAuthority(root,{source:"resume"}).episode,episodeId(3),"a unique live reservation is an episode authority without a cursor");
    write(root,`production/reservations/${episodeId(4)}/reservation.json`,{jobId:"reserved-004",episode:episodeId(4)});
    assert.throws(()=>resolveEpisodeAuthority(root,{source:"resume"}),/ambiguous/,"multiple live reservations fail closed");
  }
  {
    const root=temp("completed-cursor"),jobId="closed-001",completedEpisode=episodeId(1),nextEpisode=episodeId(2);
    write(root,"build/episode_cursor.json",{schemaVersion:2,episode:completedEpisode,stage:{id:null,status:"COMPLETED"}});
    write(root,"build/production_mode.json",{mode:"codex-only",episode:nextEpisode});
    write(root,`production/reservations/${completedEpisode}/reservation.json`,{jobId,episode:completedEpisode});
    write(root,`production/completed/${jobId}/job.json`,{jobId,episode:completedEpisode,state:{status:"completed"}});
    assert.equal(resolveEpisodeAuthority(root,{source:"resume"}).authority,"idle","a completed cursor and its completed reservation are not current episode authority");
    assert.throws(()=>resolveEpisodeAuthority(root,{explicit:completedEpisode,source:"resume"}),/completed|retired/);
    assert.equal(resolveEpisodeAuthority(root,{explicit:nextEpisode,jobId:"new-002",source:"claim"}).authority,"new-intake","a terminal cursor does not block the next exact inbox declaration");
  }
  {
    const root=temp("delegated-active");
    const episode=episodeId(1);
    write(root,"build/episode_cursor.json",{schemaVersion:2,episode});
    write(root,"build/runtime/build_delegation.json",{delegationId:"fixture-delegation",status:"active",scope:{episode}});
    write(root,`production/reservations/${episode}/reservation.json`,{jobId:"job-001",episode,status:"active",delegationId:"fixture-delegation"});
    assert.equal(resolveEpisodeAuthority(root,{source:"resume"}).episode,episode,"an active episode-scoped build delegation does not retire its episode");
  }
  {
    const root=temp("claim");write(root,"build/episode_cursor.json",{schemaVersion:2,episode:null});
    assert.equal(resolveEpisodeAuthority(root,{explicit:"EP900",jobId:"incoming-900",source:"claim"}).authority,"new-intake");
  }
  {
    const root=temp("autopilot-claim"),jobId="incoming-001";
    const policy=copySupervisorPolicy(root);
    write(root,"build/episode_cursor.json",{schemaVersion:2,episode:null});
    write(root,`production/inbox/${jobId}/job.json`,{jobId,episode:episodeId(1),inputs:{}});
    const supervisor=new AutopilotSupervisor({root,executor:{},reasoningAdapter:{}});
    const claimed=supervisor.claim(policy);
    assert.equal(path.basename(claimed),jobId,"autopilot claims only the episode explicitly carried by the inbox job");
    assert.equal(resolveEpisodeAuthority(root,{source:"resume"}).episode,"EP001","the claimed active job becomes the shared authority");
  }
  {
    const root=temp("autopilot-claim-name"),jobId="incoming-named-job";
    const policy=copySupervisorPolicy(root);
    write(root,"build/episode_cursor.json",{schemaVersion:2,episode:null});
    write(root,"production/inbox/short-folder/job.json",{jobId,episode:episodeId(1),inputs:{}});
    const claimed=new AutopilotSupervisor({root,executor:{},reasoningAdapter:{}}).claim(policy);
    assert.equal(path.basename(claimed),jobId,"the active job directory is named by the manifest jobId, not the inbox folder");
  }
  {
    // A self-healing maintenance failure gets a bounded timed re-probe; other infrastructure blocks wait for an environment change.
    const root=temp("timed-probe");copySupervisorPolicy(root);fs.mkdirSync(path.join(root,"build/config"),{recursive:true});for(const rel of ["build/config/failure_policy.json","build/schemas/failure_policy.schema.json"]){fs.mkdirSync(path.dirname(path.join(root,rel)),{recursive:true});fs.copyFileSync(path.join(process.cwd(),rel),path.join(root,rel));}
    const envFp=environmentFingerprint({root}).sha256,blockedAt=Date.parse("2026-09-26T10:00:00.000Z"),dir=path.join(root,"production/jobs/timed");
    const blocked=classification=>({jobId:"timed",episode:episodeId(1),state:{status:"blocked-infrastructure",startupFailure:{fingerprint:"x"},startupComplete:false,updatedAt:new Date(blockedAt).toISOString(),failure:{classification},failureDisposition:{class:"infrastructure",environmentFingerprint:envFp}}});
    const at=ms=>new AutopilotSupervisor({root,executor:{},reasoningAdapter:{},now:()=>blockedAt+ms});
    write(root,"production/jobs/timed/job.json",blocked("maintenance-required"));
    assert.equal(at(60_000).resumeEnvironmentBlockedFailure({dir,job:blocked("maintenance-required")}),null,"no re-probe before the interval");
    assert.equal(at(1_900_000).resumeEnvironmentBlockedFailure({dir,job:blocked("maintenance-required")})?.timedProbe,1,"a maintenance failure is re-probed after the interval without an environment change");
    assert.equal(at(1_900_000).resumeEnvironmentBlockedFailure({dir,job:blocked("credential-blocked")}),null,"a credential block still waits for an environment change");
    const exhausted={...blocked("maintenance-required")};exhausted.state={...exhausted.state,infrastructureTimedProbe:{count:6,lastAt:new Date(blockedAt).toISOString()}};
    assert.equal(at(99_000_000).resumeEnvironmentBlockedFailure({dir,job:exhausted}),null,"timed re-probes are bounded");
  }
  {
    // Job stores resolve to the job's real folder (a legacy job may not be named by its jobId).
    const root=temp("job-store");write(root,"production/jobs/legacy-folder/job.json",{jobId:"legacy-job",episode:episodeId(1),inputs:{structure:"structure.json"}});
    assert.equal(jobWorkOrderFile(root,"legacy-job"),path.join(root,"production/jobs/legacy-folder/work_orders.json"),"a legacy job's store lives in its own folder, never a second jobId folder");
    assert.equal(jobWorkOrderFile(root,"unclaimed-job"),path.join(root,"production/jobs/unclaimed-job/work_orders.json"),"an unclaimed job's store uses its jobId folder");
    write(root,"production/jobs/legacy-folder/structure.json",{hook:{}});
    assert.equal(jobDirectoryForEpisode(root,episodeId(1),"legacy-job"),path.join(root,"production/jobs/legacy-folder"),"episode owner resolution uses the manifest folder, not the jobId folder");
    assert.equal(jobStructureFile(root,episodeId(1),"legacy-job"),path.join(root,"production/jobs/legacy-folder/structure.json"),"S06 resolves a legacy structure declaration from its true job folder");
    assert.throws(()=>jobDirectoryForEpisode(root,episodeId(2),"legacy-job"),/belongs to episode EP001/,"a different episode cannot borrow this job's folder");
    write(root,"production/completed/archived-folder/job.json",{jobId:"done-job",episode:episodeId(3),state:{status:"completed"}});
    assert.equal(completedJobDirectoryForEpisode(root,episodeId(3),"done-job"),path.join(root,"production/completed/archived-folder"),"retired-job lookup resolves a completed legacy folder");
    write(root,"production/completed/done-folder/job.json",{jobId:"done-job-2",episode:episodeId(2)});
    assert.equal(jobStoreDirectory(root,"done-job-2",{base:"production/completed"}),path.join(root,"production/completed/done-folder"),"completed jobs resolve by manifest jobId too");
    // Reservation -> job manifest readers (S06 director structure, stage fingerprint) find a legacy-named folder
    // (Video 1: folder titanic-works-v1, jobId titanic-works-v1-hoover-dam; S06 author step crashed, 2026-09-26).
    const ep=episodeId(1);
    write(root,`production/reservations/${ep}/reservation.json`,{episode:ep,jobId:"legacy-job"});
    write(root,"production/jobs/legacy-folder/job.json",{jobId:"legacy-job",episode:ep,inputs:{structure:"structure.json"}});
    write(root,"production/jobs/legacy-folder/structure.json",{hook:{}});
    write(root,"build/intelligence/channel_profile.json",{research:{}});
    assert.deepEqual(resolveWorkflowInputs(root,["{channelProfile.research.structureFile}"],ep),["production/jobs/legacy-folder/structure.json"],"the director structure input resolves inside the job's real folder");
    // Research ledgers are episode-scoped through EP### in the channel profile, and the stage fingerprint hashes
    // the resolved ledger (it used to hash the literal placeholder, so ledger edits never re-ran S06).
    write(root,"build/intelligence/channel_profile.json",{research:{claimsFile:"research/episodes/EP###/claims.json",sourcesFile:"research/episodes/EP###/sources.json"}});
    assert.deepEqual(resolveWorkflowInputs(root,["{channelProfile.research.claimsFile}","{channelProfile.research.sourcesFile}"],ep),[`research/episodes/${ep}/claims.json`,`research/episodes/${ep}/sources.json`],"research ledgers resolve per episode");
    write(root,"production/EXECUTION_MAP.json",{stages:[{id:"S06",inputs:["{channelProfile.research.claimsFile}"]}]});
    write(root,`research/episodes/${ep}/claims.json`,{claims:[]});
    const fpBefore=computeStageInputFingerprint({root,episode:ep,stage:"S06",gitHead:"fixture"});
    assert(JSON.stringify(fpBefore.files).includes(`research/episodes/${ep}/claims.json`),"the fingerprint covers the resolved claims ledger");
    write(root,`research/episodes/${ep}/claims.json`,{claims:[{id:"c1"}]});
    assert.notEqual(computeStageInputFingerprint({root,episode:ep,stage:"S06",gitHead:"fixture"}).sha256,fpBefore.sha256,"a ledger edit changes the S06 input fingerprint");
  }
  {
    const root=temp("autopilot-allocate"),jobId="incoming-without-episode";
    const policy=copySupervisorPolicy(root);
    write(root,"build/episode_cursor.json",{schemaVersion:2,episode:null});
    write(root,"build/production_mode.json",{mode:"codex-only",episode:episodeId(2)});
    write(root,`production/inbox/${jobId}/job.json`,{jobId,inputs:{}});
    const supervisor=new AutopilotSupervisor({root,executor:{},reasoningAdapter:{}});
    const claimed=supervisor.claim(policy);
    const job=JSON.parse(fs.readFileSync(path.join(claimed,"job.json"),"utf8"));
    assert.equal(job.episode,undefined,"episode-less intake stays unassigned until manifest validation");
    assert.equal(resolveEpisodeAuthority(root,{source:"resume"}).episode,null,"stale mode metadata never invents an episode");
    assert.equal(fs.existsSync(path.join(root,"production/reservations")),false,"an unvalidated intake does not reserve an episode");
  }
  {
    const root=temp("doctor-lease"),profileFile=path.join(root,"build/intelligence/channel_profile.json");let builds=0;
    const fakeFingerprint=({extra})=>({fingerprint:crypto.createHash("sha256").update(JSON.stringify(extra)).digest("hex")});
    const buildReport=()=>{builds+=1;return {status:"PASS",job:null,stages:[],reportPath:"build/doctor/report.json",summaryPath:"build/doctor/summary.txt"};};
    const args={root,ttlSeconds:3600,fingerprint:fakeFingerprint,buildReport,now};
    assert.equal(runChannelDoctor(args).lease.status,"probed");
    assert.equal(runChannelDoctor({...args,now:new Date(now.getTime()+1000)}).lease.status,"reused");
    assert.equal(builds,1,"a restart reuses a current channel-doctor report");
    write(root,"build/intelligence/channel_profile.json",{channel_id:"fixture-change"});
    assert.equal(runChannelDoctor({...args,now:new Date(now.getTime()+2000)}).lease.status,"probed");
    assert.equal(builds,2,"channel config changes invalidate the doctor result");
  }
  {
    const root=temp("doctor-corrupt-lease"),calls={build:0};
    const fakeFingerprint=({extra})=>({fingerprint:crypto.createHash("sha256").update(JSON.stringify(extra)).digest("hex")});
    write(root,"build/intelligence/channel_profile.json",{channel_id:"fixture-doctor"});
    const options={root,ttlSeconds:3600,fingerprint:fakeFingerprint,now,buildReport:()=>{calls.build+=1;return {status:"PASS",job:null,stages:[],reportPath:"build/doctor/report.json",summaryPath:"build/doctor/summary.txt"};}};
    runChannelDoctor(options);
    const leaseFile=capabilityLeasePath(root,"channel-doctor"),lease=JSON.parse(fs.readFileSync(leaseFile,"utf8"));lease.result.report.status="FAIL";fs.writeFileSync(leaseFile,JSON.stringify(lease));
    assert.throws(()=>runChannelDoctor({...options,now:new Date(now.getTime()+1000)}),/result hash mismatch/,"doctor does not trust changed cached report bytes");
    assert.equal(calls.build,1,"corrupt lease is rejected before a probe can be skipped or reused");
  }

  {
    const root=temp("startup-episode-conflict"),jobDir=path.join(root,"production/jobs/job-startup");fs.mkdirSync(jobDir,{recursive:true});
    write(root,"build/episode_cursor.json",{schemaVersion:2,episode:null});
    const job={jobId:"job-startup",episode:episodeId(1),state:{status:"claimed"},inputs:{audio:"audio.wav",script:"script.md"}};
    write(root,"production/jobs/job-startup/job.json",job);
    const calls=[],priorEpisode=process.env.EPISODE_ID;process.env.EPISODE_ID=episodeId(2);
    const executor=createAutopilotExecutor({root,env:{PRODUCTION_AGENT:"codex-supervisor"},npmExecPath:"npm-cli.js",inspectGate:()=>({ok:true}),doctorIdentity:()=>({fingerprint:"fixture"}),spawn:(_exe,args)=>{calls.push(args[2]);return {status:0,stdout:"",stderr:""};}});
    const startup=executor.startup({jobDir,job,policy:{productionMode:"codex-only"}});
    if(priorEpisode===undefined)delete process.env.EPISODE_ID;else process.env.EPISODE_ID=priorEpisode;
    assert.equal(startup.ok,false,"startup refuses an EPISODE_ID selector different from the active job episode");
    assert.deepEqual(calls,[],"episode arbitration runs before channel doctor, preparation, or preflight");
  }
  {
    const root=temp("startup-provider-defer"),eligibleAt=new Date(now.getTime()+60_000).toISOString();
    const disposition=startupFailureDisposition({classification:"provider-retryable",providerDeferred:true,provider:"loc",deferClass:"transport",nextEligibleAt:eligibleAt,reason:"transport cooldown"},{fingerprint:"startup-fixture"},now.getTime());
    assert.equal(disposition.status,"deferred-rate-limit");
    assert.equal(disposition.patch.failure,null,"provider defer is not persisted as a startup failure");
    assert.equal(disposition.patch.startupFailure,null,"identical startup identity may retry only after provider eligibility");
    assert.equal(disposition.patch.deferredWorker.deferClass,"transport");
    assert.equal(disposition.patch.deferredWorker.nextEligibleAt,eligibleAt);
    const jobDir=path.join(root,"production/jobs/startup-deferred");fs.mkdirSync(jobDir,{recursive:true});
    const policy=copySupervisorPolicy(root),job={jobId:"startup-deferred",episode:episodeId(1),state:{startupComplete:false},inputs:{audio:"audio.wav",script:"script.md"}};
    write(root,"build/episode_cursor.json",{schemaVersion:2,episode:episodeId(1)});
    write(root,`production/jobs/${job.jobId}/job.json`,job);
    fs.writeFileSync(path.join(jobDir,"audio.wav"),"fixture audio");fs.writeFileSync(path.join(jobDir,"script.md"),"fixture script");
    const executor={startupFingerprint:()=>({fingerprint:"stable"}),startup:()=>({ok:false,classification:"provider-retryable",providerDeferred:true,provider:"loc",deferClass:"transport",nextEligibleAt:eligibleAt,reason:"transport cooldown"}),resolve:()=>({id:"S04"})};
    const supervisor=new AutopilotSupervisor({root,executor,reasoningAdapter:{},instanceId:"startup-defer-fixture",processId:process.pid,now:()=>now.getTime()});
    const result=supervisor.run();
    assert.equal(result.status,"deferred-rate-limit","startup provider defer reaches the same scheduler boundary as stage defers");
    const persisted=JSON.parse(fs.readFileSync(path.join(jobDir,"job.json"),"utf8"));
    assert.equal(persisted.state.deferredWorker.deferClass,"transport");
    assert.equal(persisted.state.deferredWorker.nextEligibleAt,eligibleAt);
    assert.equal(persisted.state.startupFailure,null);
    assert.equal(supervisor.run().status,"provider-deferred","startup provider lease parks the job without consuming normal retries until eligibility");
  }
  {
    const root=temp("package-preflight-defer"),eligibleAt=new Date(now.getTime()+90_000).toISOString();
    const invocationId="12345678-1234-1234-1234-123456789abc";
    write(root,"build/preflight_result.json",{schemaVersion:2,status:"DEFERRED",classification:"provider-retryable",invocationId,provider:"loc",deferClass:"quota",deferClasses:["quota"],nextEligibleAt:eligibleAt,reason:"daily quota"});
    const failure=packageFailure({status:75,error:null},"preflight",{kind:"provider-preflight"},{root,invocationId});
    assert.equal(failure.classification,"provider-retryable");assert.equal(failure.providerDeferred,true);
    assert.equal(failure.provider,"loc");assert.equal(failure.deferClass,"quota");assert.equal(failure.nextEligibleAt,eligibleAt,"supervisor consumes exact persisted preflight eligibility");
    fs.writeFileSync(path.join(root,"build/preflight_result.json"),JSON.stringify({status:"FAIL",classification:"credential-blocked",nextEligibleAt:eligibleAt}));
    assert.equal(packageFailure({status:75},"preflight",{kind:"provider-preflight"},{root,invocationId:"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}).providerDeferred,false,"stale invocation result cannot classify a new process exit as provider defer");
  }
  {
    const source=fs.readFileSync(new URL("./preflight.mjs",import.meta.url),"utf8");
    assert.match(source,/mediaPreflightDefer/);assert.match(source,/startupProviderDeferred/);assert.match(source,/invocationId===process\.env\.PREFLIGHT_INVOCATION_ID/);assert.match(source,/process\.exit\(startupProviderDeferred\?75/);
    const mediaSource=fs.readFileSync(new URL("./preflight_media_sources.mjs",import.meta.url),"utf8");
    assert.match(mediaSource,/invocationId:process\.env\.PREFLIGHT_INVOCATION_ID/);assert.match(mediaSource,/deferClasses:classes\.sort\(\)/);assert.match(mediaSource,/essential provider preflight deferred/);
  }
  {
    const root=temp("lane-authority"),jobId="active-001";
    write(root,"build/episode_cursor.json",{schemaVersion:2,episode:episodeId(1)});
    write(root,`production/jobs/${jobId}/job.json`,{jobId,episode:episodeId(1),state:{status:"running"}});
    assert.equal(resolveLaneEpisodeAuthority(root,{episode:episodeId(1),jobId}).episode,episodeId(1));
    assert.throws(()=>resolveLaneEpisodeAuthority(root,{episode:episodeId(2),jobId}),/does not match/);
    write(root,"production/jobs/active-002/job.json",{jobId:"active-002",episode:episodeId(2),state:{status:"claimed"}});
    assert.throws(()=>resolveLaneEpisodeAuthority(root,{episode:episodeId(2),jobId:"active-002"}),/ambiguous/,"an exact lane selector cannot mask another active job");
  }

  {
    const beforeRoot=temp("measure-before"),afterRoot=temp("measure-after"),kinds=["startup-maintenance","production-preflight","channel-doctor"],ttlSeconds=3600;
    const slowProbe=()=>{pause(24);return {status:"PASS"};};
    let beforeCalls=0;
    const beforeStart=performance.now();
    for(const kind of kinds)getOrProbeCapability({root:beforeRoot,kind,fingerprint,ttlSeconds,probe:()=>{beforeCalls+=1;return slowProbe();},now});
    const firstStageBefore=performance.now();
    for(const kind of kinds)writeCapabilityLease(afterRoot,kind,fingerprint,{status:"PASS"},ttlSeconds,now);
    let afterCalls=0;
    const afterStart=performance.now();
    for(const kind of kinds)getOrProbeCapability({root:afterRoot,kind,fingerprint,ttlSeconds,probe:()=>{afterCalls+=1;return slowProbe();},now:new Date(now.getTime()+1000)});
    const firstStageAfter=performance.now();
    const beforeMs=Number((firstStageBefore-beforeStart).toFixed(1)),afterMs=Number((firstStageAfter-afterStart).toFixed(1));
    // The invariant is work, not wall time: current leases skip every probe. Comparing two wall-clock samples
    // flaked under parallel release load (2026-09-28), so timing is reported, and only the injected lower bound is asserted.
    assert.equal(beforeCalls,3);assert.equal(afterCalls,0,"fixture restart with current leases runs no probe");assert.ok(beforeMs>=3*24-1,"the no-lease path pays every injected probe delay");
    console.log(JSON.stringify({measurement:"fixture restart startup-to-first-stage",beforeMs,afterMs,savedMs:Number((beforeMs-afterMs).toFixed(1)),injectedProbeCount:3,injectedDelayMsPerProbe:24,network:false}));
  }
  {
    const preflight=fs.readFileSync(new URL("./preflight.mjs",import.meta.url),"utf8");
    const mediaPreflight=fs.readFileSync(new URL("./preflight_media_sources.mjs",import.meta.url),"utf8");
    assert.match(preflight,/readCapabilityLease\(ROOT, "production-preflight"/,"preflight reads its exact dependency lease");
    assert.match(preflight,/writeCapabilityLease\(ROOT, "production-preflight"/,"successful preflight publishes a current lease");
    assert.match(mediaPreflight,/getOrProbeProviderLease\(/,"S08/S12/S14 probes share the provider lease helper");
    assert.match(mediaPreflight,/deferClass:probe\.deferClass,eligibleAt:probe\.eligibleAt/,"typed provider defer remains attached to the stage result");
  }
} finally {
  for(const root of roots)fs.rmSync(root,{recursive:true,force:true});
}

console.log("test_w82_leases: PASS (capability/provider leases, typed defers, exact episode arbitration, fixture restart measurement)");
