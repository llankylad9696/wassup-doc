#!/usr/bin/env node
// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — P11 producer gates follow the pinned render and preflight contract.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {validatePxx} from "./lib/p_stage_gates.mjs";
import {buildTerminalGapLedger} from "./p08_gap_resolution.mjs";
import {produceP07} from "./p07_allocate.mjs";
import {produceP08} from "./p08_gap_resolution.mjs";
import {produceP09} from "./p09_audio_plan.mjs";
import {produceP10} from "./p10_lock_compile.mjs";
import {produceP11} from "./p11_render_chapters.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";

const episode=assertFixtureEpisode(`EP${String(910+(process.pid%80)).padStart(3,"0")}`);
const runId=`run-v1-${crypto.createHash("sha256").update(`${episode}:${process.pid}`).digest("hex")}`;
const root=fs.mkdtempSync(path.join(process.cwd(),".w320-p07-p11-"));
const context={root,episode,jobId:`fixture-${process.pid}`,runId,stageRunId:`fixture-stage-${process.pid}`,profile:{},capabilitySnapshot:{schemaVersion:"CapabilitySnapshotV1",registryHash:"a".repeat(64),engineCommit:"b".repeat(40),profileId:"fixture",treatments:[]},policy:{maxWideningRounds:2},deliveryProfile:{sha256:`sha256:${"c".repeat(64)}`},runConfig:{inputHashes:{}},paths:{base:path.join(root,"build/runtime/pipeline",episode),run:path.join(root,"build/runtime/pipeline",episode,"runs",runId),receipts:path.join(root,"build/runtime/pipeline",episode,"receipts"),attempt:path.join(root,"attempt")},checkpointStore:{readCheckpoint:()=>null,writeCheckpoint:()=>({}),completeCheckpoint:()=>{}},services:{}};
try{
  const terminals=buildTerminalGapLedger([]);
  assert.deepEqual(terminals.rows,[]);
  assert.equal(validateSchema({schemaVersion:"PGapSetV1",episodeId:episode,runId,items:[],extra:true},JSON.parse(fs.readFileSync("build/schemas/PGapSetV1.schema.json","utf8"))).length>0,true,"strict P artifacts reject unknown fields");
  for(const [stage,producer] of [["P07",produceP07],["P08",produceP08],["P09",produceP09],["P10",produceP10],["P11",produceP11]]){
    assert.equal(typeof producer,"function",`${stage} exports a side-effect-free producer`);
    const gate=await validatePxx[stage]({context,outputs:[],phase:"pre"});
    assert.equal(gate.ok,false,`${stage} fails closed without current predecessor evidence`);
  }
  const packageJson=JSON.parse(fs.readFileSync("package.json","utf8"));
  for(let index=7;index<=11;index++){const nn=String(index).padStart(2,"0");assert.match(packageJson.scripts[`p${nn}`],new RegExp(`stage_runner\\.mjs P${nn} --evidence build/runtime/pipeline/EP###/receipts/P${nn}\\.json -- node build/tools/p${nn}.*\\.mjs`));}
  console.log("P07-P11 PIPELINE CONTRACT PASS: producer exports, strict schemas, empty terminal ledger, canonical stage scripts, and fail-closed predecessor gates.");
}finally{fs.rmSync(root,{recursive:true,force:true});}
