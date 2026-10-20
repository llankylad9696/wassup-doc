#!/usr/bin/env node
// Authoring commands run under a live stage-journal capability, so guarded tools (research_retrieve via verifyGateIntegrity,
// merge_research_evidence) accept them; a bare spawn is refused with STAGE CONTEXT FAIL (EP001 A02, 2026-10-20).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {executeCommand} from "./lib/author_episode.mjs";
import {makeTestTempDir} from "./lib/test_temp.mjs";

const stageContextUrl = pathToFileURL(path.resolve("build/tools/lib/stage_context.mjs")).href;
const root = makeTestTempDir("author-stage-context-");
fs.mkdirSync(path.join(root, "build", "tools"), {recursive: true});
fs.writeFileSync(path.join(root, "build", "tools", "probe.mjs"),
  `import {requireStageContext} from ${JSON.stringify(stageContextUrl)};\nrequireStageContext("probe");\nconsole.log("probe accepted");\n`);
const guarded = await executeCommand({root, episode: "EP001", channel: "test", command: {executable: "build/tools/probe.mjs", args: []}, stageId: "A02"});
assert.equal(guarded.exitCode, 0, "a command spawned by the authoring runner holds a valid stage capability");
const journal = JSON.parse(fs.readFileSync(path.join(root, "build", "stage_journal.json"), "utf8"));
assert.equal(Object.keys(journal.active || {}).length, 0, "the stage-journal entry is closed after the command exits");
assert.equal(journal.lastCompleted?.stage, "A02");
const failing = await executeCommand({root, episode: "EP001", channel: "test", command: {executable: "build/tools/missing.mjs", args: []}, stageId: "A02"});
assert.notEqual(failing.exitCode, 0, "a failing command reports its non-zero exit");
console.log("test_author_episode_stage_context: PASS");
