#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {AutopilotSupervisor} from "./lib/autopilot_supervisor.mjs";
import {loadWorkOrderStore, WorkOrderState} from "./lib/work_orders.mjs";

const self=fileURLToPath(import.meta.url);
const waitArray=new Int32Array(new SharedArrayBuffer(4));
const sleep=ms=>Atomics.wait(waitArray,0,0,ms);
const put=(root,relative,value)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:JSON.stringify(value,null,2));return file;};
const policy={leaseTimeoutSeconds:1,costPolicy:"build/config/llm_routing.json",reasoning:{tier:"cheap",codexModel:"fixture-cheap-model",allowHeavyEscalation:false}};
const fixtureEpisode=["EP","779"].join("");
const stage={id:"S19",persistentSupervisor:{workflow:[{id:"fixture-step",kind:"package",packageScript:"fixture:step",args:[]}]}};
const prepareRoot=(label)=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),`lease-fence-${label}-`));put(root,"build/config/llm_routing.json",{ceilings:{productionCeiling:"cheap"}});return root;};
const prepareJob=(root,id)=>{const dir=path.join(root,"production","jobs",id),job={jobId:id,episode:fixtureEpisode,state:{status:"claimed"}};put(root,`production/jobs/${id}/job.json`,job);return {dir,job};};
const leaseOwner=dir=>JSON.parse(fs.readFileSync(path.join(dir,".supervisor-lease","owner.json"),"utf8"));

if(process.env.LEASE_FENCE_CHILD==="1"){
  const root=process.env.LEASE_FENCE_ROOT,id=process.env.LEASE_FENCE_ID,dir=path.join(root,"production","jobs","race-job");
  fs.writeFileSync(path.join(root,`ready-${id}`),String(process.pid));
  while(!fs.existsSync(path.join(root,"start"))) sleep(2);
  const sup=new AutopilotSupervisor({root,instanceId:id,processId:process.pid,now:()=>10_000,isProcessAlive:()=>true,executor:{},reasoningAdapter:{}});
  const won=sup.acquireLease(dir,{},policy);
  process.stdout.write(`${JSON.stringify({id,won,leaseId:sup.leaseId})}\n`);
  process.exit(0);
}

const runChild=(root,id)=>new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,[self],{cwd:process.cwd(),env:{...process.env,LEASE_FENCE_CHILD:"1",LEASE_FENCE_ROOT:root,LEASE_FENCE_ID:id},stdio:["ignore","pipe","pipe"]});
  let stdout="",stderr="";child.stdout.on("data",chunk=>stdout+=chunk);child.stderr.on("data",chunk=>stderr+=chunk);
  child.on("error",reject);child.on("exit",code=>code===0?resolve(JSON.parse(stdout.trim().split(/\r?\n/).at(-1))):reject(new Error(`claimer ${id} exited ${code}: ${stderr}`)));
});

// The successor handoff's guard-held optimization is private ownership, not a caller-supplied
// locking bypass.  A direct acquire must fail until this exact supervisor owns the sibling guard.
{
  const root=prepareRoot("guard-held"),{dir,job}=prepareJob(root,"guard-held-job");
  const supervisor=new AutopilotSupervisor({root,instanceId:"guard-held-owner",processId:63001,now:()=>0,isProcessAlive:()=>false,executor:{},reasoningAdapter:{}});
  assert.equal(supervisor.acquireLease(dir,job,policy,{guardHeld:true}),false,"guard-held lease requires actual sibling-guard ownership");
  const guarded=supervisor.withLeaseGuard(dir,()=>supervisor.acquireLease(dir,job,policy,{guardHeld:true}));
  assert.equal(guarded.acquired,true,"guard-held lease runs only inside the owned sibling guard");
  assert.equal(guarded.value,true,"guard-held lease establishes one fenced owner");
  fs.rmSync(root,{recursive:true,force:true});
}

// Two processes can observe the same stale lease, but the sibling mkdir guard serializes the
// decisive re-read and replacement. Only one may publish a fresh generation.
{
  const root=prepareRoot("race"),{dir,job}=prepareJob(root,"race-job");
  fs.mkdirSync(path.join(dir,".supervisor-lease"),{recursive:true});
  put(root,"production/jobs/race-job/.supervisor-lease/owner.json",{instanceId:"stale-owner",pid:999999,leaseId:"stale-lease",heartbeatAt:new Date(0).toISOString()});
  const a=runChild(root,"claimer-A"),b=runChild(root,"claimer-B");
  const deadline=Date.now()+5000;while((!fs.existsSync(path.join(root,"ready-claimer-A"))||!fs.existsSync(path.join(root,"ready-claimer-B")))&&Date.now()<deadline)sleep(5);
  assert(fs.existsSync(path.join(root,"ready-claimer-A"))&&fs.existsSync(path.join(root,"ready-claimer-B")),"both stale reclaimers reached the barrier");
  fs.writeFileSync(path.join(root,"start"),"go");
  const results=await Promise.all([a,b]),winners=results.filter(row=>row.won);
  assert.equal(winners.length,1,"exactly one simultaneous stale reclaimer wins");
  const owner=leaseOwner(dir);assert.equal(owner.instanceId,winners[0].id,"published owner is the unique winner");assert.equal(owner.leaseId,winners[0].leaseId,"published fence is the winner generation");

  const stale=new AutopilotSupervisor({root,instanceId:"stale-owner",processId:999999,now:()=>10_000,isProcessAlive:()=>true,executor:{},reasoningAdapter:{}});stale.leaseId="stale-lease";
  const beforeState=structuredClone(job.state),beforeDisk=fs.readFileSync(path.join(dir,"job.json"),"utf8");
  assert.equal(stale.heartbeat(dir),false,"superseded owner cannot heartbeat");
  assert.equal(stale.releaseLease(dir,"engine-not-ready"),null,"superseded owner cannot release the winner lease");
  assert.throws(()=>stale.persist(dir,job,{status:"corrupt"}),error=>error?.code==="SUPERVISOR_LEASE_LOST","superseded owner cannot persist job state");
  assert.deepEqual(job.state,beforeState,"failed persistence does not mutate in-memory job state");
  assert.equal(fs.readFileSync(path.join(dir,"job.json"),"utf8"),beforeDisk,"failed persistence does not mutate durable job state");
  fs.rmSync(root,{recursive:true,force:true});
}

// A crash between publishing the lease directory and owner.json must not strand the job.
{
  const root=prepareRoot("orphan"),{dir,job}=prepareJob(root,"orphan-job");fs.mkdirSync(path.join(dir,".supervisor-lease"),{recursive:true});
  const restarted=new AutopilotSupervisor({root,instanceId:"restart-owner",processId:60501,hostBootId:"boot-restart",isProcessAlive:()=>false,executor:{},reasoningAdapter:{}});
  assert.equal(restarted.inspectLease(dir,policy).state,"orphaned-unpublished","orphaned pre-owner lease has an explicit pure projection");
  assert.equal(restarted.acquireLease(dir,job,policy),true,"fresh process reclaims an unpublished lease left by a crashed owner");
  assert.equal(leaseOwner(dir).instanceId,"restart-owner","cold-start recovery publishes one new fenced owner");
  fs.rmSync(root,{recursive:true,force:true});
}

// Ownership loss before workflow synchronization/claim means no child step can launch.
{
  const root=prepareRoot("prestep"),{dir,job}=prepareJob(root,"prestep-job");let clock=0,calls=0;
  const old=new AutopilotSupervisor({root,instanceId:"old",processId:61001,hostBootId:"boot-old",now:()=>clock,isProcessAlive:()=>true,executor:{runPackage:()=>{calls+=1;return {ok:true};}},reasoningAdapter:{}});
  const replacement=new AutopilotSupervisor({root,instanceId:"replacement",processId:61002,hostBootId:"boot-new",now:()=>clock,isProcessAlive:()=>true,executor:{runPackage:()=>({ok:true})},reasoningAdapter:{}});
  assert.equal(old.acquireLease(dir,job,policy),true);clock=2000;assert.equal(replacement.acquireLease(dir,job,policy),true);
  const result=old.executeWorkflow(stage,job,dir,policy);
  assert.equal(result.classification,"supervisor-lease-lost","pre-step loss is typed and fail-closed");
  assert.equal(calls,0,"lost owner launches zero child steps");
  fs.rmSync(root,{recursive:true,force:true});
}

// A healthy same-boot owner may spend longer than leaseTimeoutSeconds inside spawnSync. The
// live process + boot generation protects that child without needing a heartbeat sidecar.
{
  const root=prepareRoot("long-child"),{dir,job}=prepareJob(root,"long-child-job");let clock=0,replacement,calls=0;
  const old=new AutopilotSupervisor({root,instanceId:"long-child-old",processId:61501,hostBootId:"boot-same",now:()=>clock,isProcessAlive:()=>true,reasoningAdapter:{},executor:{runPackage:()=>{calls+=1;clock=2000;assert.equal(replacement.acquireLease(dir,job,policy),false,"same-boot live child cannot lose its lease only because heartbeat age crossed timeout");return {ok:true};}}});
  replacement=new AutopilotSupervisor({root,instanceId:"long-child-new",processId:61502,hostBootId:"boot-same",now:()=>clock,isProcessAlive:()=>true,reasoningAdapter:{},executor:{runPackage:()=>({ok:true})}});
  assert.equal(old.acquireLease(dir,job,policy),true);const result=old.executeWorkflow(stage,job,dir,policy);assert.equal(result.ok,true,"long synchronous child completes under the original lease");assert.equal(calls,1);
  const order=Object.values(loadWorkOrderStore({root,episode:job.episode,jobId:job.jobId}).orders).find(row=>row.type==="RUN_STAGE_WORKFLOW");assert.equal(order.status,WorkOrderState.COMPLETED,"same-boot long child terminalizes its own work exactly once");
  fs.rmSync(root,{recursive:true,force:true});
}

// If takeover occurs while a synchronous child is in flight, the old supervisor may observe the
// child result but cannot terminalize its claimed order. The new lease generation reclaims that
// live-PID claim and consumes only the second bounded attempt.
{
  const root=prepareRoot("inflight"),{dir,job}=prepareJob(root,"inflight-job");let clock=0,oldCalls=0,newCalls=0,replacement;
  const old=new AutopilotSupervisor({root,instanceId:"old-flight",processId:62001,hostBootId:"boot-old",now:()=>clock,isProcessAlive:()=>true,reasoningAdapter:{},executor:{runPackage:()=>{oldCalls+=1;clock=2000;assert.equal(replacement.acquireLease(dir,job,policy),true,"different-boot replacement reclaims the superseded lease during old child execution");return {ok:true};}}});
  replacement=new AutopilotSupervisor({root,instanceId:"new-flight",processId:62002,hostBootId:"boot-new",now:()=>clock,isProcessAlive:()=>true,reasoningAdapter:{},executor:{runPackage:()=>{newCalls+=1;return {ok:true};}}});
  assert.equal(old.acquireLease(dir,job,policy),true);const oldLeaseId=old.leaseId;
  const oldResult=old.executeWorkflow(stage,job,dir,policy);
  assert.equal(oldResult.classification,"supervisor-lease-lost","post-child ownership loss is typed");assert.equal(oldCalls,1);
  let store=loadWorkOrderStore({root,episode:job.episode,jobId:job.jobId}),order=Object.values(store.orders).find(row=>row.type==="RUN_STAGE_WORKFLOW");
  assert.equal(order.status,WorkOrderState.CLAIMED,"old owner cannot terminalize after takeover");assert.equal(order.claimedLeaseId,oldLeaseId);assert.equal(order.attempts,1);
  const newResult=replacement.executeWorkflow(stage,job,dir,policy);assert.equal(newResult.ok,true,"replacement resumes the superseded workflow generation");assert.equal(newCalls,1);
  store=loadWorkOrderStore({root,episode:job.episode,jobId:job.jobId});order=store.orders[order.id];
  assert.equal(order.status,WorkOrderState.COMPLETED,"replacement completes the same durable unit");assert.equal(order.attempts,2,"lease takeover consumes the bounded second attempt only");
  assert(store.history.some(event=>event.event==="superseded-supervisor-lease-recovered"&&event.priorLeaseId===oldLeaseId&&event.currentLeaseId===replacement.leaseId),"history records the exact superseded/current lease generations");
  fs.rmSync(root,{recursive:true,force:true});
}

// A stale same-boot live PID is reclaimable only after the outer watch generation was atomically
// superseded. Same-generation duplicates retain the conservative live-PID veto.
{
  const root=prepareRoot("watch-generation"),{dir,job}=prepareJob(root,"watch-generation-job");let clock=0;
  const old=new AutopilotSupervisor({root,instanceId:"watch-old",processId:63001,hostBootId:"boot-same",watchFenceToken:"watch-generation-old",now:()=>clock,isProcessAlive:()=>true,executor:{},reasoningAdapter:{}});
  assert.equal(old.acquireLease(dir,job,policy),true);const oldLeaseId=old.leaseId;clock=2000;
  const duplicate=new AutopilotSupervisor({root,instanceId:"watch-duplicate",processId:63002,hostBootId:"boot-same",watchFenceToken:"watch-generation-old",now:()=>clock,isProcessAlive:()=>true,executor:{},reasoningAdapter:{}});
  assert.equal(duplicate.acquireLease(dir,job,policy),false,"same watch generation cannot steal a stale same-boot live lease");
  const replacement=new AutopilotSupervisor({root,instanceId:"watch-new",processId:63003,hostBootId:"boot-same",watchFenceToken:"watch-generation-new",now:()=>clock,isProcessAlive:()=>true,executor:{},reasoningAdapter:{}});
  assert.equal(replacement.acquireLease(dir,job,policy),true,"atomically superseded watch generation can reclaim a stale same-boot live lease");
  assert.notEqual(replacement.leaseId,oldLeaseId);assert.equal(leaseOwner(dir).watchFenceToken,"watch-generation-new");
  assert.equal(old.heartbeat(dir),false,"superseded live watcher generation cannot refresh the replacement lease");
  fs.rmSync(root,{recursive:true,force:true});
}

console.log("test_supervisor_lease_fencing: PASS (single-winner reclaim, boot-fenced long-child ownership, watch-generation stale takeover, persist fencing, cold-start recovery)");
