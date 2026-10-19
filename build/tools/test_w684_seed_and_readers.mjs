import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {demandSnapshot,loadP04DemandConfig} from "./lib/p04_demand.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const read=relative=>fs.readFileSync(path.join(root,relative),"latin1");
const digest=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

test("P04 seed threshold ignores provider accept forecasts",()=>{
  const config=loadP04DemandConfig(root),slots=2,requirement={opportunityId:"beat",shotSlots:slots,mediaType:"image",contentClass:"image"};
  const candidates=Array.from({length:slots*config.seedCandidatesPerSlot},(_,index)=>({
    providerId:"stock",candidateId:`candidate-${index}`,providerItemId:`item-${index}`,contentHash:`sha256:${String(index).padStart(64,"0")}`,
    mediaType:"image",directUrl:`https://fixture.invalid/${index}.jpg`,rights:{status:"KNOWN",evidenceUri:`https://fixture.invalid/rights/${index}`},technical:{width:100,height:100}
  }));
  const candidateLedger=[{status:"completed",requirementId:"beat",providerId:"stock",candidateIds:candidates.map(row=>row.candidateId),pageKey:"page-1"}];
  const queryLedger=[{status:"completed",requirementId:"beat",providerId:"stock",pageKey:"page-1"}];
  const memory={decisions:Array.from({length:60},(_,index)=>({providerId:"stock",contentClass:"image",episodeId:"old",itemId:`old-${index}`,verdict:"REJECT"}))};
  const snapshot=demandSnapshot([requirement],{candidateRecords:candidates,candidateLedger,queryLedger},memory,config)[0];
  assert.equal(snapshot.have,slots*3);
  assert.ok(snapshot.expectedAccepts<slots*config.expectedAcceptsPerSlot,"provider forecast is below the former acceptance-based closure threshold");
  assert.equal(snapshot.met,true,"seed closes from candidate count even when forecast accepts are below need");
});

test("frontier readers use P05 superset roles",()=>{
  const expected={
    "build/tools/p06_inventory_gate.mjs":["stageId:\"P05\",role:\"query-ledger\"","stageId:\"P05\",role:\"candidate-ledger\"","stageId:\"P05\",role:\"candidates\""],
    "build/tools/lib/p_stage_gates/P06.mjs":["load(\"P05\",\"query-ledger\")","load(\"P05\",\"candidate-ledger\")","load(\"P05\",\"candidates\")"],
    "build/tools/lib/p_inventory_recovery.mjs":["p05get(\"query-ledger\")","p05get(\"candidate-ledger\")","p05get(\"candidates\")"],
    "build/tools/p08_gap_resolution.mjs":["stageId:\"P05\",role:\"query-ledger\""],
    "build/tools/lib/p08_beat_replacement.mjs":["read(\"P05\", \"query-ledger\""],
    "build/tools/lib/channel_media_memory.mjs":["read(\"P05\", \"query-ledger\""]
  };
  for(const [file,literals] of Object.entries(expected)){
    const source=read(file);
    for(const literal of literals)assert.ok(source.includes(literal),`${file} reads ${literal}`);
  }
  const producer=read("build/tools/p06_inventory_gate.mjs");
  assert.match(producer,/queryLedger:p05Queries,candidateLedger:p05CandidateLedger,candidates:readPArtifact\(\{context,stageId:"P05",role:"candidates"/);
  const seed={runId:"run-fixture",queryLedger:[{pageKey:"seed"}],candidateLedger:[{candidateIds:["seed"]}],candidates:[{candidateId:"seed"}]};
  const replenished={runId:seed.runId,queryLedger:[...seed.queryLedger,{pageKey:"replenish"}],candidateLedger:[...seed.candidateLedger,{candidateIds:["replenish"]}],candidates:[...seed.candidates,{candidateId:"replenish"}]};
  const p05FrontierHash=digest({runId:replenished.runId,queryLedger:replenished.queryLedger,candidateLedger:replenished.candidateLedger,candidates:replenished.candidates});
  const seedOnlyHash=digest({runId:seed.runId,queryLedger:seed.queryLedger,candidateLedger:seed.candidateLedger,candidates:seed.candidates});
  assert.notEqual(p05FrontierHash,seedOnlyHash,"P06 frontier identity includes P05 replenish rows");
  assert.match(read("build/tools/lib/p_stage_gates/P06.mjs"),/queryLedger,candidateLedger,candidates:p05Candidates/);
  assert.match(read("build/tools/lib/p_inventory_recovery.mjs"),/queryLedger,candidateLedger,candidates:p05Candidates/);
});
