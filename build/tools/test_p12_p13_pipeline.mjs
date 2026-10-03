import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {verifyDelivery} from "./p12_delivery.mjs";
import {finalizeEpisode} from "./p13_finalize.mjs";
import {purgeTransientEpisodeMedia,purgeP13RunMedia} from "./lib/episode_media_retention.mjs";
import {DELIVERY_FILES,sha256File,validateRunSummaryIdentity,validateRoute} from "./lib/delivery_integrity.mjs";

const episode=assertFixtureEpisode("EP"+9+"02","create P12/P13 pipeline fixture");
const root=fs.mkdtempSync(path.join(os.tmpdir(),"p12-p13-pipeline-"));
try {
  const marker=path.join(root,"videos",episode,"_work","retained.bin");fs.mkdirSync(path.dirname(marker),{recursive:true});fs.writeFileSync(marker,"must survive a blocked finalization");
  assert.throws(()=>verifyDelivery({root,episode}),/missing required evidence|ENOENT|cannot|missing/i);
  assert.equal(fs.existsSync(path.join(root,DELIVERY_FILES.verification)),false,"failed final QA cannot publish delivery evidence");
  assert.throws(()=>finalizeEpisode({root,verification:{episode,assemblyRunId:"stale"}}),/ENOENT|stale|persisted|missing|required/i);
  assert.throws(()=>purgeTransientEpisodeMedia({root,episode,completion:{episode,status:"production-delivery-complete"}}),/persisted|missing|required|ENOENT/i);
  assert.equal(fs.readFileSync(marker,"utf8"),"must survive a blocked finalization","a paused pre-close route preserves transient input for resume");
  const runId="fixture-run",first=`videos/${episode}/_work/${runId}/selected.mp4`,second=`videos/${episode}/chapters/chapter-one/render.mp4`,final=`videos/${episode}/${episode}_FINAL.mp4`,library=path.join(root,"build/media_library/owned.mp4");
  for(const relative of [first,second,final]){const target=path.join(root,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,relative);}
  fs.mkdirSync(path.dirname(library),{recursive:true});fs.writeFileSync(library,"owned");
  assert.throws(()=>purgeP13RunMedia({root,episode,runId,paths:[first,second],pauseAfterDeletes:1}),/paused after durable progress/);
  assert.equal(fs.existsSync(path.join(root,first)),false,"purge checkpoints after deleting the first run-owned media file");
  const resumed=purgeP13RunMedia({root,episode,runId,paths:[first,second]});
  assert.equal(resumed.status,"PURGED");assert.equal(fs.existsSync(path.join(root,second)),false);assert.equal(fs.existsSync(path.join(root,final)),true);assert.equal(fs.readFileSync(library,"utf8"),"owned");
  assert.throws(()=>purgeP13RunMedia({root,episode,runId:"other-run",paths:[`videos/${episode}/${episode}_FINAL.mp4`]}),/outside the run-owned media scope/);
  const pRunId="run-v1-"+"a".repeat(64),jobId="job-fixture",runConfigPath=`build/runtime/pipeline/${episode}/runs/${pRunId}/run_config.json`;
  const put=(relative,value)=>{const target=path.join(root,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,typeof value==="string"?value:JSON.stringify(value));};
  put(runConfigPath,{runId:pRunId,episodeId:episode});
  put(`build/runtime/pipeline/${episode}/current.json`,{schemaVersion:"PipelinePointerV1",episodeId:episode,jobId,runId:pRunId,runConfigPath,runConfigHash:`sha256:${sha256File(root,runConfigPath)}`});
  const graphHash="7".repeat(64),graphFile="build/render_graph.json",chapterFile=`videos/${episode}/chapters/render_manifest.json`;
  put(graphFile,{schemaVersion:"RenderGraphV2",episodeId:episode,graphHash});put(chapterFile,{schemaVersion:"ChapterRenderManifestV1",episodeId:episode,runId:pRunId,renderGraphHash:graphHash,chapters:[{id:"chapter-one",sha256:"8".repeat(64)}]});
  put(DELIVERY_FILES.summary,"P12 complete");
  const summaryBinding={path:DELIVERY_FILES.summary,sha256:sha256File(root,DELIVERY_FILES.summary)};
  const identityPath=DELIVERY_FILES.identity;
  put(identityPath,{episode,stage:"S25",stageRunnerName:"outer-supervisor-guarded-assembly",runId:pRunId,stageRunId:"stage-p12-fixture",assemblyRunId:"assembly-fixture",graphHash,chapterManifestHash:sha256File(root,chapterFile),runSummary:summaryBinding,classification:"fresh-final-pass"});
  put(`build/runtime/pipeline/${episode}/receipts/P12.json`,{episodeId:episode,jobId,runId:pRunId,stageId:"P12",stageRunId:"stage-p12-fixture",gate:{status:"PASS"}});
  assert.throws(()=>validateRunSummaryIdentity(root,episode),/current P12 pipeline run/,"legacy S25 evidence cannot advance a P pipeline");
  put(identityPath,{episode,stage:"P12",runId:pRunId,stageRunId:"stage-p12-fixture",assemblyRunId:"assembly-fixture",graphHash,chapterManifestHash:sha256File(root,chapterFile),runSummary:summaryBinding,classification:"fresh-final-pass"});
  assert.equal(validateRunSummaryIdentity(root,episode).classified.next,"P13");
  put(DELIVERY_FILES.route,{episode,assemblyRunId:"assembly-fixture",runSummary:summaryBinding,runSummaryIdentity:{path:identityPath,sha256:sha256File(root,identityPath)},classification:"fresh-final-pass",next:"P13"});
  assert.equal(validateRoute(root,episode).route.next,"P13");
  console.log("P12/P13 pipeline PASS: failed current QA produces no verification, stale finalization is blocked, and pre-close pause preserves transient files.");
} finally {const tempBase=path.resolve(os.tmpdir())+path.sep;assert.ok(path.resolve(root).startsWith(tempBase));fs.rmSync(root,{recursive:true,force:true});}
