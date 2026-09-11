#!/usr/bin/env node
// Hermetic generated-media producer used only by the Build-1 no-egress qualification campaign.
// Normal production remains on generate_image_codex.mjs and its account-backed route.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {readJson, safeName} from "./lib/files.mjs";
import {build1QualificationGeneratedMediaContext, generateQualificationResidualRaster} from "./lib/build1_qualification_fixture_generated_media.mjs";

const ROOT = process.cwd();
const args = process.argv.slice(2);
const value = name => {
  const index = args.indexOf(name);
  return index >= 0 ? String(args[index + 1] || "") : "";
};

const packetArgument = value("--packet");
if (!packetArgument) throw new Error("Usage: generate_image_build1_fixture --packet <packet>");
const packetFile = path.resolve(ROOT, packetArgument);
if (!fs.existsSync(packetFile)) throw new Error("Build-1 qualification fixture packet is missing");
const packet = readJson(packetFile);
const context = build1QualificationGeneratedMediaContext({root: ROOT, env: process.env, episode: packet.episode});
if (!context || packet.qualificationFixture !== true) throw new Error("Build-1 qualification fixture producer is unavailable outside the exact no-egress seeded context");

const outputFile = path.join(ROOT, "build", "task_cache", "generated_images", safeName(packet.episode) + "_" + safeName(packet.beatId) + ".png");
const proof = generateQualificationResidualRaster({root: ROOT, packet, outputFile});
const sidecar = outputFile + ".codex.json";
const sidecarDocument = {
  schemaVersion: 1,
  controller: proof.controller,
  threadId: null,
  rolloutEvidence: [],
  file: proof.file,
  sha256: proof.sha256,
  qualificationFixture: true,
  providerCalls: 0,
  networkRequests: 0,
  transmissionOpened: false,
  campaignId: context.campaignId,
  campaignEpisodeId: context.episodeId,
};
const temporary = sidecar + "." + process.pid + "." + crypto.randomUUID() + ".tmp";
fs.writeFileSync(temporary, JSON.stringify(sidecarDocument, null, 2) + "\n", {flag: "wx"});
fs.renameSync(temporary, sidecar);
console.log(JSON.stringify(proof));
