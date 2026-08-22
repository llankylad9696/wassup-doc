/**
 * Timestamp-bound temporal frame verdicts.
 *
 * Providers judge sampled frame indices only. Timestamps, hashes, action-window boundaries, and
 * the final temporal verdict are owned by this deterministic reducer; no provider-supplied time
 * field is accepted or used.
 */

import {validate as validateJsonSchema} from "../../build/tools/lib/schema_check.mjs";

export const TEMPORAL_FRAME_VERDICT_REVIEW_CAPABILITY = "temporal-frame-verdict-review";
export const TEMPORAL_FRAME_VERDICT_REVIEW_SCHEMA_VERSION = 1;
export const TEMPORAL_FRAME_VERDICT_REDUCER_VERSION = "temporal-frame-verdict-reducer-v1";
export const TEMPORAL_FRAME_VERDICT_REDUCER_CONTRACT = Object.freeze({
  minConsecutivePositiveDurationSec: 1.5,
  allowOneFrameGap: true,
  boundaryPolicy: "snap-to-sampled-timestamps",
  minimumActionWindowDurationSec: 1,
  confidenceFloor: 0.6,
});

const finite = value => Number.isFinite(Number(value));
const positive = value => finite(value) && Number(value) >= 0;

/** Build the provider-only contract. Frame identity/timestamps remain outside the response. */
export function buildTemporalFrameVerdictSchema({frameCount = null} = {}) {
  const count = Number(frameCount);
  const frames = {
    type: "array",
    ...(Number.isInteger(count) && count >= 1 ? {minItems: count} : {}),
    items: {
      type: "object",
      additionalProperties: false,
      required: ["frameIndex", "semantic", "action", "confidence"],
      properties: {
        frameIndex: {type: "integer", minimum: 0},
        semantic: {type: "boolean"},
        action: {type: "boolean"},
        confidence: {type: "number", minimum: 0, maximum: 1},
      },
    },
  };
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "Temporal frame verdict review",
    type: "object",
    additionalProperties: false,
    required: ["frames"],
    properties: {frames},
  };
}

export function parseTemporalFrameVerdict(raw, {frameCount = null} = {}) {
  let value;
  try {
    value = raw && typeof raw === "object" ? raw : JSON.parse(String(raw));
  } catch (error) {
    const failure = new Error(`temporal frame verdict is not strict JSON: ${error.message}`);
    failure.code = "TEMPORAL_FRAME_VERDICT_JSON_INVALID";
    throw failure;
  }
  const schemaErrors = validateJsonSchema(value, buildTemporalFrameVerdictSchema({frameCount}));
  if (schemaErrors.length) {
    const failure = new Error(`temporal frame verdict schema invalid: ${schemaErrors.join("; ")}`);
    failure.code = "TEMPORAL_FRAME_VERDICT_SCHEMA_INVALID";
    throw failure;
  }
  const expected = Number(frameCount);
  const seen = new Set();
  for (const row of value.frames) {
    if (seen.has(row.frameIndex)) {
      const failure = new Error(`temporal frame verdict repeats frameIndex ${row.frameIndex}`);
      failure.code = "TEMPORAL_FRAME_VERDICT_FRAME_DUPLICATE";
      throw failure;
    }
    if (Number.isInteger(expected) && (row.frameIndex < 0 || row.frameIndex >= expected)) {
      const failure = new Error(`temporal frame verdict frameIndex ${row.frameIndex} is outside the packet`);
      failure.code = "TEMPORAL_FRAME_VERDICT_FRAME_OUT_OF_RANGE";
      throw failure;
    }
    seen.add(row.frameIndex);
  }
  if (Number.isInteger(expected) && seen.size !== expected) {
    const failure = new Error(`temporal frame verdict covers ${seen.size} frame(s), expected ${expected}`);
    failure.code = "TEMPORAL_FRAME_VERDICT_FRAME_COVERAGE_INCOMPLETE";
    throw failure;
  }
  return {frames: [...value.frames].sort((a, b) => a.frameIndex - b.frameIndex)};
}

function normalizeFrames(frames) {
  if (!Array.isArray(frames) || !frames.length) throw new Error("temporal reducer requires at least one sampled frame");
  const normalized = frames.map((frame, index) => ({
    frameIndex: Number.isInteger(frame?.frameIndex) ? frame.frameIndex : index,
    timestampSec: Number(frame?.timestampSec ?? frame?.timestamp),
    frameHash: String(frame?.frameHash ?? frame?.hash ?? "").trim(),
  }));
  if (normalized.some(frame => !positive(frame.timestampSec))) throw new Error("sampled frame timestamps must be non-negative finite numbers");
  const sorted = [...normalized].sort((a, b) => a.timestampSec - b.timestampSec || a.frameIndex - b.frameIndex);
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].timestampSec <= sorted[i - 1].timestampSec) throw new Error("sampled frame timestamps must be strictly increasing");
  }
  return sorted;
}

/**
 * Reduce frame-level judgments into a deterministic action interval. Provider timestamps and
 * provider action-window fields are deliberately ignored.
 */
export function reduceTemporalFrameVerdicts({
  frames,
  judgments,
  contract = TEMPORAL_FRAME_VERDICT_REDUCER_CONTRACT,
} = {}) {
  const sampled = normalizeFrames(frames);
  const parsed = parseTemporalFrameVerdict(judgments, {frameCount: sampled.length});
  const byIndex = new Map(parsed.frames.map(row => [row.frameIndex, row]));
  const rows = sampled.map(frame => {
    const judgment = byIndex.get(frame.frameIndex);
    const confidence = Number(judgment.confidence);
    return {
      ...frame,
      semantic: judgment.semantic === true,
      action: judgment.action === true,
      confidence,
      positive: judgment.semantic === true && judgment.action === true && confidence >= Number(contract.confidenceFloor),
    };
  });

  const allowGap = contract.allowOneFrameGap === true ? 1 : 0;
  const eligible = [];
  let start = null;
  let lastPositive = null;
  let gap = 0;
  const finish = () => {
    if (start == null || lastPositive == null) return;
    const from = rows[start].timestampSec;
    const until = rows[lastPositive].timestampSec;
    const duration = until - from;
    if (duration >= Number(contract.minConsecutivePositiveDurationSec)
      && duration >= Number(contract.minimumActionWindowDurationSec)) {
      eligible.push({
        from,
        until,
        duration,
        startFrameIndex: rows[start].frameIndex,
        endFrameIndex: rows[lastPositive].frameIndex,
        frameIndices: rows.slice(start, lastPositive + 1).filter(row => row.positive).map(row => row.frameIndex),
      });
    }
    start = null;
    lastPositive = null;
    gap = 0;
  };
  rows.forEach((row, index) => {
    if (row.positive) {
      if (start == null || gap > allowGap) start = index;
      lastPositive = index;
      gap = 0;
      return;
    }
    if (start != null) {
      gap += 1;
      if (gap > allowGap) finish();
    }
  });
  finish();
  eligible.sort((a, b) => b.duration - a.duration || a.from - b.from);
  const actionWindow = eligible[0] || null;
  const semanticCount = rows.filter(row => row.semantic).length;
  const actionCount = rows.filter(row => row.action).length;
  const positiveCount = rows.filter(row => row.positive).length;
  return {
    schemaVersion: TEMPORAL_FRAME_VERDICT_REVIEW_SCHEMA_VERSION,
    capability: TEMPORAL_FRAME_VERDICT_REVIEW_CAPABILITY,
    reducerVersion: TEMPORAL_FRAME_VERDICT_REDUCER_VERSION,
    contract: {...contract},
    frameCount: rows.length,
    semanticCount,
    actionCount,
    positiveCount,
    semanticRate: semanticCount / rows.length,
    actionRate: actionCount / rows.length,
    positiveRate: positiveCount / rows.length,
    actionWindow,
    actionWindowValid: Boolean(actionWindow),
    frames: rows.map(row => ({
      frameIndex: row.frameIndex,
      timestampSec: row.timestampSec,
      frameHash: row.frameHash || null,
      semantic: row.semantic,
      action: row.action,
      confidence: row.confidence,
      positive: row.positive,
    })),
  };
}

export function temporalFrameVerdictFingerprint({provider, model, samplingContract, validatorVersion = "s15-validator", schemaVersion = TEMPORAL_FRAME_VERDICT_REVIEW_SCHEMA_VERSION} = {}) {
  return {
    capability: TEMPORAL_FRAME_VERDICT_REVIEW_CAPABILITY,
    provider: String(provider || ""),
    model: String(model || ""),
    samplingContract: samplingContract || null,
    reducerVersion: TEMPORAL_FRAME_VERDICT_REDUCER_VERSION,
    schemaVersion,
    validatorVersion: String(validatorVersion),
  };
}
