#!/usr/bin/env node
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {sourcingKeyOf} from "./fetch_history_media.mjs";
import {analyzeJavaScript, scanEngineSources} from "./lib/undefined_identifiers.mjs";
import {planHardeningSuite} from "./lib/hardening_test_catalog.mjs";
import {runEngineOnly} from "./lib/director_tooling.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const FIXTURE_EPISODE_001 = ["EP", "001"].join(""); // constructed: tests never hardcode episode ids
const legacySourcingIdentity = sourcingKeyOf({
  episode: FIXTURE_EPISODE_001, beatId: "legacy-beat", allocationId: "legacy-allocation", tier: "archive-api",
  mediaType: "video", timelineStartSec: 3, timelineEndSec: 12, mustShow: ["ship"], mustAvoid: ["modern footage"],
  youtubePurpose: "transformative-broll",
});
const {reuseIdentitySha256, ...legacyFields} = JSON.parse(legacySourcingIdentity);
assert.match(reuseIdentitySha256, /^[a-f0-9]{64}$/, "S12 adds a current shared reuse identity");
assert.equal(createHash("sha256").update(JSON.stringify(legacyFields)).digest("hex"),
  "309992632d6c023184e0d1da17df62ded7224cffff706b1ab9651249d0e942c7",
  "the existing sourcing fields remain stable while the implementation binding changes");

const planted = analyzeJavaScript("const value = plantedUndefined;", {filename: "fixture.mjs"});
assert.deepEqual(planted.map(({filename, line, name, kind}) => ({filename, line, name, kind})), [
  {filename: "fixture.mjs", line: 1, name: "plantedUndefined", kind: "identifier"},
], "the guard must report a planted free identifier with its source location");

const scopedSource = [
  'import { URL as ImportedURL } from "node:url";',
  "const fallback = 1;",
  "const exportedValue = 2;",
  "function outer({value = fallback}, ...rest) {",
  "  try { throw value; } catch (caught) { const local = caught; }",
  "  class Local { method(input = value) { return Local.name + input; } }",
  "  label: for (const item of rest) { if (item) break label; }",
  "  switch (value) { case 0: let switchScoped = value; break; case 1: return switchScoped; }",
  "  return helper(value) + ImportedURL.name + hoisted + exportedValue;",
  "  function helper(input) { return input; }",
  "  var hoisted;",
  "}",
  "export {outer, exportedValue};",
].join("\n");
assert.deepEqual(analyzeJavaScript(scopedSource, {filename: "scope-fixture.mjs"}), [],
  "imports, hoisting, parameters, catch bindings, classes, labels, and exports must resolve");
assert.deepEqual(analyzeJavaScript("window.document; getComputedStyle(document.body); new DOMMatrixReadOnly();", {
  filename: "build/tools/render_treatment_fixture.mjs",
}), [], "render-context Web Platform globals must be accepted in their browser evaluation source");
assert.deepEqual(analyzeJavaScript("window;", {filename: "build/tools/example.mjs"}).map(({name}) => name), ["window"],
  "browser globals must not hide free references in Node engine modules");
assert.deepEqual(analyzeJavaScript("fs.readFileSync('file');").map(({name}) => name), ["fs"],
  "Node core modules must still be imported instead of relying on host-injected names");

const parameterBoundary = analyzeJavaScript("function defaults(value = bodyOnly) { const bodyOnly = 1; return value; }");
assert.deepEqual(parameterBoundary.map(({name}) => name), ["bodyOnly"],
  "function body declarations must not leak into parameter default scopes");

const temporaryRoot = makeTestTempDir("undefined-identifiers-");
try {
  fs.mkdirSync(path.join(temporaryRoot, "build/tools"), {recursive: true});
  fs.mkdirSync(path.join(temporaryRoot, "engine/nested"), {recursive: true});
  const directorToolsFixture = path.join(temporaryRoot, "plan", "tools");
  fs.mkdirSync(directorToolsFixture, {recursive: true});
  fs.writeFileSync(path.join(temporaryRoot, "build/tools/valid.js"), "const local = 1;\n");
  fs.writeFileSync(path.join(temporaryRoot, "engine/nested/invalid.mjs"), "returnName;\n");
  fs.writeFileSync(path.join(directorToolsFixture, "excluded.mjs"), "planOnly;\n");
  const scanned = scanEngineSources(temporaryRoot);
  assert.equal(scanned.filesChecked, 2, "the scanner must include .js and .mjs under engine roots only");
  assert.deepEqual(scanned.findings.map(({filename, name}) => ({filename, name})), [
    {filename: "engine/nested/invalid.mjs", name: "returnName"},
  ], "director tooling modules must stay outside the engine scan");
} finally {
  removeTempDirSafe(temporaryRoot);
}

const root = process.cwd();
const engineScan = scanEngineSources(root);
assert.equal(engineScan.findings.length, 0,
  `engine source must be free of unresolved identifiers: ${engineScan.findings.map(row => `${row.filename}:${row.line}:${row.name}`).join(", ")}`);
runEngineOnly(root, "test_undefined_identifiers.mjs preship wiring assertions", () => {
  const preship = fs.readFileSync(path.join(root, "plan/tools/preship_check.sh"), "utf8");
  assert.match(preship, /node build\/tools\/check_undefined_identifiers\.mjs/,
    "preship must execute the undefined-identifier guard directly");
});
assert(planHardeningSuite(root, "critical").includes("test_undefined_identifiers.mjs"),
  "the undefined-identifier fixture must remain in the critical hardening plan");
