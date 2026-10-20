#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runLlmTask} from "./lib/llm_client.mjs";
import {loadChannelStandards} from "./lib/channel_standards.mjs";
import {authorScript, writeP01Package} from "./lib/script_authoring.mjs";

function argument(argv, name, fallback = null) {
  const index = argv.indexOf(name);
  return index < 0 ? fallback : (argv[index + 1] ?? fallback);
}

function readJsonFile(file, label) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`${label} is missing or invalid JSON: ${error.message}`); }
}

function readJsonArgument(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`missing ${label}`);
  if (value.trim().startsWith("{")) {
    try { return JSON.parse(value); }
    catch (error) { throw new Error(`${label} is invalid JSON: ${error.message}`); }
  }
  return readJsonFile(path.resolve(value), label);
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function writeAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, value, {flag: "wx"});
  fs.renameSync(temporary, file);
}

function secondsFromTimestamp(value) {
  const parts = String(value).split(":").map(Number);
  if (parts.some(part => !Number.isFinite(part))) return null;
  return parts.reduce((sum, part) => sum * 60 + part, 0);
}

function vttOpening(text) {
  const blocks = String(text).replace(/^\uFEFF/, "").split(/\r?\n\s*\r?\n/);
  const lines = [];
  for (const block of blocks) {
    const rows = block.split(/\r?\n/).map(row => row.trim()).filter(Boolean);
    const timingIndex = rows.findIndex(row => row.includes("-->"));
    if (timingIndex < 0) continue;
    const match = rows[timingIndex].match(/((?:\d{1,2}:)?\d{2}:\d{2}\.\d{3})\s*-->\s*((?:\d{1,2}:)?\d{2}:\d{2}\.\d{3})/);
    if (!match) throw new Error("competitor VTT has a malformed cue timestamp");
    const start = secondsFromTimestamp(match[1]);
    if (start === null || start >= 60) continue;
    const cueText = rows.slice(timingIndex + 1).join(" ")
      .replace(/<\d{2}:\d{2}:\d{2}\.\d{3}>/gu, " ")
      .replace(/<\/?c(?:\s[^>]*)?>/giu, " ")
      .replace(/<[^>]+>/gu, " ")
      .replace(/&nbsp;/giu, " ").replace(/&amp;/giu, "&").replace(/&lt;/giu, "<").replace(/&gt;/giu, ">").replace(/&quot;/giu, '"').replace(/&#39;|&apos;/giu, "'")
      .replace(/\s+/gu, " ").trim();
    if (cueText) lines.push(cueText);
  }
  return lines.join(" ").trim();
}

function competitorTranscript(root, benchmarkFile, videoId) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(videoId)) throw new Error(`invalid competitor video ID ${videoId}`);
  const rawDir = path.join(path.dirname(benchmarkFile), "raw", videoId);
  if (!fs.existsSync(rawDir) || !fs.statSync(rawDir).isDirectory()) throw new Error(`benchmark raw transcript directory is missing for ${videoId}`);
  const files = fs.readdirSync(rawDir, {withFileTypes: true}).filter(row => row.isFile() && row.name.toLowerCase().endsWith(".vtt")).map(row => path.join(rawDir, row.name));
  const english = files.filter(file => /(?:\.en(?:[-_.][^.]*)?)\.vtt$/iu.test(path.basename(file)));
  const candidates = english.length ? english : files;
  const ordered = candidates.map(file => ({file, text: fs.readFileSync(file, "utf8")}))
    .sort((left, right) => Number(/-orig\.vtt$/iu.test(path.basename(left.file))) - Number(/-orig\.vtt$/iu.test(path.basename(right.file)))
      || Number(/<\d{2}:\d{2}:\d{2}\.\d{3}>|<c>/u.test(left.text.slice(0, 20000))) - Number(/<\d{2}:\d{2}:\d{2}\.\d{3}>|<c>/u.test(right.text.slice(0, 20000)))
      || left.file.localeCompare(right.file));
  for (const candidate of ordered) {
    const transcript = vttOpening(candidate.text);
    if (transcript) return transcript;
  }
  throw new Error(`no readable English VTT opening found for ${videoId}`);
}

function policyForChannel(root, channelId) {
  const document = readJsonFile(path.join(root, "build", "config", "platform_compliance_policy.json"), "platform compliance policy");
  const defaults = document.defaults;
  const channel = document.byChannel?.[channelId];
  if (!defaults || !defaults.sensitive || !Array.isArray(defaults.sensitive.titleThumbnailForbiddenTerms)) throw new Error("platform compliance policy defaults are malformed");
  if (channel && (typeof channel !== "object" || !channel.sensitive)) throw new Error(`platform compliance policy entry for ${channelId} is malformed`);
  return {...defaults, ...(channel || {}), sensitive: {...defaults.sensitive, ...(channel?.sensitive || {})}};
}

function resolveChannel(root, profile, benchmark) {
  const standards = loadChannelStandards(root, profile, {required: Boolean(profile.channel_id)});
  const spokenWpm = standards?.metrics?.["script.spokenWpm"]?.target;
  const standardWpm = Array.isArray(spokenWpm?.range) && spokenWpm.range.length === 2
    ? (Number(spokenWpm.range[0]) + Number(spokenWpm.range[1])) / 2
    : null;
  const targetWpm = Number(profile.targetWpm ?? profile.editorial?.targetWpm ?? standardWpm ?? benchmark.bands?.["wpm.overall"]?.p50);
  const targetWordsFromDuration = Number(benchmark.bands?.["durationMs"]?.p50) * targetWpm / 60_000;
  const targetWords = Number(profile.targetWords ?? profile.editorial?.targetWords ?? (Number.isFinite(targetWordsFromDuration) ? Math.round(targetWordsFromDuration) : NaN));
  if (!Number.isFinite(targetWpm) || targetWpm <= 0 || !Number.isFinite(targetWords) || targetWords <= 0) throw new Error("channel targetWpm/targetWords could not be resolved from profile, channel standards, or benchmark duration");
  return {...profile, targetWpm, targetWords, locale: profile.locale || profile.audience?.locale || profile.audience?.language || "en-GB"};
}

export function loadDraftCheckpoints(root, episode, inputIdentitySha256) {
  const directory = path.join(root, "scripts", episode, "drafts");
  const completed = [];
  for (let draftIndex = 1; draftIndex <= 7; draftIndex += 1) {
    const file = path.join(directory, `draft_${draftIndex}.json`);
    if (!fs.existsSync(file)) break;
    let record;
    try { record = JSON.parse(fs.readFileSync(file, "utf8")); }
    catch (error) { throw new Error(`draft checkpoint ${draftIndex} is malformed: ${error.message}`); }
    if (record.schemaVersion !== 1 || record.episode !== episode || !record.draft || record.draft.draftIndex !== draftIndex) throw new Error(`draft checkpoint ${draftIndex} has an invalid shape`);
    if (record.inputIdentitySha256 !== inputIdentitySha256 || record.draft.inputIdentitySha256 !== inputIdentitySha256) break;
    completed.push(record.draft);
  }
  return {directory, completed};
}

export async function runAuthorScriptCli(argv = process.argv.slice(2), {root = process.cwd()} = {}) {
  const episode = String(argument(argv, "--episode", "")).toUpperCase();
  const topic = readJsonArgument(argument(argv, "--topic"), "--topic");
  const research = readJsonFile(path.resolve(argument(argv, "--research", "")), "--research");
  const shotBank = readJsonFile(path.resolve(argument(argv, "--shot-bank", "")), "--shot-bank");
  const benchmarkValue = argument(argv, "--benchmark", "");
  const benchmarkFile = path.resolve(benchmarkValue || ".");
  const benchmark = readJsonFile(benchmarkFile, "--benchmark");
  const competitorIds = String(argument(argv, "--competitors", "")).split(",").map(value => value.trim()).filter(Boolean);
  const minRevisions = Number(argument(argv, "--min-revisions", "3"));
  if (!/^EP\d{3}$/.test(episode)) throw new Error("Usage: node build/tools/author_script.mjs --episode EP### --topic <TopicDecisionV1|json> --research <sources.json> --shot-bank <json> --benchmark <BenchmarkV1> --competitors <id1,id2> [--min-revisions 3]");
  if (!path.isAbsolute(benchmarkFile) || !fs.existsSync(benchmarkFile)) throw new Error("--benchmark must name an existing BenchmarkV1 JSON file");
  if (competitorIds.length !== 2 || new Set(competitorIds).size !== 2) throw new Error("--competitors requires exactly two distinct video IDs");
  const videoRows = new Map((benchmark.videos || []).map(row => [String(row.videoId), row]));
  const competitors = competitorIds.map(videoId => {
    if (videoRows.get(videoId)?.status !== "ok") throw new Error(`competitor ${videoId} has no current usable benchmark transcript`);
    return {id: videoId, transcript: competitorTranscript(root, benchmarkFile, videoId)};
  });
  const profile = readJsonFile(path.join(root, "build", "intelligence", "channel_profile.json"), "channel profile");
  const channel = resolveChannel(root, profile, benchmark);
  const policy = policyForChannel(root, String(profile.channel_id || ""));
  const routingFile = path.join(root, "build", "config", "llm_routing.json");
  const routing = readJsonFile(routingFile, "LLM route config");
  const supervisorPolicy = readJsonFile(path.join(root, "production", "SUPERVISOR_POLICY.json"), "supervisor policy");
  const ceilings = supervisorPolicy.creativeAuthor?.maxCallsPerEpisode;
  if (!ceilings || typeof ceilings !== "object") throw new Error("SUPERVISOR_POLICY creativeAuthor call ceilings are missing");
  const taskCalls = new Map();
  const routeEvidence = {};
  for (const task of ["script-outline", "script-draft", "script-revise", "script-independent-review", "script-pairwise-review"]) {
    const route = routing.tasks?.[task];
    if (!route) throw new Error(`${task} route is missing from llm_routing.json`);
    routeEvidence[task] = {provider: route.provider, model: route.model, fallbackModels: route.fallbackModels || [], maxTokens: route.maxTokens, reasoningEffort: route.reasoningEffort || null, mayAccept: route.mayAccept};
  }
  const callModel = async (task, {system, user} = {}) => {
    const route = routing.tasks?.[task];
    const maxCalls = Number(ceilings[task]);
    const used = taskCalls.get(task) || 0;
    if (!route || !Number.isInteger(maxCalls) || maxCalls < 1) throw new Error(`${task} route or SUPERVISOR_POLICY ceiling is missing`);
    if (used >= maxCalls) throw new Error(`${task} exceeded its SUPERVISOR_POLICY call ceiling`);
    taskCalls.set(task, used + 1);
    routeEvidence[task] = {provider: route.provider, model: route.model, fallbackModels: route.fallbackModels || [], maxTokens: route.maxTokens, reasoningEffort: route.reasoningEffort || null, mayAccept: route.mayAccept};
    const result = await runLlmTask(root, task, {
      systemText: system,
      userText: user,
      jsonMode: true,
      episode,
      providerMaxOutputTokens: route.maxTokens,
      ...(route.provider === "claude-local" ? {creativeCallBudget: {taskName: task, maxCalls}} : {}),
    });
    if (!result || result.fallback || typeof result.text !== "string" || !result.text.trim()) {
      throw new Error(`${task} failed on its configured route (${result?.errorClass || "no completion"})`);
    }
    if (result.authoredBy) routeEvidence[task].lastAuthoredBy = result.authoredBy;
    return result.text;
  };
  const inputIdentitySha256 = sha256(JSON.stringify({topic, research, shotBank, benchmark, policy, channel, competitors}));
  const checkpoints = loadDraftCheckpoints(root, episode, inputIdentitySha256);
  if (checkpoints.completed.length) {
    taskCalls.set("script-outline", 1);
    taskCalls.set("script-draft", 1);
    taskCalls.set("script-revise", checkpoints.completed.length - 1);
    taskCalls.set("script-independent-review", checkpoints.completed.length);
    taskCalls.set("script-pairwise-review", checkpoints.completed.length);
  }
  const result = await authorScript({
    topic, research, shotBank, benchmark, policy, channel, competitorTranscripts: competitors, callModel,
    minRevisions, maxRevisions: 6, seed: `${episode}:${topic.id || topic.topicId || topic.title || "topic"}`,
    completedDrafts: checkpoints.completed,
    onDraftComplete: async draft => {
      const file = path.join(checkpoints.directory, `draft_${draft.draftIndex}.json`);
      writeAtomic(file, `${JSON.stringify({schemaVersion: 1, episode, inputIdentitySha256, draft}, null, 2)}\n`);
    },
  });
  for (const draft of result.drafts) draft.routes = {...draft.routes, configured: routeEvidence};
  const final = {...result.final, routes: routeEvidence, taskCallCounts: Object.fromEntries(taskCalls), authoringDrafts: result.drafts};
  const packageResult = writeP01Package({root, episode, final, research, channel});
  return {episode, stopReason: result.stopReason, drafts: result.drafts.length, finalDraftIndex: final.draftIndex, finalScore: final.score.score, packageResult};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await runAuthorScriptCli();
    console.log(`author_script: ${result.episode} draft ${result.finalDraftIndex} selected (${result.finalScore}/100); ${result.stopReason}; package validator PASS`);
  } catch (error) {
    console.error(`author_script failed: ${String(error?.message || error).split("\n")[0]}`);
    process.exitCode = 1;
  }
}
