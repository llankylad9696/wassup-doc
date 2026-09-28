import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {isChannelProject} from "./lib/engine_tree.mjs";
import {runEngineOnly} from "./lib/director_tooling.mjs";
import {hashGateFiles} from "./lib/gate_integrity.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const testRoot = path.join(root, "build", "tools");
const testFiles = fs.readdirSync(testRoot, {recursive: true})
  .filter(name => /^test_.*\.mjs$/i.test(path.basename(name)) && path.basename(name) !== "test_director_tooling_scope.mjs");

function engineOnlyRanges(source) {
  const lines = source.split("\n");
  const ranges = [];
  let activeStart = null;
  let offset = 0;
  for (const line of lines) {
    if (activeStart === null && /\brunEngineOnly\s*\(/.test(line)) {
      if (/=>\s*\{/.test(line)) activeStart = offset;
      else ranges.push([offset, offset + line.length]);
    } else if (activeStart !== null && /^\s*\}\);\s*$/.test(line)) {
      ranges.push([activeStart, offset + line.length]);
      activeStart = null;
    }
    offset += line.length + 1;
  }
  if (activeStart !== null) ranges.push([activeStart, source.length]);
  return ranges;
}

const violations = [];
for (const name of testFiles) {
  const source = fs.readFileSync(path.join(testRoot, name), "utf8");
  const ranges = engineOnlyRanges(source);
  for (const match of source.matchAll(/plan\/tools\//g)) {
    const lineStart = source.lastIndexOf("\n", match.index) + 1;
    const lineEnd = source.indexOf("\n", match.index);
    const line = source.slice(lineStart, lineEnd < 0 ? source.length : lineEnd);
    if (line.trimStart().startsWith("//")) continue;
    if (!ranges.some(([start, end]) => match.index >= start && match.index <= end)) {
      violations.push(`${name}:${source.slice(0, match.index).split("\n").length}`);
    }
  }
}
assert.deepEqual(violations, [], `test sources that reference director tooling must use runEngineOnly: ${violations.join(", ")}`);

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "director-tooling-channel-"));
try {
  fs.mkdirSync(path.join(fixture, "build"), {recursive: true});
  fs.writeFileSync(path.join(fixture, "build", "channel_project.json"), "{}\n");
  assert.equal(isChannelProject(fixture), true, "channel marker identifies a channel project without plan tooling");
  assert.equal(fs.existsSync(path.join(fixture, "plan")), false, "channel fixture deliberately omits director tooling");
  assert.equal(Object.keys(hashGateFiles(fixture)).some(relative => relative.startsWith("plan/")), false,
    "channel gate hashes omit director-only plan targets");
  const previousLog = console.log;
  const lines = [];
  console.log = line => lines.push(String(line));
  let called = false;
  try {
    assert.equal(runEngineOnly(fixture, "fixture director assertion", () => { called = true; }), false);
  } finally {
    console.log = previousLog;
  }
  assert.equal(called, false, "channel project skips engine-only test assertions");
  assert.match(lines.join("\n"), /^SKIP \(director tooling not present in channel projects\): fixture director assertion$/m);
  assert.equal(isChannelProject(root), fs.existsSync(path.join(root, "build", "channel_project.json")),
    "the current project classification follows its channel marker");
  const engineFixture = fs.mkdtempSync(path.join(os.tmpdir(), "director-tooling-engine-"));
  try {
    fs.mkdirSync(path.join(engineFixture, "build"), {recursive: true});
    assert.equal(isChannelProject(engineFixture), false, "an engine-shaped fixture without the channel marker is not a channel project");
    let engineCalled = false;
    assert.equal(runEngineOnly(engineFixture, "fixture engine assertion", () => { engineCalled = true; }), true);
    assert.equal(engineCalled, true, "engine-shaped fixture runs director-tooling assertions");
  } finally {
    fs.rmSync(engineFixture, {recursive: true, force: true});
  }
} finally {
  fs.rmSync(fixture, {recursive: true, force: true});
}

console.log(`test_director_tooling_scope: PASS (${testFiles.length} test sources scanned)`);
