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

assert.match(legacy, /S01-S30 production handover/, "the original coherent release handover must remain present");
for (const [pattern, message] of [
  [/authoritative final S15-S30 operational handover/, "final handover must identify itself as the authoritative S15-S30 addendum"],
  [/supersedes any conflicting hydration-output wording/, "final handover must explicitly resolve older output wording"],
  [/qualify_s15_s30_release_candidate\.mjs/, "final handover must run the executable S15-S30 qualification"],
  [/accept_s15_s30_workstation\.mjs/, "final handover must name the tested workstation acceptance controller"],
  [/\bpersisted\b/, "final handover must name the real new-hydration success status"],
  [/\balready-applied\b/, "final handover must name the real idempotent hydration status"],
  [/networkRequests:\s*0/, "final handover must use the real networkRequests field"],
  [/live-s15-s30-accepted/, "final handover must name the only live completion status"],
  [/repository-simulated/, "final handover must distinguish simulation from live proof"],
  [/liveProductionProof/, "final handover must preserve the live-proof truth boundary"],
  [/anti-loop/, "final handover must retain the two-strike anti-loop rule"],
]) assert.match(final, pattern, message);
assert.match(final, /will not accept the older inaccurate wording `status=hydrated` or `networkCalls=0`/,
  "authoritative addendum must explicitly reject retired hydration output wording");

assert.match(appendix, /repository-qualified/);
assert.match(appendix, /ready-for-live-production/);
assert.match(appendix, /live-s15-s30-accepted/);
assert.match(qualification, /S15 through S30 exactly once/);
assert.match(qualification, /real-data acceptance remains a separate, mandatory step/);
assert.match(qualification, /socket|network guard/i, "qualification documentation must describe enforced zero-egress");
assert.match(workflow, /S15-S30 repository qualification/);
assert.match(workflow, /node build\/tools\/qualify_s15_s30_release_candidate\.mjs/);
assert.doesNotMatch(workflow, /^\s{2}push:\s*$/m, "qualification release must not burn duplicate push and PR workflow minutes");
assert.match(verifier, /qualify_s15_s30_release_candidate\.mjs/, "Node 24 critical coverage must include the qualification runner");

console.log("S15-S30 handover documentation and wiring contract: PASS");
