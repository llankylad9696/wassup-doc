#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {runLlmTask} from "./lib/llm_client.mjs";
import {authoringCallCeiling} from "./lib/authoring_call_ceilings.mjs";
import {loadChannelStandards} from "./lib/channel_standards.mjs";
import {authorScript, authorScriptInputIdentity, writeP01Package} from "./lib/script_authoring.mjs";
import {validatePackagingPatterns} from "./lib/youtube_packaging.mjs";
import {parseVttWords} from "./lib/transcript_metrics.mjs";
import {priorEpisodes, readEpisodeMemory} from "./lib/episode_memory.mjs";

export const STRUCTURED_REPLY_ATTEMPTS = 2;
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

function writeAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, value, {flag: "wx"});
  fs.renameSync(temporary, file);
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
    const words = parseVttWords(candidate.text);
    const transcript = words.map(word => word.text).join(" ").trim();
    if (transcript) {
      const opening = words.filter(word => word.startMs < 60_000).map(word => word.text).join(" ").trim();
      if (opening) return {transcript, opening};
    }
  }
  throw new Error(`no readable English VTT transcript and opening found for ${videoId}`);
}

function policyForChannel(root, channelId) {
  const document = readJsonFile(path.join(root, "build", "config", "platform_compliance_policy.json"), "platform compliance policy");
  const defaults = document.defaults;
  const channel = document.byChannel?.[channelId];
  if (!defaults || !defaults.sensitive || !Array.isArray(defaults.sensitive.titleThumbnailForbiddenTerms)) throw new Error("platform compliance policy defaults are malformed");
  if (channel && (typeof channel !== "object" || !channel.sensitive)) throw new Error(`platform compliance policy entry for ${channelId} is malformed`);
  return {...defaults, ...(channel || {}), sensitive: {...defaults.sensitive, ...(channel?.sensitive || {})}};
}

function researchSlug(root, channel) {
  const projectFile = path.join(root, "build", "channel_project.json");
  if (fs.existsSync(projectFile)) {
    const project = readJsonFile(projectFile, "channel project");
    if (typeof project.domainStrategy === "string" && project.domainStrategy) return project.domainStrategy;
  }
  return String(channel.channel_id || "");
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

export async function runAuthorScriptCli(argv = process.argv.slice(2), {root = process.cwd(), runTask = runLlmTask} = {}) {
  const episode = String(argument(argv, "--episode", "")).toUpperCase();
  const topic = readJsonArgument(argument(argv, "--topic"), "--topic");
  const research = readJsonFile(path.resolve(argument(argv, "--research", "")), "--research");
  const shotBank = readJsonFile(path.resolve(argument(argv, "--shot-bank", "")), "--shot-bank");
  // The full A03 shot bank (matchedTerms, source fields) enriches the package beats only; prompts keep the slim prompt bank.
  const shotBankItemsArg = argument(argv, "--shot-bank-items", "");
  const shotBankItems = shotBankItemsArg ? readJsonFile(path.resolve(shotBankItemsArg), "--shot-bank-items") : null;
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
    return {id: videoId, ...competitorTranscript(root, benchmarkFile, videoId)};
  });
  const profile = readJsonFile(path.join(root, "build", "intelligence", "channel_profile.json"), "channel profile");
  const channel = resolveChannel(root, profile, benchmark);
  // W704: the writers' room scores drafts against the same channel hard standards the package gate enforces.
  const standards = loadChannelStandards(root, profile, {required: Boolean(profile.channel_id)});
  // Channel research (comments, insights, benchmark) lives under the research slug: build/channel_project.json domainStrategy
  // (titanic-works -> engineering-megaprojects); without a channel project the profile channel_id is the slug.
  const channelSlug = researchSlug(root, channel);
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/u.test(channelSlug)) throw new Error("channel research slug (channel_project.json domainStrategy or profile channel_id) is required to load audience insights");
  const packagingPatternsPath = `research/channels/${channelSlug}/packaging_patterns.json`;
  const packagingPatternsFile = path.join(root, packagingPatternsPath);
  if (!fs.existsSync(packagingPatternsFile) || !fs.statSync(packagingPatternsFile).isFile()) {
    throw new Error(`required channel packaging patterns file is missing: ${packagingPatternsPath}`);
  }
  const packagingPatternsDoc = readJsonFile(packagingPatternsFile, "channel packaging patterns");
  try { validatePackagingPatterns(packagingPatternsDoc, {nicheId: channelSlug}); }
  catch (error) { throw new Error(`channel packaging patterns are invalid: ${error.message}`); }
  const packagingPatterns = {
    ...packagingPatternsDoc,
    path: packagingPatternsPath,
    sha256: crypto.createHash("sha256").update(fs.readFileSync(packagingPatternsFile)).digest("hex"),
  };
  const policy = policyForChannel(root, String(profile.channel_id || ""));
  const languagePolicy = readJsonFile(path.join(root, "build", "config", "script_language_policy.json"), "script language policy");
  const audienceInsights = readJsonFile(path.join(root, "research", "channels", channelSlug, "comments", "insights.json"), "audience insights");
  if (audienceInsights.schemaVersion !== 1 || audienceInsights.channelSlug !== channelSlug || !Array.isArray(audienceInsights.questions) || !Array.isArray(audienceInsights.corrections) || !audienceInsights.complaints || typeof audienceInsights.complaints !== "object") {
    throw new Error("audience insights do not match AudienceInsightsV1 or the active channel");
  }
  const improvementRulesFile = path.join(root, "research", "channels", channelSlug, "comments", "improvement_rules.md");
  let improvementRules;
  try { improvementRules = fs.readFileSync(improvementRulesFile, "utf8"); }
  catch (error) { throw new Error(`improvement rules are missing or unreadable: ${error.message}`); }
  if (!improvementRules.trim()) throw new Error("improvement rules are empty");
  const loadedMemory = channel.channel_id
    ? readEpisodeMemory(root, channel.channel_id)
    : {schemaVersion: "EpisodeMemoryV1", channelSlug: "", episodes: []};
  const memory = {...loadedMemory, episodes: priorEpisodes(loadedMemory, episode)};
  const episodeInputs = {
    episode,
    title: String(topic?.title ?? topic?.winner?.title ?? ""),
    angle: String(topic?.angle ?? topic?.winner?.angle ?? topic?.winner?.title ?? ""),
  };
  const routingFile = path.join(root, "build", "config", "llm_routing.json");
  const routing = readJsonFile(routingFile, "LLM route config");
  const supervisorPolicy = readJsonFile(path.join(root, "production", "SUPERVISOR_POLICY.json"), "supervisor policy");
  const taskCalls = new Map();
  const routeEvidence = {};
  for (const task of ["script-brief", "script-package-brief", "script-hook-variants", "script-hook-tournament", "script-outline", "script-draft", "script-revise", "script-independent-review", "script-pairwise-review", "script-anchors"]) {
    const route = routing.tasks?.[task];
    if (!route) throw new Error(`${task} route is missing from llm_routing.json`);
    routeEvidence[task] = {provider: route.provider, model: route.model, fallbackModels: route.fallbackModels || [], maxTokens: route.maxTokens, reasoningEffort: route.reasoningEffort || null, mayAccept: route.mayAccept};
  }
  const callModel = async (task, {system, user} = {}) => {
    const route = routing.tasks?.[task];
    const maxCalls = task === "script-package-brief" ? 2 : authoringCallCeiling(supervisorPolicy, task);
    if (!route || !Number.isInteger(maxCalls) || maxCalls < 1) throw new Error(`${task} route or SUPERVISOR_POLICY ceiling is missing`);
    routeEvidence[task] = {provider: route.provider, model: route.model, fallbackModels: route.fallbackModels || [], maxTokens: route.maxTokens, reasoningEffort: route.reasoningEffort || null, mayAccept: route.mayAccept};
    let result = null;
    // A malformed or truncated structured reply from a bulk review route (Gemini) is retried once on the same route, each
    // attempt counted against the SUPERVISOR_POLICY ceiling; a second failure fails closed. Creative Opus calls are not retried.
    const attempts = route.provider === "claude-local" ? 1 : STRUCTURED_REPLY_ATTEMPTS;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const used = taskCalls.get(task) || 0;
      if (used >= maxCalls) throw new Error(`${task} exceeded its SUPERVISOR_POLICY call ceiling`);
      taskCalls.set(task, used + 1);
      result = await runTask(root, task, {
        systemText: system,
        userText: user,
        jsonMode: true,
        episode,
        // Output capacity is the provider/model capability (llm_routing providerOutputLimits / geminiModelLimits), never the
        // task's own maxTokens: passing it here left no room for the 35% headroom and rejected every call (EP001 A02 2026-10-21).
        ...(route.provider === "claude-local" ? {creativeCallBudget: {taskName: task, maxCalls}} : {}),
      });
      if (!["invalid-structured-completion", "truncated-completion"].includes(String(result?.errorClass || ""))) break;
    }
    if (!result || result.fallback || typeof result.text !== "string" || !result.text.trim()) {
      throw new Error(`${task} failed on its configured route (${result?.errorClass || "no completion"})`);
    }
    if (result.authoredBy) routeEvidence[task].lastAuthoredBy = result.authoredBy;
    return result.text;
  };
  const inputIdentitySha256 = authorScriptInputIdentity({
    topic, research, shotBank, benchmark, policy, channel, competitorTranscripts: competitors,
    languagePolicy, memory, episodeInputs, audienceInsights, improvementRules, packagingPatterns,
  });
  const checkpoints = loadDraftCheckpoints(root, episode, inputIdentitySha256);
  if (checkpoints.completed.length) {
    taskCalls.set("script-outline", 1);
    taskCalls.set("script-draft", 1);
    taskCalls.set("script-revise", checkpoints.completed.length - 1);
    taskCalls.set("script-independent-review", checkpoints.completed.length);
    taskCalls.set("script-pairwise-review", checkpoints.completed.length);
  }
  const result = await authorScript({
    standards,
    topic, research, shotBank, benchmark, policy, channel, competitorTranscripts: competitors, callModel,
    languagePolicy, memory, episodeInputs, audienceInsights, improvementRules, packagingPatterns, root, researchSlug: channelSlug,
    minRevisions, maxRevisions: 6, seed: `${episode}:${topic.id || topic.topicId || topic.title || "topic"}`,
    completedDrafts: checkpoints.completed,
    onDraftComplete: async draft => {
      const file = path.join(checkpoints.directory, `draft_${draft.draftIndex}.json`);
      writeAtomic(file, `${JSON.stringify({schemaVersion: 1, episode, inputIdentitySha256, draft}, null, 2)}\n`);
    },
  });
  for (const draft of result.drafts) draft.routes = {...draft.routes, configured: routeEvidence};
  const final = {...result.final, packageBrief: result.packageBrief, routes: routeEvidence, taskCallCounts: Object.fromEntries(taskCalls), authoringDrafts: result.drafts};
  const packageResult = writeP01Package({root, episode, final, research, channel, episodeInputs: result.episodeInputs, shotBankItems});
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
