#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {generateAgentSpaceImage} from "./lib/agent_space_client.mjs";
import {readJson, safeName, timestamp} from "./lib/files.mjs";
import {isTransparentImageArtifact} from "./lib/image_artifacts.mjs";
import {requireProductionReady} from "./lib/production_ready.mjs";
import {assertApprovedImageRoute, recordApprovedImageRouteFailure} from "./lib/generated_image_route_policy.mjs";

const ROOT = process.cwd();
const args = process.argv.slice(2);
const value = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : ""; };
const ROUTES = new Set(["agent-space-api"]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function validateAgentSpaceImageBytes(bytes) {
  const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  if (data.length < PNG.length || !data.subarray(0, PNG.length).equals(PNG)) {
    return {ok: false, reason: "agent-space-image-is-not-png"};
  }
  return {ok: true, sha256: crypto.createHash("sha256").update(data).digest("hex"), bytes: data.length};
}

export async function generateAgentSpaceImageFile({root = ROOT, packetFile, outputFile, generate = generateAgentSpaceImage} = {}) {
  const packet = readJson(path.resolve(root, packetFile));
  const profile = readJson(path.join(root, "build", "config", "generated_image_profile.json"));
  const approved = assertApprovedImageRoute({ profile, routeId: packet.generationRoute, mode: "automatic" });
  if (!ROUTES.has(String(packet.generationRoute || "")) || packet.modelFamily !== "gpt-image-2") {
    throw new Error("Prompt packet is not approved for the Agent.Space GPT Image 2 route");
  }
  if (!packet.prompt || !packet.episode || !packet.beatId) throw new Error("Prompt packet is missing prompt, episode, or beatId");
  const target = packet.target || {};
  let result;
  try {
    result = await generate({
      prompt: packet.prompt,
      models: approved.models,
      size: target.size || (String(target.aspectRatio || "").includes("9:16") ? "1024x1536" : "1536x1024"),
      quality: packet.quality || "high",
      background: isTransparentImageArtifact(packet) ? "transparent" : undefined,
    });
  } catch (error) {
    recordApprovedImageRouteFailure({root, routeId: packet.generationRoute, error});
    throw error;
  }
  const proof = validateAgentSpaceImageBytes(result.bytes);
  if (!proof.ok) throw new Error(`Agent.Space image output refused: ${proof.reason}`);
  const destination = path.resolve(root, outputFile || path.join("build", "task_cache", "generated_images", `${safeName(packet.episode)}_${safeName(packet.beatId)}.png`));
  fs.mkdirSync(path.dirname(destination), {recursive: true});
  fs.writeFileSync(destination, result.bytes);
  const record = {
    schemaVersion: 1, provider: "agent-space", routeProvider: "agent-space", model: result.modelUsed,
    requestId: result.requestId || result.responseId || null, responseId: result.responseId || null,
    generationRoute: packet.generationRoute, packet: path.relative(root, path.resolve(root, packetFile)).replaceAll("\\", "/"),
    packetSha256: crypto.createHash("sha256").update(fs.readFileSync(path.resolve(root, packetFile))).digest("hex"),
    promptSha256: crypto.createHash("sha256").update(String(packet.prompt)).digest("hex"),
    usage: result.usage || {}, attempts: result.attempts || 1, generatedAt: timestamp(),
    outputSha256: proof.sha256, outputBytes: proof.bytes,
  };
  fs.writeFileSync(`${destination}.task.json`, `${JSON.stringify(record, null, 2)}\n`);
  return {ok: true, file: destination, recordFile: `${destination}.task.json`, ...proof, ...record};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  requireProductionReady(ROOT, "full");
  const packetFile = value("--packet");
  if (!packetFile || !fs.existsSync(path.resolve(ROOT, packetFile))) throw new Error("Usage: npm.cmd run image:generate:agentspace -- --packet build/image_prompts/EP001_b001.json");
  const result = await generateAgentSpaceImageFile({root: ROOT, packetFile});
  console.log(`Agent.Space GPT Image output: ${path.relative(ROOT, result.file)}`);
  console.log(`NEXT: npm run image:register -- --file "${path.relative(ROOT, result.file)}" --packet "${path.relative(ROOT, path.resolve(ROOT, packetFile))}"`);
  console.log("NEXT: run independent generated-media registration/review; this generator never approves its own image.");
}
