import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {FIXTURE_EPISODE_RE} from "./lib/fixture_episode.mjs";
import {planLegacyMigration,applyLegacyMigration,validateMigrationReceipt} from "./lib/p_pipeline_migration.mjs";
import {makeTestTempDir} from "./lib/test_temp.mjs";
import {parse as parseMigrationArgs} from "./migrate_p_pipeline.mjs";

// The dry-run prints planSha256 as sha256:<hex>; --apply must accept it with or without the prefix (rehearsal, 2026-10-04).
for (const given of ["sha256:" + "a".repeat(64), "a".repeat(64)]) {
  assert.equal(parseMigrationArgs(["--apply", "--episode", "EPX", "--job", "production/jobs/x", "--plan-sha256", given])["--plan-sha256"], "sha256:" + "a".repeat(64));
}
assert.throws(() => parseMigrationArgs(["--apply", "--episode", "EPX", "--job", "production/jobs/x", "--plan-sha256", "sha256:zz"]), /apply requires --plan-sha256/);

const episode=`EP9${String(Date.now()%100).padStart(2,"0")}`;assert.match(episode,FIXTURE_EPISODE_RE);
const hash=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
function treeDigest(root){const rows=[];const walk=dir=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){const file=path.join(dir,entry.name);if(entry.isDirectory())walk(file);else rows.push([path.relative(root,file).replaceAll("\\","/"),hash(fs.readFileSync(file))]);}};walk(root);return hash(JSON.stringify(rows));}
function treeSnapshot(root){const rows=[];const walk=dir=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){const file=path.join(dir,entry.name);if(entry.isDirectory())walk(file);else{const stat=fs.statSync(file);rows.push([path.relative(root,file).replaceAll("\\","/"),hash(fs.readFileSync(file)),stat.size,stat.mtimeMs]);}}};walk(root);return rows;}
function fixture({alreadyP=false}={}){const root=makeTestTempDir("p-migration-fixture-"),jobId="fixture-job-migration",jobDir=path.join(root,"production","jobs",jobId);fs.mkdirSync(jobDir,{recursive:true});fs.mkdirSync(path.join(root,"production","reservations",episode),{recursive:true});fs.mkdirSync(path.join(root,"build"),{recursive:true});fs.copyFileSync(path.resolve("production/EXECUTION_MAP.json"),path.join(root,"production","EXECUTION_MAP.json"));const job={jobId,episode,state:{status:"claimed",lastProgressStage:"S12",startupComplete:true,workflowCursor:{stage:"S12"},sideLaneSlots:{history:{status:"complete"}}}};if(alreadyP)job.pipelineId="p00-p13-v1";fs.writeFileSync(path.join(jobDir,"job.json"),JSON.stringify(job));fs.writeFileSync(path.join(root,"production","reservations",episode,"reservation.json"),JSON.stringify({jobId,episode}));fs.writeFileSync(path.join(jobDir,"legacy-state.json"),JSON.stringify({stage:"S12",items:["retained"]}));fs.writeFileSync(path.join(jobDir,"candidate.mp4"),Buffer.from("transient legacy media"));fs.writeFileSync(path.join(root,"build","episode_cursor.json"),JSON.stringify({episodeId:episode,stage:"S12",attempt:4}));return {root,jobId,jobDir};}
function assertNoWrites(root,before){assert.deepEqual(treeSnapshot(root),before,"a rejected operation leaves all fixture files and timestamps unchanged");}
const jobFile=base=>path.join(base.jobDir,"job.json");
const planFor=base=>planLegacyMigration({root:base.root,episode,jobDir:`production/jobs/${base.jobId}`});
const migrationsDir=base=>path.join(base.jobDir,"migrations");
const receiptFile=(base,plan)=>path.join(migrationsDir(base),`${plan.planHash.slice(7)}.json`);

test("rejects a new migration plan for an already-P job",async()=>{
  const base=fixture({alreadyP:true});
  try{const before=treeSnapshot(base.root);await assert.rejects(()=>planFor(base),/already uses the P pipeline/);assertNoWrites(base.root,before);assert.equal(fs.existsSync(migrationsDir(base)),false);assert.equal(fs.existsSync(path.join(base.jobDir,"legacy")),false);}
  finally{fs.rmSync(base.root,{recursive:true,force:true});}
});

test("rejects a stale migration plan when the job is already P at apply time",async()=>{
  const base=fixture();
  try{const plan=await planFor(base),job=JSON.parse(fs.readFileSync(jobFile(base),"utf8"));job.pipelineId="p00-p13-v1";fs.writeFileSync(jobFile(base),JSON.stringify(job));const before=treeSnapshot(base.root);await assert.rejects(()=>applyLegacyMigration({root:base.root,plan,expectedPlanHash:plan.planHash}),/already uses the P pipeline/);assertNoWrites(base.root,before);assert.equal(fs.existsSync(migrationsDir(base)),false);assert.equal(fs.existsSync(path.join(base.jobDir,"legacy")),false);}
  finally{fs.rmSync(base.root,{recursive:true,force:true});}
});

test("rejects malformed matching DONE receipt without starting another transaction",async()=>{
  const base=fixture();
  try{const plan=await planFor(base);await applyLegacyMigration({root:base.root,plan,expectedPlanHash:plan.planHash});const receiptPath=receiptFile(base,plan),receipt=JSON.parse(fs.readFileSync(receiptPath,"utf8"));receipt.retainedBoundaryHash="sha256:bad";fs.writeFileSync(receiptPath,JSON.stringify(receipt));const before=treeSnapshot(base.root);await assert.rejects(()=>applyLegacyMigration({root:base.root,plan,expectedPlanHash:plan.planHash}),/matching DONE migration receipt is invalid/);assertNoWrites(base.root,before);assert.equal(fs.existsSync(path.join(base.jobDir,"migrations",`${plan.planHash.slice(7)}.lock`)),false);}
  finally{fs.rmSync(base.root,{recursive:true,force:true});}
});

test("preserves valid completed migration idempotence without mutation",async()=>{
  const base=fixture();
  try{const plan=await planFor(base),first=await applyLegacyMigration({root:base.root,plan,expectedPlanHash:plan.planHash}),before=treeSnapshot(base.root),second=await applyLegacyMigration({root:base.root,plan,expectedPlanHash:plan.planHash});assert.deepEqual(second,first);assertNoWrites(base.root,before);assert.equal(JSON.parse(fs.readFileSync(jobFile(base),"utf8")).state.pipelineMigrationEvents.length,1);assert.equal((await validateMigrationReceipt({root:base.root,receipt:second})).ok,true);}
  finally{fs.rmSync(base.root,{recursive:true,force:true});}
});

test("preserves supported continuation of the same interrupted transaction",async()=>{
  const base=fixture();
  try{const plan=await planFor(base);await assert.rejects(()=>applyLegacyMigration({root:base.root,plan,expectedPlanHash:plan.planHash,faultAfterPhase:"STATE_SWITCHED"}),/injected migration interruption/);const switched=JSON.parse(fs.readFileSync(receiptFile(base,plan),"utf8"));assert.equal(switched.phase,"STATE_SWITCHED");const resumed=await applyLegacyMigration({root:base.root,plan,expectedPlanHash:plan.planHash});assert.equal(resumed.phase,"DONE");assert.equal(resumed.eventId,switched.eventId);const job=JSON.parse(fs.readFileSync(jobFile(base),"utf8"));assert.equal(job.state.pipelineMigrationEvents.length,1);assert.equal((await validateMigrationReceipt({root:base.root,receipt:resumed})).ok,true);}
  finally{fs.rmSync(base.root,{recursive:true,force:true});}
});

test("migration lock rechecks a lease acquired after planning",async()=>{
  const base=fixture();
  try{
    const plan=await planFor(base),lockPath=path.join(migrationsDir(base),`${plan.planHash.slice(7)}.lock`),open=fs.openSync;
    let injected=false;
    fs.openSync=function(file,...args){const fd=open.call(fs,file,...args);if(path.resolve(String(file))===path.resolve(lockPath)&&!injected){injected=true;fs.writeFileSync(path.join(base.jobDir,"lease.json"),JSON.stringify({ownerPid:process.pid,released:false}));}return fd;};
    try{await assert.rejects(()=>applyLegacyMigration({root:base.root,plan,expectedPlanHash:plan.planHash}),/live owner lease/);}
    finally{fs.openSync=open;}
    assert.equal(injected,true,"the test creates the lease only after the migration lock is held");
    assert.equal(fs.existsSync(lockPath),false,"refused transaction releases its lock");
    assert.equal(fs.existsSync(path.join(base.jobDir,"legacy")),false,"lease race is refused before archive mutation");
  }finally{fs.rmSync(base.root,{recursive:true,force:true});}
});

test("rejects a replacement transaction for an already-P job",async()=>{
  const base=fixture();
  try{const plan=await planFor(base);await assert.rejects(()=>applyLegacyMigration({root:base.root,plan,expectedPlanHash:plan.planHash,faultAfterPhase:"PREPARED"}),/injected migration interruption/);const job=JSON.parse(fs.readFileSync(jobFile(base),"utf8"));job.pipelineId="p00-p13-v1";fs.writeFileSync(jobFile(base),JSON.stringify(job));const before=treeSnapshot(base.root),knownReceipt=fs.readFileSync(receiptFile(base,plan));await assert.rejects(()=>applyLegacyMigration({root:base.root,plan,expectedPlanHash:plan.planHash}),/refusing a replacement migration transaction/);assertNoWrites(base.root,before);assert.deepEqual(fs.readFileSync(receiptFile(base,plan)),knownReceipt);assert.equal(fs.existsSync(path.join(base.jobDir,"legacy")),false);assert.deepEqual(fs.readdirSync(migrationsDir(base)),[`${plan.planHash.slice(7)}.json`]);}
  finally{fs.rmSync(base.root,{recursive:true,force:true});}
});

test("preserves normal eligible legacy migration",async()=>{
  const base=fixture();
  try{
    const original=fs.readFileSync(path.join(base.jobDir,"legacy-state.json")),initialDigest=treeDigest(base.root),plan=await planFor(base);
    assert.equal(treeDigest(base.root),initialDigest,"dry-run planning must leave every fixture byte unchanged");
    const first=await applyLegacyMigration({root:base.root,plan,expectedPlanHash:plan.planHash});
    assert.equal(first.phase,"DONE");const job=JSON.parse(fs.readFileSync(jobFile(base),"utf8"));assert.equal(job.state.pipelineMigrationEvents.length,1);assert.equal(job.pipelineId,"p00-p13-v1");
    assert.equal(job.state.pipelineStage,"P00");assert.equal(job.state.startupComplete,undefined);assert.equal(job.state.workflowCursor,undefined);assert.equal(job.state.sideLaneSlots,undefined,"legacy projections must not carry into the P pipeline");
    assert.equal(fs.readFileSync(path.join(base.jobDir,"legacy",plan.sourceStateHash.slice(7),"job","legacy-state.json")).compare(original),0,"archived S12 source bytes must be retained exactly");
    assert.equal(fs.existsSync(path.join(base.jobDir,"legacy",plan.sourceStateHash.slice(7),"job","candidate.mp4")),false,"binary media bytes must not enter the durable archive");
    const archivedManifest=JSON.parse(fs.readFileSync(path.join(base.jobDir,"legacy",plan.sourceStateHash.slice(7),"manifest.json"),"utf8"));assert.equal(archivedManifest.files.find(row=>row.path.endsWith("candidate.mp4"))?.archived,false);
    assert.equal(fs.existsSync(path.join(base.root,"build","runtime","pipeline",episode,"current.json")),false,"migration must leave authentic P00 execution to the watcher");
    assert.equal((await validateMigrationReceipt({root:base.root,receipt:first})).ok,true);
    await assert.rejects(()=>applyLegacyMigration({root:base.root,plan,expectedPlanHash:`sha256:${"0".repeat(64)}`}),/stale migration plan hash/);
  }finally{fs.rmSync(base.root,{recursive:true,force:true});}

  for(const phase of ["PREPARED","ARCHIVED","RETAINED_BOUND"]){
    const sample=fixture();
    try{const plan=await planFor(sample);await assert.rejects(()=>applyLegacyMigration({root:sample.root,plan,expectedPlanHash:plan.planHash,faultAfterPhase:phase}),/injected migration interruption/);const resumed=await applyLegacyMigration({root:sample.root,plan,expectedPlanHash:plan.planHash});assert.equal(resumed.phase,"DONE",`migration resumes after ${phase}`);assert.equal(JSON.parse(fs.readFileSync(jobFile(sample),"utf8")).state.pipelineMigrationEvents.length,1);}
    finally{fs.rmSync(sample.root,{recursive:true,force:true});}
  }

  const leased=fixture();
  try{fs.writeFileSync(path.join(leased.jobDir,"lease.json"),JSON.stringify({expiresAt:new Date(Date.now()+60_000).toISOString(),ownerPid:process.pid}));await assert.rejects(()=>planFor(leased),/live owner lease/);}
  finally{fs.rmSync(leased.root,{recursive:true,force:true});}
  const journaled=fixture();
  try{const writeJournal=label=>{fs.writeFileSync(path.join(journaled.root,"build","stage_journal.json"),JSON.stringify({run:label}));fs.writeFileSync(path.join(journaled.root,"build","STAGE_STATUS.md"),`# ${label}\n`);};writeJournal("dry-run");const first=await planFor(journaled);writeJournal("apply");const second=await planFor(journaled);assert.equal(second.planHash,first.planHash);assert.equal(second.retainedInventoryHash,first.retainedInventoryHash);fs.writeFileSync(path.join(journaled.jobDir,"legacy-state.json"),JSON.stringify({stage:"S12",items:["changed"]}));const third=await planFor(journaled);assert.notEqual(third.planHash,first.planHash);}
  finally{fs.rmSync(journaled.root,{recursive:true,force:true});}
});

test("migration argument parser continues to normalize plan hashes",()=>{
  for(const given of ["sha256:"+"a".repeat(64),"a".repeat(64)])assert.equal(parseMigrationArgs(["--apply","--episode","EPX","--job","production/jobs/x","--plan-sha256",given])["--plan-sha256"],"sha256:"+"a".repeat(64));
  assert.throws(()=>parseMigrationArgs(["--apply","--episode","EPX","--job","production/jobs/x","--plan-sha256","sha256:zz"]),/apply requires --plan-sha256/);
});
