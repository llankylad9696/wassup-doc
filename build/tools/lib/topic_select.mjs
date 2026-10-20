import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {summarizePull} from "./archive_pull.mjs";

const TOOL_VIDIQ_KEYWORDS = "mcp__claude_ai_VidIQ__vidiq_keyword_research";
const TOOL_VIDIQ_OUTLIERS = "mcp__claude_ai_VidIQ__vidiq_outliers";
const TOOL_NEXLEV_OUTLIERS = "mcp__claude_ai_Nexlev__faceless_outliers_videos";
const DAY_MS = 24 * 60 * 60 * 1000;

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const finiteOrNull = value => typeof value === "number" && Number.isFinite(value) ? value : null;
const textOrNull = value => typeof value === "string" && value.trim() ? value.trim() : null;
const normalizedKeyword = value => typeof value === "string" ? value.trim().toLocaleLowerCase("en") : "";

function citationFor(file, bytes) {
  const absolute = path.resolve(file);
  return {
    path: path.relative(process.cwd(), absolute).replaceAll("\\", "/") || path.basename(absolute),
    sha256: sha256(bytes),
  };
}

function jsonFilesUnder(directory) {
  const absolute = path.resolve(directory);
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isDirectory()) {
    throw new Error(`research directory is missing or not a directory: ${directory}`);
  }
  const found = [];
  const visit = current => {
    for (const entry of fs.readdirSync(current, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith(".json")) found.push(file);
    }
  };
  visit(absolute);
  return found;
}

function extractJsonObject(value, label) {
  const source = String(value ?? "");
  const start = source.indexOf("{");
  if (start < 0) throw new Error(`${label} has no JSON object`);
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return JSON.parse(source.slice(start, index + 1));
    }
  }
  throw new Error(`${label} has an incomplete JSON object`);
}

function normalizeKeywordRow(row) {
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  return {
    ...row,
    keyword: textOrNull(row.keyword),
    overall: finiteOrNull(row.overall),
    volume: finiteOrNull(row.volume),
    competition: finiteOrNull(row.competition),
    estimatedMonthlySearch: finiteOrNull(row.estimatedMonthlySearch),
    searchDemandGrowthPct: finiteOrNull(row.searchDemandGrowthPct),
  };
}

function mergeKeywordResearch(keywords, payload) {
  const seed = normalizeKeywordRow(payload.seedKeyword);
  if (!seed?.keyword) return;
  const key = normalizedKeyword(seed.keyword);
  const related = Array.isArray(payload.relatedKeywords)
    ? payload.relatedKeywords.map(normalizeKeywordRow).filter(row => row?.keyword)
    : [];
  let record = keywords.get(key);
  if (!record) {
    record = {seedKeyword: seed, relatedKeywords: [], sourceFiles: []};
    keywords.set(key, record);
  } else if (finiteOrNull(seed.overall) !== null &&
    (finiteOrNull(record.seedKeyword.overall) === null || seed.overall > record.seedKeyword.overall)) {
    record.seedKeyword = seed;
  }
  for (const row of related) {
    const rowKey = normalizedKeyword(row.keyword);
    const existingIndex = record.relatedKeywords.findIndex(item => normalizedKeyword(item.keyword) === rowKey);
    if (existingIndex < 0) record.relatedKeywords.push(row);
    else {
      const current = record.relatedKeywords[existingIndex];
      if (finiteOrNull(row.overall) !== null &&
        (finiteOrNull(current.overall) === null || row.overall > current.overall)) record.relatedKeywords[existingIndex] = row;
    }
  }
  record.relatedKeywords.sort((a, b) => normalizedKeyword(a.keyword).localeCompare(normalizedKeyword(b.keyword)));
}

function isoFromEpochSeconds(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const date = new Date(value * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function isoFromDate(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function normalizeVidIqOutlier(video, keyword) {
  const breakoutScore = finiteOrNull(video?.breakoutScore);
  if (breakoutScore !== null && breakoutScore < 0) throw new Error("vidIQ outlier breakoutScore cannot be negative");
  return {
    source: "vidiq",
    keyword: textOrNull(keyword),
    videoId: textOrNull(video?.videoId),
    title: textOrNull(video?.videoTitle),
    publishedAt: isoFromEpochSeconds(video?.videoPublishedAt),
    views: finiteOrNull(video?.viewCount),
    subs: finiteOrNull(video?.subscriberCount),
    breakoutScore,
    durationS: finiteOrNull(video?.videoDuration),
  };
}

function normalizeNexLevOutlier(video, keyword) {
  const breakoutScore = finiteOrNull(video?.outlierScore);
  if (breakoutScore !== null && breakoutScore < 0) throw new Error("NexLev outlier outlierScore cannot be negative");
  return {
    source: "nexlev",
    keyword: textOrNull(keyword),
    videoId: textOrNull(video?.videoId),
    title: textOrNull(video?.videoTitle),
    publishedAt: isoFromDate(video?.videoPublishedAt),
    views: finiteOrNull(video?.videoViews) ?? finiteOrNull(video?.avgViews),
    subs: finiteOrNull(video?.channelSubCount),
    breakoutScore,
    durationS: finiteOrNull(video?.videoLengthSeconds),
  };
}

function parseKeywordResult(result, file) {
  if (typeof result !== "string") throw new Error(`vidIQ keyword result must be text: ${file}`);
  const marker = /^\s*Keyword data \(JSON\):\s*$/m;
  const match = marker.exec(result);
  if (!match) throw new Error(`vidIQ keyword result is missing "Keyword data (JSON):": ${file}`);
  return extractJsonObject(result.slice(match.index + match[0].length), `vidIQ keyword result ${file}`);
}

function parseOutlierList(value, file) {
  if (!Array.isArray(value?.videos)) throw new Error(`outlier result is missing its videos array: ${file}`);
  return value.videos;
}

/** Read verbatim ResearchToolResultV1 files without changing or normalizing their stored bytes. */
export function readResearchResults(dirs = []) {
  if (!Array.isArray(dirs)) throw new TypeError("research directories must be an array");
  const files = [...new Set(dirs.flatMap(jsonFilesUnder))].sort((a, b) => a.localeCompare(b));
  const keywords = new Map();
  const outliers = [];
  const inputs = [];
  const unknownTools = [];
  const providerErrors = [];

  for (const file of files) {
    const bytes = fs.readFileSync(file);
    let envelope;
    try { envelope = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")); }
    catch (error) { throw new Error(`invalid research JSON ${file}: ${error.message}`); }
    if (envelope?.schemaVersion !== "ResearchToolResultV1") continue;
    const citation = citationFor(file, bytes);
    inputs.push(citation);
    // A tool call that returned a provider refusal (e.g. NexLev "RATE LIMIT EXCEEDED") carries no data: record it, never parse it.
    if (typeof envelope.result === "string" && /^\s*(RATE LIMIT EXCEEDED|ERROR\b|Error:)/i.test(envelope.result)) {
      providerErrors.push({tool: textOrNull(envelope.tool), path: citation.path, message: envelope.result.trim().split(/\r?\n/)[0].slice(0, 200)});
      continue;
    }

    if (envelope.tool === TOOL_VIDIQ_KEYWORDS) {
      const payload = parseKeywordResult(envelope.result, file);
      mergeKeywordResearch(keywords, payload);
    } else if (envelope.tool === TOOL_VIDIQ_OUTLIERS) {
      const payload = envelope.result;
      for (const video of parseOutlierList(payload, file)) {
        outliers.push(normalizeVidIqOutlier(video, payload.keyword ?? envelope.input?.keyword));
      }
    } else if (envelope.tool === TOOL_NEXLEV_OUTLIERS) {
      const payload = typeof envelope.result === "string"
        ? extractJsonObject(envelope.result, `NexLev result ${file}`)
        : envelope.result;
      const keyword = payload?.keyword ?? envelope.input?.query;
      for (const video of parseOutlierList(payload, file)) outliers.push(normalizeNexLevOutlier(video, keyword));
    } else {
      unknownTools.push({tool: textOrNull(envelope.tool), path: citation.path});
    }
  }

  return {keywords, outliers, inputs: sortCitations(inputs), unknownToolCount: unknownTools.length, unknownTools, providerErrors};
}

function sortCitations(citations) {
  const byPath = new Map();
  for (const citation of citations || []) {
    if (!citation || typeof citation.path !== "string" || typeof citation.sha256 !== "string") continue;
    byPath.set(`${citation.path}\0${citation.sha256}`, {path: citation.path, sha256: citation.sha256});
  }
  return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path) || a.sha256.localeCompare(b.sha256));
}

function citationsFor({candidate, research, pull, policy}) {
  return sortCitations([
    ...(Array.isArray(research?.inputs) ? research.inputs : []),
    ...(Array.isArray(candidate?.inputs) ? candidate.inputs : []),
    ...(candidate?.inputCitation ? [candidate.inputCitation] : []),
    ...(Array.isArray(pull?.inputs) ? pull.inputs : []),
    ...(pull?.inputCitation ? [pull.inputCitation] : []),
    ...(Array.isArray(policy?.inputs) ? policy.inputs : []),
    ...(policy?.inputCitation ? [policy.inputCitation] : []),
  ]);
}

function keywordRows(research) {
  const rows = [];
  const source = research?.keywords;
  if (source instanceof Map) {
    for (const record of source.values()) {
      if (record?.seedKeyword) rows.push(record.seedKeyword);
      if (Array.isArray(record?.relatedKeywords)) rows.push(...record.relatedKeywords);
    }
  } else if (Array.isArray(source)) rows.push(...source);
  return rows;
}

function demandFor(candidate, research) {
  const requested = Array.isArray(candidate.keywords) ? candidate.keywords : [];
  const wanted = new Set(requested.map(normalizedKeyword).filter(Boolean));
  const options = keywordRows(research).filter(row => wanted.has(normalizedKeyword(row?.keyword)) && finiteOrNull(row?.overall) !== null);
  options.sort((a, b) => b.overall - a.overall || normalizedKeyword(a.keyword).localeCompare(normalizedKeyword(b.keyword)));
  const best = options[0];
  if (!best) return {keyword: null, overall: null, growthPct: null, score: null};
  const growthPct = finiteOrNull(best.searchDemandGrowthPct);
  const factor = growthPct === null ? 1 : 1 + Math.max(-50, Math.min(50, growthPct)) / 200;
  return {
    keyword: best.keyword,
    overall: best.overall,
    growthPct,
    score: best.overall * factor,
  };
}

function matchingOutliers(candidate, research) {
  const keywords = Array.isArray(candidate.keywords) ? candidate.keywords.map(normalizedKeyword).filter(Boolean) : [];
  const outlierKeywords = new Set((Array.isArray(candidate.outlierKeywords) ? candidate.outlierKeywords : []).map(normalizedKeyword).filter(Boolean));
  return (Array.isArray(research?.outliers) ? research.outliers : []).filter(outlier => {
    const keywordMatch = outlierKeywords.has(normalizedKeyword(outlier?.keyword));
    const title = normalizedKeyword(outlier?.title);
    const titleMatch = keywords.some(keyword => title.includes(keyword));
    return keywordMatch || titleMatch;
  });
}

function median(values) {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

function policyTerms(policy) {
  const sensitive = policy?.sensitive ?? policy?.defaults?.sensitive;
  const terms = sensitive?.titleThumbnailForbiddenTerms;
  if (!Array.isArray(terms) || terms.some(term => typeof term !== "string" || !term.trim())) {
    throw new Error("policy is missing sensitive.titleThumbnailForbiddenTerms");
  }
  return terms;
}

function termPattern(term) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}_])${escaped}($|[^\\p{L}\\p{N}_])`, "iu");
}

function normalizedNow(now) {
  const date = now instanceof Date ? new Date(now.getTime()) : new Date(now ?? Date.now());
  if (Number.isNaN(date.getTime())) throw new Error("now must be a valid ISO date or Date");
  return date;
}

function validateCandidate(candidate) {
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) throw new TypeError("candidate must be an object");
  if (typeof candidate.id !== "string" || !candidate.id.trim()) throw new Error("candidate requires a nonempty id");
  if (typeof candidate.title !== "string" || !candidate.title.trim()) throw new Error(`candidate ${candidate.id} requires a nonempty title`);
  for (const field of ["keywords", "outlierKeywords"]) {
    if (candidate[field] !== undefined && !Array.isArray(candidate[field])) throw new Error(`candidate ${candidate.id} ${field} must be an array`);
  }
  if (candidate.policyText !== undefined && typeof candidate.policyText !== "string") throw new Error(`candidate ${candidate.id} policyText must be a string`);
}

/** Score one candidate and retain enough component detail to audit the decision. */
export function scoreCandidate({candidate, research, pull, policy, now = new Date()} = {}) {
  validateCandidate(candidate);
  if (!pull || typeof pull !== "object") throw new Error(`candidate ${candidate.id} has no archive pull`);
  const current = normalizedNow(now);
  const demand = demandFor(candidate, research);
  const matched = matchingOutliers(candidate, research);
  const breakoutValues = matched.map(row => finiteOrNull(row?.breakoutScore)).filter(value => value !== null);
  const medianBreakoutScore = median(breakoutValues);
  const outlierScore = medianBreakoutScore === null ? 0 : Math.min(100, 20 * Math.log2(1 + medianBreakoutScore));
  const cutoff = current.getTime() - 365 * DAY_MS;
  const saturationCount = matched.filter(row => {
    const published = typeof row?.publishedAt === "string" ? new Date(row.publishedAt).getTime() : NaN;
    return Number.isFinite(published) && published >= cutoff && published <= current.getTime() &&
      finiteOrNull(row?.views) !== null && row.views >= 100_000;
  }).length;
  const saturationPenalty = Math.min(30, 3 * saturationCount);
  const summary = summarizePull(pull);
  const videoItems = Object.values(summary.providers).reduce((sum, provider) => {
    if (provider.errors !== 0) return sum;
    return sum + (finiteOrNull(provider.video) ?? 0);
  }, 0);
  const yieldScore = Math.min(100, 100 * Math.log10(1 + videoItems) / Math.log10(301));
  const reasons = [];
  if (demand.score === null) reasons.push("no-demand-data");
  if (videoItems < 40) reasons.push("archive-yield-below-40-video-items");
  const titleAndPolicyText = `${candidate.title}\n${candidate.policyText ?? ""}`;
  for (const term of policyTerms(policy)) {
    if (termPattern(term).test(titleAndPolicyText)) reasons.push(`policy-sensitive-term:${term}`);
  }
  const total = demand.score === null ? null : Math.round((
    0.35 * demand.score + 0.25 * outlierScore + 0.30 * yieldScore - saturationPenalty + Number.EPSILON
  ) * 100) / 100;
  return {
    id: candidate.id,
    title: candidate.title,
    eligible: reasons.length === 0,
    ineligibilityReasons: reasons,
    demand,
    outlier: {matchedCount: matched.length, scoredCount: breakoutValues.length, medianBreakoutScore, score: outlierScore},
    saturation: {count: saturationCount, penalty: saturationPenalty},
    archive: {videoItems, yieldScore},
    total,
    inputs: citationsFor({candidate, research, pull, policy}),
  };
}

function compareScores(a, b) {
  const totalA = a.total === null ? Number.NEGATIVE_INFINITY : a.total;
  const totalB = b.total === null ? Number.NEGATIVE_INFINITY : b.total;
  if (totalA !== totalB) return totalB - totalA;
  if (a.archive.yieldScore !== b.archive.yieldScore) return b.archive.yieldScore - a.archive.yieldScore;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function pullFor(pulls, candidate) {
  if (pulls instanceof Map) return pulls.get(candidate.id) ?? candidate.pull ?? null;
  if (pulls && typeof pulls === "object") return pulls[candidate.id] ?? candidate.pull ?? null;
  return candidate.pull ?? null;
}

/** Select the highest-scoring eligible candidate using the frozen A01-v1 tie breaks. */
export function selectTopic({candidates, research, pulls, policy, now = new Date()} = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0) throw new Error("selectTopic requires a nonempty candidates array");
  const seenIds = new Set();
  const current = normalizedNow(now);
  const scores = candidates.map(candidate => {
    validateCandidate(candidate);
    if (seenIds.has(candidate.id)) throw new Error(`duplicate candidate id: ${candidate.id}`);
    seenIds.add(candidate.id);
    const pull = pullFor(pulls, candidate);
    if (!pull) throw new Error(`candidate ${candidate.id} has no archive pull`);
    return scoreCandidate({candidate, research, pull, policy, now: current});
  });
  const eligible = scores.filter(score => score.eligible).sort(compareScores);
  if (!eligible.length) {
    const details = scores.map(score => `${score.id}: ${score.ineligibilityReasons.join(", ") || "ineligible"}`).join("; ");
    const error = new Error(`NO_ELIGIBLE_TOPIC: ${details}`);
    error.code = "NO_ELIGIBLE_TOPIC";
    error.results = scores.sort(compareScores);
    throw error;
  }
  const winner = eligible[0];
  const runnersUp = scores.filter(score => score.id !== winner.id).sort(compareScores);
  return {
    schemaVersion: "TopicDecisionV1",
    createdAt: current.toISOString(),
    winner,
    runnersUp,
    weights: {demand: 0.35, outlier: 0.25, yield: 0.30},
    inputs: sortCitations(scores.flatMap(score => score.inputs)),
    researchProviderErrors: Array.isArray(research?.providerErrors) ? research.providerErrors : [],
    formulaVersion: "a01-v1",
  };
}
