import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createGeminiAdmission, RpmExceededError, TpmExceededError, SessionLimitError, UnavailableModelError, IdempotencyConflictError, StorageOutageError, losAngelesDate} from "./lib/gemini_admission.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
const scriptPath = fileURLToPath(import.meta.url);
const concurrentConfig = {publishedLimits:{"gemma-test":{"rpm":500,"tpm":100000,"rpd":500}},geminiAdmission:{tpmFactor:.95,rpdFactor:.98,finalReviewReservation:false,leaseTtlMs:1000}};

if (process.argv[2] === "--concurrent-writer") {
  const admission = createGeminiAdmission({root: process.cwd(), config: concurrentConfig});
  const writer = process.argv[3];
  for (let n = 0; n < 30; n++) admission.reserve({requestId:`${writer}-${n}`,task:"review",model:"gemma-test",candidates:[{projectId:"concurrent-project",keyFingerprint:"concurrent-fingerprint",keyLabel:"fixture-key"}],inputTokens:1,maxOutputTokens:1});
  process.exit(0);
}
if (process.argv[2] === "--concurrent-reader") {
  const admission = createGeminiAdmission({root: process.cwd(), config: concurrentConfig});
  for (let n = 0; n < 60; n++) admission.getMetrics({model:"gemma-test"});
  process.exit(0);
}

function runConcurrentChild(root, mode, label = "") {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, mode, label], {cwd: root, stdio: ["ignore", "pipe", "pipe"], shell: false});
    let stderr = "";
    child.stderr.setEncoding("utf8"); child.stderr.on("data", chunk => { stderr += chunk; });
    child.once("error", reject);
    child.once("exit", (code, signal) => code === 0 ? resolve() : reject(new Error(`Gemini admission concurrency child failed (${code ?? signal}): ${stderr}`)));
  });
}
const root = process.cwd(); const stateDir = path.join(root, "build/runtime/test-gemini-admission"); fs.rmSync(stateDir,{recursive:true,force:true});
let time = Date.parse("2026-11-01T08:30:00Z"); const clock = {now:()=>time};
const config = {publishedLimits:{"gemma-test":{"rpm":2,"tpm":100,"rpd":4}},geminiAdmission:{tpmFactor:.95,rpdFactor:.98,finalReviewReservation:false,leaseTtlMs:1000}};
const keys = [1,2,3].map(n=>({projectId:`project-${n}`,keyFingerprint:`fingerprint000000${n}`,keyLabel:`GEMINI_API_KEY_${n}`}));
const a=createGeminiAdmission({root,stateDir,config,clock});
for(let n=0;n<2;n++) a.reserve({requestId:`rpm-${n}`,task:"review",model:"gemma-test",candidates:keys.slice(0,1),inputTokens:10,maxOutputTokens:10});
const repeated=a.reserve({requestId:"rpm-0",task:"review",model:"gemma-test",candidates:keys.slice(0,1),inputTokens:10,maxOutputTokens:10}); assert.equal(repeated.idempotent,true);
// An idempotent replay must return a dispatchable reservation (2026-10-10: it dropped reservationId).
assert.match(String(repeated.reservationId||""),/^[0-9a-f-]{36}$/); assert.equal(repeated.requestId,"rpm-0"); a.markDispatched({reservationId:repeated.reservationId});
assert.throws(()=>a.reserve({requestId:"rpm-0",task:"review",model:"gemma-test",candidates:keys.slice(0,1),inputTokens:11,maxOutputTokens:10}),IdempotencyConflictError);
assert.throws(()=>a.reserve({requestId:"rpm-block",task:"review",model:"gemma-test",candidates:keys.slice(0,1),inputTokens:1,maxOutputTokens:1}),RpmExceededError);
assert.throws(()=>a.reserve({requestId:"tpm-block",task:"review",model:"gemma-test",candidates:keys.slice(1),inputTokens:80,maxOutputTokens:20}),TpmExceededError);
assert.throws(()=>a.reserve({requestId:"unknown",task:"review",model:"missing-model",candidates:keys.slice(1),inputTokens:1,maxOutputTokens:1}),UnavailableModelError);
const held=a.reserve({requestId:"crash",task:"review",model:"gemma-test",candidates:[keys[1]],inputTokens:1,maxOutputTokens:1}); a.markDispatched({reservationId:held.reservationId});
time += 2000; const recovered=a.recoverExpiredLeases(); assert.ok(recovered.some(row=>row.state==="UNCERTAIN"));
const reconciled=a.reserve({requestId:"reconcile",task:"review",model:"gemma-test",candidates:[keys[1]],inputTokens:10,maxOutputTokens:10});
a.markDispatched({reservationId:reconciled.reservationId}); a.reconcile({reservationId:reconciled.reservationId,outcome:"success",actualInputTokens:7,actualOutputTokens:3,actualMediaTokens:0,providerRequestId:"provider-safe-id",latencyMs:12});
assert.equal(a.metrics({model:"gemma-test"}).perKeyModel.find(row=>row.keyFingerprint===keys[1].keyFingerprint).actualTokens,10);
time += 61_000;
const throttled=a.reserve({requestId:"throttled",task:"review",model:"gemma-test",candidates:[keys[1]],inputTokens:1,maxOutputTokens:1});
a.markDispatched({reservationId:throttled.reservationId}); const cooldown=a.record429({reservationId:throttled.reservationId,status:429,quotaMetric:"requests_per_minute",quotaScope:"project-model",retryAfterMs:5000,providerRequestId:"provider-429"});
assert.equal(cooldown.dimension,"rpm"); assert.ok(Date.parse(a.metrics({model:"gemma-test"}).scopes.find(row=>row.projectId===keys[1].projectId).cooldownUntil)>time);
// W728: a 429 with no usable delay (retryAfterMs 0 or absent) never re-admits the key at once; consecutive 429s back off
// exponentially and a success resets the run (EP001 P05 2026-10-24: zero cool-downs turned one 429 into 176 errors/min).
const w728=createGeminiAdmission({root,stateDir:path.join(stateDir,"w728"),config:{...config,publishedLimits:{"gemma-test":{"rpm":100,"tpm":100000,"rpd":500}}},clock});
const throttle=(id,retryAfterMs)=>{time+=61_000;const r=w728.reserve({requestId:id,task:"review",model:"gemma-test",candidates:[keys[1]],inputTokens:1,maxOutputTokens:1});w728.markDispatched({reservationId:r.reservationId});return w728.record429({reservationId:r.reservationId,status:429,quotaScope:"model",retryAfterMs});};
const z1=throttle("w728-1",0),z2=throttle("w728-2",null),z3=throttle("w728-3",0);
assert.ok(z1.cooldownMs>0,"retry-after 0 is not 'retry now'"); assert.ok(z2.cooldownMs>z1.cooldownMs&&z3.cooldownMs>z2.cooldownMs,"consecutive 429s back off");
assert.ok(throttle("w728-4",1).cooldownMs>=z3.cooldownMs-1000,"a tiny provider delay never undercuts the backoff");
time+=61_000;{const r=w728.reserve({requestId:"w728-ok",task:"review",model:"gemma-test",candidates:[keys[1]],inputTokens:1,maxOutputTokens:1});w728.markDispatched({reservationId:r.reservationId});w728.reconcile({reservationId:r.reservationId,outcome:"success",actualInputTokens:1,actualOutputTokens:1,actualMediaTokens:0});}
assert.ok(throttle("w728-5",0).cooldownMs<z2.cooldownMs,"a success resets the backoff");
time += 61_000;
const liveCandidate=keys[2]; a.configureLiveCapacity({projectId:liveCandidate.projectId,model:"gemma-test",keyFingerprint:liveCandidate.keyFingerprint,sessionSlots:1,sessionTokenBudget:80});
const live=a.reserve({requestId:"live-one",task:"live-review",model:"gemma-test",candidates:[liveCandidate],inputTokens:10,maxOutputTokens:10,sessionTokens:50,isLiveSession:true});
assert.throws(()=>a.reserve({requestId:"live-two",task:"live-review",model:"gemma-test",candidates:[liveCandidate],inputTokens:1,maxOutputTokens:1,sessionTokens:1,isLiveSession:true}),SessionLimitError);
a.markDispatched({reservationId:live.reservationId}); a.reconcile({reservationId:live.reservationId,outcome:"uncertain"}); a.closeLiveSession({reservationId:live.reservationId});
const before=losAngelesDate(time); time=Date.parse("2026-11-02T08:30:00Z"); assert.notEqual(losAngelesDate(time),before);
const metrics=a.metrics({model:"gemma-test"}); assert.equal(metrics.scopes.length,3); assert.equal(metrics.scopes.find(x=>x.keyFingerprints.includes(keys[2].keyFingerprint)).dailyBalance,3);
assert.equal(losAngelesDate("2026-03-08T09:59:59Z"),"2026-03-08"); assert.equal(losAngelesDate("2026-03-08T10:00:00Z"),"2026-03-08");
assert.equal(losAngelesDate("2026-03-09T06:59:59Z"),"2026-03-08"); assert.equal(losAngelesDate("2026-03-09T07:00:00Z"),"2026-03-09");
assert.ok(fs.existsSync(path.join(stateDir,"state.json"))); assert.ok(fs.existsSync(path.join(stateDir,"journal.jsonl")));
fs.rmSync(stateDir,{recursive:true,force:true});

const tornTailRoot = makeTestTempDir("gemini-admission-torn-tail-");
try {
  const journalDir = path.join(tornTailRoot, "build", "runtime", "gemini_admission");
  fs.mkdirSync(journalDir, {recursive: true});
  const journalFile = path.join(journalDir, "journal.jsonl");
  fs.writeFileSync(journalFile, '{"schemaVersion":1,"offset":0', "utf8");
  createGeminiAdmission({root: tornTailRoot, config: concurrentConfig}).getMetrics({model:"gemma-test"});
  const journalAfterRecovery = fs.readFileSync(journalFile, "utf8");
  assert.ok(journalAfterRecovery === "" || journalAfterRecovery.endsWith("\n"));
  assert.doesNotMatch(journalAfterRecovery, /\{"schemaVersion":1,"offset":0\{"schemaVersion"/);

  const snapshotFile = path.join(journalDir, "state.json");
  const snapshot = JSON.parse(fs.readFileSync(snapshotFile, "utf8"));
  snapshot.journalOffset = 0;
  fs.writeFileSync(snapshotFile, `${JSON.stringify(snapshot)}\n`, "utf8");
  const validRecord = JSON.stringify({schemaVersion:1,offset:0,state:{...snapshot,journalOffset:0}});
  fs.writeFileSync(journalFile, `${validRecord}\nnot-json\n${validRecord}\n`, "utf8");
  assert.throws(() => createGeminiAdmission({root: tornTailRoot, config: concurrentConfig}).getMetrics({model:"gemma-test"}), error => {
    assert.ok(error instanceof StorageOutageError);
    assert.equal(error.repairPath, journalFile);
    return true;
  }, "corrupt complete middle records fail with a typed error and repair path");
} finally {
  removeTempDirSafe(tornTailRoot);
}

const concurrentRoot = makeTestTempDir("gemini-admission-concurrency-");
try {
  const concurrentDir = path.join(concurrentRoot, "build", "runtime", "gemini_admission");
  fs.mkdirSync(concurrentDir, {recursive: true});
  fs.appendFileSync(path.join(concurrentDir, "journal.jsonl"), '{"schemaVersion":1,"offset":0', "utf8");
  const reader = runConcurrentChild(concurrentRoot, "--concurrent-reader");
  const writerOne = runConcurrentChild(concurrentRoot, "--concurrent-writer", "writer-one");
  const writerTwo = runConcurrentChild(concurrentRoot, "--concurrent-writer", "writer-two");
  await Promise.all([reader, writerOne, writerTwo]);
  const journal = fs.readFileSync(path.join(concurrentDir, "journal.jsonl"), "utf8");
  assert.equal(journal, "", "each commit compacts the journal into the snapshot (2 GiB journal outage, 2026-10-03)");
  assert.doesNotMatch(journal, /\{"schemaVersion":1,"offset":0\{"schemaVersion"/, "a torn trailing record is removed before the next append");
  const finalAdmission = createGeminiAdmission({root: concurrentRoot, config: concurrentConfig});
  assert.ok(finalAdmission.getMetrics({model:"gemma-test"}).perKeyModel[0].requests >= 60, "reader sees both concurrent append streams");
  const bounded = JSON.parse(fs.readFileSync(path.join(concurrentDir, "state.json"), "utf8"));
  assert.ok(bounded.events.length <= 500, "event history is capped");
  assert.equal(bounded.journalOffset, 0, "snapshot replays from the start of the compacted journal");
} finally {
  removeTempDirSafe(concurrentRoot);
}
// 2026-10-17: Gemini's TPM limit counts input tokens. With reserveOutputTokens=false the requested maximum output does not consume
// TPM (a 48k output budget let only ~3 in-flight calls per key), at reservation and at reconciliation; the repo config sets it.
{
  const inputRoot = makeTestTempDir("gemini-admission-input-tpm");
  try {
    let now = Date.parse("2026-11-03T08:30:00Z");
    const inputOnly = createGeminiAdmission({root: inputRoot, stateDir: path.join(inputRoot, "state"), clock: {now: () => now},
      config: {publishedLimits: {"gemma-test": {rpm: 100, tpm: 1000, rpd: 100}}, geminiAdmission: {tpmFactor: 1, rpdFactor: 1, finalReviewReservation: false, leaseTtlMs: 1000, reserveOutputTokens: false}}});
    const key = [{projectId: "input-project", keyFingerprint: "inputfingerprint01", keyLabel: "GEMINI_API_KEY_1"}];
    const held = [0, 1, 2, 3].map(n => inputOnly.reserve({requestId: `in-${n}`, task: "review", model: "gemma-test", candidates: key, inputTokens: 200, maxOutputTokens: 48000}));
    assert.equal(held.length, 4, "four 200-token calls with 48k output budgets fit a 1000 TPM key");
    assert.throws(() => inputOnly.reserve({requestId: "in-over", task: "review", model: "gemma-test", candidates: key, inputTokens: 300, maxOutputTokens: 1}), TpmExceededError, "input tokens still bound TPM");
    inputOnly.markDispatched({reservationId: held[0].reservationId});
    inputOnly.reconcile({reservationId: held[0].reservationId, outcome: "success", actualInputTokens: 100, actualOutputTokens: 5000, actualMediaTokens: 0, providerRequestId: "p"});
    inputOnly.reserve({requestId: "in-after", task: "review", model: "gemma-test", candidates: key, inputTokens: 300, maxOutputTokens: 48000});
    const repoConfig = JSON.parse(fs.readFileSync(path.join(path.dirname(scriptPath), "../config/provider_rate_limits.json"), "utf8"));
    assert.equal(repoConfig.geminiAdmission.reserveOutputTokens, false, "the repo admission counts input tokens only against TPM");
  } finally {
    removeTempDirSafe(inputRoot);
  }
}
console.log("test_gemini_admission: PASS");
