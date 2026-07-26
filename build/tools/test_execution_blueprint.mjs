#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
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
for (const token of ["selected.mediaType !== record.mediaType", "relevanceOverride", "does not cover the full"]) {
  if (!fetcher.includes(token)) fail.push(`media apply producer lacks ${token}`);
}
// EPISODE NEUTRALITY SWEEP (2026-07-27, widened per task P3b). Every previous version of this
// check only scanned 4 named files. A hardcoded EP001 literal anywhere in build/tools/**/*.mjs or
// build/config/**/*.json is exactly the "stale episode artifact" risk the whole pipeline is
// supposed to guard against -- author_grocery_media_plan.mjs:29,31,245 (transcript path AND the
// episode field stamped into every plan) and narration_profile.json's voiceId were both found
// hardcoded this way and fixed as part of this same change.
//
// A literal EP001 mention is not automatically a bug -- historical incident comments ("2026-07-19,
// EP001 timing-drift incident remediation"), usage-string examples in error/help text ("Usage: ...
// -- EP001 ..."), and dated policy-change annotations are legitimate prose describing what actually
// happened, not logic that silently narrows future runs to episode 1. Every file below was read in
// full and its EP001 mentions verified to be exactly that kind of prose before being allow-listed;
// this list is not a blanket exemption -- any NEW file with an EP001 literal must be triaged the
// same way (fix it if it's logic, allow-list it here with a reason if it's genuinely prose).
const EPISODE_LITERAL_ALLOWLIST = new Set([
  "build/tools/guard_snap.mjs", // incident-remediation comment header
  "build/pipeline.contract.mjs", // comment citing what was confirmed during EP001's own run
  "build/tools/llm_draft_storyboard.mjs", // comment citing EP001's real 194-beat scale as the motivating case for chunking
  "build/tools/audit_semantic_frames.mjs", // comment citing a specific EP001 render outcome
  "build/gen.mjs", // multiple comments explicitly warning AGAINST hardcoding to EP001, citing it only as the incident that taught the lesson
  "build/tools/audit_text.mjs", // comment citing a specific EP001-confirmed false-positive fix
  "build/tools/author_grocery_media_plan.mjs", // header comments describing the PRIOR (fixed) author's failure mode; logic itself now resolves the episode dynamically
  "build/data.mjs", // header comment noting this generated file's origin script for its current content
  "build/tools/audit_visual.mjs", // comment citing a specific EP001-confirmed defect
  "build/tools/prepare_grocery_episode.mjs", // usage-string EXAMPLE argument in help text, not a hardcoded default
  "build/tools/lib/episode_mode.mjs", // comment describing what EP001 ships, as context for a general rule
  "build/tools/render_chapter.mjs", // comment citing a specific EP001 RUN_LOG observation
  "build/tools/author_storyboard_draft.mjs", // comments citing specific EP001-measured statistics as design rationale
  "build/tools/run_episode.mjs", // usage-string EXAMPLE command in a comment
  "build/tools/snapshot_regression.mjs", // comment explicitly describing episode-neutral design, citing EP001 only as the literal it deliberately does NOT hardcode
  "build/tools/lib/llm_limits.mjs", // comment citing EP001's real 194-beat scale as the empirically-verified case
  "build/tools/storyboard.mjs", // comment citing a specific EP001-measured statistic
  "build/tools/lib/plan_binding.mjs", // incident-remediation comment header
  "build/tools/lib/transcript_cue.mjs", // incident-remediation comment header
  "build/tools/test_execution_blueprint.mjs", // this file's own check implementation
  "build/tools/validate_script_package.mjs", // usage-string EXAMPLE argument in help text
  "build/tools/storyboard_cycle.mjs", // comment citing the EP001 incident that motivated a widened rule
  "build/tools/lib/provider_clients.mjs", // comment noting a defect is masked today only because EP001 has zero of a certain case (a live-risk callout, not a hardcode)
  "build/tools/tts_ai33.mjs", // usage-string EXAMPLE argument in help text
  "build/tools/verify_media_review.mjs", // comment citing a specific EP001-shipped defect that motivated this gate
  "build/tools/verify_transcript_sync.mjs", // incident-remediation comment header
  "build/config/generated_image_profile.json", // dated policy-change annotation (channel-wide policy, not per-episode logic)
]);

function walkFiles(dir, matcher) {
  const out = [];
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, name.name);
    if (name.isDirectory()) out.push(...walkFiles(full, matcher));
    else if (matcher(name.name)) out.push(full);
  }
  return out;
}

const sweepTargets = [
  ...walkFiles(resolve(root, "build/tools"), (name) => name.endsWith(".mjs")),
  ...walkFiles(resolve(root, "build/config"), (name) => name.endsWith(".json")),
];
for (const file of sweepTargets) {
  const rel = file.slice(root.length + 1).replaceAll("\\", "/");
  if (EPISODE_LITERAL_ALLOWLIST.has(rel)) continue;
  const text = readFileSync(file, "utf8");
  if (/\bEP001\b/.test(text)) fail.push(`${rel} hardcodes EP001 (not on the documented prose allow-list -- fix the logic or add a justified allow-list entry)`);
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
