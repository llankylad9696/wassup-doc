import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findInvocationMatches, logInvocation, rotateInvocationLedger, verifyInvocationLedger } from "./lib/invocation_log.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const originalCwd=process.cwd(),previousThreshold=process.env.TOOL_INVOCATION_LOG_SEGMENT_BYTES;
const temp=makeTestTempDir("invocation-ledger-segments-");
const hash=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
try{
  process.chdir(temp);process.env.TOOL_INVOCATION_LOG_SEGMENT_BYTES="1";
  logInvocation({tool:"fetch_history_media.mjs",args:["--fixture"],exitCode:0,outputSummary:"fetch completed"});
  const fetchedAt=new Date().toISOString();
  logInvocation({tool:"unrelated_tool.mjs",args:[],exitCode:0,outputSummary:"second call"});
  logInvocation({tool:"another_tool.mjs",args:[],exitCode:0,outputSummary:"third call"});

  const active=path.join(temp,"build","tool_invocation_log.json"),segmentDir=path.join(temp,"build","tool_invocation_log.segments");
  const files=fs.readdirSync(segmentDir).sort();assert.equal(files.length,3,"tiny threshold should seal three active ledgers");
  const verified=verifyInvocationLedger(active);assert.equal(verified.segments,3,"chain verifies across three sealed segments");
  const provenance=findInvocationMatches([entry=>entry.tool==="fetch_history_media.mjs"&&entry.exitCode===0&&Math.abs(Date.parse(entry.finishedAt)-Date.parse(fetchedAt))<60_000],active);
  assert.equal(provenance[0]?.tool,"fetch_history_media.mjs","audit provenance lookup finds a successful entry in the oldest segment");

  const tamperedPath=path.join(segmentDir,files[1]),originalSegment=fs.readFileSync(tamperedPath);
  fs.appendFileSync(tamperedPath," ");
  assert.throws(()=>verifyInvocationLedger(active),/link|hash|chain/i,"tampering with a sealed segment must fail verification");
  fs.writeFileSync(tamperedPath,originalSegment);
  assert.equal(verifyInvocationLedger(active).segments,3,"restoring the original sealed bytes restores verification");

  const migrationRoot=path.join(temp,"migration"),migrationBuild=path.join(migrationRoot,"build"),legacyPath=path.join(migrationBuild,"tool_invocation_log.json");
  fs.mkdirSync(migrationBuild,{recursive:true});
  const legacy=Array.from({length:12},(_,index)=>({tool:`legacy_${index}.mjs`,args_summary:"x".repeat(460_000),startedAt:"2026-01-01T00:00:00.000Z",finishedAt:"2026-01-01T00:00:01.000Z",exitCode:0,outputSummary:"legacy"}));
  const legacyBytes=Buffer.from(`${JSON.stringify(legacy,null,2)}\n`);assert.ok(legacyBytes.length>=5*1024*1024,"legacy fixture is at least five megabytes");
  fs.writeFileSync(legacyPath,legacyBytes);
  const originalStringify=JSON.stringify;let oldArrayWasStringified=false;
  JSON.stringify=function(value,...args){if(Array.isArray(value)&&value.length===legacy.length){oldArrayWasStringified=true;throw new Error("legacy array must not be re-stringified");}return originalStringify.call(this,value,...args);};
  try{const rotated=rotateInvocationLedger(legacyPath);assert.equal(rotated.entryCount,legacy.length,"migration records the legacy entry count");}
  finally{JSON.stringify=originalStringify;}
  assert.equal(oldArrayWasStringified,false,"migration never JSON.stringifies the old array");
  const migratedSegment=path.join(migrationBuild,"tool_invocation_log.segments","00000001.json");
  assert.equal(hash(fs.readFileSync(migratedSegment)),hash(legacyBytes),"migration preserves legacy bytes exactly");
  assert.equal(verifyInvocationLedger(legacyPath).segments,1,"migrated legacy segment remains verifiable");

  const cliRoot=path.join(temp,"cli");fs.mkdirSync(path.join(cliRoot,"build"),{recursive:true});
  fs.writeFileSync(path.join(cliRoot,"build","tool_invocation_log.json"),JSON.stringify([{tool:"cli_legacy.mjs",exitCode:0,finishedAt:"2026-01-01T00:00:00.000Z"}]));
  const cli=spawnSync(process.execPath,[fileURLToPath(new URL("./lib/invocation_log.mjs",import.meta.url)),"--rotate"],{cwd:cliRoot,encoding:"utf8"});
  assert.equal(cli.status,0,`--rotate CLI succeeds: ${cli.stderr}`);
  assert.equal(verifyInvocationLedger(path.join(cliRoot,"build","tool_invocation_log.json")).segments,1,"documented --rotate CLI creates a verifiable segment");

  console.log("✔ invocation ledger segment rotation, chained verification, tamper detection, provenance lookup, and large legacy migration");
}finally{
  process.chdir(originalCwd);
  if(previousThreshold==null)delete process.env.TOOL_INVOCATION_LOG_SEGMENT_BYTES;else process.env.TOOL_INVOCATION_LOG_SEGMENT_BYTES=previousThreshold;
  removeTempDirSafe(temp);
}
