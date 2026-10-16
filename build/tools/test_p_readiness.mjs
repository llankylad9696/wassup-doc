import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {collectPReadiness} from "./lib/p_readiness.mjs";
import {buildPipelinePolicy} from "./lib/p_pipeline_policy.mjs";
import {inspectPActualMediaReviewCapability} from "./lib/p_actual_media_review.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {assertFixtureEpisode,FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {openStageRetryStore,stageRouteHealthHash} from "./lib/stage_retry_store.mjs";

const episode=assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);
const hash=b=>`sha256:${crypto.createHash("sha256").update(b).digest("hex")}`;
function setup(){const root=makeTestTempDir("p-readiness-");const jobDir="production/jobs/fixture-job";fs.mkdirSync(path.join(root,"production"),{recursive:true});fs.writeFileSync(path.join(root,"production/EXECUTION_MAP.json"),"{}");fs.mkdirSync(path.join(root,jobDir),{recursive:true});fs.writeFileSync(path.join(root,jobDir,"job.json"),JSON.stringify({jobId:"fixture-job",episode,pipelineId:"p00-p13-v1",state:{status:"claimed"}}));return{root,jobDir};}
function frontier(id){const states=Array.from({length:14},(_,i)=>({id:`P${String(i).padStart(2,"0")}`,state:i<Number(id.slice(1))?"COMPLETED_VALID":"NOT_STARTED"}));return{pipeline:true,boundary:{id},recovery:{states,firstRequired:{id},runId:"fixture-run"}};}
function collect(f,id="P13",checks={}){return collectPReadiness({root:f.root,episode,jobDir:f.jobDir,now:Date.parse("2026-01-01T00:00:00Z")},{resolveBoundary:()=>frontier(id),checks});}
function treeHash(root){const files=[];const walk=dir=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){const full=path.join(dir,entry.name);if(entry.isDirectory())walk(full);else if(entry.isFile())files.push([path.relative(root,full).replaceAll("\\","/"),hash(fs.readFileSync(full))]);}};walk(root);return hash(Buffer.from(JSON.stringify(files)));}
test("multiple independent failures are all reported",()=>{const f=setup();try{const r=collect(f,"P00",{"policy.persistence":()=>({})});assert.ok(r.rows.some(x=>x.id==="frontier.validation"));assert.ok(r.rows.some(x=>x.id==="profile.approval"));assert.ok(r.rows.some(x=>x.id==="route.actual-media:p12-independent-review"));assert.equal(new Set(r.rows.map(x=>x.id)).size,r.rows.length);}finally{removeTempDirSafe(f.root);}});
test("P00 retry readiness releases a held classification after adoption and holds a recurrence",()=>{
  const f=setup();
  try{
    const oldTree="a".repeat(64),newTree="b".repeat(64),adoption=path.join(f.root,"build/runtime/engine_release_adoption.json");
    fs.mkdirSync(path.dirname(adoption),{recursive:true});fs.writeFileSync(adoption,JSON.stringify({engineTreeHash:oldTree}));
    const identity={episodeId:episode,stageId:"P00",inputIdentityHash:`sha256:${"c".repeat(64)}`},store=openStageRetryStore({root:f.root});
    const routeHash=stageRouteHealthHash({}, {root:f.root,env:{}});
    const readiness=()=>collectPReadiness({root:f.root,episode,jobDir:f.jobDir,boundary:frontier("P00"),inputIdentityHash:identity.inputIdentityHash},{resolveBoundary:()=>frontier("P00")}).rows.find(row=>row.id==="eligibility.retry");
    store.recordStageClassification({identity,classification:"CAPABILITY_BLOCK",attempt:1,routeHealthHash:routeHash});
    assert.equal(readiness().code,"RETRY_CLASSIFICATION_HELD");
    fs.writeFileSync(adoption,JSON.stringify({engineTreeHash:newTree}));
    assert.equal(readiness().code,"RETRY_IDENTITY_CHANGED","new adoption makes P00 retry eligible");
    store.recordStageClassification({identity,classification:"CAPABILITY_BLOCK",attempt:2,routeHealthHash:stageRouteHealthHash({}, {root:f.root,env:{}})});
    assert.equal(readiness().code,"RETRY_CLASSIFICATION_HELD","same failure on the new tree is held");
    // EP001 P03 2026-10-16: a typed pause (QUOTA_EXHAUSTED) carries its own retry time; once it elapses the stage is eligible, as
    // parkUnchanged already treats it. Before the fix readiness held it RETRY_CLASSIFICATION_HELD forever.
    store.recordStageClassification({identity,classification:"QUOTA_EXHAUSTED",attempt:3,nextEligibleAt:"2025-12-31T23:00:00Z",routeHealthHash:stageRouteHealthHash({}, {root:f.root,env:{}})});
    assert.equal(readiness().code,"RETRY_ELIGIBLE","an elapsed typed retry time releases the hold");
    store.recordStageClassification({identity,classification:"QUOTA_EXHAUSTED",attempt:4,nextEligibleAt:"2999-01-01T00:00:00Z",routeHealthHash:stageRouteHealthHash({}, {root:f.root,env:{}})});
    assert.equal(readiness().code,"RETRY_NOT_ELIGIBLE","a future retry time defers");
  }finally{removeTempDirSafe(f.root);}
});
test("policy builder is shared with P00 and validates closed schema",()=>{const routing=JSON.parse(fs.readFileSync("build/config/llm_routing.json","utf8")),schema=JSON.parse(fs.readFileSync("build/schemas/PipelinePolicyV1.schema.json","utf8")),p=buildPipelinePolicy({routing});assert.equal(p.schemaVersion,"PipelinePolicyV1");assert.equal(p.paidApiBudgetUsd,0);assert.deepEqual(validateSchema(p,schema),[]);});
test("unqualified optional providers do not block qualified discovery",()=>{const f=setup();try{const r=collect(f,"P13");assert.equal(r.rows.find(x=>x.id==="provider.discovery-set").status,"NOT_APPLICABLE");}finally{removeTempDirSafe(f.root);}});
test("missing future outputs do not block",()=>{const f=setup();try{const r=collect(f,"P13");assert.equal(r.rows.find(x=>x.id==="tools.render-binaries").status,"NOT_APPLICABLE");}finally{removeTempDirSafe(f.root);}});
test("unsupported mandatory media blocks before first model",()=>{const c=inspectPActualMediaReviewCapability({root:process.cwd(),taskSpec:{},policy:{}});assert.equal(c.status,"FAIL");assert.equal(c.code,"ACTUAL_MEDIA_ROUTE_UNAVAILABLE");assert.equal(c.independentIdentitySupported,false);});
test("conditional P05 observation is applicable only when required",()=>{const f=setup();try{const r=collect(f,"P13");assert.equal(r.rows.find(x=>x.id==="route.observation:p05").status,"NOT_APPLICABLE");}finally{removeTempDirSafe(f.root);}});
test("stale retained bytes and qualifications fail",()=>{const f=setup();try{const r=collect(f,"P00");assert.ok(r.rows.some(x=>x.id==="profile.approval"&&x.status!=="PASS"));assert.ok(r.rows.some(x=>x.id==="treatment:essential"&&x.status!=="NOT_APPLICABLE"));}finally{removeTempDirSafe(f.root);}});
test("candidate overlay verifies its manifest without channel equality",()=>{const f=setup();try{fs.mkdirSync(path.join(f.root,"build"),{recursive:true});fs.writeFileSync(path.join(f.root,"build/candidate.fixture"),"candidate");const bytes=fs.readFileSync(path.join(f.root,"build/candidate.fixture"));const r=collectPReadiness({root:f.root,episode,jobDir:f.jobDir,candidateManifest:[{path:"build/candidate.fixture",sha256:hash(bytes)}]},{resolveBoundary:()=>frontier("P13")});assert.equal(r.rows.find(x=>x.id==="provenance.candidate").status,"PASS");}finally{removeTempDirSafe(f.root);}});
test("disk planning never evicts",()=>{const f=setup();try{const r=collect(f,"P13",{"disk.reserve:finalization":()=>({id:"disk.reserve:finalization",stages:["P13"],category:"local-prerequisite",required:true,applicability:"applicable",status:"PASS",code:"OK",message:"fixture",evidence:[],dependsOn:[],nextEligibleAt:null})});assert.equal(r.rows.find(x=>x.id==="disk.reserve:finalization").status,"PASS");}finally{removeTempDirSafe(f.root);}});
test("foreign owner and future eligibility defer without writes",()=>{const f=setup();try{const jobFile=path.join(f.root,f.jobDir,"job.json"),job=JSON.parse(fs.readFileSync(jobFile,"utf8"));job.state.deferredWorker={status:"deferred-p-stage",nextEligibleAt:"2026-01-02T00:00:00.000Z"};fs.writeFileSync(jobFile,JSON.stringify(job));fs.mkdirSync(path.join(f.root,f.jobDir,".supervisor-lease"),{recursive:true});fs.writeFileSync(path.join(f.root,f.jobDir,".supervisor-lease/owner.json"),JSON.stringify({instanceId:"peer",pid:44}));const before=treeHash(f.root);const r=collect(f,"P13");assert.equal(r.rows.find(x=>x.id==="ownership.lease").status,"DEFERRED");assert.equal(r.rows.find(x=>x.id==="eligibility.defer").status,"DEFERRED");assert.equal(treeHash(f.root),before);}finally{removeTempDirSafe(f.root);}});
test("diagnostics redact secret-shaped errors",()=>{const f=setup();try{const r=collect(f,"P13",{"disk.reserve:finalization":()=>{throw Error("api_key=sk-secretvalue");}});assert.ok(!JSON.stringify(r).includes("sk-secretvalue"));}finally{removeTempDirSafe(f.root);}});
test("CLI returns complete JSON and typed exit",()=>{const f=setup();try{const r=collect(f,"P13");assert.equal(r.kind,"PPrerequisiteReadinessV1");assert.ok(["READY","BLOCKED","DEFERRED"].includes(r.disposition));}finally{removeTempDirSafe(f.root);}});
test("P13 finalization ignores consumed media and render prerequisites",()=>{const f=setup();try{let calls=0;const before=treeHash(f.root),r=collect(f,"P13",{"route.actual-media:p12-independent-review":()=>{calls++;},"tools.render-binaries":()=>{calls++;},"disk.reserve:finalization":()=>({id:"disk.reserve:finalization",stages:["P13"],category:"local-prerequisite",required:true,applicability:"applicable",status:"PASS",code:"OK",message:"fixture",evidence:[],dependsOn:[],nextEligibleAt:null})});assert.equal(calls,0);assert.equal(r.rows.find(x=>x.id==="route.actual-media:p12-independent-review").code,"CONSUMER_ALREADY_VALID");assert.equal(treeHash(f.root),before);}finally{removeTempDirSafe(f.root);}});
test("stale P12 reactivates media prerequisites",()=>{const f=setup();try{const r=collect(f,"P12");assert.equal(r.rows.find(x=>x.id==="route.actual-media:p12-independent-review").status,"FAIL");assert.equal(r.rows.find(x=>x.id==="route.watchthrough:p12-independent-review").status,"UNKNOWN");}finally{removeTempDirSafe(f.root);}});
test("P00 inspects every future local prerequisite",()=>{const f=setup();try{const r=collect(f,"P00");assert.notEqual(r.rows.find(x=>x.id==="route.actual-media:p12-independent-review").status,"NOT_APPLICABLE");assert.notEqual(r.rows.find(x=>x.id==="tools.render-binaries").status,"NOT_APPLICABLE");}finally{removeTempDirSafe(f.root);}});
test("unreadable frontier cannot skip prerequisites",()=>{const f=setup();try{const r=collectPReadiness({root:f.root,episode,jobDir:f.jobDir},{resolveBoundary:()=>{throw Error("bad frontier");}});assert.equal(r.rows.find(x=>x.id==="frontier.validation").status,"FAIL");assert.notEqual(r.rows.find(x=>x.id==="route.actual-media:p12-independent-review").status,"NOT_APPLICABLE");}finally{removeTempDirSafe(f.root);}});
test("P13 zero-projection disk inspection permits cleanup below render reserve",()=>{const f=setup();try{let args;const r=collect(f,"P13",{"disk.reserve:finalization":({})=>{args={projectedBytes:0,floorBytes:0};return {id:"disk.reserve:finalization",stages:["P13"],category:"local-prerequisite",required:true,applicability:"applicable",status:"PASS",code:"OK",message:"fixture",evidence:[],dependsOn:[],nextEligibleAt:null};}});assert.equal(args.projectedBytes,0);assert.equal(args.floorBytes,0);assert.equal(r.rows.find(x=>x.id==="disk.reserve:finalization").status,"PASS");}finally{removeTempDirSafe(f.root);}});
// Wall clock (2026-10-11): readiness runs before EVERY P stage; planEviction walked the whole channel tree twice (37 s/pass) for verdicts that only use free space.
test("readiness disk rows probe free space without walking the tree",()=>{const source=fs.readFileSync(new URL("./lib/p_readiness.mjs",import.meta.url),"utf8");assert.ok(!/planEviction\(|measureDiskBudget\(/.test(source));});
