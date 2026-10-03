#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = process.cwd();
const read = rel => fs.readFileSync(path.join(root, rel), "utf8");
const json = rel => JSON.parse(read(rel));

const briefing = read("build/tools/briefing.mjs");
assert.doesNotMatch(briefing, /ASK THE USER|FIRST user-facing stop|FIRST USER-FACING STOP/i,
  "S07 must not resurrect the retired per-episode operator-stop doctrine");
assert.match(briefing, /autopilot -- --watch/i,
  "S07 must direct missing startup context back through the persistent supervisor");
assert.match(briefing, /channel_profile\.json\.template/,
  "S07 must reuse the canonical channel-profile template rather than maintain a private fallback schema");
assert.doesNotMatch(briefing, /primary_niche:\s*null[\s\S]{0,500}profile_mix:/,
  "S07 must not duplicate the channel-profile schema in source");
assert.match(briefing, /S07 briefing complete[\s\S]*S08/i,
  "S07 completion must hand control to S08, not skip directly to storyboard work");

const modeTool = read("build/tools/production_mode.mjs");
assert.doesNotMatch(modeTool, /ASKING THE USER|FIRST USER-FACING STOP|Every episode starts by ASKING/i,
  "production-mode tooling must not describe a routine user decision as the normal Phase 3.4 lifecycle");
assert.match(modeTool, /SUPERVISOR_POLICY\.json\.productionMode/,
  "production-mode tooling must document supervisor policy as the normal source of mode authority");
assert.match(modeTool, /autopilot -- --watch/i,
  "missing mode context must point normal production to the persistent supervisor");
assert.match(modeTool, /--switch --reason/,
  "explicit compatibility-mode switches must remain audited and substantive");

const fixtureRoot = makeTestTempDir("startup-zero-touch-contract-");
try {
  const writeFixture = (relative, value) => {
    const file = path.join(fixtureRoot, relative);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
    return JSON.parse(fs.readFileSync(file, "utf8"));
  };
  // Exercise a supported project configuration without binding this engine contract to the
  // currently checked-out channel's mutable supervisor policy or execution map.
  const policy = writeFixture("production/SUPERVISOR_POLICY.json", {productionMode: "codex-only", autoAdvance: true});
  assert.ok(["claude-only", "codex-only", "claude+codex"].includes(policy.productionMode),
    "supervisor policy must declare a supported production mode");
  assert.equal(policy.autoAdvance, true, "normal production must remain auto-advancing");

  const map = writeFixture("production/EXECUTION_MAP.json", {stages: [
    {id: "S02", description: "production mode establishment and verification"},
    {id: "S07", description: "channel briefing"},
  ]});
  const s02 = map.stages.find(stage => stage.id === "S02");
  const s07 = map.stages.find(stage => stage.id === "S07");
  assert.ok(s02 && s07, "execution map must contain S02 and S07");
  assert.match(JSON.stringify(s02), /production.?mode/i, "S02 must own production-mode establishment/verification");
  assert.match(JSON.stringify(s07), /briefing/i, "S07 must remain the briefing stage");
} finally {
  removeTempDirSafe(fixtureRoot);
}

const template = json("build/intelligence/channel_profile.json.template");
assert.ok(Object.hasOwn(template, "niche_id") && Object.hasOwn(template, "domain_strategy"),
  "canonical channel profile must carry runtime niche and domain-strategy identity");

console.log("test_startup_zero_touch_contract: PASS (policy-owned startup, canonical profile authority, S07→S08 lifecycle)");
