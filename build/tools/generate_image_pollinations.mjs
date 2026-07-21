#!/usr/bin/env node
// Pollinations image-generation producer (2026-07-21, user-directed policy addition -- see
// build/config/generated_image_profile.json's policyNote and root CLAUDE.md rule 5). Mirrors
// generate_image_ai33.mjs's exact CLI usage and output contract so nothing downstream (image:register,
// media:generated-register, verify_generated_media.mjs) needs to change: same --packet flag, same
// build/task_cache/generated_images/ output location, same "${out}.task.json" sidecar shape, same
// final "NEXT: npm run image:register ..." line.
//
// Unlike AI33 (async task creation + polling), Pollinations' documented contract
// (https://raw.githubusercontent.com/pollinations/pollinations/master/APIDOCS.md, verified live
// 2026-07-21) is a single synchronous GET that returns raw image bytes directly:
//   GET https://image.pollinations.ai/prompt/{url-encoded prompt}?model=...&width=...&height=...&seed=...&nologo=true
//   Authorization: Bearer <POLLINATIONS_API_KEY>   (server-side/backend auth per the docs)
// No task_id, no polling loop -- this producer downloads the response body directly via the
// existing lib/http.mjs download() helper, which already retries transient failures.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {download} from "./lib/http.mjs";
import {loadEnv, requireCredential} from "./lib/env.mjs";
import {readJson, writeJson, safeName, timestamp} from "./lib/files.mjs";
import {requireProductionReady} from "./lib/production_ready.mjs";

const ROOT = process.cwd();
requireProductionReady(ROOT, "full");
const args = process.argv.slice(2);
const value = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : ""; };
const packetFile = path.resolve(ROOT, value("--packet"));
if (!value("--packet") || !fs.existsSync(packetFile)) throw new Error("Usage: npm.cmd run image:generate:pollinations -- --packet build/image_prompts/EP001_b001.json");
const packet = readJson(packetFile);
if (packet.generationRoute !== "pollinations-api") throw new Error("Prompt packet is not approved for the Pollinations route");

const env = loadEnv(ROOT);
const key = requireCredential(env, "POLLINATIONS_API_KEY");
const base = String(env.POLLINATIONS_BASE_URL || "https://image.pollinations.ai").replace(/\/$/, "");
const model = String(env.POLLINATIONS_MODEL || "flux");
const target = packet.target || {aspectRatio: "16:9", width: 1920, height: 1080};
const seed = crypto.randomInt(1, 2 ** 31 - 1);

const url = new URL(`${base}/prompt/${encodeURIComponent(packet.prompt)}`);
url.searchParams.set("model", model);
url.searchParams.set("width", String(target.width || 1920));
url.searchParams.set("height", String(target.height || 1080));
url.searchParams.set("seed", String(seed));
url.searchParams.set("nologo", "true");
url.searchParams.set("private", "true");
url.searchParams.set("safe", "true");

const outDir = path.join(ROOT, "build", "task_cache", "generated_images");
fs.mkdirSync(outDir, {recursive: true});
const out = path.join(outDir, `${safeName(packet.episode)}_${safeName(packet.beatId)}.jpg`);
const requestId = crypto.randomUUID();
const result = await download(url.toString(), out, {
  headers: {authorization: `Bearer ${key}`},
  maxBytes: 60_000_000,
  timeoutMs: 120000,
  expectedKind: "image",
});

const taskFile = `${out}.task.json`;
writeJson(taskFile, {
  taskId: requestId,
  modelId: model,
  provider: "pollinations",
  generationRoute: "pollinations-api",
  requestUrl: url.toString().replace(/\/prompt\/[^?]+/, "/prompt/<prompt>"),
  detectedKind: result.detectedKind,
  contentType: result.contentType,
  bytes: result.bytes,
  packet: path.relative(ROOT, packetFile),
  createdAt: timestamp(),
});
console.log(`Pollinations output: ${path.relative(ROOT, out)}`);
console.log(`NEXT: npm run image:register -- --file "${path.relative(ROOT, out)}" --packet "${path.relative(ROOT, packetFile)}"`);
