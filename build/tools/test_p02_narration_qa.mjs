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
test("spoken numbers, compounds and one homophone map; real divergence still fails (EP001 2026-10-22)",()=>{
  // Nine false mismatches sent P02 into futile AI33 re-reads of unchanged audio. Each case below is a real EP001 beat shape.
  const heard=text=>words(text.split(/\s+/).map((word,index)=>[word,index*300,index*300+250]));
  const beat=narration=>({beats:[{beatId:"b1",narration}]});
  const filler="crews worked through the long summer in the canyon while engineers checked every survey line and every bore";
  assert.equal(mapBeatSpans(beat("In twenty twenty-five dollars, that bid is worth about one point zero four billion in purchasing power."),heard("In 2025 dollars, that bid is worth about 1.04 billion in purchasing power.")).length,1,"multi-digit decimals");
  assert.equal(mapBeatSpans(beat("On the peak day, in June nineteen thirty-four, five thousand two hundred eighteen men were on the job."),heard("On the peak day, in June 1934, 5218 men were on the job.")).length,1,"punctuation ends a number");
  assert.equal(mapBeatSpans(beat("On May twenty-ninth, nineteen thirty-five, the last concrete went in."),heard("On May 29th, 1935, the last concrete went in.")).length,1,"ordinal date then year");
  assert.equal(mapBeatSpans(beat("In the nineteen thirties, the tunnels solved a problem."),heard("In the 1930s, the tunnels solved a problem.")).length,1,"decades");
  assert.equal(mapBeatSpans(beat("The total came to forty-eight million, eight hundred ninety thousand, nine hundred ninety-five dollars."),heard("The total came to $48,890,995.")).length,1,"a comma after a scale word continues the amount");
  const tolerated=[];
  assert.equal(mapBeatSpans(beat(`Each one enters the rock upstream of the damsite and the four bores ran fifteen thousand, nine hundred forty-six feet while ${filler}.`),heard(`Each one enters the rock upstream of the dam site and the four bores ran 15,000 946 feet while ${filler}.`),{onTolerated:row=>tolerated.push(row)}).length,1);
  assert.deepEqual(tolerated[0].differences.map(row=>row.op),["compound","match"],"compound and split number are logged");
  assert.equal(mapBeatSpans(beat(`The river's diversion, and the whole project, wait on your progress as ${filler}.`),heard(`The river's diversion, and the whole project, weight on your progress as ${filler}.`),{onTolerated:()=>{}}).length,1,"one homophone in a long beat");
  // Fail closed: a wrong number, a missing clause and a run of errors are still mismatches.
  assert.throws(()=>mapBeatSpans(beat(`In nineteen thirty-one the work began as ${filler}.`),heard(`In 1913 the work began as ${filler}.`),{onTolerated:()=>{}}),error=>error.narrationMismatches?.length===1,"a wrong year");
  assert.throws(()=>mapBeatSpans(beat(`The river moved out of its canyon and nothing else could begin until it did, so ${filler}.`),heard(`The river moved out of its canyon so ${filler}.`),{onTolerated:()=>{}}),error=>error.narrationMismatches?.length===1,"a missing clause");
  assert.throws(()=>mapBeatSpans(beat(`The dam rose over the canyon floor as ${filler}.`),heard(`The damn rows across a canyon floor as ${filler}.`),{onTolerated:()=>{}}),error=>error.narrationMismatches?.length===1,"three errors in a row");
});
