#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const legacyPath = path.join(root, "HANDOVER_README.md");
const finalPath = path.join(root, "CODEX_HANDOVER_S15_S30.md");
const appendixPath = path.join(root, "HANDOVER_README_S15_S30_APPENDIX.md");
const qualificationPath = path.join(root, "S15_S30_RELEASE_QUALIFICATION.md");
for (const file of [legacyPath, finalPath, appendixPath, qualificationPath]) assert(fs.existsSync(file), `handover document is missing: ${path.basename(file)}`);
const legacy = fs.readFileSync(legacyPath, "utf8");
const final = fs.readFileSync(finalPath, "utf8");
const appendix = fs.readFileSync(appendixPath, "utf8");
const qualification = fs.readFileSync(qualificationPath, "utf8");
const workflow = fs.readFileSync(path.join(root, ".github", "workflows", "full-project-hardening.yml"), "utf8");
const verifier = fs.readFileSync(path.join(root, "build", "tools", "verify_project_hardening.mjs"), "utf8");
const retiredRoutePattern = new RegExp([
  ["EP", "002"].join(""), ["Grocery", "Verdict"].join(" "), "grocery", "--sidecar", "restored-residual", "hydration",
].join("|"), "i");

assert.match(legacy, /S01-S30 production handover/, "the original coherent release handover must remain present");
for (const [pattern, message] of [
  [/S15-S30 engine handover/, "handover must identify the channel-neutral engine boundary"],
  [/qualify_s15_s30_release_candidate\.mjs/, "final handover must run the executable S15-S30 qualification"],
  [/liveProductionProof/, "final handover must preserve the live-proof truth boundary"],
  [/npm\.cmd run autopilot -- --watch/, "normal production must use the persistent supervisor"],
  [/bounded S15 recovery/, "handover must retain typed bounded recovery"],
]) assert.match(final, pattern, message);
assert.doesNotMatch(final, retiredRoutePattern,
  "active handover must not carry a retired episode or recovery route");

assert.match(appendix, /episode-specific routes have been retired/);
assert.match(qualification, /S15 through S30/);
assert.match(qualification, /liveProductionProof: false/);
assert.match(qualification, /npm\.cmd run autopilot -- --watch/);
assert.match(qualification, /socket|network guard/i, "qualification documentation must describe enforced zero-egress");
assert.doesNotMatch(`${appendix}\n${qualification}`, retiredRoutePattern,
  "active qualification docs must stay episode-neutral and omit retired recovery routes");
assert.match(workflow, /S15-S30 repository qualification/);
assert.match(workflow, /node build\/tools\/qualify_s15_s30_release_candidate\.mjs/);
assert.doesNotMatch(workflow, /^\s{2}push:\s*$/m, "qualification release must not burn duplicate push and PR workflow minutes");
assert.match(verifier, /test_channel_neutral_engine_invariants\.mjs/, "Node 24 critical coverage must include channel-neutral S15 and delivery invariants");

console.log("S15-S30 handover documentation and wiring contract: PASS");
