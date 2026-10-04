import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
function fixture(){const root=makeTestTempDir("p-migration-fixture-"),jobId="fixture-job-migration",jobDir=path.join(root,"production","jobs",jobId);fs.mkdirSync(jobDir,{recursive:true});fs.mkdirSync(path.join(root,"production","reservations",episode),{recursive:true});fs.copyFileSync(path.resolve("production/EXECUTION_MAP.json"),path.join(root,"production","EXECUTION_MAP.json"));fs.writeFileSync(path.join(jobDir,"job.json"),JSON.stringify({jobId,episode,state:{status:"claimed",lastProgressStage:"S12",startupComplete:true,workflowCursor:{stage:"S12"},sideLaneSlots:{history:{status:"complete"}}}}));fs.writeFileSync(path.join(root,"production","reservations",episode,"reservation.json"),JSON.stringify({jobId,episode}));fs.writeFileSync(path.join(jobDir,"legacy-state.json"),JSON.stringify({stage:"S12",items:["retained"]}));fs.writeFileSync(path.join(jobDir,"candidate.mp4"),Buffer.from("transient legacy media"));return {root,jobId,jobDir};}
try {
  const base=fixture();
  try {
    const original=fs.readFileSync(path.join(base.jobDir,"legacy-state.json"));
    const initialDigest=treeDigest(base.root),plan=await planLegacyMigration({root:base.root,episode,jobDir:`production/jobs/${base.jobId}`});
    assert.equal(treeDigest(base.root),initialDigest,"dry-run planning must leave every fixture byte unchanged");
    const first=await applyLegacyMigration({root:base.root,plan,expectedPlanHash:plan.planHash});
    const second=await applyLegacyMigration({root:base.root,plan,expectedPlanHash:plan.planHash});
    assert.equal(first.eventId,second.eventId);assert.equal(second.phase,"DONE");
    const job=JSON.parse(fs.readFileSync(path.join(base.jobDir,"job.json"),"utf8"));
    assert.equal(job.state.pipelineMigrationEvents.length,1,"reapplying a plan must not duplicate its event");assert.equal(job.pipelineId,"p00-p13-v1");
    assert.equal(job.state.pipelineStage,"P00");assert.equal(job.state.startupComplete,undefined);assert.equal(job.state.workflowCursor,undefined);assert.equal(job.state.sideLaneSlots,undefined,"legacy projections must not carry into the P pipeline");
    assert.equal(fs.readFileSync(path.join(base.jobDir,"legacy",plan.sourceStateHash.slice(7),"job","legacy-state.json")).compare(original),0,"archived S12 source bytes must be retained exactly");
    assert.equal(fs.existsSync(path.join(base.jobDir,"legacy",plan.sourceStateHash.slice(7),"job","candidate.mp4")),false,"binary media bytes must not enter the durable archive");
    const archivedManifest=JSON.parse(fs.readFileSync(path.join(base.jobDir,"legacy",plan.sourceStateHash.slice(7),"manifest.json"),"utf8"));assert.equal(archivedManifest.files.find(row=>row.path.endsWith("candidate.mp4"))?.archived,false,"binary ownership must remain represented in the archive manifest");
    assert.equal(fs.existsSync(path.join(base.root,"build","runtime","pipeline",episode,"current.json")),false,"migration must leave authentic P00 execution to the watcher");
    assert.equal((await validateMigrationReceipt({root:base.root,receipt:second})).ok,true);
    await assert.rejects(()=>applyLegacyMigration({root:base.root,plan,expectedPlanHash:`sha256:${"0".repeat(64)}`}),/stale migration plan hash/);
  } finally {fs.rmSync(base.root,{recursive:true,force:true});}

  for(const phase of ["PREPARED","ARCHIVED","RETAINED_BOUND","STATE_SWITCHED"]){
    const sample=fixture();
    try {const plan=await planLegacyMigration({root:sample.root,episode,jobDir:`production/jobs/${sample.jobId}`});await assert.rejects(()=>applyLegacyMigration({root:sample.root,plan,expectedPlanHash:plan.planHash,faultAfterPhase:phase}),/injected migration interruption/);const resumed=await applyLegacyMigration({root:sample.root,plan,expectedPlanHash:plan.planHash});assert.equal(resumed.phase,"DONE",`migration resumes after ${phase}`);const job=JSON.parse(fs.readFileSync(path.join(sample.jobDir,"job.json"),"utf8"));assert.equal(job.state.pipelineMigrationEvents.length,1,`migration after ${phase} has one event`);} finally {fs.rmSync(sample.root,{recursive:true,force:true});}
  }

  const leased=fixture();
  try {fs.writeFileSync(path.join(leased.jobDir,"lease.json"),JSON.stringify({expiresAt:new Date(Date.now()+60_000).toISOString(),ownerPid:process.pid}));await assert.rejects(()=>planLegacyMigration({root:leased.root,episode,jobDir:`production/jobs/${leased.jobId}`}),/live owner lease/);} finally {fs.rmSync(leased.root,{recursive:true,force:true});}
  // The wrapper journals itself between dry-run and apply; that must not make the plan stale (rehearsal, 2026-10-04).
  const journaled=fixture();
  try {
    const writeJournal=label=>{fs.mkdirSync(path.join(journaled.root,"build"),{recursive:true});fs.writeFileSync(path.join(journaled.root,"build","stage_journal.json"),JSON.stringify({run:label}));fs.writeFileSync(path.join(journaled.root,"build","STAGE_STATUS.md"),`# ${label}\n`);};
    writeJournal("dry-run");
    const first=await planLegacyMigration({root:journaled.root,episode,jobDir:`production/jobs/${journaled.jobId}`});
    writeJournal("apply");
    const second=await planLegacyMigration({root:journaled.root,episode,jobDir:`production/jobs/${journaled.jobId}`});
    assert.equal(second.planHash,first.planHash,"wrapper journal writes keep the plan identity");
    assert.equal(second.retainedInventoryHash,first.retainedInventoryHash);
    fs.writeFileSync(path.join(journaled.jobDir,"legacy-state.json"),JSON.stringify({stage:"S12",items:["changed"]}));
    const third=await planLegacyMigration({root:journaled.root,episode,jobDir:`production/jobs/${journaled.jobId}`});
    assert.notEqual(third.planHash,first.planHash,"a real source change still makes the plan stale");
  } finally {fs.rmSync(journaled.root,{recursive:true,force:true});}
  // Its own stage_runner wrapper (STAGE_RUN_ID) is not a competing producer; any other live stage still is.
  const wrapped=fixture(),previousRunId=process.env.STAGE_RUN_ID;
  try {
    fs.mkdirSync(path.join(wrapped.root,"build"),{recursive:true});
    fs.writeFileSync(path.join(wrapped.root,"build","stage_journal.json"),JSON.stringify({active:{"own-run":{stage:"pipeline-migration",episode,pid:process.pid}}}));
    process.env.STAGE_RUN_ID="own-run";
    await planLegacyMigration({root:wrapped.root,episode,jobDir:`production/jobs/${wrapped.jobId}`});
    process.env.STAGE_RUN_ID="another-run";
    await assert.rejects(()=>planLegacyMigration({root:wrapped.root,episode,jobDir:`production/jobs/${wrapped.jobId}`}),/active producer stage/);
  } finally {if(previousRunId===undefined)delete process.env.STAGE_RUN_ID;else process.env.STAGE_RUN_ID=previousRunId;fs.rmSync(wrapped.root,{recursive:true,force:true});}
} catch(error) {throw error;}
console.log("P pipeline migration tests passed");
