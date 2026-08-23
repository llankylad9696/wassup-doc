#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {GEMINI_LIVE_MODEL, GEMINI_LIVE_CAPABILITY_FILE, geminiLiveLaneState, loadGeminiLiveQualification, runGeminiLiveTemporalReview} from "./lib/gemini_live_client.mjs";
import {GEMINI_LIVE_TEMPORAL_CONTRACT} from "./lib/gemini_live_temporal.mjs";
import {qualifyGeminiLive} from "./qualify_gemini_live.mjs";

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

const qualificationRoot = fs.mkdtempSync(path.join(os.tmpdir(), "gemini-live-qualification-"));
try {
  const delegationDir = path.join(qualificationRoot, "build", "runtime");
  fs.mkdirSync(path.join(qualificationRoot, "node_modules", "@google", "genai"), {recursive: true});
  fs.writeFileSync(path.join(qualificationRoot, "node_modules", "@google", "genai", "package.json"), JSON.stringify({version: "test-sdk"}));
  fs.mkdirSync(delegationDir, {recursive: true});
  fs.writeFileSync(path.join(delegationDir, "build_delegation.json"), JSON.stringify({
    schemaVersion: 1,
    delegationId: "test-delegation",
    authorizedBy: "user",
    authority: "delegated-by-user",
    status: "active",
    approvals: [],
    mediaReviewTransmission: {
      enabled: true,
      delegationId: "test-delegation",
      authority: "delegated-by-user",
      episodeScope: ["FIXTURE-EPISODE"],
      allowedPurposes: ["candidate-review"],
      allowedProviders: ["gemini"],
      authorizedAt: new Date().toISOString(),
    },
  }));
  const testFrames = [{frameIndex: 0, timestampSec: 0, frameHash: "a".repeat(64), mimeType: "image/jpeg", base64: "aGVsbG8="}];
  const fixture = path.join(process.cwd(), "assets", "fixtures", "corpus", "a-glass-filling-with.mp4");
  const contentSequence = [];
  const probe = await qualifyGeminiLive({
    root: qualificationRoot,
    episode: "fixture-episode",
    videoPath: fixture,
    aiFactory: async () => ({
      live: {
        connect: async ({callbacks}) => {
          callbacks.onmessage({setupComplete: {}});
          return {
          sendClientContent: (input) => {
            contentSequence.push(input);
            callbacks.onmessage({toolCall: {functionCalls: [{id: "probe", name: "submitTemporalObservation", args: {
            semanticMatch: true, actionPresent: true, positiveFrameIndices: [0, 1, 2], confidence: 0.95, rejectReason: null,
          }}]}});
          },
          sendToolResponse: () => {},
          close: () => {},
          };
        },
      },
    }),
    sleep: async () => {},
  });
  assert.equal(probe.ok, true, probe.error || "mock qualification probe failed");
  assert.equal(loadGeminiLiveQualification(qualificationRoot).model, GEMINI_LIVE_MODEL);
  assert.equal(loadGeminiLiveQualification(qualificationRoot).sdkVersion, "test-sdk");
  assert.equal(contentSequence.length, 1);
  assert.equal(contentSequence[0].turnComplete, true);
  assert.equal(contentSequence[0].turns.length, 1);
  assert.equal(contentSequence[0].turns[0].role, "user");
  assert.equal(contentSequence[0].turns[0].parts[0].text.includes("Synthetic qualification fixture"), true);
  assert.equal(contentSequence[0].turns[0].parts.slice(1).every(part => part.inlineData?.mimeType === "image/jpeg"), true);

  const serverError = await runGeminiLiveTemporalReview({
    root: qualificationRoot,
    episode: "fixture-episode",
    frames: testFrames,
    qualificationProbe: true,
    aiFactory: async () => ({
      live: {
        connect: async ({callbacks}) => {
          callbacks.onmessage({setupComplete: {}});
          return {
          sendClientContent: () => { callbacks.onmessage({error: {message: "permission denied"}}); },
          sendToolResponse: () => {},
          close: () => {},
          };
        },
      },
    }),
  });
  assert.equal(serverError.errorClass, "provider-error");
  assert.match(serverError.error, /Gemini Live server error: permission denied/);

  const closeError = await runGeminiLiveTemporalReview({
    root: qualificationRoot,
    episode: "fixture-episode",
    frames: testFrames,
    qualificationProbe: true,
    aiFactory: async () => ({
      live: {
        connect: async ({callbacks}) => {
          callbacks.onmessage({setupComplete: {}});
          return {
          sendClientContent: () => { callbacks.onclose({code: 1008, reason: "policy violation"}); },
          sendToolResponse: () => {},
          close: () => {},
          };
        },
      },
    }),
  });
  assert.equal(closeError.errorClass, "provider-error");
  assert.match(closeError.error, /code=1008 reason=policy violation/);

  const preSetupInputs = [];
  const setupTimeout = await runGeminiLiveTemporalReview({
    root: qualificationRoot,
    episode: "fixture-episode",
    frames: testFrames,
    timeoutMs: 20,
    qualificationProbe: true,
    aiFactory: async () => ({
      live: {
        connect: async () => ({
          sendClientContent: (input) => preSetupInputs.push(input),
          sendToolResponse: () => {},
          close: () => {},
        }),
      },
    }),
  });
  assert.equal(setupTimeout.errorClass, "provider-error");
  assert.match(setupTimeout.error, /setup did not complete before timeout/);
  assert.deepEqual(preSetupInputs, []);
} finally {
  fs.rmSync(qualificationRoot, {recursive: true, force: true});
}
console.log("gemini live client tests: ok");
