import assert from "node:assert/strict";
import {FIXTURE_EPISODE_RE} from "./lib/fixture_episode.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {adaptS01S08RetainedBoundary} from "./lib/p_retained_adapters.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {writeValidatedCurrentInputBinding} from "./lib/episode_intake.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const episode=`EP9${String(Date.now()%100).padStart(2,"0")}`;assert.match(episode,FIXTURE_EPISODE_RE);
const schema=JSON.parse(fs.readFileSync(new URL("../schemas/RetainedBoundaryV1.schema.json",import.meta.url),"utf8"));
const historyMissing={schemaVersion:"RetainedBoundaryV1",episodeId:episode,sourceJobId:"fixture-job",sourceEngineCommit:"0".repeat(40),sourceMapHash:`sha256:${"a".repeat(64)}`,capturedAt:new Date().toISOString(),artifacts:[{legacyStageId:"S01",role:"status",path:null,bytes:null,sha256:null,availability:"missing",validator:"historical-status"}],requiredRoles:[],availability:"COMPLETE"};
assert.deepEqual(validateSchema(historyMissing,schema),[]);assert.notDeepEqual(validateSchema({...historyMissing,unexpected:true},schema),[]);
assert.equal(typeof adaptS01S08RetainedBoundary,"function");
const root=makeTestTempDir("p-retained-boundary-fixture-"),jobId="fixture-job-retained",jobDir=path.join(root,"production","jobs",jobId),audio=Buffer.from("retained audio fixture"),script="Retained spoken text.";
const sha=bytes=>crypto.createHash("sha256").update(bytes).digest("hex"),write=(rel,bytes)=>{const file=path.join(root,rel);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);return file;};
try {
  fs.mkdirSync(jobDir,{recursive:true});fs.writeFileSync(path.join(jobDir,"job.json"),JSON.stringify({jobId,episode}));write(`production/reservations/${episode}/reservation.json`,JSON.stringify({jobId,episode}));write("assets/TH_Converted.mp3",audio);write(`scripts/${episode}/script.md`,script);
  writeValidatedCurrentInputBinding(root,{schemaVersion:1,status:"bound",episode,jobId,preparedAt:new Date().toISOString(),audio:{path:"assets/TH_Converted.mp3",source:"fixture/audio.mp3",sha256:sha(audio)},script:{path:`scripts/${episode}/script.md`,source:"fixture/script.md",sha256:sha(script)},reservation:`production/reservations/${episode}/reservation.json`,engineIdentity:null});
  const context={root,episode,jobId,jobDir,runConfig:{engineCommit:"0".repeat(40),inputHashes:{"production/EXECUTION_MAP.json":"sha256:"+"a".repeat(64)}}};
  const boundary=adaptS01S08RetainedBoundary({context});assert.equal(boundary.availability,"INCOMPLETE","missing required retained inputs must fail closed");assert(!boundary.artifacts.some(row=>["pipeline-status","stage-status","production-mode","narration-alignment"].includes(row.role)),"wrapper-rewritten and P02-produced artifacts are never byte-bound as P00 retained inputs");
  write("build/config/narration_profile.json",JSON.stringify({status:"locked",voiceId:"account-default",selectionSource:"automatic",autoSelected:true,locale:"en-US"}));assert.throws(()=>adaptS01S08RetainedBoundary({context}),/AI33 voice selection must be recorded as user-selected/,"forged or auto-selected narration voice must fail closed");fs.rmSync(path.join(root,"build","config","narration_profile.json"));
  fs.writeFileSync(path.join(root,"assets","TH_Converted.mp3"),Buffer.from("changed audio"));assert.throws(()=>adaptS01S08RetainedBoundary({context}),/audio bytes differ/,"changed retained audio must be rejected");
  fs.writeFileSync(path.join(root,"assets","TH_Converted.mp3"),audio);fs.writeFileSync(path.join(root,"scripts",episode,"script.md"),"changed prose");assert.throws(()=>adaptS01S08RetainedBoundary({context}),/script bytes differ/,"changed retained script must be rejected");
} finally {removeTempDirSafe(root);}
console.log("P retained boundary contract tests passed");
