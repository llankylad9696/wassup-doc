#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {clearAuthorization, episodeClearKeepPaths, removeEpisodeTarget, writeClearAuthorization, writeRetireAuthorization, retireAuthorization, requireResetAuthorization, consumeRetireAuthorization, retireRecordPath, RETIRE_RECORD_TTL_MS} from "./lib/episode_clear_gate.mjs";
import {purgeEpisodeMedia, purgeP13RunMedia, purgeTerminalEpisodeMedia, purgeTransientEpisodeMedia} from "./lib/episode_media_retention.mjs";
import {evictLifetime,evictPlanned,planEviction,loadDiskBudgetConfig} from "./lib/disk_budget.mjs";

const root=makeTestTempDir("episode-clear-gate-"),episode="EP943",runId="fixture";
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const write=(relative,value)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);return file;};
const exists=relative=>fs.existsSync(path.join(root,relative));
try {
  const final=`videos/${episode}/${episode}_FINAL.mp4`,chapter=`videos/${episode}/chapters/ch1/render.mp4`;
  const candidate=`videos/${episode}/_work/${runId}/candidate.mp4`;
  write(final,"final video");write(chapter,"render chapter");write(candidate,"candidate");
  write(`videos/${episode}/YOUTUBE.md`,"final title and description");
  write(`videos/${episode}/chapters.json`,"{}");
  write(`videos/${episode}/youtube_metadata.json`,"{}");
  write(`videos/${episode}/rights/rights_packet.json`,"{}");
  write(`videos/${episode}/thumbnails/hero.jpg`,"final thumbnail");
  write(`videos/${episode}/thumbnails/preview.jpg`,"working preview");
  const externalThumbnail=`assets/generated/images/${episode}_final_thumbnail.png`;
  write(externalThumbnail,"approved final thumbnail");
  write(`videos/${episode}/thumbnails/package.json`,JSON.stringify({episode,thumbnails:[{path:`videos/${episode}/thumbnails/hero.jpg`},{path:externalThumbnail}]}));
  write("build/delivery_complete.json","{}");write("build/project_close.json","{}");
  write(`build/runtime/pipeline/${episode}/runs/${runId}/checkpoint.json`,"{}");
  const scopedCache=`build/task_cache/generated_images/${episode}_beat.png`;
  write(scopedCache,"generated working image");
  write("build/provider_cooldown.json","shared provider state");
  write(`production/jobs/job-${episode}/job.json`,JSON.stringify({episode,state:{status:"closed"}}));
  fs.copyFileSync(path.join(repo,"build/config/disk_budget.json"),write("build/config/disk_budget.json",fs.readFileSync(path.join(repo,"build/config/disk_budget.json"))));

  assert.equal(clearAuthorization({root,episode}).code,"NOT_AUTHORIZED");
  assert.throws(()=>purgeEpisodeMedia({root,episode}),/NOT_AUTHORIZED/);
  assert.throws(()=>purgeTransientEpisodeMedia({root,episode,completion:{}}),/NOT_AUTHORIZED/);
  assert.throws(()=>purgeP13RunMedia({root,episode,runId,paths:[candidate]}),/NOT_AUTHORIZED/);
  assert.equal(evictLifetime({root,episode,lifetime:"render-intermediate"}).code,"NOT_AUTHORIZED");
  const evictionPlan=planEviction({root,config:loadDiskBudgetConfig(root),floorBytes:10,projectedBytes:0,allowSharedCaches:true,freeSpaceProbe:()=>({availableBytes:0})});
  assert.equal(evictionPlan.classification,"NOT_AUTHORIZED_EPISODE_MEDIA","pressure planner defers unconfirmed episode media");
  assert(!evictionPlan.plannedEntries.some(row=>row.relative===scopedCache),"pressure planner excludes unconfirmed episode cache");
  assert.equal(planEviction({root,config:loadDiskBudgetConfig(root),floorBytes:1e12,projectedBytes:0,allowSharedCaches:true,freeSpaceProbe:()=>({availableBytes:0})}).classification,"disk_budget_insufficient","a shortfall a clear could not cover is not blamed on the missing confirmation");
  const scopedEntry=evictionPlan.entries.find(row=>row.relative===scopedCache);
  const forgedEviction=evictPlanned({...evictionPlan,plannedEntries:[scopedEntry],targetBytes:0});
  assert(forgedEviction.failures.some(row=>row.path===scopedCache),"executor rechecks authorization even for a stale plan");
  assert(exists(scopedCache),"unconfirmed episode cache survives disk eviction");
  const terminal=purgeTerminalEpisodeMedia({root});
  assert(terminal.some(row=>row.episode===episode&&row.status==="NOT_AUTHORIZED"));
  assert(exists(chapter)&&exists(candidate),"unconfirmed terminal sweep retains chapter and candidate bytes");

  const statement=`I confirm ${episode} is safe to clear`;
  const record=writeClearAuthorization({root,episode,statement});
  assert.equal(record.statement,statement);
  assert.equal(record.statementSha256,crypto.createHash("sha256").update(statement).digest("hex"));
  assert.equal(clearAuthorization({root,episode}).authorized,true);
  evictLifetime({root,episode,lifetime:"selected-asset"});
  assert(exists(externalThumbnail),"disk eviction retains package-bound final thumbnail");
  const keeps=episodeClearKeepPaths(root,episode);
  for(const required of [final,`videos/${episode}/thumbnails/package.json`,`videos/${episode}/thumbnails/hero.jpg`,externalThumbnail,`videos/${episode}/chapters.json`,`videos/${episode}/youtube_metadata.json`,`videos/${episode}/rights/rights_packet.json`,"build/delivery_complete.json","build/project_close.json"])
    assert(keeps.includes(required),`clear manifest keeps ${required}`);
  const removed=[];
  removeEpisodeTarget({root,target:path.join(root,"videos",episode),keepPaths:keeps,dryRun:false,reason:"confirmed clear",removed});
  removeEpisodeTarget({root,target:path.join(root,"build/runtime/pipeline",episode),keepPaths:keeps,dryRun:false,reason:"confirmed clear",removed});
  removeEpisodeTarget({root,target:path.join(root,scopedCache),keepPaths:keeps,dryRun:false,reason:"confirmed clear",removed});
  assert(!exists(chapter)&&!exists(candidate),"confirmed clear removes working media");
  assert(!exists(`videos/${episode}/thumbnails/preview.jpg`),"confirmed clear removes thumbnail previews");
  assert(!exists(`build/runtime/pipeline/${episode}/runs/${runId}/checkpoint.json`),"confirmed clear removes checkpoints");
  assert(!exists(scopedCache),"confirmed clear removes episode task cache");
  for(const required of keeps.filter(relative=>relative.startsWith(`videos/${episode}/`)||relative==="build/delivery_complete.json"||relative==="build/project_close.json"))
    assert(exists(required),`confirmed clear retains ${required}`);
  assert(exists("build/provider_cooldown.json"),"confirmed clear retains shared provider state");
  assert(removed.some(row=>chapter.startsWith(`${row.path.replaceAll("\\","/")}/`)),"remove manifest records the chapter subtree");
  fs.writeFileSync(path.join(root,final),"changed final");
  assert.equal(clearAuthorization({root,episode}).code,"NOT_AUTHORIZED","clear record is bound to final video bytes");

  // episode-retire-undelivered-single-use: undelivered retire (2026-10-21: an abandoned attempt restarted from the beginning).
  {
    const retireRoot=makeTestTempDir("episode-retire-gate-"),retireEpisode="EP944",start=Date.parse("2026-10-21T02:00:00.000Z");
    try {
      const statementText=`${retireEpisode} old job is safe to clear`;
      assert.throws(()=>writeRetireAuthorization({root:retireRoot,episode:retireEpisode,statement:"go ahead",now:start}),/safe to clear/);
      fs.mkdirSync(path.join(retireRoot,"videos",retireEpisode),{recursive:true});
      fs.writeFileSync(path.join(retireRoot,"videos",retireEpisode,`${retireEpisode}_FINAL.mp4`),"final");
      assert.throws(()=>writeRetireAuthorization({root:retireRoot,episode:retireEpisode,statement:statementText,now:start}),/final video exists/);
      fs.rmSync(path.join(retireRoot,"videos",retireEpisode,`${retireEpisode}_FINAL.mp4`));
      const retire=writeRetireAuthorization({root:retireRoot,episode:retireEpisode,statement:statementText,now:start});
      assert.equal(retire.kind,"undelivered-retire");
      assert.equal(retireAuthorization({root:retireRoot,episode:retireEpisode,now:start+60_000}).authorized,true);
      assert.equal(requireResetAuthorization({root:retireRoot,episode:retireEpisode,now:start+60_000}).kind,"undelivered-retire");
      assert.equal(clearAuthorization({root:retireRoot,episode:retireEpisode}).authorized,false,"a retire record never authorises the media purges");
      assert.equal(retireAuthorization({root:retireRoot,episode:retireEpisode,now:start+RETIRE_RECORD_TTL_MS+1}).authorized,false,"retire record expires");
      assert(episodeClearKeepPaths(retireRoot,retireEpisode).includes(retireRecordPath(retireEpisode)),"reset keeps the retire record until it is consumed");
      const consumed=consumeRetireAuthorization({root:retireRoot,episode:retireEpisode,now:start+120_000});
      assert(consumed.startsWith(`build/runtime/episode_clear/${retireEpisode}.retire.consumed-`));
      assert.equal(retireAuthorization({root:retireRoot,episode:retireEpisode,now:start+120_000}).authorized,false,"a consumed retire record authorises nothing");
      assert.throws(()=>requireResetAuthorization({root:retireRoot,episode:retireEpisode,now:start+120_000}),/NOT_AUTHORIZED/);
    } finally {removeTempDirSafe(retireRoot);}
  }

  // The imported P13 fixture runs the actual adapter and checks chapter, run media and freeze persistence.
  await import("./test_p12_p13_pipeline.mjs");
  console.log("test_episode_clear_gate: PASS");
} finally {removeTempDirSafe(root);}
