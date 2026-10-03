import assert from "node:assert/strict";
import crypto from "node:crypto";
import {EventEmitter} from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { terminalRepairEligibility } from "./lib/autopilot_supervisor.mjs";
import {assemblyAiRequest} from "./lib/assemblyai_http.mjs";
import {flagValue,renameWithRetry} from "./lib/files.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

assert.equal(flagValue(["--output_dir", "--source-interview-navigation"], "--output_dir", null), null, "a following boolean flag is not mistaken for an output directory");
assert.equal(flagValue(["--language", ""], "--language", null), null, "an empty language value remains absent");

const failure={stage:"S05",classification:"nonretryable",message:"transcribe exit: exit 1",recordedAt:"2026-08-14T19:29:52.537Z",engineContract:{commit:"0249945326ce903fdfdcafe00356a1fcdd9cc46f"}};
const job={state:{status:"failed-nonretryable",failure}};
const authority={ok:true,commit:"0249945326ce903fdfdcafe00356a1fcdd9cc46f",pinnedAt:Date.parse("2026-08-14T19:29:31.507Z"),pinnedBy:"user",reason:"approved"};
assert.equal(terminalRepairEligibility(job,authority).eligible,true,"S05 transcription failure receives one bounded retry");
const failureFingerprint=crypto.createHash("sha256").update(JSON.stringify(failure)).digest("hex");
const recovered={...job,state:{...job.state,terminalRecovery:{attemptedAt:"2026-08-14T19:30:00Z",failureFingerprint,authorityCommit:authority.commit}}};
assert.equal(terminalRepairEligibility(recovered,authority).eligible,false,"recovery remains one-shot for the same failure/authority pair");

const renameRoot=makeTestTempDir("s05-rename-retry-"),originalRename=fs.renameSync;
try{
  const source=path.join(renameRoot,"transcript.tmp"),target=path.join(renameRoot,"transcript.json");fs.writeFileSync(source,"transcript");let failures=1;
  fs.renameSync=(...args)=>{if(failures-->0)throw Object.assign(new Error("temporary antivirus lock"),{code:"EBUSY"});return originalRename(...args);};
  renameWithRetry(source,target,{baseDelayMs:1});
  assert.equal(fs.readFileSync(target,"utf8"),"transcript","S05 transcript atomic publication retries a transient Windows lock");
}finally{fs.renameSync=originalRename;removeTempDirSafe(renameRoot);}

let timedOut = false;
await assert.rejects(() => assemblyAiRequest({path:"/v2/upload",method:"POST",body:"audio",timeoutMs:10,requestImpl:() => {
  const request = new EventEmitter();
  request.write = () => {};
  request.end = () => {};
  request.destroy = error => { timedOut = true; request.emit("error",error); };
  return request;
}}), error => error.code === "ETIMEDOUT");
assert.equal(timedOut,true,"an HTTP request that never responds is aborted at its total deadline");
await assemblyAiRequest({path:"/v2/transcript/job",timeoutMs:100,requestImpl:(_options,callback) => {
  const request = new EventEmitter();
  request.write = () => {};
  request.end = () => {
    const response = new EventEmitter();
    response.statusCode = 200;
    response.setEncoding = () => {};
    callback(response);
    response.emit("data","{}");
    response.emit("end");
  };
  request.destroy = error => request.emit("error",error);
  return request;
}}).then(result => assert.deepEqual(result,{status:200,body:"{}"}));
console.log("test_s05_transcription_retry: PASS (bounded external transcription retry and HTTP deadline)");
