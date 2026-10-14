#!/usr/bin/env node
// W574: the gate-file tier lists live in lib/gate_file_tiers.mjs and load on first use. Importing a gated
// tool must not read them, so registering a new file does not rerun every test that merely imports
// gate_integrity.mjs; reading any tier must still return the full, unchanged lists.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath, pathToFileURL} from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const gateUrl = pathToFileURL(path.join(ROOT, "build", "tools", "lib", "gate_integrity.mjs")).href;

function probe(body) {
  const script = `import {registerHooks} from "node:module";
const seen = [];
registerHooks({resolve(specifier, context, next) { const result = next(specifier, context); seen.push(String(result.url)); return result; }});
const gate = await import(${JSON.stringify(gateUrl)});
const loaded = () => seen.some(url => url.endsWith("/gate_file_tiers.mjs"));
${body}`;
  const run = spawnSync(process.execPath, ["--input-type=module", "--eval", script], {cwd: ROOT, encoding: "utf8", windowsHide: true});
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split(/\r?\n/).pop());
}

const importOnly = probe(`console.log(JSON.stringify({loaded: loaded()}));`);
assert.equal(importOnly.loaded, false, "importing gate_integrity.mjs must not load the tier lists");

const used = probe(`const hardcoded = gate.GATE_FILES_HARDCODED.length;
console.log(JSON.stringify({loaded: loaded(), hardcoded, auto: gate.GATE_FILES_AUTO.length, all: gate.GATE_FILES.length,
  isArray: Array.isArray(gate.GATE_FILES), spread: [...gate.GATE_FILES].length, json: JSON.parse(JSON.stringify(gate.GATE_FILES_AUTO)).length,
  self: gate.GATE_FILES_HARDCODED.includes("build/tools/lib/gate_file_tiers.mjs") && gate.GATE_FILES_HARDCODED.includes("build/tools/lib/gate_integrity.mjs")}));`);
assert.equal(used.loaded, true, "reading a tier loads the tier module");
assert.ok(used.hardcoded > 400 && used.auto > 300, "tier lists are populated");
assert.equal(used.all, used.hardcoded + used.auto, "GATE_FILES is both tiers");
assert.equal(used.isArray, true);
assert.equal(used.spread, used.all);
assert.equal(used.json, used.auto);
assert.equal(used.self, true, "the tier module and its enforcer are both HARDCODED");

const tiers = await import(pathToFileURL(path.join(ROOT, "build", "tools", "lib", "gate_file_tiers.mjs")).href);
const gate = await import(gateUrl);
assert.deepEqual([...gate.GATE_FILES_HARDCODED], tiers.GATE_FILES_HARDCODED, "exported HARDCODED tier is the tier module's list");
assert.deepEqual([...gate.GATE_FILES_AUTO], tiers.GATE_FILES_AUTO, "exported AUTO tier is the tier module's list");
assert.ok(!/export const GATE_FILES_(?:HARDCODED|AUTO) = \[/.test(fs.readFileSync(path.join(ROOT, "build", "tools", "lib", "gate_integrity.mjs"), "utf8")), "tier lists must not move back into gate_integrity.mjs");
console.log("test_gate_tiers_lazy: PASS");
