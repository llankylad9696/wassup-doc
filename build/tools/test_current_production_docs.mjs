#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {planHardeningSuite} from "./lib/hardening_test_catalog.mjs";

const root = process.cwd();
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const blueprint = read("PRODUCTION_EXECUTION_BLUEPRINT.md");
const map = JSON.parse(read("production/EXECUTION_MAP.json"));
const workflow = read(".github/workflows/full-project-hardening.yml");

assert.match(blueprint, /npm\.cmd run autopilot -- --watch/, "current blueprint must identify the persistent production supervisor");
assert.match(blueprint, /P1[\s\S]*P10/, "current blueprint must name the operator phase map");
assert.match(blueprint, /S01[\s\S]*S30/, "stage IDs must be described as atomic steps grouped by phases");
assert.equal(map.phases?.length, 10, "execution map must define ten operator phases");
assert.equal(map.stages?.length, 30, "execution map must retain all atomic stage contracts");
for (const relative of ["HANDOVER_README.md", "HANDOVER_README_S15_S30_APPENDIX.md", "CODEX_HANDOVER_S15_S30.md", "CROSS_AGENT_HANDOFF.md", "CODEX_MAIN_INTEGRATION.md"]) {
  const archiveRelative = path.posix.join("archive", "docs", "2026-09-27", path.basename(relative));
  assert(fs.existsSync(path.join(root, archiveRelative)), `historical handover was not preserved in archive: ${relative}`);
  const compatibilityIndex = path.join(root, relative);
  if (fs.existsSync(compatibilityIndex)) {
    const content = fs.readFileSync(compatibilityIndex, "utf8");
    assert.match(content, /^# Archived document\s/ , `root handover must be a short compatibility index: ${relative}`);
    assert(content.includes(archiveRelative), `compatibility index does not point to its archive: ${relative}`);
    assert.match(content, /Current guidance:/, `compatibility index does not identify current guidance: ${relative}`);
    assert(content.includes("PRODUCTION_EXECUTION_BLUEPRINT.md") && content.includes("AGENTS.md"), `compatibility index points operators to stale guidance: ${relative}`);
  }
}
assert.match(workflow, /S15-S30 repository qualification/);
assert.match(workflow, /node build\/tools\/qualify_s15_s30_release_candidate\.mjs/);
assert.doesNotMatch(workflow, /^\s{2}push:\s*$/m, "qualification release must not burn duplicate push and PR workflow minutes");
// The critical list lives in the canonical catalog (W136), not as a literal in the verifier source.
assert.ok(planHardeningSuite(process.cwd(), "critical").some(name => name.endsWith("test_channel_neutral_engine_invariants.mjs")), "Node 24 critical coverage must include channel-neutral S15 and delivery invariants");

console.log("Current production handover and P1-P10 map contract: PASS");
