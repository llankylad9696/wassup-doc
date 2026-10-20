import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {transcriptMetrics} from "./transcript_metrics.mjs";
import {findMojibake} from "./claim_sources.mjs";
import {validateSpokenText} from "./spoken_text.mjs";
import {languageFindings, originalityFindings, superlativeFindings} from "./script_language.mjs";
import {priorEpisodes, recordEpisode} from "./episode_memory.mjs";
import {bindDirectorStructure, scriptAuthoringPaths, validateScriptPackage} from "../validate_script_package.mjs";

const hash = value => crypto.createHash("sha256").update(String(value ?? ""), "utf8").digest("hex");
const json = value => JSON.stringify(value, null, 2);
const compactJson = value => JSON.stringify(value);
const finite = value => typeof value === "number" && Number.isFinite(value);
const wordTokens = value => String(value ?? "").match(/[\p{L}\p{N}$€£¥%‰]+(?:[’'][\p{L}\p{N}]+)*(?:[.,]\d+)?[.!?,;:]*/gu) || [];

function parseJson(value, label) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  const raw = String(value ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new TypeError("expected an object");
    return parsed;
  } catch (error) {
    throw new Error(`${label} must return strict JSON object: ${error.message}`);
  }
}

function benchmarkBand(benchmark, metric) {
  return benchmark?.bands?.[metric] || null;
}

function requireBand(benchmark, metric, percentile) {
  const band = benchmarkBand(benchmark, metric);
  const value = band?.[percentile];
  return finite(value) ? value : null;
}

function syntheticTranscript(beats, channel, benchmark) {
  const narration = (Array.isArray(beats) ? beats : []).map(beat => String(beat?.narration ?? "").trim()).filter(Boolean).join(" ");
  const tokens = wordTokens(narration);
  const benchmarkWpm = requireBand(benchmark, "wpm.overall", "p50");
  const targetWpm = Number(channel?.targetWpm);
  const wpm = finite(targetWpm) && targetWpm > 0 ? targetWpm : benchmarkWpm;
  if (!finite(wpm) || wpm <= 0) throw new Error("scoreDraft requires channel.targetWpm or benchmark wpm.overall p50");
  if (!tokens.length) throw new Error("scoreDraft requires non-empty narration");
  const wordMs = 60_000 / wpm;
  const durationMs = Math.max(1, Math.ceil(tokens.length * wordMs));
  const words = tokens.map((text, index) => ({
    text,
    startMs: index * wordMs,
    endMs: Math.min(durationMs, (index + 1) * wordMs),
  }));
  return {narration, words, durationMs, wpm, wordCount: tokens.length};
}

function forbiddenTerms(policy) {
  const value = policy?.sensitive?.titleThumbnailForbiddenTerms;
  if (!Array.isArray(value) || value.some(term => typeof term !== "string" || !term.trim())) {
    throw new Error("policy.sensitive.titleThumbnailForbiddenTerms must be a non-empty string array");
  }
  return value.map(term => term.trim());
}

function regexEscape(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function check(id, ok, actual, target) {
  return {id, status: ok ? "PASS" : "FAIL", actual, target};
}

/** Deterministically score one model draft against the frozen channel benchmark and research ledger. */
export function scoreDraft({
  draft, benchmark, research, policy, channel, languagePolicy, competitorTexts = [], memory = null, episodeInputs = {},
} = {}) {
  if (!draft || typeof draft !== "object" || Array.isArray(draft)) throw new TypeError("scoreDraft requires a draft object");
  if (!benchmark || typeof benchmark !== "object" || !benchmark.bands) throw new TypeError("scoreDraft requires BenchmarkV1 bands");
  if (!research || !Array.isArray(research.claims)) throw new TypeError("scoreDraft requires research.claims[]");
  const draftIndex = Number(draft.draftIndex ?? 1);
  if (!Number.isInteger(draftIndex) || draftIndex < 1) throw new TypeError("draft.draftIndex must be a positive integer");
  const beats = Array.isArray(draft.beats) ? draft.beats : [];
  const timing = syntheticTranscript(beats, channel, benchmark);
  const metrics = transcriptMetrics({words: timing.words, durationMs: timing.durationMs});
  const claimById = new Map(research.claims.map(claim => [String(claim?.id ?? claim?.claimId ?? ""), claim]));
  const researchCoverage = beats.length > 0 && beats.every(beat => Array.isArray(beat?.claimIds) && beat.claimIds.length > 0 && beat.claimIds.every(id => claimById.get(String(id))?.status === "verified"));
  const questionBand = requireBand(benchmark, "hook.firstQuestionMs", "p50");
  const firstQuestionOk = questionBand === null
    ? finite(metrics.hook.firstQuestionMs) && metrics.hook.firstQuestionMs <= 30_000
    : finite(metrics.hook.firstQuestionMs) && metrics.hook.firstQuestionMs <= questionBand;
  const targetWords = Number(channel?.targetWords);
  if (!finite(targetWords) || targetWords <= 0) throw new Error("scoreDraft requires a positive channel.targetWords");
  const lowerWordTarget = Math.ceil(targetWords * 0.9);
  const upperWordTarget = Math.floor(targetWords * 1.1);
  const hookNarration = timing.words.filter(word => word.startMs < 30_000).map(word => word.text).join(" ");
  const titleAndHook = `${String(draft.title ?? "")} ${hookNarration}`;
  const terms = forbiddenTerms(policy);
  const forbiddenMatches = terms.filter(term => new RegExp(`(?:^|[^\\p{L}\\p{N}])${regexEscape(term)}(?=$|[^\\p{L}\\p{N}])`, "iu").test(titleAndHook));
  const mojibake = findMojibake(`${String(draft.title ?? "")}\n${timing.narration}`);
  const numericNotation = validateSpokenText(timing.narration, {
    locale: channel?.locale || channel?.language || "en-US",
    abbreviations: channel?.spokenTextAbbreviations,
  }).filter(finding => finding.type !== "abbreviation");

  const hookMin = requireBand(benchmark, "hook.wordsFirst30s", "p25");
  const hookMax = requireBand(benchmark, "hook.wordsFirst30s", "p75");
  const promiseMin = requireBand(benchmark, "hook.promiseCount60s", "p50");
  const specificsMin = requireBand(benchmark, "hook.specificsFirst60s", "p50");
  const openLoopsMin = requireBand(benchmark, "openLoopsPerMin", "p50");
  const interruptsMin = requireBand(benchmark, "patternInterruptsPerMin", "p25");
  const sentenceMax = requireBand(benchmark, "sentenceWords.p50", "p75");
  const checks = [
    check("hook.wordsFirst30s.band", hookMin !== null && hookMax !== null && metrics.hook.wordsFirst30s >= hookMin && metrics.hook.wordsFirst30s <= hookMax,
      metrics.hook.wordsFirst30s, {p25: hookMin, p75: hookMax}),
    check("hook.firstQuestionMs.maximum", firstQuestionOk, metrics.hook.firstQuestionMs,
      questionBand === null ? {withinFirstMs: 30_000} : {p50: questionBand}),
    check("hook.promiseCount60s.minimum", promiseMin !== null && metrics.hook.promiseCount60s >= promiseMin,
      metrics.hook.promiseCount60s, {p50: promiseMin}),
    check("hook.specificsFirst60s.minimum", specificsMin !== null && metrics.hook.specificsFirst60s >= specificsMin,
      metrics.hook.specificsFirst60s, {p50: specificsMin}),
    check("openLoopsPerMin.minimum", openLoopsMin !== null && finite(metrics.openLoopsPerMin) && metrics.openLoopsPerMin >= openLoopsMin,
      metrics.openLoopsPerMin, {p50: openLoopsMin}),
    check("patternInterruptsPerMin.minimum", interruptsMin !== null && metrics.patternInterruptsPerMin >= interruptsMin,
      metrics.patternInterruptsPerMin, {p25: interruptsMin}),
    check("sentenceWords.p50.maximum", sentenceMax !== null && metrics.sentenceWords.p50 <= sentenceMax,
      metrics.sentenceWords.p50, {p75: sentenceMax}),
    check("totalWords.targetRange", timing.wordCount >= lowerWordTarget && timing.wordCount <= upperWordTarget,
      timing.wordCount, {min: lowerWordTarget, max: upperWordTarget}),
    check("factualCoverage.verifiedClaimIds", researchCoverage,
      beats.map(beat => ({beatId: beat?.beatId ?? beat?.id ?? null, claimIds: Array.isArray(beat?.claimIds) ? beat.claimIds : []})),
      {everyBeatRequiresVerifiedClaimIds: true}),
    check("narration.noNumericNotation", numericNotation.length === 0,
      numericNotation.map(({type, token}) => ({type, token})), "spoken words only"),
    check("titleAndHook.noForbiddenTerms", forbiddenMatches.length === 0, forbiddenMatches, terms),
    check("text.noMojibake", mojibake.length === 0, mojibake, "no encoding damage"),
  ];
  if (languagePolicy !== undefined) {
    if (!episodeInputs || typeof episodeInputs !== "object" || Array.isArray(episodeInputs)) {
      throw new TypeError("scoreDraft episodeInputs must be an object");
    }
    if (Array.isArray(episodeInputs?.chapterTitles) && episodeInputs.chapterTitles.some(title => typeof title !== "string")) {
      throw new TypeError("scoreDraft episodeInputs.chapterTitles must contain strings");
    }
    if (episodeInputs?.hook !== undefined && typeof episodeInputs.hook !== "string") {
      throw new TypeError("scoreDraft episodeInputs.hook must be text");
    }
    const language = languageFindings({
      narration: timing.narration,
      beats,
      minutes: timing.durationMs / 60_000,
      policy: languagePolicy,
    });
    const opening = episodeInputs?.hook ?? timing.words.filter(word => word.startMs < 60_000).map(word => word.text).join(" ");
    const chapterTitles = Array.isArray(episodeInputs?.chapterTitles)
      ? episodeInputs.chapterTitles
      : beats.map(beat => beat?.purpose ?? beat?.title ?? beat?.sectionTitle).filter(value => typeof value === "string" && value.trim());
    const originality = originalityFindings({
      narration: timing.narration,
      competitorTexts,
      memory,
      episode: episodeInputs?.episode,
      hook: opening,
      chapterTitles,
      beats,
      claimsById: claimById,
      policy: languagePolicy,
    });
    const hardBan = language.filter(row => row.rule.startsWith("hardBan."));
    const capped = language.filter(row => row.rule === "capped");
    const sentenceStarts = language.filter(row => row.rule === "sentenceStartCaps");
    const superlatives = superlativeFindings({beats, claimsById: claimById, policy: languagePolicy});
    const competitors = originality.filter(row => row.rule.startsWith("competitors."));
    const priorEpisodes = originality.filter(row => row.rule.startsWith("priorEpisodes."));
    const selfRepetition = originality.filter(row => row.rule.startsWith("self."));
    checks.push(
      check("language.hardBan", hardBan.length === 0, hardBan, languagePolicy.hardBan),
      check("language.capped", capped.length === 0, capped, languagePolicy.capped),
      check("language.sentenceStarts", sentenceStarts.length === 0, sentenceStarts, languagePolicy.sentenceStartCaps),
      check("claims.superlativesSupported", superlatives.length === 0, superlatives, languagePolicy.superlatives),
      check("originality.competitors", competitors.length === 0, competitors, languagePolicy.originality?.competitor),
      check("originality.priorEpisodes", priorEpisodes.length === 0, priorEpisodes, languagePolicy.originality?.priorEpisodes),
      check("originality.selfRepetition", selfRepetition.length === 0, selfRepetition, languagePolicy.originality?.self),
    );
  }
  const passed = checks.filter(row => row.status === "PASS").length;
  return {draftIndex, metrics, checks, score: Math.round(100 * passed / checks.length)};
}

function shotRows(shotBank) {
  const rows = shotBank?.items ?? shotBank?.shots;
  if (!Array.isArray(rows) || !rows.length) throw new Error("shotBank must contain a non-empty items[] array");
  const ids = new Set();
  for (const [index, row] of rows.entries()) {
    const id = String(row?.id ?? row?.shotBankId ?? "");
    if (!id || ids.has(id)) throw new Error(`shotBank item ${index} has a missing or duplicate id`);
    ids.add(id);
  }
  return rows;
}

function validateOutline(outline, research, shotBank) {
  if (!Array.isArray(outline?.beats) || !outline.beats.length) throw new Error("script-outline must return beats[]");
  const claimById = new Map((research.claims || []).map(claim => [String(claim?.id ?? claim?.claimId ?? ""), claim]));
  const shotIds = new Set(shotRows(shotBank).map(row => String(row.id ?? row.shotBankId)));
  const seen = new Set();
  for (const [index, beat] of outline.beats.entries()) {
    const beatId = String(beat?.beatId ?? "");
    if (!beatId || seen.has(beatId)) throw new Error(`script-outline beat ${index} has a missing or duplicate beatId`);
    seen.add(beatId);
    if (typeof beat.purpose !== "string" || !beat.purpose.trim()) throw new Error(`script-outline beat ${beatId} requires purpose`);
    if (!Array.isArray(beat.claimIds) || !beat.claimIds.length || beat.claimIds.some(id => claimById.get(String(id))?.status !== "verified")) throw new Error(`script-outline beat ${beatId} must cite verified research claimIds`);
    if (!Array.isArray(beat.shotBankIds) || !beat.shotBankIds.length || beat.shotBankIds.some(id => !shotIds.has(String(id)))) throw new Error(`script-outline beat ${beatId} must cite existing shotBankIds`);
  }
  return outline;
}

function attachShotBankItems(draft, shotBank) {
  if (typeof draft.title !== "string" || !draft.title.trim()) throw new Error("script draft requires a non-empty title");
  if (!Array.isArray(draft.beats) || !draft.beats.length) throw new Error("script draft requires beats[]");
  const items = shotRows(shotBank);
  const byId = new Map(items.map(item => [String(item.id ?? item.shotBankId), item]));
  return draft.beats.map((beat, index) => {
    const beatId = String(beat?.beatId ?? "");
    if (!beatId || typeof beat.narration !== "string" || !beat.narration.trim()) throw new Error(`draft beat ${index} requires beatId and narration`);
    if (!Array.isArray(beat.claimIds) || !beat.claimIds.length) throw new Error(`draft beat ${beatId} requires claimIds[]`);
    if (!Array.isArray(beat.shotBankIds) || !beat.shotBankIds.length) throw new Error(`draft beat ${beatId} requires shotBankIds[]`);
    const shotBankItems = beat.shotBankIds.map(id => byId.get(String(id)));
    if (shotBankItems.some(item => !item)) throw new Error(`draft beat ${beatId} references an unknown shotBankId`);
    return {...beat, beatId, shotBankItems};
  });
}

function buildScriptText(title, beats) {
  const chunks = [`# ${String(title).trim()}`];
  for (const beat of beats) {
    if (beat.sectionStart && beat.sectionTitle) chunks.push(`## ${beat.sectionTitle}`);
    chunks.push(String(beat.narration).trim());
    if (beat.visualIntent) chunks.push(`VISUAL INTENT: ${beat.visualIntent}`);
  }
  return `${chunks.join("\n\n").trim()}\n`;
}

function modelText(value, task) {
  if (typeof value === "string") return value;
  if (value && typeof value.text === "string") return value.text;
  throw new Error(`${task} returned no text`);
}

function first60Seconds(text, channel, benchmark) {
  const wpm = Number(channel?.targetWpm) || requireBand(benchmark, "wpm.overall", "p50");
  if (!finite(wpm) || wpm <= 0) throw new Error("pairwise review requires a positive target WPM");
  return wordTokens(text).slice(0, Math.max(1, Math.floor(wpm))).join(" ");
}

function seededLabel(seed, draftIndex, competitorId) {
  const bit = crypto.createHash("sha256").update(`${seed}\0${draftIndex}\0${competitorId}`, "utf8").digest()[0] & 1;
  return bit === 0 ? "A" : "B";
}

function normalizeCompetitor(row, index) {
  if (typeof row === "string") return {id: `competitor-${index + 1}`, transcript: row};
  const id = String(row?.id ?? row?.videoId ?? `competitor-${index + 1}`);
  const transcript = String(row?.transcript ?? row?.text ?? "");
  if (!transcript.trim()) throw new Error(`competitor transcript ${id} is empty`);
  const opening = String(row?.opening ?? "");
  return {id, transcript, ...(opening.trim() ? {opening} : {})};
}

function validateCompletedDraftRows(rows, {
  inputIdentitySha256, research, shotBank, benchmark, policy, channel, languagePolicy, competitorTexts = [], memory = null, episodeInputs = {},
}) {
  if (!Array.isArray(rows)) throw new TypeError("completedDrafts must be an array");
  const ordered = rows.slice().sort((a, b) => Number(a?.draftIndex) - Number(b?.draftIndex));
  for (let index = 0; index < ordered.length; index += 1) {
    const row = ordered[index];
    if (row?.draftIndex !== index + 1 || !Array.isArray(row.beats) || !row.score || !row.review || !Array.isArray(row.pairwise)) throw new Error("completed draft checkpoints must be contiguous and complete");
    if (row.inputIdentitySha256 && row.inputIdentitySha256 !== inputIdentitySha256) throw new Error("draft checkpoint input identity does not match current authoring inputs");
    const recomputed = scoreDraft({
      draft: {draftIndex: row.draftIndex, title: row.title, beats: row.beats},
      benchmark, research, policy, channel, languagePolicy, competitorTexts, memory, episodeInputs,
    });
    if (compactJson(recomputed) !== compactJson(row.score)) throw new Error(`draft ${row.draftIndex} checkpoint score does not match current inputs`);
    attachShotBankItems({title: row.title, beats: row.beats}, shotBank);
  }
  return ordered;
}

function validateIndependentReview(review, score) {
  if (!Array.isArray(review?.findings) || typeof review.summary !== "string") throw new Error("script-independent-review must return findings[] and summary");
  const failedChecks = new Map(score.checks.filter(row => row.status === "FAIL").map(row => [row.id, row]));
  if (failedChecks.size && review.findings.length === 0) throw new Error("script-independent-review must cite at least one failed check when the score card has failures");
  let expectedRank = 1;
  for (const [index, finding] of review.findings.entries()) {
    if (!finding || typeof finding !== "object" || Array.isArray(finding)) throw new Error(`script-independent-review finding ${index} must be an object`);
    if (finding.rank !== expectedRank++) throw new Error("script-independent-review findings must be ranked consecutively from one");
    if (!["high", "medium", "low"].includes(finding.retentionImpact)) throw new Error(`script-independent-review finding ${index} requires retentionImpact high, medium, or low`);
    if (!failedChecks.has(String(finding.failedCheckId ?? ""))) throw new Error(`script-independent-review finding ${index} must cite an exact failed check`);
    if (!finding.benchmark || typeof finding.benchmark !== "object" || Array.isArray(finding.benchmark) || !Object.keys(finding.benchmark).length) throw new Error(`script-independent-review finding ${index} must cite a benchmark band`);
    if (typeof finding.reason !== "string" || !finding.reason.trim() || typeof finding.recommendedChange !== "string" || !finding.recommendedChange.trim()) {
      throw new Error(`script-independent-review finding ${index} requires reason and recommendedChange`);
    }
  }
  return review;
}

/** Author, score, independently review, compare, revise, and select a scored script draft. */
export async function authorScript({
  topic, research, shotBank, benchmark, policy, channel, competitorTranscripts = [], callModel,
  languagePolicy, memory = null, episodeInputs = {},
  minRevisions = 3, maxRevisions = 6, seed = "script-authoring-v1", completedDrafts = [], onDraftComplete = null,
} = {}) {
  if (typeof callModel !== "function") throw new TypeError("authorScript requires injected callModel(task, {system, user})");
  if (!Array.isArray(competitorTranscripts) || competitorTranscripts.length !== 2) throw new Error("authorScript requires exactly two competitor transcripts");
  if (!Number.isInteger(minRevisions) || minRevisions < 3) throw new Error("authorScript minRevisions must be at least three");
  if (!Number.isInteger(maxRevisions) || maxRevisions < minRevisions || maxRevisions > 6) throw new Error("authorScript maxRevisions must be from minRevisions through six");
  const competitors = competitorTranscripts.map(normalizeCompetitor);
  const topicText = typeof topic === "string" ? topic : json(topic);
  const effectiveMemory = memory
    ? {...memory, episodes: priorEpisodes(memory, episodeInputs?.episode)}
    : memory;
  const identityInputs = {topic, research, shotBank, benchmark, policy, channel, competitors};
  if (languagePolicy !== undefined) Object.assign(identityInputs, {languagePolicy, memory: effectiveMemory, episodeInputs});
  const inputIdentitySha256 = hash(compactJson(identityInputs));
  const savedOutline = completedDrafts[0]?.outline;
  const scoringEpisodeInputs = {...episodeInputs};
  if (!Array.isArray(scoringEpisodeInputs.chapterTitles) && Array.isArray(savedOutline?.beats)) {
    scoringEpisodeInputs.chapterTitles = savedOutline.beats
      .map(beat => beat?.purpose ?? beat?.title ?? beat?.sectionTitle)
      .filter(value => typeof value === "string" && value.trim());
  }
  let drafts = validateCompletedDraftRows(completedDrafts, {
    inputIdentitySha256, research, shotBank, benchmark, policy, channel, languagePolicy,
    competitorTexts: competitors, memory: effectiveMemory, episodeInputs: scoringEpisodeInputs,
  });
  if (drafts.length > maxRevisions + 1) throw new Error("draft checkpoints exceed maxRevisions");

  let outline = drafts[0]?.outline ?? null;
  if (!outline) {
    const system = "You are Claude Opus 5.5, the documentary script architect. Create a source-led, retention-aware outline against the supplied competitor benchmark. Every beat must carry verified claim IDs and real shot-bank IDs. Return only a strict JSON object with beats[].";
    const user = `Create an outline for this topic. Set a strong opening promise, clear narrative progression, open loops with later payoffOf links, and a resolved ending. Return {\"beats\":[{\"beatId\":\"...\",\"purpose\":\"...\",\"claimIds\":[\"...\"],\"shotBankIds\":[\"...\"],\"openLoop\":\"...\",\"payoffOf\":\"...\"}]} with no extra keys.\n\nTOPIC:\n${topicText}\n\nBENCHMARK BANDS:\n${json(benchmark.bands)}\n\nVERIFIED RESEARCH:\n${json(research)}\n\nSHOT BANK:\n${json(shotBank)}`;
    outline = validateOutline(parseJson(await callModel("script-outline", {system, user}), "script-outline"), research, shotBank);
  }
  if (!Array.isArray(scoringEpisodeInputs.chapterTitles)) {
    scoringEpisodeInputs.chapterTitles = outline.beats
      .map(beat => beat?.purpose ?? beat?.title ?? beat?.sectionTitle)
      .filter(value => typeof value === "string" && value.trim());
  }

  let plateauStreak = 0;
  for (let index = 1; index < drafts.length; index += 1) {
    const gain = Number(drafts[index].score.score) - Number(drafts[index - 1].score.score);
    plateauStreak = gain < 2 ? plateauStreak + 1 : 0;
  }
  let stopReason = drafts.at(-1)?.stopReason || null;
  const maximumDraftIndex = maxRevisions + 1;
  while (!stopReason && drafts.length < maximumDraftIndex) {
    const draftIndex = drafts.length + 1;
    let generated;
    let authoringTask;
    let authorPrompt;
    if (draftIndex === 1) {
      authoringTask = "script-draft";
      const system = "You are Claude Opus 5.5, the documentary script author. Write a complete, engaging, source-grounded narration. Use numbers, dates, measurements, and percentages only as spoken words. Every beat must use verified claim IDs and shot-bank IDs. Return only strict JSON.";
      authorPrompt = `Write draft one from this outline. Match the benchmark pacing and target length, keep the first moments compelling, and preserve factual precision. Return {\"title\":\"...\",\"beats\":[{\"beatId\":\"...\",\"narration\":\"...\",\"claimIds\":[\"...\"],\"shotBankIds\":[\"...\"]}]} with no extra keys.\n\nTOPIC:\n${topicText}\n\nOUTLINE:\n${json(outline)}\n\nVERIFIED RESEARCH:\n${json(research)}\n\nSHOT BANK:\n${json(shotBank)}\n\nCHANNEL TARGETS:\n${json(channel)}\n\nBENCHMARK BANDS:\n${json(benchmark.bands)}`;
      generated = parseJson(await callModel(authoringTask, {system, user: authorPrompt}), authoringTask);
    } else {
      authoringTask = "script-revise";
      const prior = drafts.at(-1);
      const failedChecks = prior.score.checks.filter(row => row.status !== "PASS");
      const reviewFindings = prior.review.findings;
      const pairwiseReasons = prior.pairwise.map(row => ({competitorId: row.competitorId, result: row.result, reason: row.reason}));
      const system = "You are Claude Opus 5.5 revising your documentary script. Improve retention and factual clarity using the deterministic score, independent findings, and blind comparisons. Keep every factual claim within the verified ledger and every beat tied to existing shot-bank IDs. Return only strict JSON.";
      authorPrompt = `Revise draft ${prior.draftIndex} into draft ${draftIndex}. Resolve the failed checks, address the independent findings, and improve on the pairwise reasons without adding unsupported claims. Return {\"title\":\"...\",\"beats\":[{\"beatId\":\"...\",\"narration\":\"...\",\"claimIds\":[\"...\"],\"shotBankIds\":[\"...\"]}]} with no extra keys.\n\nFAILED CHECKS WITH BENCHMARKS:\n${json(failedChecks)}\n\nINDEPENDENT REVIEW FINDINGS:\n${json(reviewFindings)}\n\nBLIND PAIRWISE REASONS:\n${json(pairwiseReasons)}\n\nCURRENT DRAFT:\n${json({title: prior.title, beats: prior.beats})}\n\nOUTLINE:\n${json(outline)}\n\nVERIFIED RESEARCH:\n${json(research)}\n\nSHOT BANK:\n${json(shotBank)}\n\nCHANNEL TARGETS AND BENCHMARK BANDS:\n${json({channel, bands: benchmark.bands})}`;
      generated = parseJson(await callModel(authoringTask, {system, user: authorPrompt}), authoringTask);
    }

    const beats = attachShotBankItems(generated, shotBank);
    if (beats.length !== outline.beats.length || beats.some((beat, beatIndex) => beat.beatId !== String(outline.beats[beatIndex]?.beatId))) {
      throw new Error(`draft ${draftIndex} beat order must preserve the approved outline`);
    }
    const score = scoreDraft({
      draft: {draftIndex, title: generated.title, beats}, benchmark, research, policy, channel,
      languagePolicy, competitorTexts: competitors, memory: effectiveMemory, episodeInputs: scoringEpisodeInputs,
    });
    const text = buildScriptText(generated.title, beats);
    const independentSystem = "You are an independent script reviewer. Do not rewrite. Rank findings by expected viewer-retention impact, cite the exact failed check and the relevant benchmark band, and distinguish factual or policy issues. Return only strict JSON.";
    const independentUser = `Review draft ${draftIndex}. Return {\"findings\":[{\"rank\":1,\"retentionImpact\":\"high|medium|low\",\"failedCheckId\":\"...\",\"benchmark\":{},\"reason\":\"...\",\"recommendedChange\":\"...\"}],\"summary\":\"...\"}. Every finding must cite a failed check; use an empty findings array when none fail.\n\nSCORE CARD:\n${json(score)}\n\nBENCHMARK BANDS:\n${json(benchmark.bands)}\n\nDRAFT:\n${text}`;
    const review = validateIndependentReview(
      parseJson(await callModel("script-independent-review", {system: independentSystem, user: independentUser}), "script-independent-review"),
      score,
    );

    const comparisons = competitors.map((competitor, competitorIndex) => {
      const comparisonId = `comparison-${competitorIndex + 1}`;
      const draftLabel = seededLabel(seed, draftIndex, competitor.id);
      const competitorLabel = draftLabel === "A" ? "B" : "A";
      return {
        comparisonId,
        competitorId: competitor.id,
        labels: {draft: draftLabel, competitor: competitorLabel},
        texts: {
          [draftLabel]: first60Seconds(beats.map(beat => beat.narration).join(" "), channel, benchmark),
          [competitorLabel]: first60Seconds(competitor.opening || competitor.transcript, channel, benchmark),
        },
      };
    });
    const pairwiseSystem = "You are a blind pairwise opening reviewer. You do not know which opening is ours. For each comparison, choose which labeled opening is more likely to keep a viewer watching and explain why. Return only strict JSON.";
    const pairwiseUser = `For every comparison, answer which opening makes a viewer more likely to keep watching and why. Use each supplied comparisonId verbatim. Return {\"comparisons\":[{\"comparisonId\":\"<supplied id>\",\"winner\":\"A|B|tie\",\"reason\":\"...\"}]}. Do not infer identity from labels.\n\nCOMPARISONS:\n${json(comparisons.map(({comparisonId, texts}) => ({comparisonId, openings: texts})))}`;
    const pairwiseResponse = parseJson(await callModel("script-pairwise-review", {system: pairwiseSystem, user: pairwiseUser}), "script-pairwise-review");
    if (!Array.isArray(pairwiseResponse.comparisons)) throw new Error("script-pairwise-review must return comparisons[]");
    const resultById = new Map(pairwiseResponse.comparisons.map(row => [String(row?.comparisonId ?? ""), row]));
    const pairwise = comparisons.map(comparison => {
      const result = resultById.get(comparison.comparisonId);
      if (!result || !["A", "B", "tie"].includes(result.winner) || typeof result.reason !== "string" || !result.reason.trim()) {
        throw new Error(`script-pairwise-review omitted a valid result for ${comparison.comparisonId}`);
      }
      const win = result.winner === comparison.labels.draft;
      return {competitorId: comparison.competitorId, draftLabel: comparison.labels.draft, competitorLabel: comparison.labels.competitor, winnerLabel: result.winner, result: win ? "win" : "loss", reason: result.reason};
    });
    const routeNames = {authoring: authoringTask, independentReview: "script-independent-review", pairwiseReview: "script-pairwise-review"};
    const row = {
      draftIndex,
      title: generated.title.trim(),
      text,
      beats,
      score,
      review,
      pairwise,
      routes: routeNames,
      hashes: {authorPromptSha256: hash(authorPrompt), outputSha256: hash(compactJson(generated)), reviewPromptSha256: hash(independentUser), pairwisePromptSha256: hash(pairwiseUser)},
      outline: draftIndex === 1 ? outline : undefined,
      inputIdentitySha256,
    };
    if (draftIndex > 1) {
      const gain = score.score - drafts.at(-1).score.score;
      plateauStreak = gain < 2 ? plateauStreak + 1 : 0;
    }
    const revisions = draftIndex - 1;
    const allChecksPass = score.checks.every(row => row.status === "PASS");
    const pairwiseWins = pairwise.filter(row => row.result === "win").length;
    if (revisions >= minRevisions && allChecksPass && pairwiseWins >= 1) row.stopReason = "all-checks-pass-and-pairwise-win-after-minimum";
    else if (revisions >= minRevisions && plateauStreak >= 2) row.stopReason = "score-plateau-after-minimum";
    else if (draftIndex === maximumDraftIndex) row.stopReason = "max-revisions-reached";
    drafts.push(row);
    if (typeof onDraftComplete === "function") await onDraftComplete(row);
    stopReason = row.stopReason || null;
  }
  if (!stopReason) stopReason = "max-revisions-reached";
  const eligible = drafts.filter(row => row.draftIndex >= 1 + minRevisions);
  if (!eligible.length) throw new Error("authorScript did not produce the required minimum revisions");
  const finalDraft = eligible.reduce((best, row) => row.score.score >= best.score.score ? row : best);
  const final = {...finalDraft, authoringDrafts: drafts.map(row => ({...row, outline: undefined}))};
  return {drafts, final, stopReason, episodeInputs: scoringEpisodeInputs};
}

function claimSourceIds(claim) {
  return [...new Set((Array.isArray(claim?.sourceIds) ? claim.sourceIds : []).map(String).filter(Boolean))];
}

function p01Beat(beat, index, research, channel) {
  const id = String(beat?.id ?? beat?.beatId ?? "");
  const narration = String(beat?.narration ?? "").trim();
  if (!id || !narration) throw new Error(`final beat ${index} requires id/beatId and narration`);
  const claimsById = new Map(research.claims.map(claim => [String(claim.id ?? claim.claimId), claim]));
  const claimIds = Array.isArray(beat.claimIds) ? beat.claimIds.map(String) : [];
  if (claimIds.some(claimId => claimsById.get(claimId)?.status !== "verified")) throw new Error(`final beat ${id} cites a missing or unverified claimId`);
  const sourceIds = [...new Set(claimIds.length
    ? claimIds.flatMap(claimId => claimSourceIds(claimsById.get(claimId)))
    : (Array.isArray(beat.sourceIds) ? beat.sourceIds.map(String) : []))];
  if (!sourceIds.length) throw new Error(`final beat ${id} has no source IDs for its verified claims`);
  const sourceIdSet = new Set(research.sources.map(source => String(source.id)));
  if (sourceIds.some(sourceId => !sourceIdSet.has(sourceId))) throw new Error(`final beat ${id} cites a source missing from research.sources`);
  const shotItems = Array.isArray(beat.shotBankItems) ? beat.shotBankItems : [];
  const visualAnchors = Array.isArray(beat.visualAnchors) ? beat.visualAnchors : shotItems.flatMap(item => Array.isArray(item.visualAnchors)
    ? item.visualAnchors
    : [item.visualAnchor ?? item.title ?? item.label ?? item.id]).filter(value => typeof value === "string" && value.trim());
  const queryFamilies = Array.isArray(beat.queryFamilies) ? beat.queryFamilies : shotItems.flatMap(item => Array.isArray(item.queryFamilies) ? item.queryFamilies : Array.isArray(item.searchFamilies) ? item.searchFamilies : []).filter(value => typeof value === "string" && value.trim());
  const anchors = beat.anchors && typeof beat.anchors === "object" && !Array.isArray(beat.anchors)
    ? beat.anchors
    : shotItems.find(item => item.anchors && typeof item.anchors === "object" && !Array.isArray(item.anchors))?.anchors || {
      orgs: [], people: [], places: shotItems.flatMap(item => Array.isArray(item.places) ? item.places : []),
      dates: [], objects: shotItems.map(item => item.title ?? item.label).filter(value => typeof value === "string" && value.trim()),
      actions: shotItems.flatMap(item => Array.isArray(item.actions) ? item.actions : []),
    };
  const nonEmptyAnchor = Object.values(anchors).some(value => Array.isArray(value) && value.length);
  const visualIntent = String(beat.visualIntent ?? shotItems.map(item => item.visualIntent ?? item.description ?? item.title ?? item.label ?? "").filter(Boolean).join("; ")).trim();
  const wpm = Number(channel?.targetWpm);
  const approxDurationSec = Number(beat.approxDurationSec) > 0 ? Number(beat.approxDurationSec) : wordTokens(narration).length * 60 / (finite(wpm) && wpm > 0 ? wpm : 150);
  if (!visualIntent || visualAnchors.length < 2 || queryFamilies.length < 2 || !nonEmptyAnchor) throw new Error(`final beat ${id} lacks P01 visual intent, two visual anchors, two query families, or typed anchors`);
  const {shotBankItems: _shotBankItems, ...retainedBeat} = beat;
  return {
    ...retainedBeat,
    id,
    narration,
    approxDurationSec,
    visualIntent,
    visualAnchors: [...new Set(visualAnchors.map(String))],
    queryFamilies: [...new Set(queryFamilies.map(String))],
    anchors,
    claimIds,
    sourceIds,
    sectionStart: beat.sectionStart === true,
    ...(beat.sectionStart === true ? {sectionTitle: String(beat.sectionTitle ?? beat.purpose ?? "").trim()} : {}),
    shotBankIds: Array.isArray(beat.shotBankIds) ? beat.shotBankIds.map(String) : [],
    claimType: "factual",
  };
}

function writeAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, value, {flag: "wx"});
  fs.renameSync(temporary, file);
}

function fileHash(root, relative) {
  const file = path.join(root, relative);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`P01 package authoring input/output is missing: ${relative}`);
  return hash(fs.readFileSync(file));
}

/** Materialize the retained script inputs and require the current P01 package validator to pass. */
export function writeP01Package({root = process.cwd(), episode, final, research, channel, episodeInputs = {}} = {}) {
  const normalizedEpisode = String(episode ?? "").toUpperCase();
  if (!/^EP\d{3}$/.test(normalizedEpisode)) throw new Error("writeP01Package requires episode EP###");
  if (!final || typeof final !== "object" || !Array.isArray(final.beats) || final.beats.length === 0) throw new Error("writeP01Package requires a selected final draft with beats[]");
  if (!research || !Array.isArray(research.sources) || !Array.isArray(research.claims)) throw new Error("writeP01Package requires research.sources[] and claims[]");
  if (Number(final.draftIndex) < 4) throw new Error("writeP01Package refuses draft one and requires a draft after at least three revisions");
  const dir = path.join(root, "scripts", normalizedEpisode);
  const metadataFile = path.join(root, "metadata", normalizedEpisode, "youtube.md");
  const title = String(final.title ?? "").trim();
  if (!title) throw new Error("final script title is missing");
  const beats = final.beats.map((beat, index) => p01Beat(beat, index, research, channel));
  const text = typeof final.text === "string" && /^\s*(?:#\s|title\s*:)/i.test(final.text)
    ? `${final.text.trim()}\n`
    : buildScriptText(title, beats);
  const narration = beats.map(beat => beat.narration).join("\n\n");
  const sources = {
    schemaVersion: research.schemaVersion ?? 1,
    episode: normalizedEpisode,
    sources: research.sources,
    claims: research.claims,
    claimBindings: beats.map(beat => ({beatId: beat.id, claimIds: beat.claimIds, sourceIds: beat.sourceIds})),
    unmatchedFactualSentences: [],
  };
  const beatsDoc = {...(final.beatsDoc || {}), schemaVersion: 1, episode: normalizedEpisode, beats};
  const pronunciations = {schemaVersion: 1, episode: normalizedEpisode, entries: []};
  const packages = [
    [path.join(dir, "script.md"), text],
    [path.join(dir, "narration.txt"), `${narration}\n`],
    [path.join(dir, "sources.json"), `${json(sources)}\n`],
    [path.join(dir, "pronunciations.json"), `${json(pronunciations)}\n`],
    [metadataFile, `Title: ${title}\n`],
  ];
  for (const [file, content] of packages) writeAtomic(file, content);

  const profileFile = path.join(root, "build", "intelligence", "channel_profile.json");
  const profile = fs.existsSync(profileFile) ? JSON.parse(fs.readFileSync(profileFile, "utf8")) : {};
  const bound = bindDirectorStructure({root, episode: normalizedEpisode, beatsDoc, profile});
  writeAtomic(path.join(dir, "beats.json"), `${json(bound.beatsDoc)}\n`);

  const paths = scriptAuthoringPaths({root, episode: normalizedEpisode});
  const inputs = Object.fromEntries(paths.inputs.map(relative => [relative, fileHash(root, relative)]));
  const outputs = Object.fromEntries(paths.outputs.map(relative => [relative, fileHash(root, relative)]));
  const authoringDrafts = Array.isArray(final.authoringDrafts) ? final.authoringDrafts : [final];
  const draftRecords = authoringDrafts.map(row => ({
    draftIndex: row.draftIndex,
    score: row.score,
    routes: row.routes || {},
    hashes: row.hashes || {outputSha256: hash(row.text || compactJson(row.beats))},
  }));
  const manifest = {
    schemaVersion: 1,
    kind: "s06-script-authoring-identity",
    episode: normalizedEpisode,
    inputs,
    outputs,
    drafts: draftRecords,
    routes: {
      tasks: [...new Set(draftRecords.flatMap(row => Object.values(row.routes).filter(value => typeof value === "string")))],
      configured: final.routes || {},
      callCounts: final.taskCallCounts || {},
    },
    hashes: {selectedDraftSha256: hash(final.text || compactJson(final.beats)), packageInputsSha256: hash(compactJson(inputs)), packageOutputsSha256: hash(compactJson(outputs))},
    boundAt: new Date().toISOString(),
  };
  writeAtomic(path.join(dir, "authoring_manifest.json"), `${json(manifest)}\n`);

  const validation = validateScriptPackage({root, episode: normalizedEpisode, locale: channel?.locale || channel?.language, abbreviations: channel?.spokenTextAbbreviations});
  if (!validation.ok) throw new Error(`P01 script package validation failed: ${validation.errors.join("; ")}`);
  const standardsFile = path.join(dir, "standards_preflight.json");
  if (!fs.existsSync(standardsFile)) {
    if (profile.channel_id) throw new Error("P01 validator passed without producing required channel standards preflight evidence");
    const preflightInputs = Object.fromEntries(["script.md", "narration.txt", "beats.json", "sources.json"].map(name => {
      const relative = `scripts/${normalizedEpisode}/${name}`;
      return [relative, fileHash(root, relative)];
    }));
    writeAtomic(standardsFile, `${json({
      schemaVersion: 1,
      kind: "channel-standards-script-preflight",
      episode: normalizedEpisode,
      channel: null,
      standards: null,
      status: "NOT_CONFIGURED",
      inputHashes: preflightInputs,
      observed: {},
      metrics: {},
      warnings: ["channel profile has no channel_id; standards were not configured"],
      findings: [],
    })}\n`);
  }
  let episodeMemoryRelativePath = null;
  if (typeof channel?.channel_id === "string" && channel.channel_id.trim()) {
    const claimIds = [...new Set(beats.flatMap(beat => beat.claimIds))];
    const claimById = new Map(research.claims.map(claim => [String(claim?.id ?? claim?.claimId ?? ""), claim]));
    const claims = claimIds.map(id => {
      const claim = claimById.get(id);
      return {id, text: String(claim?.text ?? claim?.claim ?? "")};
    });
    const beatChapterTitles = final.beats
      .map(beat => beat?.purpose ?? beat?.title ?? beat?.sectionTitle)
      .filter(value => typeof value === "string" && value.trim());
    const chapterTitles = beatChapterTitles.length
      ? beatChapterTitles
      : Array.isArray(episodeInputs.chapterTitles) ? episodeInputs.chapterTitles : [];
    const wpm = Number(channel.targetWpm);
    const coldOpen = wordTokens(narration).slice(0, Math.max(1, Math.floor(finite(wpm) && wpm > 0 ? wpm : 150))).join(" ");
    recordEpisode({
      root,
      channelSlug: channel.channel_id,
      episode: normalizedEpisode,
      title,
      angle: episodeInputs.angle,
      coldOpen,
      chapterTitles,
      claims,
      narration,
    });
    episodeMemoryRelativePath = `research/channels/${channel.channel_id}/episode_memory.json`;
  }
  const outputFiles = [
    ...packages.map(([file]) => path.relative(root, file).replaceAll("\\", "/")),
    `scripts/${normalizedEpisode}/beats.json`,
    `scripts/${normalizedEpisode}/authoring_manifest.json`,
    `scripts/${normalizedEpisode}/standards_preflight.json`,
  ];
  if (episodeMemoryRelativePath) outputFiles.push(episodeMemoryRelativePath);
  return {episode: normalizedEpisode, files: outputFiles, validation, manifest};
}
