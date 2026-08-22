/**
 * Canonical optional local-vision capability boundary.
 *
 * Stages call this module instead of importing Python/model adapters directly. Every operation is
 * content-bound, model/backend/cache identified, and returns a typed result with resource
 * telemetry. Local output is supporting data until a separate qualification record promotes the
 * local-video-review contract; this module never writes S15 evidence or grants cloud authority.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {performance} from "node:perf_hooks";
import {
  detectSceneBoundaryResult,
  preprocessVideo,
  probeVideo,
  hashFileSync,
  stableJson,
} from "../../../tools/local_vision/local_vision_preprocess.mjs";
import {
  buildLocalVideoReviewSchema,
  validateLocalVideoReviewAgainstS15,
} from "../../../tools/local_vision/local_vision_qualification.mjs";
import {
  createLocalVisionProvider,
  probeLocalVisionBackend,
  LOCAL_VIDEO_REVIEW_PROVIDER_ID,
} from "../../../tools/local_vision/local_vision_provider.mjs";
import {
  buildLocalVisionProcessEnv,
  resolveLocalVisionStorage,
} from "../../../tools/local_vision/local_vision_storage.mjs";

const ROOT = path.resolve(process.cwd());
const CONFIG_PATH = path.resolve(ROOT, "tools", "local_vision", "config.json");
const CONFIG = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
export const LOCAL_VISION_CAPABILITY_SCHEMA_VERSION = 1;
export const LOCAL_VISION_CAPABILITY_ID = "localVision";
export const LOCAL_VISION_OPERATIONS = Object.freeze([
  "detectScenes",
  "extractTimestampedFrames",
  "embedFrames",
  "captionFrames",
  "analyzeRegions",
  "proposeActionWindows",
  "reviewVideo",
]);
export const LOCAL_VISION_RESOURCE_CLASSES = Object.freeze({
  CPU: "local-cpu-vision",
  INTEL_GPU: "local-intel-gpu-vision",
  VLM: "local-vlm",
});

const nowIso = () => new Date().toISOString();
const finite = value => Number.isFinite(Number(value)) ? Number(value) : null;
const text = value => typeof value === "string" ? value : "";
const sha256 = value => crypto.createHash("sha256").update(typeof value === "string" ? value : stableJson(value)).digest("hex");

function modelIdentity(config, model = null) {
  const supplied = model && typeof model === "object" ? model : {};
  const id = text(supplied.id || supplied.modelId || model || "deterministic-local").trim() || "deterministic-local";
  const version = text(supplied.version || supplied.revision || config.models?.[id]?.revision || "configured").trim() || "configured";
  return {id, version, hash: sha256({id, version})};
}

function contentIdentity(input) {
  if (typeof input === "string" && fs.existsSync(input) && fs.statSync(input).isFile()) {
    return {kind: "file", hash: hashFileSync(input), path: path.resolve(input)};
  }
  if (input?.videoPath && fs.existsSync(input.videoPath) && fs.statSync(input.videoPath).isFile()) {
    return {kind: "video", hash: hashFileSync(input.videoPath), path: path.resolve(input.videoPath)};
  }
  if (input?.videoHash || input?.contentHash) return {kind: "bound", hash: String(input.videoHash || input.contentHash)};
  return {kind: "structured", hash: sha256(input ?? null)};
}

function cacheIdentity({content, model, backend, contract, cacheDir}) {
  return {
    key: sha256({contentHash: content.hash, model, backend, contract: contract || {}, cacheDir: cacheDir || null}),
    directory: cacheDir || null,
  };
}

function operationIdentity(operation, input, {model, backend, contract, cacheDir}) {
  const content = contentIdentity(input);
  const modelInfo = modelIdentity(CONFIG, model);
  return {
    schemaVersion: LOCAL_VISION_CAPABILITY_SCHEMA_VERSION,
    capability: LOCAL_VISION_CAPABILITY_ID,
    operation,
    content,
    model: modelInfo,
    backend: String(backend || "deterministic").trim(),
    contractHash: sha256(contract || {}),
    cache: cacheIdentity({content, model: modelInfo, backend, contract, cacheDir}),
  };
}

function resourceTelemetry(startedAt, extra = {}) {
  const usage = process.resourceUsage?.();
  return {
    startedAt,
    finishedAt: nowIso(),
    latencyMs: Math.round((performance.now() - startedAt._performance) * 100) / 100,
    cpuUserMs: finite(usage?.userCPUTime),
    cpuSystemMs: finite(usage?.systemCPUTime),
    ...extra,
  };
}

function success(operation, identity, value, startedAt, telemetry = {}) {
  return {schemaVersion: LOCAL_VISION_CAPABILITY_SCHEMA_VERSION, ok: true, status: "succeeded", operation, identity, value, telemetry: resourceTelemetry(startedAt, telemetry)};
}

function failure(operation, identity, classification, message, startedAt, telemetry = {}) {
  return {schemaVersion: LOCAL_VISION_CAPABILITY_SCHEMA_VERSION, ok: false, status: "unavailable", operation, identity, error: {classification, message: text(message) || classification}, telemetry: resourceTelemetry(startedAt, telemetry)};
}

async function runOperation(operation, input, options, fn) {
  const startedAt = {_performance: performance.now(), iso: nowIso()};
  const identity = operationIdentity(operation, input, options);
  try {
    const value = await fn();
    return success(operation, identity, value, startedAt, {startedAt: startedAt.iso});
  } catch (error) {
    return failure(operation, identity, error?.classification || error?.code || "LOCAL_VISION_OPERATION_FAILED", error?.message || error, startedAt, {startedAt: startedAt.iso});
  }
}

function unavailable(operation, input, options, classification, message) {
  const startedAt = {_performance: performance.now(), iso: nowIso()};
  return failure(operation, operationIdentity(operation, input, options), classification, message, startedAt, {startedAt: startedAt.iso});
}

function operationOptions(capability, options = {}, model = null) {
  const storage = capability.storage;
  const backend = options.backend || capability.backend;
  return {
    model: model || options.model || capability.model,
    backend,
    contract: options.contract || options.preprocessingContract || {},
    cacheDir: options.cacheDir || storage.paths?.cache || null,
  };
}

function adapterFor(capability, operation, options = {}) {
  const supplied = options.adapter || capability.adapters?.[operation];
  return typeof supplied === "function" ? supplied : null;
}

export function createLocalVision(options = {}) {
  const storage = options.storage || resolveLocalVisionStorage({config: CONFIG});
  const backend = String(options.backend || "deterministic");
  const model = options.model || {id: "deterministic-local", version: CONFIG.contractVersion};
  const qualification = options.qualification || {qualified: false, providerId: LOCAL_VIDEO_REVIEW_PROVIDER_ID};
  const adapters = options.adapters || {};
  const provider = options.provider || null;
  const base = {
    schemaVersion: LOCAL_VISION_CAPABILITY_SCHEMA_VERSION,
    capability: LOCAL_VISION_CAPABILITY_ID,
    providerId: LOCAL_VIDEO_REVIEW_PROVIDER_ID,
    storage,
    backend,
    model: modelIdentity(CONFIG, model),
    qualification: {...qualification},
    adapters,
  };

  const capability = {
    ...base,
    processEnv() { return buildLocalVisionProcessEnv(storage); },
    health({probe = false, timeoutMs = 10000} = {}) {
      const backendProbe = probe ? probeLocalVisionBackend({backend, timeoutMs, pythonCommand: options.pythonCommand}) : {status: "not-probed", available: null, backend};
      return {schemaVersion: LOCAL_VISION_CAPABILITY_SCHEMA_VERSION, capability: LOCAL_VISION_CAPABILITY_ID, status: storage.status, storage, backend: backendProbe, qualification: {...qualification}};
    },
    async detectScenes(video, operation = {}) {
      const opts = operationOptions(capability, operation, {id: "scene-detector", version: CONFIG.contractVersion});
      return runOperation("detectScenes", video, opts, async () => {
        const probe = probeVideo(video, operation);
        return detectSceneBoundaryResult(video, {...operation, durationSec: probe.durationSec});
      });
    },
    async extractTimestampedFrames(video, operation = {}) {
      const opts = operationOptions(capability, operation, {id: "timestamped-frame-preprocessor", version: CONFIG.contractVersion});
      return runOperation("extractTimestampedFrames", video, opts, () => preprocessVideo(video, {storage, config: CONFIG, cacheDir: opts.cacheDir, ...operation}));
    },
  };

  for (const operation of ["embedFrames", "captionFrames", "analyzeRegions", "proposeActionWindows"]) {
    capability[operation] = async (input, operationOptionsValue = {}) => {
      const opts = operationOptions(capability, operationOptionsValue);
      const adapter = adapterFor(capability, operation, operationOptionsValue);
      if (!adapter) return unavailable(operation, input, opts, "LOCAL_CAPABILITY_UNWIRED", `${operation} has no configured local adapter`);
      return runOperation(operation, input, opts, () => adapter(input, {...operationOptionsValue, storage, model: capability.model, backend}));
    };
  }

  capability.reviewVideo = async (candidate, contract = {}) => {
    const opts = operationOptions(capability, contract, {id: capability.model.id, version: capability.model.version});
    if (qualification.qualified !== true) return unavailable("reviewVideo", candidate, opts, "LOCAL_PROVIDER_UNQUALIFIED", "local-video-review is not qualified for authoritative review");
    const reviewer = provider || options.reviewProvider;
    if (!reviewer || typeof reviewer.review !== "function") return unavailable("reviewVideo", candidate, opts, "LOCAL_PROVIDER_UNWIRED", "qualified local reviewer has no review function");
    return runOperation("reviewVideo", candidate, opts, async () => {
      const response = await reviewer.review({candidate, contract});
      if (!response || response.ok === false) {
        const error = new Error(response?.reason || "local reviewer returned no usable response");
        error.classification = response?.errorClass || "LOCAL_PROVIDER_FAILED";
        throw error;
      }
      const raw = response.output ?? response.text ?? response;
      const validation = validateLocalVideoReviewAgainstS15(raw, {
        candidate: contract.candidate || candidate,
        candidates: contract.candidates,
        requirements: contract.requirements || contract,
        selectionContext: contract.selectionContext || null,
      });
      if (!validation.admissible) {
        const error = new Error((validation.errors || validation.s15Errors || ["local review failed validation"]).join("; "));
        error.classification = "LOCAL_REVIEW_INADMISSIBLE";
        throw error;
      }
      return {output: validation.parsed, validation: {schemaValid: validation.schemaValid, actionWindowValid: validation.actionWindowValid, s15Valid: validation.s15Valid, admissible: validation.admissible}, providerId: LOCAL_VIDEO_REVIEW_PROVIDER_ID};
    });
  };

  return capability;
}

export const createLocalVisionCapability = createLocalVision;
export const localVision = createLocalVision;
export {buildLocalVideoReviewSchema};

