import crypto from "node:crypto";

export const GEMINI_LIVE_TEMPORAL_CONTRACT = "gemini-live-temporal-review-v1";
export const TEMPORAL_REDUCER_VERSION = "temporal-reducer-v1";
export const TEMPORAL_TOOL_NAME = "submitTemporalObservation";

export const TEMPORAL_OBSERVATION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["semanticMatch", "actionPresent", "positiveFrameIndices", "confidence", "rejectReason"],
  properties: {
    semanticMatch: {type: "boolean"},
    actionPresent: {type: "boolean"},
    positiveFrameIndices: {type: "array", items: {type: "integer", minimum: 0}},
    confidence: {type: "number", minimum: 0, maximum: 1},
    rejectReason: {type: ["string", "null"]},
  },
};

const finite = (value) => Number.isFinite(Number(value));
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");

export function buildGeminiLiveTemporalRequest({frames = [], semanticRequirement = "", systemText = ""} = {}) {
  if (!Array.isArray(frames) || frames.length === 0) throw new Error("temporal review requires ordered repository frames");
  const ordered = frames.map((frame, position) => {
    const frameIndex = Number(frame.frameIndex);
    const timestampSec = Number(frame.timestampSec);
    const frameHash = String(frame.frameHash || "");
    if (!Number.isInteger(frameIndex) || frameIndex < 0 || !finite(timestampSec) || !/^[a-f0-9]{64}$/i.test(frameHash)) throw new Error(`invalid repository frame binding at position ${position}`);
    return {frameIndex, timestampSec, frameHash, mimeType: String(frame.mimeType || "image/jpeg"), base64: String(frame.base64 || "")};
  });
  const sorted = [...ordered].sort((a, b) => a.frameIndex - b.frameIndex);
  if (sorted.some((frame, index) => index > 0 && frame.frameIndex === sorted[index - 1].frameIndex)) throw new Error("duplicate repository frame index");
  const frameManifest = sorted.map(frame => ({frameIndex: frame.frameIndex, timestampSec: frame.timestampSec, frameHash: frame.frameHash}));
  return {
    contract: GEMINI_LIVE_TEMPORAL_CONTRACT,
    reducerVersion: TEMPORAL_REDUCER_VERSION,
    systemText: `${systemText}\nRepository owns frame indices, timestamps, hashes and action-window reduction. Return exactly one typed ${TEMPORAL_TOOL_NAME} call; never invent IDs or timestamps.`.trim(),
    userText: `${semanticRequirement}\nOrdered frame manifest:\n${JSON.stringify(frameManifest)}`,
    tools: [{functionDeclarations: [{name: TEMPORAL_TOOL_NAME, description: "Submit semantic/action observations for the supplied ordered frames.", parameters: TEMPORAL_OBSERVATION_SCHEMA}]}],
    toolConfig: {functionCallingConfig: {mode: "ANY", allowedFunctionNames: [TEMPORAL_TOOL_NAME]}},
    parts: sorted.map(frame => ({inlineData: {mimeType: frame.mimeType, data: frame.base64}})),
    frameManifest,
  };
}

export function validateTemporalObservation(value, frameCount) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("temporal response must be an object");
  const allowed = new Set(["semanticMatch", "actionPresent", "positiveFrameIndices", "confidence", "rejectReason"]);
  if (Object.keys(value).some(key => !allowed.has(key))) throw new Error("temporal response contains an unknown field");
  if (typeof value.semanticMatch !== "boolean" || typeof value.actionPresent !== "boolean") throw new Error("temporal semantic/action fields must be boolean");
  if (!Array.isArray(value.positiveFrameIndices) || value.positiveFrameIndices.some(index => !Number.isInteger(index) || index < 0 || index >= frameCount)) throw new Error("temporal positiveFrameIndices are invalid");
  if (!finite(value.confidence) || Number(value.confidence) < 0 || Number(value.confidence) > 1) throw new Error("temporal confidence is invalid");
  if (value.rejectReason !== null && typeof value.rejectReason !== "string") throw new Error("temporal rejectReason must be string or null");
  return {...value, positiveFrameIndices: [...new Set(value.positiveFrameIndices)].sort((a, b) => a - b), confidence: Number(value.confidence)};
}

export function extractTemporalToolObservation(response) {
  const parts = response?.candidates?.[0]?.content?.parts || response?.content?.parts || [];
  const call = parts.find(part => part?.functionCall?.name === TEMPORAL_TOOL_NAME);
  if (!call) throw new Error("temporal provider response did not contain the required typed tool call");
  return call.functionCall.args || {};
}

export function reduceTemporalObservation({frames = [], observation, minimumConsecutiveDurationSec = 1.5, allowOneFrameGap = true, minimumWindowDurationSec = 1, confidenceFloor = 0.6} = {}) {
  const value = validateTemporalObservation(observation, frames.length);
  if (!value.semanticMatch || !value.actionPresent || value.confidence < confidenceFloor) return {ok: false, reasonCode: value.confidence < confidenceFloor ? "CONFIDENCE_BELOW_FLOOR" : "ACTION_OR_SEMANTIC_NEGATIVE", contract: GEMINI_LIVE_TEMPORAL_CONTRACT, reducerVersion: TEMPORAL_REDUCER_VERSION};
  const ordered = frames.map((frame, index) => ({...frame, position: index, timestampSec: Number(frame.timestampSec)})).sort((a, b) => a.position - b.position);
  const positive = new Set(value.positiveFrameIndices);
  const groups = [];
  for (const frame of ordered) {
    if (!positive.has(frame.position)) continue;
    const previous = groups.at(-1);
    if (!previous || frame.position - previous.at(-1).position > (allowOneFrameGap ? 2 : 1)) groups.push([frame]);
    else previous.push(frame);
  }
  const windows = groups.map(group => {
    const first = group[0];
    const last = group.at(-1);
    const next = ordered.find(frame => frame.position > last.position);
    const interval = next ? Math.max(0, next.timestampSec - last.timestampSec) : (group.length > 1 ? Math.max(0, last.timestampSec - group.at(-2).timestampSec) : 0);
    const start = first.timestampSec;
    const end = next ? next.timestampSec : last.timestampSec + interval;
    return {start, end, duration: end - start, positiveFrameIndices: group.map(frame => frame.frameIndex), frameHashes: group.map(frame => frame.frameHash)};
  }).filter(window => window.duration >= minimumConsecutiveDurationSec && window.duration >= minimumWindowDurationSec);
  const selected = windows.sort((a, b) => b.duration - a.duration || a.start - b.start)[0];
  if (!selected) return {ok: false, reasonCode: "NO_VALID_ACTION_WINDOW", contract: GEMINI_LIVE_TEMPORAL_CONTRACT, reducerVersion: TEMPORAL_REDUCER_VERSION};
  return {ok: true, semanticMatch: true, actionPresent: true, confidence: value.confidence, actionVisibleFrom: selected.start, actionVisibleUntil: selected.end, positiveFrameIndices: selected.positiveFrameIndices, frameHashes: selected.frameHashes, contract: GEMINI_LIVE_TEMPORAL_CONTRACT, reducerVersion: TEMPORAL_REDUCER_VERSION};
}

export function frameBindingDigest(frames = []) {
  return sha256(JSON.stringify(frames.map(frame => ({frameIndex: frame.frameIndex, timestampSec: frame.timestampSec, frameHash: frame.frameHash}))));
}
