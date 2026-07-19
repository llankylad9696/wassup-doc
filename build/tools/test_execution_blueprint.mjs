#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const read = (rel) => readFileSync(resolve(root, rel), "utf8");
const fail = [];
const mapText = read("production/EXECUTION_MAP.json");
const map = JSON.parse(mapText);
const pkg = JSON.parse(read("package.json"));
const cursor = JSON.parse(read("build/episode_cursor.json"));
const blueprint = read("PRODUCTION_EXECUTION_BLUEPRINT.md");
const continueHere = read("CONTINUE_HERE.md");

const ids = new Set();
for (const stage of map.stages || []) {
  if (!/^S\d{2}$/.test(stage.id || "")) fail.push(`invalid stage id: ${stage.id}`);
  if (ids.has(stage.id)) fail.push(`duplicate stage id: ${stage.id}`);
  ids.add(stage.id);
  if (!stage.name) fail.push(`${stage.id}: name missing`);
  if (!Array.isArray(stage.requires)) fail.push(`${stage.id}: requires[] missing`);
  if (!Array.isArray(stage.evidence) || !stage.evidence.length) {
    fail.push(`${stage.id}: evidence[] missing`);
  }
  if (stage.script && !pkg.scripts?.[stage.script]) {
    fail.push(`${stage.id}: npm script "${stage.script}" does not exist`);
  }
  if (stage.script && pkg.scripts?.[stage.script]) {
    const runner = pkg.scripts[stage.script].match(/stage_runner\.mjs\s+(\S+)/)?.[1];
    if (runner && runner !== (stage.stageRunnerName || stage.name)) {
      fail.push(
        `${stage.id}: stage runner is ${runner}, map declares ${stage.stageRunnerName || stage.name}`,
      );
    }
  }
}
for (const stage of map.stages || []) {
  if (stage.next && !ids.has(stage.next)) fail.push(`${stage.id}: unknown next ${stage.next}`);
}
for (const rel of map.resumeReadOrder || []) {
  const file = rel.split("#")[0];
  if (!existsSync(resolve(root, file))) fail.push(`resume file missing: ${file}`);
}
for (const required of [
  "contextFiles",
  "acquisitionBudget",
  "itemCursor",
  "stage",
  "episode",
  "planSha256",
]) {
  if (cursor[required] == null) fail.push(`cursor missing ${required}`);
}
const mapSha = createHash("sha256").update(mapText).digest("hex");
if (cursor.executionMapSha256 !== mapSha) fail.push("cursor is stale against execution map");
if (!cursor.acquisitionBudget?.planIsGapFree) fail.push("current plan is not gap-free");
if (!cursor.acquisitionBudget?.autonomousRecovery) fail.push("coverage recovery policy missing");
if (!continueHere.includes("build/episode_cursor.json")) fail.push("front door does not require cursor");
if (!blueprint.includes("Autonomous segment-level coverage recovery")) {
  fail.push("blueprint lacks autonomous coverage recovery");
}
if (existsSync(resolve(root, "build/tools/author_stock_selections.mjs"))) {
  fail.push("metadata-only stock selection helper exists; visible review must not be fabricated");
}
const fetcher = read("build/tools/fetch_history_media.mjs");
for (const token of ["strip_progress.json", "persistStripCandidate", "shortlistSha256"]) {
  if (!fetcher.includes(token)) fail.push(`strip materializer lacks resumable checkpoint token ${token}`);
}
const providers = read("build/tools/lib/provider_clients.mjs");
if (!providers.includes("word-coordinates-service") || !providers.includes("alto[_-]?xml")) {
  fail.push("Library of Congress adapter does not reject ALTO word-coordinate pseudo-images");
}
const mediaReview = read("build/tools/verify_media_review.mjs");
for (const token of ["candidate.mediaType !== record.mediaType", "relevanceOverride", "does not cover the full"]) {
  if (!mediaReview.includes(token)) fail.push(`media review gate lacks ${token}`);
}
for (const reusable of [
  ["CONTINUE_HERE.md", continueHere],
  ["PRODUCTION_EXECUTION_BLUEPRINT.md", blueprint],
  ["production/EXECUTION_MAP.json", mapText],
  ["build/tools/refresh_episode_cursor.mjs", read("build/tools/refresh_episode_cursor.mjs")],
]) {
  if (/\bEP001\b/.test(reusable[1])) fail.push(`${reusable[0]} hardcodes EP001`);
}

if (fail.length) {
  console.error(`EXECUTION BLUEPRINT TEST FAIL (${fail.length})\n- ${fail.join("\n- ")}`);
  process.exit(1);
}
console.log(
  `EXECUTION BLUEPRINT TEST PASS: ${map.stages.length} linked stages, live cursor/map hash, ` +
    "episode-neutral entry files, acquisition budget, and recovery policy verified.",
);
