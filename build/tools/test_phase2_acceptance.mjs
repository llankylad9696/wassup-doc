#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {initializeProfilePackWorkspace, validateProfilePackReceipt} from "./lib/profile_pack.mjs";
import {writeProfilePackCanaryAcceptance, verifyProfilePackCanaryAcceptance, PROFILE_PACK_ACCEPTANCE_KIND, PROFILE_PACK_ACCEPTANCE_RELATIVE} from "./lib/profile_pack_acceptance.mjs";
import {ingestChannelPerformance} from "./lib/channel_performance_learning.mjs";
import {evaluateChannelPerformanceAcceptance, verifyChannelPerformanceAcceptance, writeChannelPerformanceAcceptance, CHANNEL_PERFORMANCE_ACCEPTANCE_RELATIVE} from "./lib/channel_performance_acceptance.mjs";
import {validateBuild1AcceptanceReceipt} from "./lib/build1_goal_completion.mjs";
import {GATE_FILES_AUTO, GATE_FILES_HARDCODED} from "./lib/gate_integrity.mjs";

const repo = process.cwd();
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "wassup-phase2-acceptance-"));
const copy = (root, relative) => { const target=path.join(root,relative); fs.mkdirSync(path.dirname(target),{recursive:true}); fs.cpSync(path.join(repo,relative),target,{recursive:true}); };
const put = (root, relative, value) => { const file=path.join(root,relative); fs.mkdirSync(path.dirname(file),{recursive:true}); fs.writeFileSync(file,Buffer.isBuffer(value)||typeof value==="string"?value:`${JSON.stringify(value,null,2)}\n`); return file; };
const git = (root, ...args) => spawnSync("git", ["-c", `safe.directory=${path.resolve(root)}`, "-C", root, ...args], {encoding:"utf8",windowsHide:true,shell:false});

function pack(channelId="real-new-channel", name="Real New Channel") {
  const intelligence=JSON.parse(fs.readFileSync(path.join(repo,"build/intelligence/channel_profile.json"),"utf8"));
  intelligence.primary_niche="portable real-channel acceptance test";
  intelligence.niche_id="portable-real-channel";
  intelligence.domain_strategy=null;
  intelligence.audience={...intelligence.audience,region:"United States"};
  return {schemaVersion:1,kind:"wassup-doc-profile-pack",packId:`${channelId}-pack-v1`,channelId,channel:{name},profileMarkdown:`# Channel profile\n\n- Name: ${name}\n- Format: evidence-led explainer\n`,intelligence,evidence:["real channel evidence is externally supplied in production; this is a contract test only"]};
}

function seedPerformance(root,doc,{platformChannelId="UCaaaaaaaaaaaaaaaaaaaaaa",ownerTitle=doc.channel.name,videoChannelId=platformChannelId,videoPublishedAt=null}={}) {
  const ownerRelative="production/analytics/imports/raw/owned-channel.json";
  const ownerFile=put(root,ownerRelative,{kind:"youtube#channelListResponse",etag:"fixture-owner-response",items:[{kind:"youtube#channel",id:platformChannelId,snippet:{title:ownerTitle}}]});
  const ownership={kind:"youtube-data-api-owned-channel-response",path:ownerRelative,sha256:sha(fs.readFileSync(ownerFile)),request:{mine:true}};
  for(let index=1;index<=3;index++){
    const videoId=`video-${index}`, publishedAt="2026-08-01T00:00:00.000Z", observedAt="2026-08-10T00:00:00.000Z";
    const metrics={impressions:5000+index,views:5000+index,browseCtr:0.05+index/1000,averageViewDurationSec:180+index};
    const videoRelative=`production/analytics/imports/raw/${videoId}-video.json`;
    const videoFile=put(root,videoRelative,{kind:"youtube#videoListResponse",etag:`fixture-video-list-${index}`,pageInfo:{totalResults:1,resultsPerPage:1},items:[{kind:"youtube#video",etag:`fixture-video-${index}`,id:videoId,snippet:{publishedAt:videoPublishedAt||publishedAt,channelId:videoChannelId,title:`Fixture video ${index}`,channelTitle:ownerTitle,liveBroadcastContent:"none"}}]});
    const analyticsRelative=`production/analytics/imports/raw/${videoId}-analytics.json`;
    const analyticsFile=put(root,analyticsRelative,{kind:"youtubeAnalytics#resultTable",columnHeaders:[{name:"video",columnType:"DIMENSION",dataType:"STRING"},{name:"day",columnType:"DIMENSION",dataType:"STRING"},{name:"views",columnType:"METRIC",dataType:"INTEGER"},{name:"averageViewDuration",columnType:"METRIC",dataType:"INTEGER"}],rows:[[videoId,observedAt.slice(0,10),metrics.views,metrics.averageViewDurationSec]]});
    const reachRelative=`production/analytics/imports/raw/${videoId}-reach.csv`;
    const reachFile=put(root,reachRelative,`date,channel_id,video_id,video_thumbnail_impressions,video_thumbnail_impressions_ctr\n2026-08-10,${platformChannelId},${videoId},${metrics.impressions},${metrics.browseCtr}\n`);
    const raw=[
      {kind:"youtube-data-api-video-response",path:videoRelative,sha256:sha(fs.readFileSync(videoFile))},
      {kind:"youtube-analytics-api-response",path:analyticsRelative,sha256:sha(fs.readFileSync(analyticsFile))},
      {kind:"youtube-reporting-api-export",path:reachRelative,sha256:sha(fs.readFileSync(reachFile))},
    ];
    const sourceDoc={schemaVersion:1,kind:"youtube-performance-normalization",channelId:doc.channelId,platformChannelId,videoId,publishedAt,observedAt,metrics,provenance:{ownership,raw}};
    const relative=`production/analytics/imports/${videoId}.json`,file=put(root,relative,sourceDoc),sourceSha=sha(fs.readFileSync(file));
    ingestChannelPerformance({root,observation:{schemaVersion:2,kind:"youtube-performance-observation",channelId:doc.channelId,platformChannelId,videoId,publishedAt,observedAt,source:{kind:"youtube-analytics-export",path:relative,sha256:sourceSha,ownership,raw},metrics}});
  }
  return {platformChannelId,ownerRelative};
}

function gitBackedRoot() {
  const root=temp();
  for(const relative of ["build/config","build/style_profiles","build/schemas","production/SUPERVISOR_POLICY.json","production/CHANNEL_PROFILE.md","build/intelligence/channel_profile.json"]) copy(root,relative);
  assert.equal(git(root,"init").status,0); git(root,"config","user.email","phase2@example.invalid"); git(root,"config","user.name","Phase2 Test");
  assert.equal(git(root,"add",".").status,0); assert.equal(git(root,"commit","-m","baseline").status,0);
  return root;
}

assert.equal(GATE_FILES_HARDCODED.includes("production/CHANNEL_PROFILE.md"),false,"channel-owned ProfilePack data must not require protected-gate reapproval for every new channel");
assert.equal(GATE_FILES_AUTO.includes("production/CHANNEL_PROFILE.md"),false,"channel-owned ProfilePack context must remain outside executable gate tracking just like build/intelligence/channel_profile.json; intake/prospective proof bind its exact bytes instead");

// A pristine checkout may replace the committed project/qualification baseline, but arbitrary dirty
// or previously-used channel state remains protected against silent hot-swap.
{
  const root=gitBackedRoot(), doc=pack(), bytes=Buffer.from(`${JSON.stringify(doc,null,2)}\n`);
  const receipt=initializeProfilePackWorkspace({root,pack:doc,packBytes:bytes,sourceLabel:"profiles/new-channel.json",now:()=>"2026-09-02T20:00:00.000Z"});
  assert.equal(receipt.realCanaryProof,false,"pristine bootstrap remains context provenance, never real proof");
  assert.equal(validateProfilePackReceipt(root).ok,true);
  const changed=String(git(root,"diff","--name-only").stdout||"").trim().split(/\r?\n/).filter(Boolean).sort();
  assert.deepEqual(changed,["build/intelligence/channel_profile.json","production/CHANNEL_PROFILE.md"],"ProfilePack bootstrap may change channel context only, never universal engine source");
  fs.rmSync(root,{recursive:true,force:true});
}
{
  const root=gitBackedRoot();
  fs.appendFileSync(path.join(root,"production/CHANNEL_PROFILE.md"),"\nmanual dirty edit\n");
  assert.throws(()=>initializeProfilePackWorkspace({root,pack:pack()}),/refuses to overwrite/i,"dirty pre-existing channel data cannot be silently treated as a pristine bootstrap baseline");
  fs.rmSync(root,{recursive:true,force:true});
}
{
  const root=gitBackedRoot();
  put(root,"production/completed/old-job/job.json",{jobId:"old-job"});
  assert.throws(()=>initializeProfilePackWorkspace({root,pack:pack()}),/unfinished production work|refuses to overwrite/i,"a workspace with production history cannot be reinterpreted as a new-channel bootstrap");
  fs.rmSync(root,{recursive:true,force:true});
}

// ProfilePack whole-goal acceptance cannot be minted from initialization alone. The writer is
// exercised only with an injected real-canary semantic result in a temp root; the live verifier is
// separately asserted to reject that same receipt because no prospective production proof exists.
{
  const root=gitBackedRoot(), doc=pack(); initializeProfilePackWorkspace({root,pack:doc});
  const head=String(git(root,"rev-parse","HEAD").stdout).trim().toLowerCase();
  put(root,"production/completed/real-job/job.json",{jobId:"real-job",episode:["EP","111"].join("")});
  const profile=validateProfilePackReceipt(root).receipt;
  const injected=()=>({eligible:true,channelId:profile.channelId,packSha256:profile.packSha256,qualifyingJobs:[{jobId:"real-job",episode:["EP","111"].join(""),contextId:"c".repeat(64),engineCommit:head}],failures:[]});
  const written=writeProfilePackCanaryAcceptance({root,head,canaryEvaluator:injected});
  assert.equal(written.ok,true);
  assert.equal(written.receipt.kind,"profilepack-real-canary-mechanism");
  assert.equal(verifyProfilePackCanaryAcceptance(root,{doc:written.receipt,head,canaryEvaluator:injected}).ok,true);
  const terminal=validateBuild1AcceptanceReceipt(root,PROFILE_PACK_ACCEPTANCE_RELATIVE,{kind:PROFILE_PACK_ACCEPTANCE_KIND,head});
  assert.equal(terminal.ok,false,"generic ProfilePack real-canary acceptance is no longer a terminal Build-1 obligation");
  assert.match(terminal.failures.join(" "),/no registered deterministic verifier/i);
  fs.rmSync(root,{recursive:true,force:true});
}

// Regression: a caller-authored normalized JSON file is not first-party analytics provenance.
// Before the provenance boundary fix, three such untracked files were sufficient to mint acceptance.
{
  const root=gitBackedRoot(), doc=pack(); initializeProfilePackWorkspace({root,pack:doc});
  let rejectedAtIngest=false;
  for(let index=1;index<=3;index++){
    const videoId=`legacy-video-${index}`, publishedAt="2026-08-01T00:00:00.000Z", observedAt="2026-08-10T00:00:00.000Z";
    const metrics={impressions:5000+index,views:5000+index,browseCtr:0.05+index/1000,averageViewDurationSec:180+index};
    const sourceDoc={channelId:doc.channelId,videoId,publishedAt,observedAt,metrics};
    const relative=`production/analytics/imports/${videoId}.json`,file=put(root,relative,sourceDoc),sourceSha=sha(fs.readFileSync(file));
    try {
      ingestChannelPerformance({root,observation:{schemaVersion:1,kind:"youtube-performance-observation",channelId:doc.channelId,videoId,publishedAt,observedAt,source:{kind:"youtube-analytics-export",path:relative,sha256:sourceSha},metrics}});
    } catch (error) {
      rejectedAtIngest=/provenance|platform|schema/i.test(String(error?.message||error));
      if(!rejectedAtIngest) throw error;
      break;
    }
  }
  if(!rejectedAtIngest) assert.equal(evaluateChannelPerformanceAcceptance({root}).eligible,false,"caller-authored normalized JSON without raw first-party provenance/owned UC binding must never satisfy CTR/AVD acceptance");
  fs.rmSync(root,{recursive:true,force:true});
}

// OAuth ownership must bind both the UC id and the first-party channel title to the active ProfilePack.
{
  const root=gitBackedRoot(), doc=pack("grocery-verdict","Grocery Verdict"); initializeProfilePackWorkspace({root,pack:doc});
  assert.throws(()=>seedPerformance(root,doc,{ownerTitle:"Different Owned Channel"}),/owned channel title.*ProfilePack channel name/i,"an OAuth-owned UC with the wrong first-party title cannot satisfy the Grocery Verdict ProfilePack");
  fs.rmSync(root,{recursive:true,force:true});
}

// Every analytics video must itself be bound to the same owned UC and to its first-party publish timestamp.
{
  const root=gitBackedRoot(), doc=pack("grocery-verdict","Grocery Verdict"); initializeProfilePackWorkspace({root,pack:doc});
  assert.throws(()=>seedPerformance(root,doc,{videoChannelId:"UCbbbbbbbbbbbbbbbbbbbbbb"}),/video.*channel.*owned|owned.*video.*channel/i,"metric bytes for a video outside the owned UC cannot satisfy Grocery Verdict acceptance");
  fs.rmSync(root,{recursive:true,force:true});
}
{
  const root=gitBackedRoot(), doc=pack("grocery-verdict","Grocery Verdict"); initializeProfilePackWorkspace({root,pack:doc});
  assert.throws(()=>seedPerformance(root,doc,{videoPublishedAt:"2026-08-09T00:00:00.000Z"}),/publish.*first-party|first-party.*publish/i,"caller-supplied publishedAt cannot age a video beyond first-party YouTube lifecycle metadata");
  fs.rmSync(root,{recursive:true,force:true});
}

// CTR/AVD acceptance consumes a hash-bound normalization plus retained raw first-party bytes,
// requires one OAuth-owned UC channel across >=3 mature videos, and revalidates all of it at acceptance.
{
  const root=gitBackedRoot(), doc=pack("grocery-verdict","Grocery Verdict"); initializeProfilePackWorkspace({root,pack:doc});
  const head=String(git(root,"rev-parse","HEAD").stdout).trim().toLowerCase();
  const {platformChannelId,ownerRelative}=seedPerformance(root,doc);
  const live=evaluateChannelPerformanceAcceptance({root});
  assert.equal(live.eligible,true,live.failures.join("; "));
  assert.equal(live.channelName,"Grocery Verdict");
  assert.equal(live.videoIds.length,3);
  assert.equal(live.platformChannelId,platformChannelId,"acceptance projects the raw OAuth-owned UC identity separately from the local ProfilePack channel id");
  const accepted=writeChannelPerformanceAcceptance({root,head});
  assert.equal(accepted.ok,true,accepted.failures?.join("; "));
  assert.equal(accepted.receipt.productionProven,false);
  assert.equal(accepted.receipt.platformChannelId,platformChannelId);
  assert.equal(accepted.receipt.evidence.some(row=>row.path===ownerRelative),true,"acceptance receipt retains the owned-channel first-party response hash");
  assert.equal(accepted.receipt.evidence.some(row=>row.path.endsWith("video-1-video.json")),true,"acceptance receipt retains first-party video channel/publication lifecycle metadata");
  assert.equal(accepted.receipt.evidence.some(row=>row.path.endsWith("video-1-reach.csv")),true,"acceptance receipt retains raw metric provenance, not only normalized JSON");
  assert.equal(verifyChannelPerformanceAcceptance(root,{doc:accepted.receipt,head}).ok,true);
  assert.equal(validateBuild1AcceptanceReceipt(root,CHANNEL_PERFORMANCE_ACCEPTANCE_RELATIVE,{kind:"ctr-avd-learning-integration",head}).ok,true,"real-input performance evidence must be reachable by the whole-goal deterministic verifier");
  assert.equal(git(root,"add","production/analytics/imports/video-2.json").status,0);
  assert.equal(evaluateChannelPerformanceAcceptance({root}).eligible,false,"a staged/tracked analytics normalization cannot masquerade as an external real-input import");
  assert.equal(git(root,"reset","--","production/analytics/imports/video-2.json").status,0);
  assert.equal(git(root,"add","production/analytics/imports/raw/video-2-reach.csv").status,0);
  assert.equal(evaluateChannelPerformanceAcceptance({root}).eligible,false,"Git-tracked raw provenance cannot satisfy the external first-party input boundary");
  assert.equal(git(root,"reset","--","production/analytics/imports/raw/video-2-reach.csv").status,0);
  fs.appendFileSync(path.join(root,"production/analytics/imports/raw/video-1-reach.csv"),"tamper\n");
  assert.equal(verifyChannelPerformanceAcceptance(root,{doc:accepted.receipt,head}).ok,false,"raw first-party source-byte tampering after ingestion revokes CTR/AVD acceptance");
  fs.rmSync(root,{recursive:true,force:true});
}

{
  const root=gitBackedRoot(), doc=pack("other-real-channel","Other Real Channel"); initializeProfilePackWorkspace({root,pack:doc});
  const head=String(git(root,"rev-parse","HEAD").stdout).trim().toLowerCase();
  seedPerformance(root,doc);
  const accepted=writeChannelPerformanceAcceptance({root,head});
  assert.equal(accepted.ok,true,"generic channel-performance acceptance remains reusable outside the terminal Build-1 goal");
  assert.equal(verifyChannelPerformanceAcceptance(root,{doc:accepted.receipt,head}).ok,true);
  const terminal=validateBuild1AcceptanceReceipt(root,CHANNEL_PERFORMANCE_ACCEPTANCE_RELATIVE,{kind:"ctr-avd-learning-integration",head});
  assert.equal(terminal.ok,false,"Build-1 CTR/AVD terminal evidence must be Grocery Verdict-only");
  assert.match(terminal.failures.join(" "),/Grocery Verdict/i);
  fs.rmSync(root,{recursive:true,force:true});
}

console.log("test_phase2_acceptance: PASS (pristine ProfilePack bootstrap, real-canary fail-closed acceptance, hash-bound real-input CTR/AVD proof)");
