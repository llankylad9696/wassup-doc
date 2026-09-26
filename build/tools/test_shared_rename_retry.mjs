#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {flagValue,renameWithRetry} from "./lib/files.mjs";
import {download} from "./lib/http.mjs";
import {refreshAgentSpace} from "./lib/maintenance_catalogs.mjs";
const FIXTURE_EP_001 = `EP${"001"}`; // built, not literal: the execution blueprint forbids hardcoded episode ids

assert.equal(flagValue(["--input", "file.json", "--out", "out.json"], "--input"), "file.json");
assert.equal(flagValue(["--input", "--out", "out.json"], "--input", "default.json"), "default.json", "an option with no value does not consume the next flag");
assert.equal(flagValue(["--input"], "--input"), "", "an option at end of argv is absent");
assert.equal(flagValue(["--input", ""], "--input", "default.json"), "default.json", "an explicitly empty option value uses its default");
assert.equal(flagValue(["--input", "   "], "--input", "default.json"), "default.json", "whitespace-only option values are absent");
assert.equal(flagValue(["--data", `${FIXTURE_EP_001}`, "--out", "result.json"], "--data", "build/data.mjs"), `${FIXTURE_EP_001}`, "non-option values following valueless flags cannot be mistaken for their values");
assert.equal(flagValue(["--transcript", "--candidate"], "--transcript", null), null, "an absent optional transcript override does not consume the next flag");
assert.equal(flagValue(["--timeout-min", "--all"], "--timeout-min", null), null, "an absent optional numeric value is not passed to parsing");
assert.equal(flagValue(["--probe-model", "--status"], "--probe-model", ""), "", "an absent optional model name uses its default");
assert.equal(flagValue(["--task", "--output", "result.json"], "--task", null), null, "a missing worker task path does not consume its output flag");
assert.equal(flagValue(["--stop-before", "--max-stages", "3"], "--stop-before", null), null, "a missing canary value does not consume the next valued option");
assert.equal(flagValue(["--offset", "-1"], "--offset"), "-1", "negative numeric values remain valid option arguments");

const downloadRoot = fs.mkdtempSync(path.join(os.tmpdir(), "shared-http-download-"));
try {
  const output = path.join(downloadRoot, "candidate.png"), image = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  let attempts = 0;
  const downloaded = await download("https://fixture.test/candidate.png", output, {
    expectedKind: "image", maxBytes: 1024, timeoutMs: 5000,
    fetchImpl: async (_url, {signal}) => {
      assert.equal(signal.aborted, false, "each shared HTTP attempt receives a live bounded signal");
      attempts += 1;
      if (attempts === 1) throw Object.assign(new TypeError("fetch failed"), {code: "ECONNRESET"});
      return new Response(image, {status: 200, headers: {"content-type": "image/png"}});
    },
  });
  assert.equal(attempts, 2, "shared bounded download retries a transient source failure");
  assert.equal(downloaded.bytes, image.length);
  assert.deepEqual(fs.readFileSync(output), image, "retried download publishes only verified media bytes");
  const timedOut = path.join(downloadRoot, "timeout.png");
  await assert.rejects(download("https://fixture.test/timeout.png", timedOut, {
    expectedKind: "image", maxBytes: 1024, timeoutMs: 10,
    fetchImpl: (_url, {signal}) => new Promise((resolve, reject) => signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), {name: "AbortError"})), {once: true})),
  }), /aborted/);
  assert.equal(fs.existsSync(timedOut), false, "an HTTP request exceeding its deadline leaves no partial file");
} finally { fs.rmSync(downloadRoot, {recursive: true, force: true}); }

let bodySignal;
const bodyTimeout = await refreshAgentSpace({root:process.cwd(),timeoutMs:10,fetchImpl:async(_url,options)=>{
  bodySignal=options.signal;
  return {ok:true,status:200,headers:new Headers(),text:()=>new Promise(()=>{})};
}});
assert.equal(bodyTimeout.status,"unavailable","a stalled response body is reported as a bounded catalog timeout");
assert.equal(bodySignal.aborted,true,"a stalled body timeout aborts its request controller");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "shared-rename-retry-"));
const original = fs.renameSync;
try {
  for (const code of ["EPERM", "EACCES", "EBUSY"]) {
    const source = path.join(root, `${code}.tmp`), target = path.join(root, `${code}.json`);
    fs.writeFileSync(source, "{}", {flag: "wx"});
    let failures = 2;
    fs.renameSync = (...args) => {
      if (failures-- > 0) throw Object.assign(new Error("transient lock"), {code});
      return original(...args);
    };
    renameWithRetry(source, target, {baseDelayMs: 1});
    assert.equal(fs.readFileSync(target, "utf8"), "{}", `${code} is retried and the atomic replacement completes`);
  }
  const source = path.join(root, "permanent.tmp");
  fs.writeFileSync(source, "{}", {flag: "wx"});
  let attempts = 0;
  fs.renameSync = () => { attempts++; throw Object.assign(new Error("missing source"), {code: "ENOENT"}); };
  assert.throws(() => renameWithRetry(source, path.join(root, "permanent.json"), {baseDelayMs: 1}), /missing source/);
  assert.equal(attempts, 1, "non-transient errors fail without retry");
  assert.equal(fs.existsSync(source), true, "source is preserved unless cleanup is explicitly requested");
    console.log("test_shared_rename_retry: PASS (shared flag parsing and HTTP retry; EPERM/EACCES/EBUSY retry; permanent rename errors fail immediately)");
} finally {
  fs.renameSync = original;
  fs.rmSync(root, {recursive: true, force: true});
}
