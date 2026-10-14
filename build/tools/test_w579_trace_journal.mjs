#!/usr/bin/env node
// W579: a traced process that is killed (no exit hook) must still leave a complete record of what it read. The tracer appends
// each new entry to a journal before the traced operation runs; materializeTraceJournals() turns an orphan journal into the
// normal body. A process that exits normally leaves only its body, and a live process's journal is never materialized.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawn, spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {JOURNAL_SUFFIX, TRACE_DIR_ENV, TRACE_ROOT_ENV, materializeTraceJournals, traceImportFlag} from "./lib/test_input_trace.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = fs.mkdtempSync(path.join(ROOT, "build", ".tmp-w579-"));
try {
  const root = path.join(scratch, "root"), traceDir = path.join(scratch, "trace");
  fs.mkdirSync(path.join(root, "data"), {recursive: true});
  fs.writeFileSync(path.join(root, "data", "input.txt"), "w579");
  fs.writeFileSync(path.join(root, "data", "late.txt"), "late");
  const env = {...process.env, [TRACE_ROOT_ENV]: root, [TRACE_DIR_ENV]: traceDir};
  delete env.TQP_TEST_TRACE_PARENT_DIRS; delete env.TQP_TEST_TRACE_GENERATED_DIRS;
  const script = `const fs=require("fs");fs.readFileSync(${JSON.stringify(path.join(root, "data", "input.txt"))});fs.existsSync(${JSON.stringify(path.join(root, "data", "missing.txt"))});`;

  // A normal exit leaves only the body.
  const normal = spawnSync(process.execPath, [traceImportFlag(), "-e", script], {env, encoding: "utf8"});
  assert.equal(normal.status, 0, normal.stderr);
  let names = fs.readdirSync(traceDir);
  assert.equal(names.filter(name => name.endsWith(".json")).length, 1, "the exiting process wrote its body");
  assert.equal(names.filter(name => name.endsWith(JOURNAL_SUFFIX)).length, 0, "and removed its journal");
  fs.rmSync(traceDir, {recursive: true, force: true});

  // A killed process leaves a journal that becomes a complete body.
  const child = spawn(process.execPath, [traceImportFlag(), "-e", `${script}process.stdout.write("ready\\n");setInterval(()=>{},1000);`], {env, stdio: ["ignore", "pipe", "inherit"]});
  await new Promise((resolve, reject) => { child.stdout.on("data", chunk => { if (String(chunk).includes("ready")) resolve(); }); child.once("exit", () => reject(new Error("child exited early"))); });
  assert.equal(materializeTraceJournals(traceDir), 0, "a live process's journal is never materialized");
  child.kill("SIGKILL");
  await new Promise(resolve => child.once("exit", resolve));
  names = fs.readdirSync(traceDir);
  assert.equal(names.filter(name => name.endsWith(".json")).length, 0, "a killed process wrote no body");
  assert.equal(names.filter(name => name.endsWith(JOURNAL_SUFFIX)).length, 1, "but its journal survived");
  assert.equal(materializeTraceJournals(traceDir), 1);
  const bodyName = fs.readdirSync(traceDir).find(name => name.endsWith(".json"));
  const body = JSON.parse(fs.readFileSync(path.join(traceDir, bodyName), "utf8"));
  assert.equal(body.schemaVersion, 1); assert.equal(body.recoveredFromJournal, true); assert.equal(body.pid, child.pid);
  assert.equal(path.resolve(body.root), path.resolve(root));
  assert.ok(body.reads.includes("data/input.txt"), "the read before the kill is recorded");
  assert.ok(body.probes.includes("data/missing.txt"), "the probe before the kill is recorded");
  assert.ok(!body.reads.includes("data/late.txt"), "nothing it did not read is invented");
  assert.ok(Object.keys(body.observed).includes("data/input.txt"), "the read is bound to its bytes");
  for (const key of ["reads", "probes", "lists", "trees", "reasons", "nodeChildren"]) assert.ok(Array.isArray(body[key]), `${key} has the body shape readers check`);
  assert.equal(fs.readdirSync(traceDir).filter(name => name.endsWith(JOURNAL_SUFFIX)).length, 0, "the materialized journal is removed");
  assert.equal(materializeTraceJournals(traceDir), 0, "materializing is idempotent");
} finally { fs.rmSync(scratch, {recursive: true, force: true}); }

for (const file of ["affected_tests.mjs", path.join("lib", "p_engine_rebind.mjs")]) {
  assert.match(fs.readFileSync(path.join(ROOT, "build", "tools", file), "utf8"), /materializeTraceJournals\((?:directory|traceDir)\);/, `${file} materializes orphan journals before reading traces`);
}
console.log("test_w579_trace_journal: PASS");
