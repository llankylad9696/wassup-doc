#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {geminiFlashTemporalLaneState, GEMINI_FLASH_TEMPORAL_CAPABILITY_FILE, GEMINI_FLASH_TEMPORAL_CONTRACT, GEMINI_FLASH_TEMPORAL_MODEL} from "./lib/gemini_flash_temporal.mjs";
import {buildTemporalFrameVerdictSchema} from "./lib/temporal_frame_verdict.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "gemini-flash-temporal-"));
const testEpisode = `EP${"9".repeat(3)}`;
fs.mkdirSync(path.join(root, "build", "runtime", "maintenance"), {recursive: true});
assert.equal(geminiFlashTemporalLaneState(root, {episode: testEpisode}).qualified, false, "no qualification record must fail closed");
const capabilityPath = path.join(root, GEMINI_FLASH_TEMPORAL_CAPABILITY_FILE);
fs.writeFileSync(capabilityPath, JSON.stringify({models: {[GEMINI_FLASH_TEMPORAL_MODEL]: {
  status: "qualified",
  model: GEMINI_FLASH_TEMPORAL_MODEL,
  contract: GEMINI_FLASH_TEMPORAL_CONTRACT,
  reducerVersion: "temporal-frame-verdict-reducer-v1",
  checkedAt: new Date().toISOString(),
}}}));
assert.equal(geminiFlashTemporalLaneState(root, {episode: testEpisode}).qualified, false, "qualification alone must not mint transmission authority");
const schema = buildTemporalFrameVerdictSchema({frameCount: 2});
fs.rmSync(root, {recursive: true, force: true});
console.log("gemini flash temporal tests: ok");
