#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildTemporalFramePacket} from "./lib/temporal_frame_packet.mjs";
import {frameBindingDigest} from "./lib/gemini_live_temporal.mjs";
import {GEMINI_LIVE_CAPABILITY_FILE, GEMINI_LIVE_MODEL, geminiLiveModels, runGeminiLiveTemporalReview} from "./lib/gemini_live_client.mjs";
import {mediaReviewTransmissionAuthority} from "./lib/build_delegation.mjs";

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const arg = (flag) => { const index = argv.indexOf(flag); return index >= 0 ? argv[index + 1] : ""; };
const EPISODE = arg("--episode");
const VIDEO = arg("--video");
const PURPOSE = arg("--purpose") || "candidate-review";
const MODEL = arg("--model") || GEMINI_LIVE_MODEL;

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

/**
 * Run the real temporal contract against a caller-supplied local fixture and atomically publish a
 * capability record only after the typed tool call and repository reducer both pass. The command
 * cannot mint transmission authority; it refuses before media egress when the exact scoped record
 * is absent. The normal S15 caller still requires this record to be fresh before dispatch.
 */
export async function qualifyGeminiLive({root = ROOT, episode, videoPath, purpose = "candidate-review", model = MODEL, aiFactory = null, now = new Date(), sleep = undefined} = {}) {
  if (!episode) return {ok: false, errorClass: "episode-required", error: "--episode is required"};
  if (!videoPath || !fs.existsSync(videoPath)) return {ok: false, errorClass: "fixture-required", error: "--video must name an existing local fixture"};
  if (!geminiLiveModels(root).includes(model)) return {ok: false, errorClass: "live-model-not-configured", error: "--model must be listed in the configured Gemini Live preferred/fallback models"};
  const authority = mediaReviewTransmissionAuthority(root, {episode, purpose, provider: "gemini"});
  if (!authority) return {ok: false, errorClass: "transmission-authorization-required", error: "Gemini media transmission authority is not active for this exact qualification probe"};
  const packet = buildTemporalFramePacket({videoPath});
  if (!packet.ok) return packet;
  const result = await runGeminiLiveTemporalReview({
    root,
    episode,
    purpose,
    routeProvenance: {requestedProvider: "gemini", requestedModel: model},
    frames: packet.frames,
    semanticRequirement: "Synthetic qualification fixture: identify the declared subject and whether the required visible action is present across the ordered frames.",
    systemText: "This is a bounded capability probe. Return only the required typed temporal observation tool call.",
    aiFactory,
    qualificationProbe: true,
    ...(sleep ? {sleep} : {}),
  });
  if (result.fallback || !result.reduced?.ok) {
    return {ok: false, errorClass: result.errorClass || result.reduced?.reasonCode || "qualification-contract-failed", error: result.error || "Gemini Live qualification probe did not pass the reducer", packet, result};
  }
  let sdkVersion = "unknown";
  try { sdkVersion = readJson(path.join(root, "node_modules", "@google", "genai", "package.json")).version || sdkVersion; } catch { /* diagnostic field only */ }
  const checkedAt = new Date(now).toISOString();
  const probe = {
    schemaVersion: 1,
    model,
    contract: result.contract,
    reducerVersion: result.reduced.reducerVersion,
    sdkVersion,
    checkedAt,
    episode,
    purpose,
    fixtureSourceSha256: packet.sourceSha256,
    frameBindingDigest: frameBindingDigest(packet.frames),
    frameCount: packet.frameCount,
    intervalSec: packet.intervalSec,
    result: {
      semanticMatch: result.reduced.semanticMatch === true,
      actionPresent: result.reduced.actionPresent === true,
      confidence: result.reduced.confidence,
      actionVisibleFrom: result.reduced.actionVisibleFrom,
      actionVisibleUntil: result.reduced.actionVisibleUntil,
    },
  };
  const capabilityFile = path.join(root, GEMINI_LIVE_CAPABILITY_FILE);
  const prior = (() => { try { return JSON.parse(fs.readFileSync(capabilityFile, "utf8")); } catch { return null; } })();
  const models = prior?.models && typeof prior.models === "object" ? {...prior.models} : {};
  models[model] = {
    status: "qualified",
    model,
    contract: result.contract,
    checkedAt,
    sdkVersion,
    probeSha256: sha256(JSON.stringify(probe)),
    probe,
  };
  const capability = {
    schemaVersion: 1,
    capability: "gemini-live-temporal-review-v1",
    generatedBy: "qualify_gemini_live.mjs",
    models,
  };
  const file = capabilityFile;
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(capability, null, 2)}\n`, {encoding: "utf8", flag: "wx"});
  fs.renameSync(temporary, file);
  return {ok: true, file, capability};
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const result = await qualifyGeminiLive({root: ROOT, episode: EPISODE, videoPath: VIDEO, purpose: PURPOSE});
  if (!result.ok) {
    console.error(JSON.stringify({ok: false, errorClass: result.errorClass, error: result.error}));
    process.exit(75);
  }
  console.log(JSON.stringify({ok: true, file: path.relative(ROOT, result.file), model: MODEL, checkedAt: result.capability.models[MODEL].checkedAt}));
}
