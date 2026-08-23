import fs from "node:fs";
import path from "node:path";
import {GoogleGenAI, Modality} from "@google/genai";
import {loadEnv, credential} from "./env.mjs";
import {mediaReviewTransmissionAuthority} from "./build_delegation.mjs";
import {
  buildGeminiLiveTemporalRequest,
  validateTemporalObservation,
  reduceTemporalObservation,
  GEMINI_LIVE_TEMPORAL_CONTRACT,
  TEMPORAL_TOOL_NAME,
} from "./gemini_live_temporal.mjs";

export const GEMINI_LIVE_MODEL = "gemini-3.1-flash-live-preview";
export const GEMINI_LIVE_CAPABILITY_FILE = path.join("build", "runtime", "maintenance", "gemini_live_capabilities.json");

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

/**
 * A qualification record is deliberately separate from the model catalogue. A listed model or
 * API key is not enough to open the temporal lane; the record must prove the current model,
 * function-call contract, and repository reducer were exercised together.
 */
export function loadGeminiLiveQualification(root = process.cwd()) {
  const doc = readJson(path.join(root, GEMINI_LIVE_CAPABILITY_FILE));
  const model = doc?.models?.[GEMINI_LIVE_MODEL] || doc?.model;
  if (!doc || !model || model.status !== "qualified" || model.model !== GEMINI_LIVE_MODEL || model.contract !== GEMINI_LIVE_TEMPORAL_CONTRACT) return null;
  return model;
}

export function geminiLiveLaneState(root = process.cwd(), {episode, purpose = "candidate-review", now = Date.now()} = {}) {
  const authority = mediaReviewTransmissionAuthority(root, {episode, purpose, provider: "gemini"});
  const qualification = loadGeminiLiveQualification(root);
  const checkedAt = qualification?.checkedAt ? Date.parse(qualification.checkedAt) : NaN;
  const fresh = Number.isFinite(checkedAt) && checkedAt <= now && now - checkedAt <= 30 * 24 * 60 * 60 * 1000;
  return {
    model: GEMINI_LIVE_MODEL,
    contract: GEMINI_LIVE_TEMPORAL_CONTRACT,
    qualified: Boolean(authority && qualification && fresh),
    qualification,
    transmissionAuthorized: Boolean(authority),
    transmissionAuthority: authority,
    reason: !authority ? "transmission-authorization-required" : !qualification ? "live-qualification-required" : !fresh ? "live-qualification-stale" : null,
  };
}

function firstGeminiApiKey(root) {
  const env = {...loadEnv(root), ...process.env};
  const names = Object.keys(env)
    .filter(name => /^GEMINI_API_KEY(?:_\d+)?$/.test(name))
    .sort((a, b) => (a === "GEMINI_API_KEY" ? 0 : Number(a.slice(15) || 0)) - (b === "GEMINI_API_KEY" ? 0 : Number(b.slice(15) || 0)));
  for (const name of names) {
    const value = credential(env, name);
    if (value) return value;
  }
  return "";
}

function liveContent(request) {
  return {
    role: "user",
    parts: [
      {text: request.userText},
      ...request.parts.map(part => ({inlineData: part.inlineData})),
    ],
  };
}

function toolCallObservation(message) {
  const calls = message?.toolCall?.functionCalls || [];
  const call = calls.find(item => item?.name === TEMPORAL_TOOL_NAME);
  if (!call) return null;
  return {call, calls};
}

function liveErrorMessage(value) {
  const error = value?.error || value;
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error?.message) return String(error.message);
  try { return JSON.stringify(error); } catch { return String(error); }
}

function liveCloseMessage(event) {
  const code = Number.isFinite(event?.code) ? ` code=${event.code}` : "";
  const reason = event?.reason ? ` reason=${String(event.reason)}` : "";
  return `Gemini Live socket closed before typed observation${code}${reason}`;
}

/**
 * Submit an ordered, repository-bound frame set to Gemini Live. The model can only return the
 * typed tool payload; timestamps, hashes and the final action window stay repository-owned.
 * This function is not reachable from production review until geminiLiveLaneState() is qualified.
 */
export async function runGeminiLiveTemporalReview({
  root = process.cwd(),
  episode,
  purpose = "candidate-review",
  frames = [],
  semanticRequirement = "",
  systemText = "",
  timeoutMs = 45_000,
  aiFactory = null,
  qualificationProbe = false,
  sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  const lane = qualificationProbe
    ? (() => {
        const authority = mediaReviewTransmissionAuthority(root, {episode, purpose, provider: "gemini"});
        return {
          ...geminiLiveLaneState(root, {episode, purpose}),
          qualified: Boolean(authority),
          transmissionAuthorized: Boolean(authority),
          transmissionAuthority: authority,
          reason: authority ? null : "transmission-authorization-required",
        };
      })()
    : geminiLiveLaneState(root, {episode, purpose});
  if (!lane.qualified) return {fallback: true, retryable: true, errorClass: lane.reason || "temporal-live-unavailable", contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
  const request = buildGeminiLiveTemporalRequest({frames, semanticRequirement, systemText});
  const apiKey = firstGeminiApiKey(root);
  if (!apiKey && !aiFactory) return {fallback: true, retryable: true, errorClass: "provider-unavailable", error: "Gemini API key is unavailable for the qualified Live lane", contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
  const ai = aiFactory ? await aiFactory({root, model: GEMINI_LIVE_MODEL}) : new GoogleGenAI({apiKey});
  let session;
  let settled = false;
  let resolveMessage;
  let rejectMessage;
  const messagePromise = new Promise((resolve, reject) => { resolveMessage = resolve; rejectMessage = reject; });
  // Setup failures can return before the typed-message await is reached; attach a handler now so
  // the deliberately shared rejection remains observable without becoming an unhandled rejection.
  void messagePromise.catch(() => {});
  let resolveSetup;
  let rejectSetup;
  let setupSettled = false;
  const setupPromise = new Promise((resolve, reject) => { resolveSetup = resolve; rejectSetup = reject; });
  const timer = setTimeout(() => rejectMessage(new Error("Gemini Live temporal review timed out")), timeoutMs);
  const setupTimer = setTimeout(() => {
    if (!setupSettled) {
      setupSettled = true;
      const error = new Error("Gemini Live setup did not complete before timeout");
      rejectSetup(error);
      if (!settled) { settled = true; rejectMessage(error); }
    }
  }, timeoutMs);
  const fail = (error) => {
    const value = error instanceof Error ? error : new Error(liveErrorMessage(error));
    if (!setupSettled) { setupSettled = true; rejectSetup(value); }
    if (!settled) { settled = true; rejectMessage(value); }
  };
  try {
    session = await ai.live.connect({
      model: GEMINI_LIVE_MODEL,
      config: {
        // Gemini 3.1 Flash Live Preview rejects TEXT-only responses. The temporal contract still
        // consumes the typed function call; AUDIO is the model-supported response modality.
        responseModalities: [Modality.AUDIO],
        systemInstruction: {parts: [{text: request.systemText}]},
        tools: request.tools,
        realtimeInputConfig: {automaticActivityDetection: {disabled: true}},
      },
      callbacks: {
        onmessage: (message) => {
          if (message?.setupComplete && !setupSettled) {
            setupSettled = true;
            resolveSetup(message.setupComplete);
          }
          if (message?.error && !settled) {
            fail(new Error(`Gemini Live server error: ${liveErrorMessage(message)}`));
            return;
          }
          const found = toolCallObservation(message);
          if (found && !settled) { settled = true; resolveMessage(found); }
        },
        onerror: (error) => fail(new Error(`Gemini Live socket error: ${liveErrorMessage(error)}`)),
        onclose: (event) => fail(new Error(liveCloseMessage(event))),
      },
    });
    await setupPromise;
    // This contract sends ordered video frames and text, but no audio input. The Live SDK
    // explicitly reserves activityStart/activityEnd for VAD-controlled realtime audio; using
    // those markers for a video-only turn caused the server to close the socket with code 1007
    // before it could emit the typed observation. sendClientContent preserves ordering and
    // provides the explicit turn boundary required when audio/VAD is not in use.
    if (typeof session.sendClientContent !== "function") {
      throw new Error("Gemini Live session lacks sendClientContent for the video-only temporal contract");
    }
    session.sendClientContent({turns: [liveContent(request)], turnComplete: true});
    const found = await messagePromise;
    const unknown = found.calls.filter(item => item?.name !== TEMPORAL_TOOL_NAME);
    if (unknown.length) throw new Error("Gemini Live returned an unknown tool call");
    const observation = validateTemporalObservation(found.call.args || {}, frames.length);
    session.sendToolResponse({functionResponses: found.calls.map(call => ({id: call.id, name: call.name, response: {output: {accepted: true}}}))});
    const reduced = reduceTemporalObservation({frames, observation});
    return {ok: reduced.ok, observation, reduced, contract: GEMINI_LIVE_TEMPORAL_CONTRACT, model: GEMINI_LIVE_MODEL, transmissionAuthority: lane.transmissionAuthority};
  } catch (error) {
    return {fallback: true, retryable: true, errorClass: "provider-error", error: String(error?.message || error), contract: GEMINI_LIVE_TEMPORAL_CONTRACT};
  } finally {
    clearTimeout(timer);
    clearTimeout(setupTimer);
    try { session?.close?.(); } catch { /* best effort */ }
  }
}
