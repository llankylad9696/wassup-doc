#!/usr/bin/env node
// Spend-ledger lock under cross-process contention (2026-10-17): two concurrent qualification fixtures crashed one run with EPERM
// from mkdir of the lock directory (Windows reports EPERM while another process's rmdir is still pending). Concurrent appenders
// must all succeed and no entry may be lost.
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";

const client = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "lib/llm_client.mjs")).href;
const root = fs.mkdtempSync(path.join(os.tmpdir(), "spend-lock-"));
const workers = 6, perWorker = 40;
const script = `import {appendSpendLedger} from ${JSON.stringify(client)};
for (let i = 0; i < ${perWorker}; i += 1) appendSpendLedger(process.argv[1], {worker: process.argv[2], i});`;
const codes = await Promise.all(Array.from({length: workers}, (_, w) => new Promise(resolve => {
  const child = spawn(process.execPath, ["--input-type=module", "-e", script, root, String(w)], {stdio: ["ignore", "ignore", "pipe"]});
  let err = ""; child.stderr.on("data", chunk => { err += chunk; });
  child.on("close", code => resolve({code, err}));
})));
for (const {code, err} of codes) assert.equal(code, 0, `a concurrent appender failed: ${err.slice(0, 400)}`);
const lines = fs.readdirSync(path.join(root, "build", "analytics"), {recursive: true}).map(String).filter(name => name.endsWith(".jsonl"))
  .flatMap(name => fs.readFileSync(path.join(root, "build", "analytics", name), "utf8").split("\n").filter(Boolean));
assert.equal(lines.length, workers * perWorker, "no appended entry is lost under contention");
fs.rmSync(root, {recursive: true, force: true});
console.log("test_spend_ledger_lock: PASS");
