#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {assertStagePrerequisites,loadExecutionMap} from "./execution_map.mjs";
import {requireWordAlignment,timingStageGate,validateRequirementDerivationReceipt} from "./lib/stage_gates.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const episode=assertFixtureEpisode(`EP${String(900+process.pid%100).padStart(3,"0")}`,"exercise P word-alignment gates");
const root=makeTestTempDir("p-alignment-gate-");
try {
  const map=loadExecutionMap(process.cwd());
  assert.equal(map.stages.find(row=>row.id==="P02").requiresNarrationAlignment,false,"P02 creates current alignment");
  for(const stage of map.stages.filter(row=>Number(row.id.slice(1))>=3&&Number(row.id.slice(1))<=12))assert.equal(stage.requiresNarrationAlignment,true,`${stage.id} must require word alignment`);
  assert.throws(()=>requireWordAlignment({root,episode}),error=>error.code==="MISSING_FIELD","raw transcript/audio cannot substitute for a committed P02 receipt");
  assert.throws(()=>timingStageGate({root,episode,stageId:"P03"}),error=>error.code==="MISSING_FIELD","timed production stage requires current P02 alignment");
  assert.throws(()=>timingStageGate({root,episode,stageId:"S06"}),error=>error.code==="SCHEMA_MISMATCH","historical stage IDs are not selectable timing gates");
  assert.throws(()=>assertStagePrerequisites({map,stageId:"P03",evidence:{P02:true}}),error=>error.code==="MISSING_FIELD","a prior receipt identity cannot substitute for current alignment");
  const receipt={schemaVersion:1,episodeId:episode,alignmentHash:"a".repeat(64),inputFingerprint:"b".repeat(64),wordFrontier:{firstWordId:"w-000001",lastWordId:"w-000002",wordCount:2}};
  assert.equal(validateRequirementDerivationReceipt(receipt).valid,true);
  const invalid=structuredClone(receipt);invalid.extra=true;
  assert.equal(validateRequirementDerivationReceipt(invalid).valid,false,"receipt rejects unknown fields");
} finally {removeTempDirSafe(root);}
process.stdout.write("test_alignment_gate: PASS (P02 receipt boundary, P03-P12 timing gate, and legacy-stage refusal)\n");
