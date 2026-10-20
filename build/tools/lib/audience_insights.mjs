import { analyzeCommentBatch, normalizeCommentRows } from "./comments_learn.mjs";

const SCHEMA_VERSION = 1;
const ownFirst = (left, right) => Number(right.source === "own") - Number(left.source === "own");
const lexical = (left, right) => left < right ? -1 : left > right ? 1 : 0;

function asIsoDate(value) {
  const date = value === undefined ? new Date() : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("now must be a valid date");
  return date.toISOString();
}

function rankedRows(rows, limit = Number.POSITIVE_INFINITY, maxTextLength = null) {
  return rows.slice().sort((left, right) =>
    right.likes - left.likes || lexical(left.video_id, right.video_id) || lexical(left.text, right.text))
    .slice(0, limit)
    .map(row => ({ text: maxTextLength === null ? row.text : row.text.slice(0, maxTextLength), likes: row.likes, videoId: row.video_id }));
}

function summarizeBuckets(buckets) {
  return Object.fromEntries(Object.entries(buckets).map(([id, bucket]) => [id, {
    label: bucket.label,
    count: bucket.count,
    likes: bucket.likeTotal,
    examples: bucket.examples.map(example => ({
      text: example.text.slice(0, 300),
      likes: example.likes,
      videoId: example.video_id,
    })),
  }]));
}

export function buildInsights({ rows, source, channelSlug, now } = {}) {
  if (!Array.isArray(rows)) throw new Error("rows must be an array");
  if (source !== "competitor" && source !== "own") throw new Error('source must be "competitor" or "own"');
  if (typeof channelSlug !== "string" || !channelSlug.trim()) throw new Error("channelSlug is required");

  const normalized = normalizeCommentRows(rows, { maxComments: 500000 });
  const analysis = analyzeCommentBatch(normalized);
  const questions = [];
  const corrections = [];
  for (const row of normalized) {
    // Reuse the shared classifier on individual rows so complete ranked lists are available;
    // no question or correction matching rules are duplicated here.
    const one = analyzeCommentBatch([row]);
    if (one.questions.count) questions.push(row);
    if (one.factualCorrections.count) corrections.push(row);
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    source,
    channelSlug: channelSlug.trim(),
    createdAt: asIsoDate(now),
    commentCount: analysis.commentCount,
    videoCount: analysis.videoCount,
    inputSha256: analysis.corpusSha256,
    questions: rankedRows(questions, 40, 300),
    corrections: rankedRows(corrections),
    complaints: summarizeBuckets(analysis.complaints),
    praise: summarizeBuckets(analysis.praise),
    topicRequests: analysis.topicRequests.map(request => ({
      label: request.topic,
      count: request.count,
      likes: request.likeTotal,
    })),
  };
}

export function mergeInsights(insights) {
  if (!Array.isArray(insights)) throw new Error("insights must be an array");
  for (const insight of insights) {
    if (!insight || typeof insight !== "object" || !["competitor", "own"].includes(insight.source)) {
      throw new Error("every insight must retain a competitor or own source label");
    }
  }
  return insights.slice().sort(ownFirst);
}
