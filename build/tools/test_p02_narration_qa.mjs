#!/usr/bin/env node
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {mapBeatSpans,writeNarrationQaReport} from "./p02_narration_alignment.mjs";

const EP_A=assertFixtureEpisode(["EP","9","45"].join(""));
const words=list=>({words:list.map(([text,startMs,endMs],i)=>({wordId:`w-${String(i+1).padStart(6,"0")}`,text,startMs,endMs}))});
test("matching narration maps every beat",()=>{
  const pkg={beats:[{beatId:"b1",narration:"The dam rose."},{beatId:"b2",narration:"It held."}]};
  assert.deepEqual(mapBeatSpans(pkg,words([["The",0,200],["dam",200,400],["rose.",400,700],["It",800,900],["held.",900,1200]])),[{beatId:"b1",startWordId:"w-000001",endWordId:"w-000003",startMs:0,endMs:700},{beatId:"b2",startWordId:"w-000004",endWordId:"w-000005",startMs:800,endMs:1200}]);
});
test("every mismatched beat is reported",()=>{
  const pkg={beats:[{beatId:"b1",narration:"The dam rose."},{beatId:"b2",narration:"It held."}]},alignment=words([["The",0,200],["damn",200,400],["rows.",400,700],["It",800,900],["held.",900,1200]]);
  assert.throws(()=>mapBeatSpans(pkg,alignment),error=>{assert.equal(error.code,"COVERAGE_BLOCK");assert.equal(error.message,'P02 narration differs from the script (no ordered narration word mapping) in 1 beat(s); first: beat b1 script word 2 "dam" was heard as "damn" at 200 ms');assert.deepEqual(error.narrationMismatches,[{beatId:"b1",expectedWordIndex:1,expectedWord:"dam",heardWord:"damn",heardAtMs:200,narration:"The dam rose."}]);return true;});
  const three={beats:[...pkg.beats,{beatId:"b3",narration:"Water fell."}]},threeWords=words([["The",0,200],["damn",200,400],["rows.",400,700],["It",800,900],["held.",900,1200],["Water",1300,1500],["fall.",1500,1800]]);
  assert.throws(()=>mapBeatSpans(three,threeWords),error=>{assert.deepEqual(error.narrationMismatches.map(row=>row.beatId),["b1","b3"]);return true;});
});
test("numbers as words survive the round trip",()=>{
  const pkg={beats:[{beatId:"b1",narration:"In nineteen thirty-one the work began."}]};
  assert.equal(mapBeatSpans(pkg,words([["In",0,100],["1931",100,400],["the",400,500],["work",500,700],["began.",700,1000]])).length,1);
  assert.throws(()=>mapBeatSpans(pkg,words([["In",0,100],["1913",100,400],["the",400,500],["work",500,700],["began.",700,1000]])),error=>{assert.deepEqual(error.narrationMismatches[0],{beatId:"b1",expectedWordIndex:1,expectedWord:"1931",heardWord:"1913",heardAtMs:100,narration:pkg.beats[0].narration});return true;});
});
test("qa report file",()=>{
  const root=makeTestTempDir("w446-p02-");try{const mismatch={beatId:"b1",expectedWordIndex:1,expectedWord:"dam",heardWord:"damn",heardAtMs:200,narration:"The dam rose."},relative=writeNarrationQaReport({root,episode:EP_A,runId:"run-fixture",audioSha256:"a".repeat(64),mismatches:[mismatch]});assert.equal(relative,`build/runtime/pipeline/${EP_A}/runs/run-fixture/narration_qa.json`);assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,relative),"utf8")),{schemaVersion:"NarrationQaReportV1",episodeId:EP_A,runId:"run-fixture",status:"MISMATCH",audioSha256:"a".repeat(64),mismatchCount:1,mismatches:[mismatch]});}finally{removeTempDirSafe(root);}
});
test("unassigned transcript words still block",()=>{
  const pkg={beats:[{beatId:"b1",narration:"The dam rose."}]},alignment=words([["The",0,200],["dam",200,400],["rose.",400,700],["again",1300,1500]]);
  assert.throws(()=>mapBeatSpans(pkg,alignment),error=>error.code==="COVERAGE_BLOCK"&&error.message.includes("unassigned transcript word ranges"));
});
