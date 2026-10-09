import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {modelCallIdentity, readModelCallReuse, writeModelCallReuse, verifyModelCallReuseSync, reuseLedgerRow} from "./lib/model_call_reuse.mjs";

const episode = FIXTURE_RANGE_LABEL.split("-")[0];
const hash = value => `sha256:${Buffer.from(String(value)).toString("hex").padEnd(64, "0").slice(0, 64)}`;
const passing = async value => value?.status === "PASS";
function identity(fields = {prompt: "same", model: "gpt-6-luna"}, ep = episode) { return modelCallIdentity({episode: ep, owner: "test-owner", fields}); }
function writeArgs(root, current = identity(), result = {status: "PASS", payload: "ok"}, runId = "run-one") {
  return {root, episode, identity: current.identity, identitySha256: current.identitySha256, source: {runId, stageRunId: null, requestId: "request-one", responseId: "response-one", sessionId: null, recordedAt: new Date().toISOString()}, result, validation: {status: "PASS", validatorIdentityHash: hash("validator"), validate: passing}};
}

test("identical cross-run call identity reuses validated result and records zero incremental spend", async () => {
  const root = makeTestTempDir("model-call-reuse-");
  try {
    const current = identity(), record = await writeModelCallReuse(writeArgs(root, current));
    const hit = await readModelCallReuse({root, episode, identitySha256: current.identitySha256, validate: passing});
    assert.equal(hit.hit, true);
    assert.equal(hit.record.recordSha256, record.recordSha256);
    assert.deepEqual(hit.reusedFrom, {runId: "run-one", requestId: "request-one", identitySha256: current.identitySha256, recordSha256: record.recordSha256});
    const ledger = reuseLedgerRow({episode, runId: "run-two", task: "test", provider: "codex-subscription", model: "gpt-6-luna", reusedFrom: hit.reusedFrom});
    assert.equal(ledger.kind, "model-call-reuse");
    assert.equal(ledger.costUsd + ledger.promptTokens + ledger.completionTokens + ledger.cachedTokens + ledger.totalTokens + ledger.attempts, 0);
    assert.equal(Object.hasOwn(ledger, "creativeCallReservation"), false);
  } finally { removeTempDirSafe(root); }
});

test("each identity dimension changes the address and undefined fields fail closed", () => {
  const base = {task: "review", model: "luna", effort: "high", transport: "session", policy: "frozen", prompt: {text: "x"}, contract: {type: "object"}, output: {max: 9}, implementation: "a", media: ["a"], producer: "producer"};
  const first = identity(base);
  for (const field of Object.keys(base)) {
    const changed = structuredClone(base); changed[field] = {changed: true};
    assert.notEqual(identity(changed).identitySha256, first.identitySha256, field);
  }
  assert.throws(() => identity({prompt: undefined}), TypeError);
  assert.throws(() => modelCallIdentity({episode, owner: "owner", fields: {nested: {missing: undefined}}}), TypeError);
});

test("owner validation rejection quarantines the bad record and tampering is a miss", async () => {
  const root = makeTestTempDir("model-call-tamper-");
  try {
    const current = identity(), record = await writeModelCallReuse(writeArgs(root, current));
    const rejected = await readModelCallReuse({root, episode, identitySha256: current.identitySha256, validate: async () => false});
    assert.equal(rejected.hit, false);
    assert.equal(fs.readdirSync(path.join(root, "build", "runtime", "pipeline", episode, "model_calls", "quarantine")).length, 1);
    await writeModelCallReuse(writeArgs(root, current));
    const file = path.join(root, "build", "runtime", "pipeline", episode, "model_calls", `${current.identitySha256.slice(7)}.json`);
    const tampered = JSON.parse(fs.readFileSync(file, "utf8")); tampered.result.payload = "changed"; fs.writeFileSync(file, JSON.stringify(tampered));
    const miss = await readModelCallReuse({root, episode, identitySha256: current.identitySha256, validate: passing});
    assert.equal(miss.hit, false);
    assert.equal(verifyModelCallReuseSync({root, episode, reusedFrom: {runId: "run-one", requestId: "request-one", identitySha256: current.identitySha256, recordSha256: record.recordSha256}}).ok, false);
  } finally { removeTempDirSafe(root); }
});

test("filename mismatch, foreign episode, symlink, and exclusive publish fail closed", async t => {
  const root = makeTestTempDir("model-call-path-");
  try {
    const current = identity();
    const writes = await Promise.all([writeModelCallReuse(writeArgs(root, current)), writeModelCallReuse(writeArgs(root, current, {status: "PASS", payload: "second"}, "run-two"))]);
    assert.equal(writes[0].recordSha256, writes[1].recordSha256);
    const file = path.join(root, "build", "runtime", "pipeline", episode, "model_calls", `${current.identitySha256.slice(7)}.json`);
    const other = path.join(path.dirname(file), "wrong-name.json"); fs.renameSync(file, other);
    assert.equal((await readModelCallReuse({root, episode, identitySha256: current.identitySha256, validate: passing})).hit, false);
    assert.equal((await readModelCallReuse({root, episode: `${episode.slice(0, 2)}${Number(episode.slice(2)) + 1}`, identitySha256: current.identitySha256, validate: passing})).hit, false);
    try { fs.symlinkSync(other, file, "file"); }
    catch (error) { if (["EPERM", "EACCES", "ENOTSUP"].includes(error.code)) { t.skip("symlink creation is not available"); return; } throw error; }
    assert.equal((await readModelCallReuse({root, episode, identitySha256: current.identitySha256, validate: passing})).hit, false);
  } finally { removeTempDirSafe(root); }
});

test("failed, uncertain, and nonterminal results cannot be stored", async () => {
  const root = makeTestTempDir("model-call-refuse-");
  try {
    const current = identity();
    for (const result of [{status: "FAIL"}, {status: "UNCERTAIN"}, {status: "PASS", finishReason: "length"}]) {
      await assert.rejects(writeModelCallReuse({...writeArgs(root, current, result), validation: {...writeArgs(root, current).validation, status: result.finishReason ? "PASS" : "FAIL"}}));
    }
  } finally { removeTempDirSafe(root); }
});
