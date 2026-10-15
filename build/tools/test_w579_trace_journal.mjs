#!/usr/bin/env node
// W579: a traced process that is killed (no exit hook) must still leave a complete record of what it read. The tracer appends
// each new entry to a journal before the traced operation runs; materializeTraceJournals() turns an orphan journal into the
// normal body. A process that exits normally leaves only its body, and a live process's journal is never materialized.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawn, spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {collectTestTrace} from "./affected_tests.mjs";
import {JOURNAL_SUFFIX, TRACE_DIR_ENV, TRACE_ROOT_ENV, materializeTraceJournals, traceImportFlag} from "./lib/test_input_trace.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = fs.mkdtempSync(path.join(ROOT, "build", ".tmp-w579-"));
try {
  const root = path.join(scratch, "root"), traceDir = path.join(scratch, "trace"), parentDir = path.join(scratch, "parent-trace");
  fs.mkdirSync(path.join(root, "data"), {recursive: true});
  fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
  fs.writeFileSync(path.join(root, "build", "config", "affected_tests.json"), JSON.stringify({schemaVersion: 1, mappings: []}));
  fs.writeFileSync(path.join(root, "data", "input.txt"), "w579");
  fs.writeFileSync(path.join(root, "data", "late.txt"), "late");
  const env = {...process.env, [TRACE_ROOT_ENV]: root, [TRACE_DIR_ENV]: traceDir};
  env.TQP_TEST_TRACE_PARENT_DIRS = JSON.stringify([parentDir]); delete env.TQP_TEST_TRACE_GENERATED_DIRS;
  const script = `const fs=require("fs");fs.readFileSync(${JSON.stringify(path.join(root, "data", "input.txt"))});fs.existsSync(${JSON.stringify(path.join(root, "data", "missing.txt"))});`;

  // A normal exit leaves only the body.
  const normal = spawnSync(process.execPath, [traceImportFlag(), "-e", script], {env, encoding: "utf8"});
  assert.equal(normal.status, 0, normal.error?.message || normal.stderr);
  let names = fs.readdirSync(traceDir);
  assert.equal(names.filter(name => name.endsWith(".json")).length, 1, "the exiting process wrote its body");
  assert.equal(names.filter(name => name.endsWith(JOURNAL_SUFFIX)).length, 0, "and removed its journal");
  assert.equal(fs.readdirSync(parentDir).filter(name => name.endsWith(JOURNAL_SUFFIX)).length, 0, "the parent trace gets no journal");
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
  assert.equal(fs.readdirSync(parentDir).filter(name => name.endsWith(JOURNAL_SUFFIX)).length, 0, "a killed child adds no parent journal body");
  // Even when this test is itself traced, the materializer must use the fs functions saved before installation.
  const journalOps = ["readdirSync", "readFileSync", "existsSync", "writeFileSync", "renameSync", "rmSync"];
  const wrappedOps = Object.fromEntries(journalOps.map(name => [name, fs[name]]));
  for (const name of journalOps) fs[name] = () => { throw new Error(`materializer used wrapped ${name}`); };
  try { assert.equal(materializeTraceJournals(traceDir), 1); }
  finally { for (const name of journalOps) fs[name] = wrappedOps[name]; }
  assert.equal(fs.readdirSync(parentDir).filter(name => name.endsWith(".json")).length, 2, "only the killed child's recovered body is copied to its parent trace");
  const bodyName = fs.readdirSync(traceDir).find(name => name.endsWith(".json"));
  const body = JSON.parse(fs.readFileSync(path.join(traceDir, bodyName), "utf8"));
  assert.equal(body.schemaVersion, 1); assert.equal(body.recoveredFromJournal, true); assert.equal(body.pid, child.pid);
  assert.equal(path.resolve(body.root), path.resolve(root));
  assert.ok(body.reads.includes("data/input.txt"), "the read before the kill is recorded");
  assert.ok(body.probes.includes("data/missing.txt"), "the probe before the kill is recorded");
  assert.ok(!body.reads.includes("data/late.txt"), "nothing it did not read is invented");
  assert.ok(Object.keys(body.observed).includes("data/input.txt"), "the read is bound to its bytes");
  const accepted = collectTestTrace(root, "data/input.txt", {traceDir, pid: child.pid});
  assert.equal(accepted.complete, true, `the runner accepts the recovered trace: ${accepted.reasons?.join(", ")}`);
  const outerAccepted = collectTestTrace(root, "data/input.txt", {traceDir: parentDir, pid: child.pid});
  assert.equal(outerAccepted.complete, true, `the outer runner accepts the recovered child: ${outerAccepted.reasons?.join(", ")}`);
  for (const key of ["reads", "probes", "lists", "trees", "reasons", "nodeChildren"]) assert.ok(Array.isArray(body[key]), `${key} has the body shape readers check`);
  assert.equal(fs.readdirSync(traceDir).filter(name => name.endsWith(JOURNAL_SUFFIX)).length, 0, "the materialized journal is removed");
  assert.equal(materializeTraceJournals(traceDir), 0, "materializing is idempotent");

  // A parent collector must discover an orphan in a nested child trace directory itself.
  const nestedDir = path.join(scratch, "nested-trace"), outerDir = path.join(scratch, "outer-trace");
  const nestedChildScript = `${script}process.stdout.write("ready\\n");setInterval(()=>{},1000);`;
  const parentScript = `const cp=require("node:child_process");const child=cp.spawn(process.execPath,[${JSON.stringify(traceImportFlag())},"-e",${JSON.stringify(nestedChildScript)}],{env:{...process.env,${JSON.stringify(TRACE_DIR_ENV)}:${JSON.stringify(nestedDir)}},stdio:["ignore","pipe","inherit"]});child.stdout.once("data",()=>child.kill("SIGKILL"));`;
  const nestedParent = spawnSync(process.execPath, [traceImportFlag(), "-e", parentScript], {
    env: {...env, [TRACE_DIR_ENV]: outerDir, TQP_TEST_TRACE_PARENT_DIRS: "[]"}, encoding: "utf8"});
  assert.equal(nestedParent.status, 0, nestedParent.error?.message || nestedParent.stderr);
  assert.equal(fs.readdirSync(nestedDir).filter(name => name.endsWith(JOURNAL_SUFFIX)).length, 1, "the killed nested child has an orphan journal");
  const nestedAccepted = collectTestTrace(root, "data/input.txt", {traceDir: outerDir, pid: nestedParent.pid});
  assert.equal(nestedAccepted.complete, true, `the outer collector recovers its nested child: ${nestedAccepted.reasons?.join(", ")}`);
  assert.equal(nestedAccepted.traceBodies, 2, "the parent and killed child each contribute one trace body");
  assert.equal(fs.readdirSync(nestedDir).filter(name => name.endsWith(JOURNAL_SUFFIX)).length, 0, "collection removes the orphan journal");

  // A child can switch its trace root to a generated fixture repository. Its body closes the
  // parent process edge while its fixture inputs remain outside the durable input closure.
  const fixtureDir = path.join(scratch, "generated-fixture"), fixtureTraceDir = path.join(scratch, "fixture-trace");
  fs.mkdirSync(fixtureDir); fs.mkdirSync(fixtureTraceDir);
  const parentBody = {schemaVersion: 1, root, pid: 60, ppid: 1, nodeChildren: [61], generatedDirs: [fixtureDir], observed: {}, reasons: []};
  const fixtureBody = {schemaVersion: 1, root: fixtureDir, pid: 61, ppid: 60, nodeChildren: [], observed: {}, reasons: []};
  fs.writeFileSync(path.join(fixtureTraceDir, "parent.json"), JSON.stringify(parentBody));
  fs.writeFileSync(path.join(fixtureTraceDir, "fixture.json"), JSON.stringify(fixtureBody));
  const fixtureAccepted = collectTestTrace(root, "data/input.txt", {traceDir: fixtureTraceDir, pid: 60});
  assert.equal(fixtureAccepted.complete, true, `the generated child closes the parent edge: ${fixtureAccepted.reasons?.join(", ")}`);
  assert.equal(fixtureAccepted.traceBodies, 1, "generated fixture bodies do not inflate the root trace count");
  fs.writeFileSync(path.join(fixtureTraceDir, "fixture.json"), JSON.stringify({...fixtureBody, outsideCount: 1}));
  const unsafeFixture = collectTestTrace(root, "data/input.txt", {traceDir: fixtureTraceDir, pid: 60});
  assert.equal(unsafeFixture.complete, false, "an unsafe foreign body cannot close a child edge");
  assert.ok(unsafeFixture.reasons.includes("trace-foreign"));
} finally { fs.rmSync(scratch, {recursive: true, force: true}); }

for (const file of ["affected_tests.mjs"]) {
  assert.match(fs.readFileSync(path.join(ROOT, "build", "tools", file), "utf8"), /materializeTraceJournals\((?:directory|traceDir)\);/, `${file} materializes orphan journals before reading traces`);
}
console.log("test_w579_trace_journal: PASS");
