#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {GEMINI_LIVE_MODEL, GEMINI_LIVE_CAPABILITY_FILE, geminiLiveLaneState, loadGeminiLiveQualification, runGeminiLiveTemporalReview} from "./lib/gemini_live_client.mjs";
import {GEMINI_LIVE_TEMPORAL_CONTRACT} from "./lib/gemini_live_temporal.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "gemini-live-client-"));
fs.mkdirSync(path.join(root, path.dirname(GEMINI_LIVE_CAPABILITY_FILE)), {recursive: true});
fs.writeFileSync(path.join(root, GEMINI_LIVE_CAPABILITY_FILE), JSON.stringify({
  schemaVersion: 1,
  models: {
    [GEMINI_LIVE_MODEL]: {
      model: GEMINI_LIVE_MODEL,
      status: "qualified",
      contract: GEMINI_LIVE_TEMPORAL_CONTRACT,
      checkedAt: new Date().toISOString(),
    },
  },
}));
assert.equal(loadGeminiLiveQualification(root).model, GEMINI_LIVE_MODEL);
const lane = geminiLiveLaneState(root, {episode: "fixture-episode"});
assert.equal(lane.qualified, false, "qualification alone must not open the network lane without scoped authority");
assert.equal(lane.reason, "transmission-authorization-required");
const deferred = await runGeminiLiveTemporalReview({root, episode: "fixture-episode", frames: []});
assert.equal(deferred.fallback, true);
assert.equal(deferred.contract, GEMINI_LIVE_TEMPORAL_CONTRACT);
fs.rmSync(root, {recursive: true, force: true});
console.log("gemini live client tests: ok");
