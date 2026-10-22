import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {transcriptMetrics} from "./transcript_metrics.mjs";
import {findMojibake} from "./claim_sources.mjs";
import {flattenChapterDraft, isChapterDraft, standardsChecks, structureDeclaration, targetChapterCount} from "./authored_structure.mjs";
import {validateSpokenText} from "./spoken_text.mjs";
import {hookNumberMentions} from "./channel_standards.mjs";
import {languageFindings, originalityFindings, superlativeFindings} from "./script_language.mjs";
import {priorEpisodes, recordEpisode} from "./episode_memory.mjs";
import {bindDirectorStructure, scriptAuthoringPaths, validateScriptPackage} from "../validate_script_package.mjs";

const hash = value => crypto.createHash("sha256").update(String(value ?? ""), "utf8").digest("hex");
const json = value => JSON.stringify(value, null, 2);
const compactJson = value => JSON.stringify(value);
const canonicalJson = value => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).filter(key => value[key] !== undefined).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
};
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

const WRITERS_ROOM_PASSES = Object.freeze([
  {id: "R1", name: "structure-retention", instructions: "Meet every failed channel hard standard (standards.* checks) inside its band, keeping each declared structure phrase verbatim in exactly one paragraph. Fix failed retention bands, close every open loop with its promised payoff, add a re-hook at each chapter boundary, and bring chapter lengths toward benchmark chapters.meanMs."},
  {id: "R2", name: "facts-specificity", instructions: "Improve verified factual coverage and concrete specifics, support every superlative, answer every audience-brief question with its listed claims, and avoid the mistakes flagged by viewers."},
  {id: "R3", name: "voice-language", instructions: "Fix language-policy findings, vary sentence lengths, make every line easy to speak aloud, and write numbers, dates, measurements, and percentages as spoken words."},
  {id: "R4", name: "originality-policy", instructions: "Fix originality findings, treat deaths and disasters factually without graphic detail, remove misleading teases, and check title and hook terms against policy."},
]);

function passForCheck(checkId) {
  if (/^(hook\.|package-promise-opening$|openLoopsPerMin|patternInterruptsPerMin|sentenceWords\.|totalWords\.|structure\.|standards\.)/.test(checkId)) return "R1";
  if (/^(factualCoverage\.|claims\.|audience\.)/.test(checkId)) return "R2";
  if (/^(narration\.|language\.|text\.)/.test(checkId)) return "R3";
  if (/^(titleAndHook\.|originality\.|policy\.)/.test(checkId)) return "R4";
  return "R4";
}

function failedChecksForPass(checks, passId) {
  const failed = [];
  for (const row of Array.isArray(checks) ? checks : []) {
    if (row?.status === "PASS") continue;
    if (row?.id === "language.hardBan" && Array.isArray(row.actual)) {
      const policyFindings = row.actual.filter(finding => ["hardBan.misleading", "hardBan.graphic"].includes(finding?.rule));
      const languageFindingsForPass = row.actual.filter(finding => !["hardBan.misleading", "hardBan.graphic"].includes(finding?.rule));
      const relevant = passId === "R4" ? policyFindings : passId === "R3" ? languageFindingsForPass : [];
      if (relevant.length) failed.push({...row, actual: relevant});
      continue;
    }
    if (passForCheck(String(row?.id ?? "")) === passId) failed.push(row);
  }
  return failed;
}

function selectRevisionPass(revisionNumber, checks) {
  if (revisionNumber <= WRITERS_ROOM_PASSES.length) return WRITERS_ROOM_PASSES[revisionNumber - 1];
  return WRITERS_ROOM_PASSES.reduce((best, candidate) => {
    const count = failedChecksForPass(checks, candidate.id).length;
    const bestCount = failedChecksForPass(checks, best.id).length;
    return count > bestCount ? candidate : best;
  }, WRITERS_ROOM_PASSES[0]);
}

function outlineStructureChecks(outline, beats, benchmark, channel) {
  const outlineBeats = Array.isArray(outline?.beats) ? outline.beats : [];
  const draftBeats = Array.isArray(beats) ? beats : [];
  const unresolvedLoops = [];
  for (const [index, opener] of outlineBeats.entries()) {
    if (typeof opener?.openLoop !== "string" || !opener.openLoop.trim()) continue;
    const paid = outlineBeats.slice(index + 1).some(row => String(row?.payoffOf ?? "").trim() === String(opener.beatId));
    if (!paid) unresolvedLoops.push({beatId: opener.beatId, openLoop: opener.openLoop});
  }
  const missingRehooks = outlineBeats.slice(1).flatMap((chapter, offset) => {
    const index = offset + 1;
    const expected = normalizeOpening(chapter?.rehook);
    const narration = normalizeOpening(draftBeats[index]?.narration);
    const openingSentence = narration.split(/(?<=[.!?])\s+/u)[0] || narration;
    return !expected || !openingSentence.startsWith(expected) ? [{beatId: chapter?.beatId ?? draftBeats[index]?.beatId ?? `chapter-${index + 1}`, expectedRehook: expected}] : [];
  });
  const band = benchmarkBand(benchmark, "chapters.meanMs");
  const low = finite(band?.p25) ? band.p25 : null;
  const high = finite(band?.p75) ? band.p75 : null;
  const wpm = Number(channel?.targetWpm) || requireBand(benchmark, "wpm.overall", "p50");
  const chapterLengths = outlineBeats.map((chapter, index) => {
    const words = wordTokens(draftBeats[index]?.narration ?? "").length;
    const durationMs = finite(wpm) && wpm > 0 ? words * 60_000 / wpm : null;
    return {beatId: chapter?.beatId ?? draftBeats[index]?.beatId ?? `chapter-${index + 1}`, words, durationMs};
  });
  const chapterLengthFailures = low === null || high === null
    ? [{reason: "benchmark chapters.meanMs p25/p75 is missing", target: band ?? null}]
    : chapterLengths.filter(row => !finite(row.durationMs) || row.durationMs < low || row.durationMs > high);
  return [
    check("structure.openLoopsPaid", unresolvedLoops.length === 0, unresolvedLoops, "each openLoop has a later payoffOf naming its opener beatId"),
    check("structure.chapterBoundaryRehooks", missingRehooks.length === 0, missingRehooks, "each later chapter starts with its outline rehook"),
    check("structure.chapterLengthVsBenchmark", chapterLengthFailures.length === 0,
      low === null || high === null ? chapterLengthFailures : chapterLengthFailures.map(row => ({...row, benchmarkMeanMs: {p25: low, p75: high}})),
      {p25: low, p75: high}),
  ];
}

function priorEpisodeExclusions(memory) {
  return (Array.isArray(memory?.episodes) ? memory.episodes : []).map(row => ({
    episode: String(row?.episode ?? ""),
    angle: String(row?.angle ?? ""),
    coldOpen: String(row?.coldOpen ?? ""),
    chapterTitles: Array.isArray(row?.chapterTitles) ? row.chapterTitles.map(String) : [],
  }));
}

export function quoteKey(value) {
  return String(value ?? "").normalize("NFKC").replace(/\s+/gu, " ").trim();
}

function exactKeys(value, keys) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function validateAudienceInsights(value, channelSlug) {
  const keys = ["schemaVersion", "source", "channelSlug", "createdAt", "commentCount", "videoCount", "inputSha256", "questions", "corrections", "complaints", "praise", "topicRequests"];
  if (!exactKeys(value, keys) || value.schemaVersion !== 1 || !["competitor", "own"].includes(value.source) || value.channelSlug !== channelSlug ||
      typeof value.createdAt !== "string" || !Number.isFinite(Date.parse(value.createdAt)) ||
      !Number.isInteger(value.commentCount) || value.commentCount < 0 || !Number.isInteger(value.videoCount) || value.videoCount < 0 ||
      !/^[a-f0-9]{64}$/u.test(String(value.inputSha256 ?? "")) || !Array.isArray(value.questions) || !Array.isArray(value.corrections) ||
      !Array.isArray(value.topicRequests) || !value.complaints || typeof value.complaints !== "object" || Array.isArray(value.complaints) ||
      !value.praise || typeof value.praise !== "object" || Array.isArray(value.praise)) {
    throw new Error("authorScript audienceInsights do not match AudienceInsightsV1 or the active channel");
  }
  for (const [kind, rows] of [["questions", value.questions], ["corrections", value.corrections]]) {
    for (const [index, row] of rows.entries()) {
      if (!exactKeys(row, ["text", "likes", "videoId"]) || typeof row.text !== "string" || !row.text.trim() || !Number.isInteger(row.likes) || row.likes < 0 || typeof row.videoId !== "string" || !row.videoId.trim()) {
        throw new Error(`authorScript audienceInsights ${kind}[${index}] is malformed`);
      }
    }
  }
  for (const kind of ["complaints", "praise"]) {
    for (const [bucketId, bucket] of Object.entries(value[kind])) {
      if (!exactKeys(bucket, ["label", "count", "likes", "examples"]) || typeof bucket.label !== "string" || !bucket.label.trim() ||
          !Number.isInteger(bucket.count) || bucket.count < 0 || !Number.isInteger(bucket.likes) || bucket.likes < 0 || !Array.isArray(bucket.examples)) {
        throw new Error(`authorScript audienceInsights ${kind}.${bucketId} is malformed`);
      }
      for (const [index, example] of bucket.examples.entries()) {
        if (!exactKeys(example, ["text", "likes", "videoId"]) || typeof example.text !== "string" || !Number.isInteger(example.likes) || example.likes < 0 || typeof example.videoId !== "string" || !example.videoId.trim()) {
          throw new Error(`authorScript audienceInsights ${kind}.${bucketId}.examples[${index}] is malformed`);
        }
      }
    }
  }
  if (value.topicRequests.some(row => !exactKeys(row, ["label", "count", "likes"]) || typeof row.label !== "string" || !row.label.trim() || !Number.isInteger(row.count) || row.count < 0 || !Number.isInteger(row.likes) || row.likes < 0)) {
    throw new Error("authorScript audienceInsights topicRequests are malformed");
  }
  return value;
}

function uniqueAudienceQuestions(insights) {
  const seen = new Set();
  return (insights?.questions || []).filter(row => {
    const text = quoteKey(row?.text);
    if (!text || seen.has(text)) return false;
    seen.add(text);
    return true;
  });
}

function validateAudienceBrief(brief, {research, competitors, memory, audienceInsights} = {}) {
  const keys = ["angle", "promise", "viewerQuestions", "outOfScope", "mistakesToAvoid", "competitorMoves", "priorEpisodeExclusions", "mustInclude"];
  if (!exactKeys(brief, keys)) throw new Error("script-brief must return exactly the audience brief fields");
  for (const key of ["angle", "promise"]) if (typeof brief[key] !== "string" || !brief[key].trim()) throw new Error(`script-brief ${key} must be non-empty text`);
  for (const key of ["viewerQuestions", "outOfScope", "mistakesToAvoid", "competitorMoves", "priorEpisodeExclusions", "mustInclude"]) {
    if (!Array.isArray(brief[key])) throw new Error(`script-brief ${key} must be an array`);
  }
  const verifiedClaimIds = new Set(research.claims.filter(row => row?.status === "verified").map(row => String(row.id ?? row.claimId ?? "")));
  // Quotes are compared after Unicode NFKC and whitespace collapse: comments carry invisible characters (U+00A0) that a model
  // cannot reproduce byte for byte (2026-10-22 real EP001 A04: nine exact quotes refused for a non-breaking space).
  const sourceQuestions = new Set((audienceInsights?.questions || []).map(row => quoteKey(row?.text)).filter(Boolean));
  const classifiedQuestions = new Set();
  for (const [index, row] of brief.viewerQuestions.entries()) {
    if (!exactKeys(row, ["question", "answerClaimIds"]) || typeof row.question !== "string" || !row.question.trim() || !Array.isArray(row.answerClaimIds) || !row.answerClaimIds.length) {
      throw new Error(`script-brief viewerQuestions[${index}] has an invalid shape`);
    }
    const question = quoteKey(row.question);
    if (!sourceQuestions.has(question)) throw new Error(`script-brief viewerQuestions[${index}] must quote a question from audience insights`);
    if (classifiedQuestions.has(question)) throw new Error(`script-brief question is classified more than once: ${question}`);
    classifiedQuestions.add(question);
    if (row.answerClaimIds.some(id => !verifiedClaimIds.has(String(id)))) throw new Error(`script-brief viewerQuestions[${index}] contains an unverified answerClaimId`);
  }
  for (const [index, questionValue] of brief.outOfScope.entries()) {
    if (typeof questionValue !== "string" || !questionValue.trim() || !sourceQuestions.has(quoteKey(questionValue))) throw new Error(`script-brief outOfScope[${index}] must quote an audience insight question`);
    if (classifiedQuestions.has(quoteKey(questionValue))) throw new Error(`script-brief question is classified more than once: ${questionValue}`);
    classifiedQuestions.add(quoteKey(questionValue));
  }
  if (classifiedQuestions.size !== sourceQuestions.size || [...sourceQuestions].some(question => !classifiedQuestions.has(question))) {
    throw new Error("script-brief must classify every audience insight question as answerable or out of scope");
  }
  for (const key of ["mistakesToAvoid", "mustInclude"]) {
    if (brief[key].some(value => typeof value !== "string" || !value.trim())) throw new Error(`script-brief ${key} entries must be non-empty text`);
  }
  const competitorIds = competitors.map(row => row.id);
  if (brief.competitorMoves.length !== competitorIds.length || new Set(brief.competitorMoves.map(row => row?.competitorId)).size !== competitorIds.length) {
    throw new Error("script-brief competitorMoves must contain exactly one move for each competitor");
  }
  for (const row of brief.competitorMoves) {
    if (!exactKeys(row, ["competitorId", "device", "whatWorks", "howWeBeatIt"]) || !competitorIds.includes(String(row.competitorId))) throw new Error("script-brief competitorMoves contains an invalid competitor entry");
    for (const key of ["device", "whatWorks", "howWeBeatIt"]) if (typeof row[key] !== "string" || !row[key].trim()) throw new Error(`script-brief competitor move ${key} must be non-empty text`);
  }
  const expectedExclusions = priorEpisodeExclusions(memory);
  if (brief.priorEpisodeExclusions.length !== expectedExclusions.length || brief.priorEpisodeExclusions.some((row, index) => {
    const expected = expectedExclusions[index];
    return !exactKeys(row, ["episode", "angle", "coldOpen", "chapterTitles"]) || row.episode !== expected.episode ||
      row.angle !== expected.angle || row.coldOpen !== expected.coldOpen || !Array.isArray(row.chapterTitles) ||
      row.chapterTitles.length !== expected.chapterTitles.length || row.chapterTitles.some((title, titleIndex) => title !== expected.chapterTitles[titleIndex]);
  })) {
    throw new Error("script-brief priorEpisodeExclusions must preserve the current prior-episode memory");
  }
  return brief;
}

const PACKAGE_THUMBNAIL_KEYS = Object.freeze(["object-hero", "contrast-versus", "text-led-curiosity"]);

function verifiedResearchText(research) {
  return research.claims.filter(row => row?.status === "verified")
    .map(row => String(row.text ?? row.claim ?? row.claimText ?? ""))
    .filter(Boolean)
    .join("\n");
}

function wordBoundaryMatch(text, word) {
  return new RegExp(`(?<![\\p{L}\\p{N}])${regexEscape(word)}(?![\\p{L}\\p{N}])`, "iu").test(String(text ?? ""));
}

/** Validate a generated package brief against the measured pattern set and verified research. */
export function validatePackageBrief(value, {packagingPatterns, research, requireSha256 = false} = {}) {
  const errors = [];
  const expectedKeys = requireSha256
    ? ["promise", "promiseTerms", "titleDirections", "thumbnailConcepts", "payoffBySec", "sha256"]
    : ["promise", "promiseTerms", "titleDirections", "thumbnailConcepts", "payoffBySec"];
  if (!exactKeys(value, expectedKeys)) errors.push(`must contain exactly ${expectedKeys.join(", ")}`);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`script-package-brief ${errors.join("; ") || "must return an object"}`);

  if (typeof value.promise !== "string" || !value.promise.trim()) errors.push("promise must be non-empty text");
  if (!Array.isArray(value.promiseTerms) || value.promiseTerms.length < 2 || value.promiseTerms.length > 5) {
    errors.push("promiseTerms must contain two to five single words");
  } else {
    const verifiedText = verifiedResearchText(research);
    for (const [index, term] of value.promiseTerms.entries()) {
      if (typeof term !== "string" || !/^[\p{L}]+(?:['’][\p{L}]+)?$/u.test(term)) {
        errors.push(`promiseTerms[${index}] must be one word`);
      } else if (!wordBoundaryMatch(verifiedText, term)) {
        errors.push(`promiseTerms[${index}] "${term}" is absent from verified research text`);
      }
    }
  }

  const patterns = Array.isArray(packagingPatterns?.patterns) ? packagingPatterns.patterns : [];
  const patternsById = new Map(patterns.map(pattern => [String(pattern?.id ?? ""), pattern]));
  if (!Array.isArray(value.titleDirections) || value.titleDirections.length < 3 || value.titleDirections.length > 5) {
    errors.push("titleDirections must contain three to five directions");
  } else {
    for (const [index, direction] of value.titleDirections.entries()) {
      const pattern = patternsById.get(String(direction?.patternId ?? ""));
      const formula = pattern?.titleFormula;
      if (!pattern || !formula || String(direction?.formulaId ?? "") !== String(formula.id ?? "")) {
        errors.push(`titleDirections[${index}] must cite an existing patternId and formulaId`);
      }
      if (typeof direction?.text !== "string" || !direction.text.trim()) {
        errors.push(`titleDirections[${index}].text must be non-empty text`);
      } else if (direction.text.length > 100 || (formula && direction.text.length > Number(formula.maxCharacters))) {
        errors.push(`titleDirections[${index}].text exceeds its title formula character limit`);
      }
    }
  }

  const concepts = value.thumbnailConcepts;
  if (!concepts || typeof concepts !== "object" || Array.isArray(concepts) || !exactKeys(concepts, PACKAGE_THUMBNAIL_KEYS)) {
    errors.push(`thumbnailConcepts must contain exactly ${PACKAGE_THUMBNAIL_KEYS.join(", ")}`);
  } else {
    for (const key of PACKAGE_THUMBNAIL_KEYS) {
      const concept = concepts[key];
      if (!exactKeys(concept, ["subject", "copyIdea"])) errors.push(`thumbnailConcepts.${key} must contain exactly subject and copyIdea`);
      if (typeof concept?.subject !== "string" || !concept.subject.trim()) errors.push(`thumbnailConcepts.${key}.subject must be non-empty text`);
      if (typeof concept?.copyIdea !== "string" || concept.copyIdea.trim().split(/\s+/u).filter(Boolean).length < 2 || concept.copyIdea.trim().split(/\s+/u).filter(Boolean).length > 4) {
        errors.push(`thumbnailConcepts.${key}.copyIdea must contain two to four words`);
      }
    }
  }
  if (!Number.isInteger(value.payoffBySec) || value.payoffBySec < 20 || value.payoffBySec > 90) errors.push("payoffBySec must be an integer from twenty through ninety");

  const {sha256: suppliedSha256, ...fields} = value;
  const digest = hash(canonicalJson(fields));
  if (requireSha256 && (!/^[a-f0-9]{64}$/iu.test(String(suppliedSha256 ?? "")) || suppliedSha256 !== digest)) {
    errors.push("sha256 must match the canonical JSON package brief");
  }
  if (errors.length) throw new Error(`script-package-brief ${errors.join("; ")}`);
  return {...fields, sha256: digest};
}

function verifiedClaimIds(research) {
  return new Set(research.claims.filter(row => row?.status === "verified").map(row => String(row.id ?? row.claimId ?? "")));
}

function normalizeOpening(value) {
  return String(value ?? "").replace(/\s+/gu, " ").trim();
}

function assertDraftStartsWithHook(beats, hook) {
  const narration = normalizeOpening((Array.isArray(beats) ? beats : []).map(row => row?.narration ?? "").join(" "));
  const opening = normalizeOpening(hook?.narration);
  if (!opening || !narration.startsWith(opening)) throw new Error("draft one must begin with the winning hook-lab narration");
  const firstBeatClaims = new Set((beats?.[0]?.claimIds || []).map(String));
  if ((hook?.claimIds || []).some(id => !firstBeatClaims.has(String(id)))) throw new Error("draft one must retain every verified claim ID used by the locked cold open in its first beat");
}

/** Deterministically score one model draft against the frozen channel benchmark and research ledger. */
export function scoreDraft({
  draft, benchmark, research, policy, channel, languagePolicy, competitorTexts = [], memory = null, episodeInputs = {}, packageBrief, standards = null,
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
  // W704: chapter titles become script.md headings, which the package gate reads as spoken text.
  const chapterTitles = beats.map(beat => typeof beat?.title === "string" ? beat.title : "").filter(Boolean).join("\n");
  const numericNotation = validateSpokenText(chapterTitles ? `${timing.narration}\n${chapterTitles}` : timing.narration, {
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
  if (packageBrief !== undefined) {
    if (!Array.isArray(packageBrief?.promiseTerms) || !Number.isInteger(packageBrief?.payoffBySec) || packageBrief.payoffBySec < 1) {
      throw new TypeError("scoreDraft packageBrief requires promiseTerms[] and a positive integer payoffBySec");
    }
    const wordLimit = secondsToWordCount(packageBrief.payoffBySec, channel, benchmark);
    const opening = timing.words.slice(0, wordLimit).map(word => word.text).join(" ");
    const deliveredTerms = packageBrief.promiseTerms.map(term => ({term, present: typeof term === "string" && wordBoundaryMatch(opening, term)}));
    checks.push(check("package-promise-opening", deliveredTerms.every(row => row.present), deliveredTerms, {
      promiseTerms: packageBrief.promiseTerms,
      payoffBySec: packageBrief.payoffBySec,
    }));
  }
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
  // W704: the channel hard standards the package gate enforces are scored here too, on the paragraph-level package beats.
  if (standards && isChapterDraft(beats)) {
    const claimSources = new Map(research.claims.map(claim => [String(claim?.id ?? claim?.claimId ?? ""), claimSourceIds(claim)]));
    const flatBeats = flattenChapterDraft(beats, {targetWpm: Number(channel?.targetWpm) || 150}).map(beat => ({
      ...beat, claimType: "factual", sourceIds: [...new Set(beat.claimIds.flatMap(id => claimSources.get(String(id)) || []))],
    }));
    checks.push(...standardsChecks({standards, title: String(draft.title ?? ""), flatBeats,
      declaration: structureDeclaration(draft.structure), sources: research.sources || []}));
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

function validateOutline(outline, research, shotBank, {maxSentenceWords = null, requirePaidLoops = false} = {}) {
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
    // The draft opens each later chapter with this rehook as its first sentence, so the rehook must itself be one sentence within
    // the channel sentence limit (2026-10-22 rehearsal: 28-30 word rehooks made every draft fail one check or the other).
    if (index > 0 && Number.isFinite(maxSentenceWords)) {
      const rehook = String(beat.rehook ?? "").trim(), sentences = rehook.split(/(?<=[.!?])\s+/u).filter(Boolean);
      if (!rehook || sentences.length !== 1 || wordTokens(rehook).length > maxSentenceWords) throw new Error(`script-outline beat ${beatId} rehook must be one sentence of at most ${maxSentenceWords} words`);
    }
  }
  // Open loops are scored from the outline (structure.openLoopsPaid), which no draft can change: refuse an unpaid loop here.
  for (const [index, opener] of requirePaidLoops ? outline.beats.entries() : []) {
    if (typeof opener?.openLoop !== "string" || !opener.openLoop.trim()) continue;
    if (!outline.beats.slice(index + 1).some(row => String(row?.payoffOf ?? "").trim() === String(opener.beatId))) throw new Error(`script-outline beat ${opener.beatId} opens a loop that no later beat pays off (payoffOf)`);
  }
  return outline;
}

// W704 chapter draft contract: chapters of paragraph beats plus the declared retention structure (see lib/authored_structure.mjs).
const CHAPTER_DRAFT_SHAPE = '{"title":"...","structure":{"hookContradiction":"...","hookStake":"...","promisePhrase":"...","firstMechanismPayoff":"...","rehooks":["..."],"openLoops":[{"open":"...","payoff":"..."}]},"beats":[{"beatId":"<outline beatId>","title":"<chapter title>","paragraphs":[{"narration":"...","claimIds":["..."],"shotBankIds":["..."]}]}]}';
const CHAPTER_DRAFT_RULES = "Write every chapter as paragraphs of two to four sentences (about twenty to thirty seconds spoken); each paragraph carries its own verified claim IDs and the shot-bank IDs that picture it. " +
  "structure values are copied verbatim from your narration and each appears in exactly one paragraph: hookContradiction and hookStake sit inside the first thirty words of the opening paragraph (a physical contradiction the viewer can see, and what is at stake now); " +
  "promisePhrase is the title's promise as it is spoken; firstMechanismPayoff is the sentence where the first how-it-works answer lands; rehooks lists every re-hook in narration order: the opening words of each later chapter's first paragraph (the outline rehook) plus the mid-chapter questions or turns needed to meet REHOOK SPACING; " +
  "openLoops pairs each question you open with the later sentence that pays it off. End the final paragraph with a natural one-line tease of the next story. Chapter titles are short evocative phrases written in words (no digits); they become on-screen chapter titles. " +
  "Never name a source, publisher or agency as the source of a fact in the narration (no 'according to'); sources are credited in the description, as top documentaries do. Meet every channel hard standard listed.";

// The re-hook band (seconds between consecutive declared re-hooks) stated in words at the channel's target pace (2026-10-22 rehearsal:
// "one re-hook per chapter" gave three-minute gaps against a ninety-second hard ceiling).
export function rehookSpacingRule(standards, channel) {
  const metric = standards?.metrics?.["script.rehookMaxGapSec"], wpm = Number(channel?.targetWpm);
  const band = metric?.variationBand || metric?.hardGate;
  if (!band || !Number.isFinite(Number(band.ceiling)) || !Number.isFinite(wpm) || wpm <= 0) return "";
  const words = seconds => Math.floor(Number(seconds) * wpm / 60);
  return ` REHOOK SPACING: consecutive declared re-hooks are ${words(band.floor)} to ${words(band.ceiling)} words of narration apart (${band.floor} to ${band.ceiling} seconds at the target pace), never more than ${words(band.ceiling)}; the longest gap must still be at least ${words(band.floor)} words.`;
}

function chapterStandardsBrief(standards) {
  // Both bands are enforced at the gate (a variation-band miss fails like a hard-gate miss), and the title standards apply too.
  return Object.fromEntries(Object.entries(standards?.metrics || {})
    .filter(([name]) => (name.startsWith("script.") && name !== "script.spokenWpm") || name.startsWith("packaging.title"))
    .map(([name, row]) => [name, {target: row.target, hardGate: row.hardGate, variationBand: row.variationBand, unit: row.unit}]));
}

/** W704: normalise a chapter draft (paragraphs) so the chapter-level loop keeps working on chapter beats. */
function normalizeChapterDraft(generated) {
  if (!Array.isArray(generated?.beats) || !generated.beats.length) throw new Error("chapter draft requires beats[]");
  const beats = generated.beats.map((chapter, index) => {
    if (!Array.isArray(chapter?.paragraphs) || !chapter.paragraphs.length) throw new Error(`chapter ${chapter?.beatId ?? index} requires paragraphs[]`);
    for (const [paragraphIndex, paragraph] of chapter.paragraphs.entries()) {
      if (typeof paragraph?.narration !== "string" || !paragraph.narration.trim()) throw new Error(`chapter ${chapter.beatId} paragraph ${paragraphIndex + 1} requires narration`);
    }
    return {
      ...chapter,
      narration: chapter.paragraphs.map(row => row.narration.trim()).join("\n\n"),
      claimIds: [...new Set(chapter.paragraphs.flatMap(row => Array.isArray(row?.claimIds) ? row.claimIds.map(String) : []))],
      shotBankIds: [...new Set(chapter.paragraphs.flatMap(row => Array.isArray(row?.shotBankIds) ? row.shotBankIds.map(String) : []))],
    };
  });
  if (!generated.structure || typeof generated.structure !== "object") throw new Error("chapter draft requires structure");
  return {...generated, beats};
}

// Prompts carry what the writer needs, not raw ledger records: verified claims (id, wording, sources) and source identities.
// The raw ledger (quoted support excerpts, URLs, locators, notes, unverified rows) made the real EP001 outline prompt exceed the
// 90k-token request ceiling (2026-10-22). Validation still runs against the full research.
export function promptResearch(research) {
  return {
    claims: (research?.claims || []).filter(claim => claim?.status === "verified").map(claim => ({
      id: String(claim.id ?? claim.claimId ?? ""), claim: String(claim.claim ?? claim.text ?? ""),
      ...(claim.safe_wording ? {safe_wording: String(claim.safe_wording)} : {}), sourceIds: Array.isArray(claim.sourceIds) ? claim.sourceIds : [],
    })),
    sources: (research?.sources || []).map(source => ({id: String(source?.id ?? ""), title: String(source?.title ?? ""), publisher: String(source?.publisher ?? ""), tier: String(source?.tier ?? "")})),
  };
}

const SHOT_PROMPT_TEXT_CHARS = 200;
export function promptShotBank(shotBank) {
  const clip = value => { const text = String(value ?? "").replace(/\s+/gu, " ").trim(); return text.length > SHOT_PROMPT_TEXT_CHARS ? `${text.slice(0, SHOT_PROMPT_TEXT_CHARS - 1)}…` : text; };
  return {items: (shotBank?.items || []).map(item => ({...item, title: clip(item?.title), description: clip(item?.description)}))};
}

function promptChapters(beats) {
  return beats.map(beat => ({beatId: beat.beatId, title: beat.title, paragraphs: (beat.paragraphs || []).map(row => ({narration: row.narration, claimIds: row.claimIds, shotBankIds: row.shotBankIds}))}));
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
    if (Array.isArray(beat.paragraphs)) {
      const paragraphs = beat.paragraphs.map((paragraph, index) => {
        if (!Array.isArray(paragraph?.claimIds) || !paragraph.claimIds.length) throw new Error(`draft beat ${beatId} paragraph ${index + 1} requires claimIds[]`);
        if (!Array.isArray(paragraph?.shotBankIds) || !paragraph.shotBankIds.length) throw new Error(`draft beat ${beatId} paragraph ${index + 1} requires shotBankIds[]`);
        const items = paragraph.shotBankIds.map(id => byId.get(String(id)));
        if (items.some(item => !item)) throw new Error(`draft beat ${beatId} paragraph ${index + 1} references an unknown shotBankId`);
        return {...paragraph, shotBankItems: items};
      });
      return {...beat, beatId, shotBankItems, paragraphs};
    }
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
  return wordTokens(text).slice(0, secondsToWordCount(60, channel, benchmark)).join(" ");
}

export function hookWordLimit(channel, benchmark) {
  return Math.floor(Number(channel?.targetWpm) || requireBand(benchmark, "wpm.overall", "p50"));
}

function secondsToWordCount(seconds, channel, benchmark) {
  const wpm = Number(channel?.targetWpm) || requireBand(benchmark, "wpm.overall", "p50");
  if (!finite(wpm) || wpm <= 0) throw new Error("script timing requires a positive target WPM");
  return Math.max(1, Math.floor(wpm * Number(seconds) / 60));
}

function seededLabel(seed, draftIndex, competitorId) {
  const bit = crypto.createHash("sha256").update(`${seed}\0${draftIndex}\0${competitorId}`, "utf8").digest()[0] & 1;
  return bit === 0 ? "A" : "B";
}

const HOOK_DEVICES = Object.freeze(["present-day-stake", "mystery-question", "human-story", "scale-shock", "reversal"]);
const HOOK_CHECK_IDS = Object.freeze([
  "hook.wordsFirst30s.band", "hook.firstQuestionMs.maximum", "hook.promiseCount60s.minimum", "hook.specificsFirst60s.minimum",
  "titleAndHook.noForbiddenTerms", "narration.noNumericNotation", "language.hardBan", "claims.superlativesSupported",
  "originality.competitors", "originality.priorEpisodes", "package-promise-opening",
]);

function containsForbiddenTerm(text, terms) {
  return terms.filter(term => new RegExp(`(?:^|[^\\p{L}\\p{N}])${regexEscape(term)}(?=$|[^\\p{L}\\p{N}])`, "iu").test(text));
}

async function createHookLab({callModel, topicText, outline, audienceBrief, packageBrief, research, benchmark, policy, channel, languagePolicy, competitors, memory, episodeInputs, seed, standards = null}) {
  // The locked opening becomes the hook paragraph, so it must already meet the channel hook number ceiling (spelled-out numbers count).
  const hookNumberCeiling = Number(standards?.metrics?.["script.hook.numberCount"]?.hardGate?.ceiling);
  const system = "You are a documentary hook writer. Produce five distinct, source-grounded openings, each designed to last no more than sixty seconds when spoken. Use only verified claim IDs, write all numbers as spoken words, treat deaths and disasters factually without graphic detail, avoid misleading teases and copied competitor wording, and return only strict JSON.";
  const user = `Write exactly one opening for each device: present-day-stake, mystery-question, human-story, scale-shock, reversal. Return {\"variants\":[{\"device\":\"...\",\"narration\":\"...\",\"claimIds\":[\"...\"]}]} with exactly five variants and no extra keys. Each opening must make sense as the first narration of the approved outline, state the package promise, and pay it off by ${packageBrief?.payoffBySec ?? 60} seconds. Include every package promise term in the opening by that deadline.\n\nAUDIENCE BRIEF:\n${json(audienceBrief)}\n\nPACKAGE BRIEF:\n${json(packageBrief)}\n\nOUTLINE:\n${json(outline)}\n\nTOPIC:\n${topicText}\n\nVERIFIED RESEARCH:\n${json(promptResearch(research))}\n\nCOMPETITOR OPENINGS (for learning, never copying):\n${json(competitors.map(row => ({id: row.id, opening: row.opening || row.transcript})))}`;
  // The prompt states the exact limit the validator applies (2026-10-22 rehearsal: "no more than sixty seconds" alone gave 136-143
  // word openings against a 142-word limit that counts each hyphen-joined part).
  const lengthRule = `

LENGTH: each narration must be at most ${hookWordLimit(channel, benchmark)} words; every hyphen-joined part counts as a word. Aim about ten percent under the limit.${Number.isFinite(hookNumberCeiling) ? ` NUMBERS: each narration may mention at most ${hookNumberCeiling} number (digits or number words such as one, two, ten, hundred, thousand, million all count, including "one" used as a pronoun); convey scale with images and comparisons instead. Within the first thirty words state a physical contradiction and the stake.` : ""}`;
  // The winning opening becomes the hook paragraph verbatim, so it must already meet the channel sentence ceiling too.
  const sentenceMetric = standards?.metrics?.["script.sentenceLengthMaxWords"];
  const hookSentenceCeiling = Number(sentenceMetric?.variationBand?.ceiling ?? sentenceMetric?.hardGate?.ceiling);
  const sentenceRule = Number.isFinite(hookSentenceCeiling) ? ` SENTENCES: no sentence over ${hookSentenceCeiling} words.` : "";
  const verifiedIds = verifiedClaimIds(research);
  const checkVariants = candidate => {
    if (!Array.isArray(candidate.variants) || candidate.variants.length !== HOOK_DEVICES.length) throw new Error("script-hook-variants must return exactly five variants");
    const devices = new Set();
    for (const [index, variant] of candidate.variants.entries()) {
      if (!exactKeys(variant, ["device", "narration", "claimIds"]) || !HOOK_DEVICES.includes(variant.device) || devices.has(variant.device)) {
        throw new Error(`script-hook-variants variant ${index} has an invalid or duplicate device`);
      }
      devices.add(variant.device);
      if (typeof variant.narration !== "string" || !variant.narration.trim() || !Array.isArray(variant.claimIds) || !variant.claimIds.length) {
        throw new Error(`script-hook-variants ${variant.device} requires narration and claimIds[]`);
      }
      if (variant.claimIds.some(id => !verifiedIds.has(String(id)))) throw new Error(`script-hook-variants ${variant.device} contains an unverified claimId`);
      const wordLimit = hookWordLimit(channel, benchmark);
      if (!Number.isFinite(wordLimit) || wordLimit <= 0 || wordTokens(variant.narration).length > wordLimit) {
        throw new Error(`script-hook-variants ${variant.device} exceeds the first-sixty-second opening limit`);
      }
      if (Number.isFinite(hookNumberCeiling) && hookNumberMentions(variant.narration) > hookNumberCeiling) throw new Error(`script-hook-variants ${variant.device} mentions ${hookNumberMentions(variant.narration)} numbers; the channel hook allows at most ${hookNumberCeiling}`);
      const longest = Math.max(0, ...variant.narration.split(/(?<=[.!?])\s+/u).filter(Boolean).map(sentence => wordTokens(sentence).length));
      if (Number.isFinite(hookSentenceCeiling) && longest > hookSentenceCeiling) throw new Error(`script-hook-variants ${variant.device} has a ${longest}-word sentence; the channel limit is ${hookSentenceCeiling}`);
    }
  };
  // One bounded repair: openings that break a deterministic rule are asked again once with the exact refusal.
  let response, refusal = null;
  for (let attempt = 1; ; attempt += 1) {
    const repair = refusal ? `\n\nYour previous openings were refused: ${refusal}. Fix that and return all five.` : "";
    response = parseJson(await callModel("script-hook-variants", {system, user: `${user}${lengthRule}${sentenceRule}${repair}`}), "script-hook-variants");
    try { checkVariants(response); break; }
    catch (error) { if (attempt >= 2) throw error; refusal = error.message; }
  }
  const byDevice = new Map();
  for (const [index, variant] of response.variants.entries()) {
    const score = scoreDraft({
      draft: {draftIndex: 1, title: "", beats: [{beatId: `hook-${variant.device}`, narration: variant.narration, claimIds: variant.claimIds}]},
      benchmark, research, policy, channel, languagePolicy, competitorTexts: competitors, memory,
      packageBrief,
      episodeInputs: {...episodeInputs, hook: variant.narration, chapterTitles: []},
    });
    const checks = score.checks.filter(row => HOOK_CHECK_IDS.includes(row.id));
    const fullOpeningForbiddenTerms = containsForbiddenTerm(variant.narration, forbiddenTerms(policy));
    const sensitiveCheck = checks.find(row => row.id === "titleAndHook.noForbiddenTerms");
    if (sensitiveCheck && fullOpeningForbiddenTerms.length) {
      sensitiveCheck.status = "FAIL";
      sensitiveCheck.actual = [...new Set([...sensitiveCheck.actual, ...fullOpeningForbiddenTerms])];
    }
    const failedHardBan = checks.some(row => row.status !== "PASS" && ["titleAndHook.noForbiddenTerms", "narration.noNumericNotation", "language.hardBan", "claims.superlativesSupported"].includes(row.id));
    const failedOriginality = checks.some(row => row.status !== "PASS" && ["originality.competitors", "originality.priorEpisodes"].includes(row.id));
    const failedPackagePromise = checks.some(row => row.id === "package-promise-opening" && row.status !== "PASS");
    const hookScore = checks.filter(row => row.status === "PASS").length;
    byDevice.set(variant.device, {
      device: variant.device,
      narration: variant.narration.trim(),
      claimIds: [...new Set(variant.claimIds.map(String))],
      checks,
      hookScore,
      ...(failedHardBan || failedOriginality || failedPackagePromise ? {droppedReason: failedHardBan ? "hard-ban" : failedOriginality ? "originality" : "package-promise-opening"} : {}),
    });
  }
  const scoredVariants = HOOK_DEVICES.map(device => byDevice.get(device));
  const survivors = scoredVariants.filter(row => !row.droppedReason);
  const dropped = scoredVariants.filter(row => row.droppedReason);
  if (!survivors.length) throw new Error("script-hook-variants produced no opening that passes hard-ban and originality checks");

  const matches = [];
  const roundRobinPairs = [];
  for (let left = 0; left < survivors.length; left += 1) {
    for (let right = left + 1; right < survivors.length; right += 1) {
      roundRobinPairs.push({matchId: `hook-round-robin-${String(roundRobinPairs.length + 1).padStart(2, "0")}`, left: survivors[left], right: survivors[right]});
    }
  }
  const compareBatch = async (taskMatches, kind) => {
    if (!taskMatches.length) return [];
    const blinded = taskMatches.map(match => {
      const leftLabel = seededLabel(seed, 1, match.matchId);
      const rightLabel = leftLabel === "A" ? "B" : "A";
      return {
        match,
        labels: {left: leftLabel, right: rightLabel},
        prompt: {comparisonId: match.matchId, openings: {
          [leftLabel]: match.left.opening || match.left.narration || match.left.transcript,
          [rightLabel]: match.right.opening || match.right.narration || match.right.transcript,
        }},
      };
    });
    const system = "You are an independent blind pairwise opening reviewer. Compare likely viewer retention without identifying either writer. Return only strict JSON.";
    const user = `For every comparison, select the opening more likely to keep a viewer watching while honoring the fixed package promise and payoff timing. Do not guess identities. Return {\"comparisons\":[{\"comparisonId\":\"<supplied id>\",\"winner\":\"A|B|tie\",\"reason\":\"...\"}]}.\n\nPACKAGE BRIEF:\n${json(packageBrief)}\n\nBLIND COMPARISONS:\n${json(blinded.map(row => row.prompt))}`;
    const result = parseJson(await callModel("script-hook-tournament", {system, user}), "script-hook-tournament");
    if (!Array.isArray(result.comparisons) || result.comparisons.length !== blinded.length) throw new Error("script-hook-tournament must return one comparison result per supplied match");
    const results = new Map();
    for (const row of result.comparisons) {
      const id = String(row?.comparisonId ?? "");
      if (results.has(id) || !["A", "B", "tie"].includes(row?.winner) || typeof row?.reason !== "string" || !row.reason.trim()) {
        throw new Error("script-hook-tournament returned a duplicate or invalid match result");
      }
      results.set(id, row);
    }
    if (blinded.some(row => !results.has(row.match.matchId))) throw new Error("script-hook-tournament omitted a supplied match");
    return blinded.map(({match, labels}) => {
      const verdict = results.get(match.matchId);
      const leftWins = verdict.winner === labels.left;
      const rightWins = verdict.winner === labels.right;
      const record = {
        matchId: match.matchId,
        kind,
        left: match.left.device || match.left.id,
        right: match.right.device || match.right.id,
        labels: {left: labels.left, right: labels.right},
        winnerLabel: verdict.winner,
        result: leftWins ? "left-win" : rightWins ? "right-win" : "tie",
        reason: verdict.reason,
      };
      if (kind === "competitor") record.competitorId = match.right.id;
      return record;
    });
  };
  matches.push(...await compareBatch(roundRobinPairs, "round-robin"));
  const points = new Map(survivors.map(row => [row.device, 0]));
  for (const row of matches) {
    if (row.result === "left-win") points.set(row.left, points.get(row.left) + 2);
    else if (row.result === "right-win") points.set(row.right, points.get(row.right) + 2);
    else { points.set(row.left, points.get(row.left) + 1); points.set(row.right, points.get(row.right) + 1); }
  }
  const deviceOrder = new Map(HOOK_DEVICES.map((device, index) => [device, index]));
  const winner = survivors.slice().sort((left, right) =>
    points.get(right.device) - points.get(left.device) || right.hookScore - left.hookScore || deviceOrder.get(left.device) - deviceOrder.get(right.device)
  )[0];
  for (const [index, competitor] of competitors.entries()) {
    const competitorOpening = competitor.opening || first60Seconds(competitor.transcript, channel, benchmark);
    matches.push(...await compareBatch([{
      matchId: `hook-competitor-${index + 1}`,
      left: winner,
      right: {id: competitor.id, opening: competitorOpening},
    }], "competitor"));
  }
  return {
    variants: survivors,
    dropped,
    matches,
    winner: {device: winner.device, narration: winner.narration, claimIds: winner.claimIds},
  };
}

function normalizeCompetitor(row, index) {
  if (typeof row === "string") return {id: `competitor-${index + 1}`, transcript: row};
  const id = String(row?.id ?? row?.videoId ?? `competitor-${index + 1}`);
  const transcript = String(row?.transcript ?? row?.text ?? "");
  if (!transcript.trim()) throw new Error(`competitor transcript ${id} is empty`);
  const opening = String(row?.opening ?? "");
  return {id, transcript, ...(opening.trim() ? {opening} : {})};
}

export function authorScriptInputIdentity({
  topic, research, shotBank, benchmark, policy, channel, competitorTranscripts = [], languagePolicy,
  memory = null, episodeInputs = {}, audienceInsights, improvementRules, packagingPatterns,
} = {}) {
  const competitors = competitorTranscripts.map(normalizeCompetitor);
  const effectiveMemory = memory
    ? {...memory, episodes: priorEpisodes(memory, episodeInputs?.episode)}
    : memory;
  const identityInputs = {topic, research, shotBank, benchmark, policy, channel, competitors};
  if (languagePolicy !== undefined) Object.assign(identityInputs, {languagePolicy, memory: effectiveMemory, episodeInputs});
  if (audienceInsights !== undefined || improvementRules !== undefined) Object.assign(identityInputs, {audienceInsights, improvementRules});
  if (packagingPatterns !== undefined) {
    if (!packagingPatterns || typeof packagingPatterns.path !== "string" || !/^[a-f0-9]{64}$/iu.test(String(packagingPatterns.sha256 ?? ""))) {
      throw new Error("authorScript packagingPatterns requires path and sha256");
    }
    identityInputs.packagingPatterns = {path: packagingPatterns.path, sha256: packagingPatterns.sha256};
  }
  return hash(compactJson(identityInputs));
}

function checkpointArtifactPath(root, episode, name) {
  if (!root || !/^EP\d{3}$/.test(String(episode ?? "").toUpperCase())) return null;
  return path.join(root, "scripts", String(episode).toUpperCase(), "drafts", name);
}

function readCheckpointArtifact(file, episode, inputIdentitySha256, field) {
  if (!file || !fs.existsSync(file)) return null;
  let record;
  try { record = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`${path.basename(file)} is malformed: ${error.message}`); }
  if (record?.schemaVersion !== 1 || record?.episode !== episode || typeof record?.inputIdentitySha256 !== "string") {
    throw new Error(`${path.basename(file)} has an invalid checkpoint shape`);
  }
  if (record.inputIdentitySha256 !== inputIdentitySha256) return null;
  if (!Object.hasOwn(record, field)) throw new Error(`${path.basename(file)} is missing ${field}`);
  return record[field];
}

function writeCheckpointArtifact(file, episode, inputIdentitySha256, field, value) {
  if (!file) return;
  writeAtomic(file, `${json({schemaVersion: 1, episode, inputIdentitySha256, [field]: value})}\n`);
}

function packagePatternsForPrompt(packagingPatterns) {
  return {
    patterns: packagingPatterns.patterns.map(pattern => ({
      id: pattern.id,
      titleFormula: {
        id: pattern.titleFormula.id,
        structure: pattern.titleFormula.structure,
        maxCharacters: pattern.titleFormula.maxCharacters,
      },
      thumbnailAnatomy: pattern.thumbnailAnatomy,
      maxOutlierScore: Math.max(...pattern.sourceVideos.map(source => Number(source.outlierScore))),
      sourceTitles: pattern.sourceVideos.map(source => source.title),
    })),
    keywords: packagingPatterns.keywordResearch.keywords.map(row => ({keyword: row.keyword, monthlySearches: row.monthlySearches ?? null})),
  };
}

/** Build or resume the measured title/thumbnail promise before outline authoring. */
export async function createPackageBrief({
  callModel, topic, audienceBrief, packagingPatterns, research, root = process.cwd(), episode, inputIdentitySha256,
} = {}) {
  if (typeof callModel !== "function") throw new TypeError("createPackageBrief requires injected callModel(task, {system, user})");
  if (!packagingPatterns || !Array.isArray(packagingPatterns.patterns) || !packagingPatterns.keywordResearch?.keywords) {
    throw new Error("script-package-brief requires validated packaging patterns");
  }
  if (!audienceBrief || typeof audienceBrief.promise !== "string" || typeof audienceBrief.angle !== "string") {
    throw new Error("script-package-brief requires the completed audience brief");
  }
  const file = checkpointArtifactPath(root, episode, "package_brief.json");
  const cached = readCheckpointArtifact(file, episode, inputIdentitySha256, "packageBrief");
  if (cached) return validatePackageBrief(cached, {packagingPatterns, research, requireSha256: true});

  const system = "You are a documentary packaging strategist. Fix the title and thumbnail promise before scripting. Use only the supplied measured title patterns, thumbnail anatomy, outlier evidence, and verified research. Return strict JSON and never invent audience performance guarantees.";
  const supplied = {
    topic,
    audienceBrief: {promise: audienceBrief.promise, angle: audienceBrief.angle},
    verifiedResearchText: verifiedResearchText(research),
    ...packagePatternsForPrompt(packagingPatterns),
  };
  let previousErrors = [];
  let previousResponse = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const user = `Create the fixed package promise that the script opening must state and pay off by payoffBySec. Return exactly {"promise":"...","promiseTerms":["word", "word"],"titleDirections":[{"patternId":"...","formulaId":"...","text":"..."}],"thumbnailConcepts":{"object-hero":{"subject":"...","copyIdea":"two to four words"},"contrast-versus":{"subject":"...","copyIdea":"two to four words"},"text-led-curiosity":{"subject":"...","copyIdea":"two to four words"}},"payoffBySec":45}. Do not return sha256 or any other field. Use two to five distinct single-word promiseTerms, all present as whole words in verified research text. Give three to five titleDirections using supplied pattern and formula IDs; each title must fit its formula's maxCharacters and one hundred characters. Use exactly the three supplied thumbnail concept keys; each subject must be concrete and each copyIdea must be two to four words. payoffBySec must be an integer from twenty through ninety.\n\nTOPIC, AUDIENCE PROMISE/ANGLE, MEASURED PATTERNS AND KEYWORDS:\n${json(supplied)}${attempt ? `\n\nPREVIOUS VALIDATION ERRORS:\n${json(previousErrors)}\n\nPREVIOUS RESPONSE:\n${String(previousResponse ?? "")}` : ""}`;
    const response = await callModel("script-package-brief", {system, user});
    let packageBrief;
    try {
      previousResponse = modelText(response, "script-package-brief");
      const generated = parseJson(previousResponse, "script-package-brief");
      packageBrief = validatePackageBrief(generated, {packagingPatterns, research});
    } catch (error) {
      previousErrors = [String(error?.message || error)];
      if (attempt === 1) throw new Error(`script-package-brief rejected after one retry: ${previousErrors.join("; ")}`);
      continue;
    }
    writeCheckpointArtifact(file, episode, inputIdentitySha256, "packageBrief", packageBrief);
    return packageBrief;
  }
  throw new Error("script-package-brief failed unexpectedly");
}

function validateCompletedDraftRows(rows, {
  inputIdentitySha256, research, shotBank, benchmark, policy, channel, languagePolicy, competitorTexts = [], memory = null, episodeInputs = {}, packageBrief, standards = null,
}) {
  if (!Array.isArray(rows)) throw new TypeError("completedDrafts must be an array");
  const ordered = rows.slice().sort((a, b) => Number(a?.draftIndex) - Number(b?.draftIndex));
  for (let index = 0; index < ordered.length; index += 1) {
    const row = ordered[index];
    if (row?.draftIndex !== index + 1 || !Array.isArray(row.beats) || !row.score || !row.review || !Array.isArray(row.pairwise)) throw new Error("completed draft checkpoints must be contiguous and complete");
    if (row.inputIdentitySha256 && row.inputIdentitySha256 !== inputIdentitySha256) throw new Error("draft checkpoint input identity does not match current authoring inputs");
    const recomputed = scoreDraft({
      draft: {draftIndex: row.draftIndex, title: row.title, beats: row.beats, structure: row.structure},
      benchmark, research, policy, channel, languagePolicy, competitorTexts, memory, episodeInputs, packageBrief, standards,
    });
    if (compactJson(recomputed) !== compactJson(row.score)) throw new Error(`draft ${row.draftIndex} checkpoint score does not match current inputs`);
    attachShotBankItems({title: row.title, beats: row.beats}, shotBank);
  }
  return ordered;
}

export function eligibleDraftsForSelection(drafts, minRevisions = 3, packageBrief) {
  return (Array.isArray(drafts) ? drafts : []).filter(row => {
    if (Number(row?.draftIndex) < 1 + minRevisions) return false;
    // W704: a draft that fails a channel hard standard can never become the package.
    if (row?.score?.checks?.some(item => item?.id === "standards.channelHard" && item.status !== "PASS")) return false;
    if (packageBrief === undefined) return true;
    return row?.score?.checks?.some(item => item?.id === "package-promise-opening" && item.status === "PASS") === true;
  });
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
    // The band a finding cites is the cited check's own target in the score card; bind it from there instead of trusting the
    // reviewer to copy it (2026-10-22 rehearsal: the bulk reviewer left it empty for standards.* checks and copied a term list
    // for claims.superlativesSupported).
    const citedTarget = failedChecks.get(String(finding.failedCheckId)).target;
    finding.benchmark = citedTarget && typeof citedTarget === "object" && !Array.isArray(citedTarget) ? citedTarget : {target: citedTarget};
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
  languagePolicy, memory = null, episodeInputs = {}, audienceInsights, improvementRules, root = process.cwd(),
  minRevisions = 3, maxRevisions = 6, seed = "script-authoring-v1", completedDrafts = [], onDraftComplete = null, packagingPatterns,
  standards = null, researchSlug = null,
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
  const writersRoomEnabled = audienceInsights !== undefined || improvementRules !== undefined;
  if (writersRoomEnabled && (!audienceInsights || typeof improvementRules !== "string" || !improvementRules.trim())) {
    throw new Error("authorScript writers room requires audienceInsights and non-empty improvementRules");
  }
  // Audience insights live under research/channels/<research slug> (channel_project domainStrategy), not the channel id (2026-10-21:
  // the real EP001 A04 refused the channel's insights because this compared them with channel_id).
  if (writersRoomEnabled && !/^[a-z0-9][a-z0-9-]{0,63}$/u.test(String(researchSlug ?? ""))) throw new Error("authorScript requires researchSlug (the channel research slug the audience insights were loaded for)");
  if (writersRoomEnabled) validateAudienceInsights(audienceInsights, researchSlug);
  if (packagingPatterns !== undefined && !writersRoomEnabled) throw new Error("authorScript packagingPatterns requires the audience writers room");
  const inputIdentitySha256 = authorScriptInputIdentity({
    topic, research, shotBank, benchmark, policy, channel, competitorTranscripts: competitors,
    languagePolicy, memory: effectiveMemory, episodeInputs, audienceInsights, improvementRules, packagingPatterns,
  });
  const episode = String(episodeInputs?.episode ?? "").toUpperCase();
  const briefFile = writersRoomEnabled ? checkpointArtifactPath(root, episode, "brief.json") : null;
  const hookLabFile = writersRoomEnabled ? checkpointArtifactPath(root, episode, "hook_lab.json") : null;
  const cachedBrief = writersRoomEnabled ? readCheckpointArtifact(briefFile, episode, inputIdentitySha256, "brief") : null;
  let audienceBrief = null;
  if (writersRoomEnabled) {
    if (cachedBrief) {
      audienceBrief = validateAudienceBrief(cachedBrief, {research, competitors, memory: effectiveMemory, audienceInsights});
    } else {
      const system = "You are the documentary audience editor. Build a concise, evidence-bound audience brief from supplied viewer feedback, competitor openings, and prior episode memory. Never claim research answers a question unless its verified claims are listed. Return only strict JSON.";
      const user = `Return exactly {\"angle\":\"...\",\"promise\":\"...\",\"viewerQuestions\":[{\"question\":\"<exact supplied question>\",\"answerClaimIds\":[\"verified claim id\"]}],\"outOfScope\":[\"<exact supplied unanswered question>\"],\"mistakesToAvoid\":[\"...\"],\"competitorMoves\":[{\"competitorId\":\"...\",\"device\":\"...\",\"whatWorks\":\"...\",\"howWeBeatIt\":\"...\"}],\"priorEpisodeExclusions\":[{\"episode\":\"...\",\"angle\":\"...\",\"coldOpen\":\"...\",\"chapterTitles\":[\"...\"]}],\"mustInclude\":[\"...\"]}. Use each supplied viewer question exactly once: place it in viewerQuestions only when verified research can answer it and list the supporting claim IDs; otherwise place the exact text in outOfScope. Base mistakesToAvoid on corrections and complaints. Include exactly one competitorMoves entry for each competitor ID. Copy priorEpisodeExclusions exactly from the supplied memory projection. Do not add fields.\n\nAUDIENCE FEEDBACK, HUMAN RULES, COMPETITORS, MEMORY, TOPIC, AND VERIFIED RESEARCH:\n${json({
        topic,
        questions: uniqueAudienceQuestions(audienceInsights),
        corrections: audienceInsights.corrections,
        complaints: audienceInsights.complaints,
        praise: audienceInsights.praise,
        topicRequests: audienceInsights.topicRequests,
        improvementRules,
        competitors: competitors.map(row => ({id: row.id, opening: row.opening || row.transcript, transcript: row.transcript})),
        priorEpisodeExclusions: priorEpisodeExclusions(effectiveMemory),
        research,
      })}`;
      audienceBrief = validateAudienceBrief(
        parseJson(await callModel("script-brief", {system, user}), "script-brief"),
        {research, competitors, memory: effectiveMemory, audienceInsights},
      );
      writeCheckpointArtifact(briefFile, episode, inputIdentitySha256, "brief", audienceBrief);
    }
  }
  const packageBrief = packagingPatterns === undefined ? undefined : await createPackageBrief({
    callModel, topic, audienceBrief, packagingPatterns, research, root, episode, inputIdentitySha256,
  });
  const packageBriefPrompt = packageBrief ? `\n\nPACKAGE BRIEF:\n${json(packageBrief)}` : "";
  const packagePromiseInstruction = packageBrief
    ? `The opening must state the package promise and pay it off by ${packageBrief.payoffBySec} seconds; include every promise term by that deadline. `
    : "";
  const savedOutline = completedDrafts[0]?.outline;
  const scoringEpisodeInputs = {...episodeInputs};
  if (!Array.isArray(scoringEpisodeInputs.chapterTitles) && Array.isArray(savedOutline?.beats)) {
    scoringEpisodeInputs.chapterTitles = savedOutline.beats
      .map(beat => beat?.purpose ?? beat?.title ?? beat?.sectionTitle)
      .filter(value => typeof value === "string" && value.trim());
  }
  let drafts = validateCompletedDraftRows(completedDrafts, {
    inputIdentitySha256, research, shotBank, benchmark, policy, channel, languagePolicy,
    competitorTexts: competitors, memory: effectiveMemory, episodeInputs: scoringEpisodeInputs, packageBrief, standards,
  });
  if (drafts.length > maxRevisions + 1) throw new Error("draft checkpoints exceed maxRevisions");

  let outline = drafts[0]?.outline ?? null;
  if (!outline) {
    const system = "You are Claude Opus 5.5, the documentary script architect. Create a source-led, retention-aware outline against the supplied competitor benchmark. Every beat must carry verified claim IDs and real shot-bank IDs. Return only a strict JSON object with beats[].";
    const user = `Create an outline for this topic. The opening must state the package promise and pay it off by ${packageBrief?.payoffBySec ?? "the specified deadline"} seconds; every promise term must appear in the opening. Set a clear narrative progression, open loops with later payoffOf links, a specific re-hook at every later chapter boundary, and a resolved ending. Each later beat must include a rehook string that its draft narration will begin with. Each payoffOf value must name the earlier opener beatId exactly. Return {\"beats\":[{\"beatId\":\"...\",\"purpose\":\"...\",\"claimIds\":[\"...\"],\"shotBankIds\":[\"...\"],\"openLoop\":\"...\",\"payoffOf\":\"...\",\"rehook\":\"...\"}]} with no extra keys. Use the audience brief to answer supported viewer questions and avoid excluded prior-episode material.\n\nAUDIENCE BRIEF:\n${json(audienceBrief)}\n\nPACKAGE BRIEF:\n${json(packageBrief)}\n\nTOPIC:\n${topicText}\n\nBENCHMARK BANDS:\n${json(benchmark.bands)}\n\nVERIFIED RESEARCH:\n${json(promptResearch(research))}\n\nSHOT BANK:\n${json(promptShotBank(shotBank))}`;
    // W704: one outline beat per chapter, exactly the channel's target chapter count (P02 and the standards bind chapters).
    const chapterTarget = targetChapterCount(standards);
    const sentenceMetric = standards?.metrics?.["script.sentenceLengthMaxWords"];
    const maxSentenceWords = Number(sentenceMetric?.variationBand?.ceiling ?? sentenceMetric?.hardGate?.ceiling);
    let outlineUser = chapterTarget ? `${user}\n\nCHAPTERS: return exactly ${chapterTarget} beats, one per chapter, each a distinct stage of the story.` : user;
    if (Number.isFinite(maxSentenceWords)) outlineUser = `${outlineUser}\n\nREHOOKS: every later beat's rehook is ONE sentence of at most ${maxSentenceWords} words (it opens that chapter verbatim). LOOPS: every openLoop is paid off by a later beat whose payoffOf names the opener beatId; leave openLoop empty on a beat whose question no later beat answers.`;
    for (let attempt = 1; ; attempt += 1) {
      // One bounded repair: a refused outline is asked again once with the exact refusal, so a creative reply that breaks a
      // deterministic rule is repaired instead of failing A04 hours later.
      let refusal = null;
      try { outline = validateOutline(parseJson(await callModel("script-outline", {system, user: outlineUser}), "script-outline"), research, shotBank, {maxSentenceWords, requirePaidLoops: Boolean(standards)}); }
      catch (error) { if (attempt >= 2) throw error; refusal = error.message; }
      if (!refusal && (!chapterTarget || outline.beats.length === chapterTarget)) break;
      if (attempt >= 2) throw new Error(`script-outline returned ${outline.beats.length} chapters; the channel standard requires exactly ${chapterTarget}`);
      outlineUser = `${outlineUser}\n\nYour previous outline was refused: ${refusal || `it had ${outline.beats.length} beats; return exactly ${chapterTarget}`}. Fix only that and return the full outline.`;
    }
  }
  if (audienceBrief) outline = {...outline, audienceBrief};
  if (!Array.isArray(scoringEpisodeInputs.chapterTitles)) {
    scoringEpisodeInputs.chapterTitles = outline.beats
      .map(beat => beat?.purpose ?? beat?.title ?? beat?.sectionTitle)
      .filter(value => typeof value === "string" && value.trim());
  }

  let hookLab = null;
  if (writersRoomEnabled) {
    const hookInputIdentitySha256 = hash(`${inputIdentitySha256}\0${compactJson(outline)}`);
    const cachedHookLab = readCheckpointArtifact(hookLabFile, episode, hookInputIdentitySha256, "hookLab");
    if (cachedHookLab) {
      hookLab = cachedHookLab;
      const winner = hookLab?.winner;
      if (!winner || !HOOK_DEVICES.includes(winner.device) || typeof winner.narration !== "string" || !Array.isArray(winner.claimIds) || winner.claimIds.some(id => !verifiedClaimIds(research).has(String(id)))) {
        throw new Error("hook_lab.json has an invalid winning opening");
      }
    } else {
      hookLab = await createHookLab({
        callModel, topicText, outline, audienceBrief, packageBrief, research, benchmark, policy, channel, languagePolicy,
        competitors, memory: effectiveMemory, episodeInputs: scoringEpisodeInputs, seed, standards,
      });
      writeCheckpointArtifact(hookLabFile, episode, hookInputIdentitySha256, "hookLab", hookLab);
    }
    if (drafts[0]) assertDraftStartsWithHook(drafts[0].beats, hookLab.winner);
  }

  let plateauStreak = 0;
  for (let index = 1; index < drafts.length; index += 1) {
    const gain = Number(drafts[index].score.score) - Number(drafts[index - 1].score.score);
    plateauStreak = gain < 2 ? plateauStreak + 1 : 0;
  }
  // W704: with channel standards the draft is chapters of paragraph beats plus a declared retention structure.
  const chapterMode = Boolean(standards);
  const draftReturn = chapterMode
    ? `Return ${CHAPTER_DRAFT_SHAPE} with no extra keys. ${CHAPTER_DRAFT_RULES}${rehookSpacingRule(standards, channel)}`
    : 'Return {"title":"...","beats":[{"beatId":"...","narration":"...","claimIds":["..."],"shotBankIds":["..."]}]} with no extra keys.';
  const standardsBrief = chapterMode ? `\n\nCHANNEL HARD STANDARDS:\n${json(chapterStandardsBrief(standards))}` : "";
  let stopReason = drafts.at(-1)?.stopReason || null;
  const maximumDraftIndex = maxRevisions + 1;
  while (!stopReason && drafts.length < maximumDraftIndex) {
    const draftIndex = drafts.length + 1;
    let generated;
    let authoringTask;
    let authorPrompt;
    let draftPass = null;
    if (draftIndex === 1) {
      authoringTask = "script-draft";
      const system = "You are Claude Opus 5.5, the documentary script author. Write a complete, engaging, source-grounded narration. Use numbers, dates, measurements, and percentages only as spoken words. Every beat must use verified claim IDs and shot-bank IDs. Return only strict JSON.";
      draftPass = hookLab ? "locked-hook" : "initial";
      authorPrompt = `Write draft one from this outline. Match the benchmark pacing and target length, keep the first moments compelling, and preserve factual precision. ${packagePromiseInstruction}${draftReturn} The first narration must begin verbatim with the winning hook-lab opening; keep all of its verified claim IDs in the first beat. The audience brief is binding for every beat.\n\nAUDIENCE BRIEF:\n${json(audienceBrief)}${packageBriefPrompt}\n\nLOCKED COLD OPEN:\n${json(hookLab?.winner ?? null)}\n\nTOPIC:\n${topicText}\n\nOUTLINE:\n${json(outline)}\n\nVERIFIED RESEARCH:\n${json(promptResearch(research))}\n\nSHOT BANK:\n${json(promptShotBank(shotBank))}\n\nCHANNEL TARGETS:\n${json(channel)}\n\nBENCHMARK BANDS:\n${json(benchmark.bands)}${standardsBrief}`;
      generated = parseJson(await callModel(authoringTask, {system, user: authorPrompt}), authoringTask);
    } else {
      authoringTask = "script-revise";
      const prior = drafts.at(-1);
      const revisionNumber = draftIndex - 1;
      const structuralChecks = writersRoomEnabled ? outlineStructureChecks(outline, prior.beats, benchmark, channel) : [];
      const passChecks = [...prior.score.checks, ...structuralChecks];
      const pass = selectRevisionPass(revisionNumber, passChecks);
      draftPass = pass.id;
      const failedChecks = failedChecksForPass(passChecks, pass.id);
      const relevantCheckIds = new Set(failedChecks.map(row => row.id));
      const reviewFindings = prior.review.findings.filter(row => relevantCheckIds.has(row.failedCheckId));
      const pairwiseReasons = prior.pairwise.map(row => ({competitorId: row.competitorId, result: row.result, reason: row.reason}));
      const system = `You are Claude Opus 5.5 revising a documentary script for the ${pass.name} specialist pass. ${pass.instructions} Keep every factual claim within the verified ledger and every beat tied to existing shot-bank IDs. Return only strict JSON.`;
      authorPrompt = `Revise draft ${prior.draftIndex} into draft ${draftIndex} for pass ${pass.id} (${pass.name}). Resolve only this pass's failed checks and its independent findings, use pairwise reasons as context, and do not add unsupported claims. ${packagePromiseInstruction}${draftReturn}\n\nAUDIENCE BRIEF:\n${json(audienceBrief)}${packageBriefPrompt}\n\nFAILED CHECKS FOR THIS PASS ONLY:\n${json(failedChecks)}\n\nINDEPENDENT FINDINGS FOR THIS PASS ONLY:\n${json(reviewFindings)}\n\nBLIND PAIRWISE REASONS:\n${json(pairwiseReasons)}\n\nLOCKED COLD OPEN REFERENCE:\n${json(hookLab?.winner ?? null)}\n\nCURRENT DRAFT:\n${json(chapterMode ? {title: prior.title, structure: prior.structure, beats: promptChapters(prior.beats)} : {title: prior.title, beats: prior.beats})}\n\nOUTLINE:\n${json(outline)}\n\nVERIFIED RESEARCH:\n${json(promptResearch(research))}\n\nSHOT BANK:\n${json(promptShotBank(shotBank))}\n\nCHANNEL TARGETS AND BENCHMARK BANDS:\n${json({channel, bands: benchmark.bands})}${standardsBrief}`;
      generated = parseJson(await callModel(authoringTask, {system, user: authorPrompt}), authoringTask);
    }

    if (chapterMode) generated = normalizeChapterDraft(generated);
    const beats = attachShotBankItems(generated, shotBank);
    if (beats.length !== outline.beats.length || beats.some((beat, beatIndex) => beat.beatId !== String(outline.beats[beatIndex]?.beatId))) {
      throw new Error(`draft ${draftIndex} beat order must preserve the approved outline`);
    }
    if (draftIndex === 1 && hookLab) assertDraftStartsWithHook(beats, hookLab.winner);
    const structuralChecks = writersRoomEnabled ? outlineStructureChecks(outline, beats, benchmark, channel) : undefined;
    const score = scoreDraft({
      draft: {draftIndex, title: generated.title, beats, structure: generated.structure}, benchmark, research, policy, channel,
      languagePolicy, competitorTexts: competitors, memory: effectiveMemory, episodeInputs: scoringEpisodeInputs, packageBrief, standards,
    });
    const text = buildScriptText(generated.title, beats);
    const independentSystem = "You are an independent script reviewer. Do not rewrite. Rank findings by expected viewer-retention impact, cite the exact failed check and the relevant benchmark band, and distinguish factual or policy issues. Return only strict JSON.";
    const independentUser = `Review draft ${draftIndex}. Return {\"findings\":[{\"rank\":1,\"retentionImpact\":\"high|medium|low\",\"failedCheckId\":\"...\",\"benchmark\":{},\"reason\":\"...\",\"recommendedChange\":\"...\"}],\"summary\":\"...\"}. Every finding must cite a failed check; use an empty findings array when none fail. The benchmark of a finding is the cited check's own target in the score card.\n\nSCORE CARD:\n${json(score)}\n\nBENCHMARK BANDS:\n${json(benchmark.bands)}\n\nDRAFT:\n${text}`;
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
    const routeNames = {
      authoring: authoringTask,
      independentReview: "script-independent-review",
      pairwiseReview: "script-pairwise-review",
      ...(packageBrief ? {packageBrief: "script-package-brief"} : {}),
      ...(writersRoomEnabled ? {brief: "script-brief", hookVariants: "script-hook-variants", hookTournament: "script-hook-tournament"} : {}),
    };
    const row = {
      draftIndex,
      pass: draftPass,
      ...(structuralChecks ? {structureChecks: structuralChecks} : {}),
      title: generated.title.trim(),
      ...(chapterMode ? {structure: generated.structure} : {}),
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
    // W704: a plateau never stops the room while a channel hard standard still fails (the draft could not be selected).
    else if (revisions >= minRevisions && plateauStreak >= 2 && !score.checks.some(item => item.id === "standards.channelHard" && item.status !== "PASS")) row.stopReason = "score-plateau-after-minimum";
    else if (draftIndex === maximumDraftIndex) row.stopReason = "max-revisions-reached";
    drafts.push(row);
    if (typeof onDraftComplete === "function") await onDraftComplete(row);
    stopReason = row.stopReason || null;
  }
  if (!stopReason) stopReason = "max-revisions-reached";
  const eligible = eligibleDraftsForSelection(drafts, minRevisions, packageBrief);
  const hardFailures = drafts.at(-1)?.score?.checks?.filter(item => item.id.startsWith("standards.") && item.status !== "PASS").map(item => `${item.id}: ${JSON.stringify(item.actual).slice(0, 200)}`) || [];
  if (!eligible.length && hardFailures.length) throw new Error(`authorScript produced no draft that meets the channel hard standards after ${drafts.length} drafts: ${hardFailures.join("; ")}`);
  if (!eligible.length) throw new Error(packageBrief
    ? "authorScript produced no revised draft that delivers every package promise term within the payoff window"
    : "authorScript did not produce the required minimum revisions");
  const finalDraft = eligible.reduce((best, row) => row.score.score >= best.score.score ? row : best);
  // Typed anchors are extracted for the package beats writeP01Package will emit (a chapter draft's paragraphs) and keyed by
  // their package beat id.
  const anchorBeats = isChapterDraft(finalDraft.beats) ? flattenChapterDraft(finalDraft.beats, {targetWpm: Number(channel?.targetWpm) || 150}) : finalDraft.beats;
  const typedAnchors = Object.fromEntries((await attachTypedAnchors({beats: anchorBeats, research, callModel})).map(beat => [String(beat.id ?? beat.beatId), beat.anchors]));
  const final = {...finalDraft, typedAnchors, ...(packageBrief ? {packageBrief} : {}), authoringDrafts: drafts.map(row => ({...row, outline: undefined}))};
  return {drafts, final, stopReason, episodeInputs: scoringEpisodeInputs, audienceBrief, packageBrief, hookLab, inputIdentitySha256};
}

export const TYPED_ANCHOR_FIELDS = ["orgs", "people", "places", "dates", "objects", "actions"];
const anchorStem = token => token.replace(/(?:ing|ed|es|s)$/u, "").slice(0, 5);
const anchorTokens = value => String(value ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/gu, "").toLowerCase().replace(/[^a-z0-9]+/gu, " ").trim().split(" ").filter(Boolean);
// A label is grounded when every content word (4+ characters, compared by a light stem: -ing/-ed/-es/-s removed, first five letters, so "poured"/"pouring" match)
// occurs in the beat narration or its cited claims. Dates also need a four-digit year that the cited claims state (narration
// spells numbers as words; P01 binds dates by year).
export function groundTypedAnchors(raw, {narration, claimText}) {
  const vocabulary = new Set([...anchorTokens(narration), ...anchorTokens(claimText)].filter(token => token.length >= 4).map(anchorStem));
  const claimYears = new Set(String(claimText ?? "").match(/\b[12]\d{3}\b/gu) || []);
  const grounded = {}, rejected = [];
  for (const field of TYPED_ANCHOR_FIELDS) {
    grounded[field] = [];
    for (const label of Array.isArray(raw?.[field]) ? raw[field] : []) {
      const text = typeof label === "string" ? label.trim() : "";
      const words = anchorTokens(text).filter(token => token.length >= 4 && !/^\d+$/u.test(token));
      const years = text.match(/\b[12]\d{3}\b/gu) || [];
      const ok = text.length > 0 && text.length <= 80 && (field === "dates" ? years.length > 0 && years.every(year => claimYears.has(year)) : words.length > 0 && words.every(token => vocabulary.has(anchorStem(token))));
      if (ok && !grounded[field].includes(text) && grounded[field].length < 6) grounded[field].push(text); else if (!ok) rejected.push({field, label: text});
    }
  }
  return {anchors: grounded, rejected};
}

// Typed visual-search anchors per beat (who, where, when, what, action), extracted from the final narration and the beat's
// cited claims in chunks and grounded by groundTypedAnchors. P01 binds them as entity/place/date/action context and inherits
// gaps from the nearest anchored beat, so the episode must carry at least one of each kind.
export async function attachTypedAnchors({beats, research, callModel, chunkSize = 12}) {
  const claimsById = new Map((research?.claims || []).map(claim => [String(claim.id ?? claim.claimId), claim]));
  const claimTextFor = beat => (Array.isArray(beat.claimIds) ? beat.claimIds : []).map(id => claimsById.get(String(id))).filter(Boolean).map(claim => [claim.claim, claim.text, claim.safe_wording, claim.safeWording].filter(value => typeof value === "string" && value).join(" ")).join(" ");
  const system = "You extract typed visual-search anchors for documentary beats. Use only people, organizations, places, dated events, physical objects and on-screen actions that the beat narration or its cited claims state. Never invent or generalize. Return JSON only.";
  const result = [];
  for (let start = 0; start < beats.length; start += chunkSize) {
    const chunk = beats.slice(start, start + chunkSize);
    const rows = chunk.map(beat => ({beatId: String(beat.id ?? beat.beatId), narration: beat.narration, citedClaims: claimTextFor(beat)}));
    const user = JSON.stringify({instructions: "Return {\"beats\":[{\"beatId\":\"...\",\"orgs\":[],\"people\":[],\"places\":[],\"dates\":[],\"objects\":[],\"actions\":[]}]} with exactly one row per input beat, in input order. Each list holds up to six short labels (80 characters max). dates must include the four-digit year from the cited claims (for example \"June 1933\"). actions are short verb phrases for what happens on screen. Leave a list empty when the beat states nothing of that kind.", beats: rows});
    const parsed = parseJson(await callModel("script-anchors", {system, user}), "script-anchors");
    const answered = Array.isArray(parsed?.beats) ? parsed.beats : [];
    if (answered.length !== rows.length || answered.some((row, index) => String(row?.beatId) !== rows[index].beatId)) throw new Error(`script-anchors returned ${answered.length} rows for beats ${rows[0].beatId}..${rows.at(-1).beatId} (expected the same beat IDs in order)`);
    chunk.forEach((beat, index) => result.push({...beat, anchors: groundTypedAnchors(answered[index], {narration: beat.narration, claimText: rows[index].citedClaims}).anchors}));
  }
  const missing = [["places"], ["dates"], ["actions"], ["orgs", "people", "objects"]].filter(fields => !result.some(beat => fields.some(field => beat.anchors[field].length))).map(fields => fields.join("/"));
  if (missing.length) throw new Error(`typed-anchor pass found no grounded ${missing.join(", ")} anywhere in the episode; P01 cannot bind that context`);
  return result;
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
  const visualAnchors = Array.isArray(beat.visualAnchors) ? beat.visualAnchors : [...new Set(shotItems.flatMap(item => Array.isArray(item.visualAnchors)
    ? item.visualAnchors
    : [item.visualAnchor ?? item.title ?? item.label ?? item.id, ...(Array.isArray(item.matchedTerms) ? item.matchedTerms : [])]).filter(value => typeof value === "string" && value.trim()))];
  // Without item-level query families, a beat's search seeds are the archive terms that matched its cited items plus those
  // items' own titles (they describe the real media), cleaned and capped (2026-10-22 rehearsal: matchedTerms alone gave one).
  const cleanTitle = value => String(value ?? "").replace(/\.(?:jpe?g|png|gif|tiff?|webm|mp4|ogv|pdf)$/iu, "").replace(/["“”]/gu, "").replace(/\s+/gu, " ").trim().slice(0, 90).trim();
  const queryFamilies = Array.isArray(beat.queryFamilies) ? beat.queryFamilies : [...new Set(shotItems.flatMap(item => Array.isArray(item.queryFamilies) ? item.queryFamilies : Array.isArray(item.searchFamilies) ? item.searchFamilies
    : [...(Array.isArray(item.matchedTerms) ? item.matchedTerms : []), cleanTitle(item.title)]).filter(value => typeof value === "string" && value.trim()))];
  // Typed anchors come only from the grounded typed-anchor pass (attachTypedAnchors). The old fallback (shot-bank file titles as
  // "objects", every other kind empty) silently starved P01: EP001 2026-10-22 had no place, date or action anywhere.
  const anchors = beat.anchors && typeof beat.anchors === "object" && !Array.isArray(beat.anchors) ? beat.anchors : null;
  if (!anchors || TYPED_ANCHOR_FIELDS.some(field => !Array.isArray(anchors[field]))) throw new Error(`final beat ${id} has no typed anchors from the typed-anchor pass`);
  const visualIntent = String(beat.visualIntent ?? shotItems.map(item => item.visualIntent || item.description || cleanTitle(item.title) || item.label || "").filter(Boolean).join("; ")).trim();
  const wpm = Number(channel?.targetWpm);
  const approxDurationSec = Number(beat.approxDurationSec) > 0 ? Number(beat.approxDurationSec) : wordTokens(narration).length * 60 / (finite(wpm) && wpm > 0 ? wpm : 150);
  if (!visualIntent || visualAnchors.length < 2 || queryFamilies.length < 2) throw new Error(`final beat ${id} lacks P01 visual intent, two visual anchors, or two query families`);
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
// Research questions A02 could not verify (evidence_research.json results not "verified"). The script cites only verified
// claims, so these are recorded gaps carried visibly into sources.json (W703), never narration.
function unresolvedEvidenceQueries(root, episode) {
  const file = path.join(root, "research", episode, "evidence_research.json");
  if (!fs.existsSync(file)) return [];
  const research = JSON.parse(fs.readFileSync(file, "utf8"));
  return (research.results || []).filter(row => row?.status !== "verified").map(row => ({
    queryId: String(row?.queryId || row?.item?.id || ""), status: String(row?.status || "unresolved"), reason: String(row?.reason || ""),
  })).filter(row => row.queryId);
}

export function writeP01Package({root = process.cwd(), episode, final, research, channel, episodeInputs = {}, shotBankItems = null} = {}) {
  const normalizedEpisode = String(episode ?? "").toUpperCase();
  if (!/^EP\d{3}$/.test(normalizedEpisode)) throw new Error("writeP01Package requires episode EP###");
  if (!final || typeof final !== "object" || !Array.isArray(final.beats) || final.beats.length === 0) throw new Error("writeP01Package requires a selected final draft with beats[]");
  if (!research || !Array.isArray(research.sources) || !Array.isArray(research.claims)) throw new Error("writeP01Package requires research.sources[] and claims[]");
  if (Number(final.draftIndex) < 4) throw new Error("writeP01Package refuses draft one and requires a draft after at least three revisions");
  const dir = path.join(root, "scripts", normalizedEpisode);
  const metadataFile = path.join(root, "metadata", normalizedEpisode, "youtube.md");
  const title = String(final.title ?? "").trim();
  if (!title) throw new Error("final script title is missing");
  // W704: a chapter draft becomes paragraph-level package beats (sectionStart on each chapter's first paragraph), and its
  // declared retention structure is written as the authored structure declaration the package gate binds.
  const chapterDraft = isChapterDraft(final.beats);
  const packageBeats = chapterDraft ? flattenChapterDraft(final.beats, {targetWpm: Number(channel?.targetWpm) || 150}) : final.beats;
  // Package beats take their visual seeds from the full A03 shot bank (matchedTerms = the archive search terms that found each
  // item); the draft cites items by id from the slim prompt bank (2026-10-22 rehearsal: no beat had two query families).
  // A06/P01 typed anchors come from authorScript's grounded typed-anchor pass (final.typedAnchors); a direct caller may supply
  // beat.anchors itself. A pass result that misses a package beat leaves it without anchors, and p01Beat fails closed.
  const anchoredBeats = final.typedAnchors ? packageBeats.map(beat => ({...beat, anchors: final.typedAnchors[String(beat.id ?? beat.beatId)]})) : packageBeats;
  const fullItems = new Map((shotBankItems ? shotRows(shotBankItems) : []).map(item => [String(item.id ?? item.shotBankId), item]));
  const enriched = fullItems.size ? anchoredBeats.map(beat => ({...beat, shotBankItems: (beat.shotBankItems || (beat.shotBankIds || []).map(id => ({id}))).map(item => ({...fullItems.get(String(item.id ?? item.shotBankId)), ...item, matchedTerms: fullItems.get(String(item.id ?? item.shotBankId))?.matchedTerms ?? item.matchedTerms}))})) : anchoredBeats;
  const beats = enriched.map((beat, index) => p01Beat(beat, index, research, channel));
  if (chapterDraft) {
    if (!final.structure) throw new Error("writeP01Package chapter draft requires its declared structure");
    writeAtomic(path.join(dir, "structure.json"), `${json(structureDeclaration(final.structure, {episode: normalizedEpisode}))}
`);
  }
  const text = !chapterDraft && typeof final.text === "string" && /^\s*(?:#\s|title\s*:)/i.test(final.text)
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
    unresolvedEvidenceQueries: unresolvedEvidenceQueries(root, normalizedEpisode),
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
  let packageBrief = null;
  if (final.packageBrief !== undefined) {
    const {sha256, ...fields} = final.packageBrief || {};
    if (!exactKeys(final.packageBrief, ["promise", "promiseTerms", "titleDirections", "thumbnailConcepts", "payoffBySec", "sha256"]) || !/^[a-f0-9]{64}$/iu.test(String(sha256 ?? "")) || sha256 !== hash(canonicalJson(fields))) {
      throw new Error("P01 authoring_manifest packageBrief has an invalid canonical sha256");
    }
    packageBrief = final.packageBrief;
  }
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
    ...(packageBrief ? {packageBrief} : {}),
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
