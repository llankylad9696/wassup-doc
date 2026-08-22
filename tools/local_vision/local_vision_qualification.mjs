/**
 * Qualification-only harness for the `local-video-review` capability.
 *
 * The harness consumes an isolated provider handle and adjudicated cases, then returns an
 * in-memory benchmark report.  It never writes S15 selections, ledgers, stage state, production
 * evidence, model caches, or media files.  A report saying `qualificationPassed` is only a
 * measured experiment result; promotion remains a separate engineering decision.
 */

import {performance} from "node:perf_hooks";
import {validate as validateJsonSchema} from "../../build/tools/lib/schema_check.mjs";
import {validateSelection} from "../../build/tools/lib/review.mjs";
import {
  createLocalVisionProvider,
  LOCAL_VIDEO_REVIEW_CAPABILITY,
  LOCAL_VIDEO_REVIEW_PROVIDER_ID,
  LOCAL_VISION_STATUS,
} from "./local_vision_provider.mjs";

export const LOCAL_VIDEO_REVIEW_SCHEMA_VERSION = 1;
export const LOCAL_VIDEO_REVIEW_KEYS = Object.freeze([
  "verifiedContent",
  "scorecard",
  "reason",
  "mustShowEvidence",
  "mustAvoidEvidence",
  "actionVisibleFrom",
  "actionVisibleUntil",
  "hasCameraMotion",
]);
export const LOCAL_VIDEO_REVIEW_SCORECARD_KEYS = Object.freeze([
  "semantic",
  "action",
  "tone",
  "audienceFit",
  "editability",
  "quality",
]);

const clone = (value) => value == null ? value : JSON.parse(JSON.stringify(value));
const numeric = (value) => typeof value === "number" && Number.isFinite(value);
const text = (value) => typeof value === "string" ? value.trim() : "";
const asList = (value) => Array.isArray(value) ? value.map(String) : [];

/** Build the exact compact response contract expected from a local video reviewer. */
export function buildLocalVideoReviewSchema({
  mustShow = [],
  mustAvoid = [],
  durationSec = null,
  actionRequired = true,
} = {}) {
  const duration = Number(durationSec);
  const hasDuration = Number.isFinite(duration) && duration > 0;
  const intervalType = actionRequired ? ["number"] : ["number", "null"];
  const interval = {type: intervalType, minimum: 0, ...(hasDuration ? {maximum: duration + 0.25} : {})};
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "Local video review compact response",
    type: "object",
    additionalProperties: false,
    required: [...LOCAL_VIDEO_REVIEW_KEYS],
    properties: {
      verifiedContent: {type: "string", minLength: 20},
      scorecard: {
        type: "object",
        additionalProperties: false,
        required: [...LOCAL_VIDEO_REVIEW_SCORECARD_KEYS],
        properties: Object.fromEntries(LOCAL_VIDEO_REVIEW_SCORECARD_KEYS.map((key) => [key, {type: "number", minimum: 0, maximum: 10}])),
      },
      reason: {type: "string", minLength: 30},
      mustShowEvidence: {
        type: "array",
        minItems: mustShow.length,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["requirement", "evidence"],
          properties: {requirement: {type: "string"}, evidence: {type: "string", minLength: 12}},
        },
      },
      mustAvoidEvidence: {
        type: "array",
        minItems: mustAvoid.length,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["exclusion", "verifiedAbsent", "evidence"],
          properties: {
            exclusion: {type: "string"},
            verifiedAbsent: {type: "boolean"},
            evidence: {type: "string", minLength: 12},
          },
        },
      },
      actionVisibleFrom: interval,
      actionVisibleUntil: interval,
      hasCameraMotion: {type: "boolean"},
    },
  };
}

/**
 * Strictly parse JSON.  In particular, markdown fences, prose, arrays, null, and JSON-looking
 * strings are rejected; no coercion or field repair happens here.
 */
export function parseLocalVideoReviewJson(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return clone(raw);
  if (typeof raw !== "string") throw new Error("local video review output must be a JSON object or JSON text");
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("local video review output must be a JSON object, not an array or null");
  return parsed;
}

function exactRequirements(value, expected, field, label) {
  const errors = [];
  if (!Array.isArray(value) || value.length !== expected.length) {
    errors.push(`${field} must contain exactly ${expected.length} row(s)`);
    return errors;
  }
  value.forEach((row, index) => {
    const actual = row?.[label];
    if (actual !== expected[index]) errors.push(`${field}[${index}].${label} must exactly match the supplied requirement`);
  });
  return errors;
}

/** Validate a parsed compact response without changing it. */
export function validateLocalVideoReviewOutput(value, options = {}) {
  const requirements = options.requirements || options.intent || {};
  const mustShow = asList(options.mustShow ?? requirements.mustShow);
  const mustAvoid = asList(options.mustAvoid ?? requirements.mustAvoid);
  const durationSec = options.durationSec ?? options.duration ?? options.candidate?.duration ?? null;
  const actionRequired = options.actionRequired ?? requirements.actionRequired ?? (requirements.actionRequirement?.mode ? requirements.actionRequirement.mode === "required" : true);
  const schema = buildLocalVideoReviewSchema({mustShow, mustAvoid, durationSec, actionRequired});
  const errors = validateJsonSchema(value, schema);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {schemaValid: false, actionWindowValid: false, errors: errors.length ? errors : ["response must be a JSON object"]};
  }
  errors.push(...exactRequirements(value.mustShowEvidence, mustShow, "mustShowEvidence", "requirement"));
  errors.push(...exactRequirements(value.mustAvoidEvidence, mustAvoid, "mustAvoidEvidence", "exclusion"));
  const from = value.actionVisibleFrom;
  const until = value.actionVisibleUntil;
  const hasFrom = numeric(from), hasUntil = numeric(until);
  const intervalAbsent = from === null && until === null;
  const intervalPresent = hasFrom && hasUntil && until > from;
  let actionWindowValid = intervalPresent;
  if (!actionRequired && intervalAbsent) actionWindowValid = true;
  if (!actionRequired && !(intervalAbsent || intervalPresent)) errors.push("actionVisibleFrom/actionVisibleUntil must both be null or a positive interval");
  if (actionRequired && !intervalPresent) errors.push("action-required video review must report a positive action window");
  const duration = Number(durationSec);
  if (intervalPresent && Number.isFinite(duration) && duration > 0 && until > duration + 0.25) {
    errors.push(`actionVisibleUntil exceeds candidate duration ${duration}s`);
    actionWindowValid = false;
  }
  return {
    schemaValid: errors.length === 0,
    actionWindowValid,
    errors,
    schema,
  };
}

/** Parse and validate in one fail-closed step. */
export function validateLocalVideoReviewJson(raw, context = {}) {
  try {
    const parsed = parseLocalVideoReviewJson(raw);
    const validation = validateLocalVideoReviewOutput(parsed, context);
    return {parsed, ...validation, parseError: null};
  } catch (error) {
    return {parsed: null, schemaValid: false, actionWindowValid: false, errors: [String(error?.message || error)], parseError: String(error?.message || error)};
  }
}

/**
 * Reuse the repository S15 admission validator when a caller supplies a complete, already-bound
 * selection context.  No rights, candidate identity, or ledger fields are invented here.  Without
 * that context this function performs only the compact local contract check above.
 */
export function validateLocalVideoReviewAgainstS15(value, {
  localContext = {},
  candidate = null,
  candidates = null,
  requirements = {},
  selectionContext = null,
} = {}) {
  const effectiveLocalContext = Object.keys(localContext || {}).length
    ? localContext
    : {requirements, candidate};
  const local = validateLocalVideoReviewOutput(value, effectiveLocalContext);
  let s15Errors = [];
  let usedExistingS15Validator = false;
  if (candidate && selectionContext && typeof selectionContext === "object") {
    usedExistingS15Validator = true;
    const selection = {...clone(selectionContext), ...clone(value)};
    s15Errors = validateSelection(selection, candidate, candidates || [candidate], requirements);
  }
  return {
    ...local,
    s15Valid: usedExistingS15Validator ? s15Errors.length === 0 : null,
    admissible: local.schemaValid && (!usedExistingS15Validator || s15Errors.length === 0),
    usedExistingS15Validator,
    s15Errors,
  };
}

function percentile(values, p) {
  const sorted = values.filter(numeric).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index), upper = Math.ceil(index);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

export function median(values) {
  return percentile(values, 0.5);
}

export function p95(values) {
  return percentile(values, 0.95);
}

function caseContext(row = {}) {
  const requirements = row.requirements || row.intent || {};
  const candidate = row.candidate || {};
  const mediaFile = row.mediaFile || row.videoFile || candidate.mediaFile || candidate.file || null;
  const durationSec = Number(row.durationSec ?? row.duration ?? candidate.duration ?? candidate.durationSec);
  const authoredAction = row.actionRequired ?? requirements.actionRequired;
  const actionRequired = authoredAction == null
    ? (requirements.actionRequirement?.mode ? requirements.actionRequirement.mode === "required" : true)
    : Boolean(authoredAction);
  return {
    caseId: String(row.caseId || row.id || candidate.id || "case"),
    candidateIdentity: String(row.candidateId || candidate.id || ""),
    mediaFile,
    candidate,
    candidates: Array.isArray(row.candidates) ? row.candidates : null,
    requirements,
    selectionContext: row.selectionContext || null,
    mustShow: asList(row.mustShow ?? requirements.mustShow),
    mustAvoid: asList(row.mustAvoid ?? requirements.mustAvoid),
    durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : null,
    actionRequired,
    expected: row.expected || row.adjudicated || {},
    request: row.request || {},
  };
}

function actionExpected(expected, context) {
  const value = expected?.actionWindow ?? expected?.actionWindowValid ?? expected?.action;
  if (value && typeof value === "object") {
    const from = Number(value.from), until = Number(value.until);
    if (Number.isFinite(from) && Number.isFinite(until)) return {known: true, required: true, from, until};
    if (typeof value.valid === "boolean") return {known: true, required: value.valid};
    if (typeof value.required === "boolean") return {known: true, required: value.required};
  }
  if (typeof value === "boolean") return {known: true, required: value};
  if (context.actionRequired === true) return {known: true, required: true};
  return {known: false, required: false};
}

function semanticExpected(expected) {
  if (typeof expected?.semanticCorrect === "boolean") return {known: true, value: expected.semanticCorrect};
  if (typeof expected?.semantic === "boolean") return {known: true, value: expected.semantic};
  if (typeof expected?.usable === "boolean") return {known: true, value: expected.usable};
  if (Number.isFinite(Number(expected?.semanticScore))) return {known: true, value: Number(expected.semanticScore) >= 8};
  return {known: false, value: false};
}

function semanticCorrect(output, expected, floor = 8) {
  const target = semanticExpected(expected);
  return target.known ? (Number(output?.scorecard?.semantic) >= floor) === target.value : null;
}

function actionCorrect(output, expected, context) {
  const target = actionExpected(expected, context);
  if (!target.known) return null;
  const valid = numeric(output?.actionVisibleFrom) && numeric(output?.actionVisibleUntil) && output.actionVisibleUntil > output.actionVisibleFrom;
  if (target.from != null && target.until != null) {
    return valid && Math.abs(output.actionVisibleFrom - target.from) <= 0.5 && Math.abs(output.actionVisibleUntil - target.until) <= 0.5;
  }
  return target.required ? valid : !valid;
}

function metricRate(correct, known) {
  return known ? correct / known : null;
}

function resourceAccumulator() {
  return {ramPeakMb: null, vramPeakMb: null, diskBytes: null, diskUsageMb: null, cpuUtilizationPct: null, gpuUtilizationPct: null};
}

function mergeResources(accumulator, resources = {}) {
  const aliases = {
    ramPeakMb: ["ramPeakMb", "ramMb", "rssMb", "ramPeakBytes", "rssBytes"],
    vramPeakMb: ["vramPeakMb", "vramMb", "vramPeakBytes"],
    diskBytes: ["diskBytes", "scratchBytes"],
    diskUsageMb: ["diskUsageMb", "scratchMb"],
    cpuUtilizationPct: ["cpuUtilizationPct", "cpuPct"],
    gpuUtilizationPct: ["gpuUtilizationPct", "gpuPct"],
  };
  for (const [key, names] of Object.entries(aliases)) {
    const value = names.map((name) => {
      const number = Number(resources?.[name]);
      return /Bytes$/.test(name) && Number.isFinite(number) ? number / (1024 * 1024) : number;
    }).find((number) => Number.isFinite(number) && number >= 0);
    if (value != null) accumulator[key] = accumulator[key] == null ? value : Math.max(accumulator[key], value);
  }
}

function normalizeResponse(response) {
  if (!response || response.ok === false) return {ok: false, status: response?.status || LOCAL_VISION_STATUS.UNAVAILABLE, errorClass: response?.errorClass || "LOCAL_PROVIDER_ERROR", error: response?.reason || response?.error || "local provider did not return a result"};
  const raw = response.output ?? response.text ?? response;
  return {ok: true, status: response.status || LOCAL_VISION_STATUS.AVAILABLE, raw, latencyMs: response.latencyMs, modelLoadMs: response.modelLoadMs, resources: response.resources || null};
}

function estimateTimes(latencies, modelLoadMs) {
  const perCandidateMs = median(latencies);
  const load = numeric(modelLoadMs) ? modelLoadMs : 0;
  const estimate = (count) => perCandidateMs == null ? null : load + perCandidateMs * count;
  return {
    perCandidateMs,
    fiveCandidatesMs: estimate(5),
    hundredCandidatesMs: estimate(100),
    fiveCandidatesSeconds: estimate(5) == null ? null : estimate(5) / 1000,
    hundredCandidatesSeconds: estimate(100) == null ? null : estimate(100) / 1000,
  };
}

/**
 * Run a bounded in-memory benchmark.  The provider is called once per case, serially, which is
 * important for the 2 GB MX570/16 GB laptop target and prevents accidental local-VLM fan-out.
 */
export async function runLocalVisionQualificationBenchmark({
  cases = [],
  provider = null,
  backend = "deterministic",
  dryRun = false,
  providerOptions = {},
  preprocessor = null,
  benchmarkPolicy = {},
  semanticFloor = 8,
  clock = performance,
} = {}) {
  const rows = Array.isArray(cases) ? cases.map(caseContext) : [];
  const localProvider = provider || createLocalVisionProvider({backend, dryRun, ...providerOptions});
  const latencies = [];
  const semanticRows = [];
  const actionRows = [];
  const resources = resourceAccumulator();
  const preprocessingLatencies = [];
  const frameCounts = [];
  const sceneCounts = [];
  mergeResources(resources, {rssMb: process.memoryUsage().rss / (1024 * 1024)});
  const results = [];
  let modelLoadMs = numeric(localProvider?.modelLoadMs) ? localProvider.modelLoadMs : null;
  for (const row of rows) {
    let preprocessing = null;
    let preprocessingError = null;
    if (typeof preprocessor === "function") {
      const preprocessingStarted = clock.now();
      try {
        preprocessing = await preprocessor({caseId: row.caseId, mediaFile: row.mediaFile, durationSec: row.durationSec, candidate: row.candidate});
        preprocessingLatencies.push(Math.max(0, clock.now() - preprocessingStarted));
        if (numeric(preprocessing?.frameCount)) frameCounts.push(preprocessing.frameCount);
        if (numeric(preprocessing?.sceneCount)) sceneCounts.push(preprocessing.sceneCount);
      } catch (error) {
        preprocessingError = String(error?.message || error);
        preprocessingLatencies.push(Math.max(0, clock.now() - preprocessingStarted));
      }
    }
    const request = {
      ...row.request,
      capability: LOCAL_VIDEO_REVIEW_CAPABILITY,
      providerId: LOCAL_VIDEO_REVIEW_PROVIDER_ID,
      caseId: row.caseId,
      candidateId: row.candidateIdentity || row.caseId,
      mediaFile: row.mediaFile,
      candidate: row.candidate,
      mustShow: row.mustShow,
      mustAvoid: row.mustAvoid,
      durationSec: row.durationSec,
      actionRequired: row.actionRequired,
      transmission: "none",
      preprocessing,
    };
    const started = clock.now();
    let response;
    try {
      response = await localProvider.review(request);
    } catch (error) {
      response = {ok: false, status: LOCAL_VISION_STATUS.UNAVAILABLE, errorClass: "LOCAL_PROVIDER_ERROR", reason: String(error?.message || error)};
    }
    const elapsed = Math.max(0, clock.now() - started);
    mergeResources(resources, {rssMb: process.memoryUsage().rss / (1024 * 1024)});
    const normalized = normalizeResponse(response);
    const latencyMs = numeric(normalized.latencyMs) ? normalized.latencyMs : elapsed;
    latencies.push(latencyMs);
    if (numeric(normalized.modelLoadMs) && modelLoadMs == null) modelLoadMs = normalized.modelLoadMs;
    mergeResources(resources, normalized.resources);
    const validation = normalized.ok
      ? validateLocalVideoReviewJson(normalized.raw, row)
      : {parsed: null, schemaValid: false, actionWindowValid: false, errors: [normalized.error], parseError: null};
    const s15Validation = validation.schemaValid && row.selectionContext
      ? validateLocalVideoReviewAgainstS15(validation.parsed, {
        localContext: row,
        candidate: row.candidate,
        candidates: row.candidates || [row.candidate],
        requirements: row.requirements || row.intent || {},
        selectionContext: row.selectionContext,
      })
      : null;
    const admissible = s15Validation ? s15Validation.admissible : validation.schemaValid;
    const semantic = validation.schemaValid ? semanticCorrect(validation.parsed, row.expected, semanticFloor) : false;
    const action = validation.schemaValid ? actionCorrect(validation.parsed, row.expected, row) : false;
    if (semantic != null) semanticRows.push(Boolean(semantic));
    if (action != null) actionRows.push(Boolean(action));
    results.push({
      caseId: row.caseId,
      candidateId: row.candidateIdentity || row.caseId,
      candidateIdentityBound: Boolean(row.candidateIdentity),
      status: normalized.status,
      ok: normalized.ok,
      errorClass: normalized.errorClass || null,
      reason: normalized.error || null,
      preprocessingError,
      schemaValid: validation.schemaValid,
      jsonParseValid: Boolean(normalized.ok && !validation.parseError && validation.parsed),
      admissible,
      s15Validated: Boolean(s15Validation),
      s15Errors: s15Validation?.s15Errors || [],
      actionWindowValid: validation.actionWindowValid,
      semanticCorrect: semantic,
      actionWindowCorrect: action,
      latencyMs,
      modelLoadMs: numeric(normalized.modelLoadMs) ? normalized.modelLoadMs : null,
      resources: normalized.resources || null,
      errors: validation.errors || [],
    });
  }
  const schemaSuccessCount = results.filter((result) => result.schemaValid).length;
  const schemaSuccessRate = results.length ? schemaSuccessCount / results.length : null;
  const jsonParseSuccessCount = results.filter((result) => result.jsonParseValid).length;
  const jsonParseSuccessRate = results.length ? jsonParseSuccessCount / results.length : null;
  const admissibilityCount = results.filter((result) => result.admissible).length;
  const admissibilityRate = results.length ? admissibilityCount / results.length : null;
  const identityBoundCount = results.filter((result) => result.candidateIdentityBound).length;
  const modelLoad = modelLoadMs;
  const estimates = estimateTimes(latencies, modelLoad);
  const metrics = {
    caseCount: results.length,
    schemaSuccessCount,
    schemaSuccessRate,
    schemaSuccess: schemaSuccessRate,
    jsonParseSuccessCount,
    jsonParseSuccessRate,
    jsonParseSuccess: jsonParseSuccessRate,
    admissibilityCount,
    admissibilityRate,
    admissibility: admissibilityRate,
    candidateIdentityBoundCount: identityBoundCount,
    candidateIdentityBindingRate: results.length ? identityBoundCount / results.length : null,
    semanticEvaluated: semanticRows.length,
    semanticAccuracy: metricRate(semanticRows.filter(Boolean).length, semanticRows.length),
    actionWindowEvaluated: actionRows.length,
    actionWindowAccuracy: metricRate(actionRows.filter(Boolean).length, actionRows.length),
    latencyMs: {
      count: latencies.length,
      median: median(latencies),
      p50: median(latencies),
      p95: p95(latencies),
      max: latencies.length ? Math.max(...latencies) : null,
    },
    preprocessing: {
      count: preprocessingLatencies.length,
      medianMs: median(preprocessingLatencies),
      p95Ms: p95(preprocessingLatencies),
      frameCount: frameCounts.length ? frameCounts.reduce((sum, value) => sum + value, 0) / frameCounts.length : null,
      sceneCount: sceneCounts.length ? sceneCounts.reduce((sum, value) => sum + value, 0) / sceneCounts.length : null,
    },
    latencyMedianMs: median(latencies),
    latencyP95Ms: p95(latencies),
    candidateThroughputPerMinute: median(latencies) > 0 ? 60_000 / median(latencies) : null,
    modelLoadMs: modelLoad,
    startupMs: modelLoad,
    ramPeakMb: resources.ramPeakMb,
    vramPeakMb: resources.vramPeakMb,
    diskBytes: resources.diskBytes,
    diskUsageMb: resources.diskUsageMb,
    resources: {
      ramPeakMb: resources.ramPeakMb,
      vramPeakMb: resources.vramPeakMb,
      diskBytes: resources.diskBytes,
      diskUsageMb: resources.diskUsageMb,
    },
    cpuUtilizationPct: resources.cpuUtilizationPct,
    gpuUtilizationPct: resources.gpuUtilizationPct,
    estimates,
    estimatedTimeFor5CandidatesSeconds: estimates.fiveCandidatesSeconds,
    estimatedTimeFor100CandidatesSeconds: estimates.hundredCandidatesSeconds,
  };
  const minimumCases = Math.max(1, Number(benchmarkPolicy.minimumCases || 1));
  const minimumSchema = Number(benchmarkPolicy.minimumSchemaSuccess ?? 1);
  const minimumJsonParse = Number(benchmarkPolicy.minimumJsonParseSuccess ?? 1);
  const minimumSemantic = Number(benchmarkPolicy.minimumSemanticAccuracy ?? 1);
  const minimumAction = Number(benchmarkPolicy.minimumActionWindowAccuracy ?? 1);
  const minimumIdentity = Number(benchmarkPolicy.minimumCandidateIdentityBinding ?? 1);
  const minimumAdmissibility = Number(benchmarkPolicy.minimumAdmissibility ?? 1);
  const qualificationPassed = results.length >= minimumCases
    && Number(schemaSuccessRate || 0) >= minimumSchema
    && Number(jsonParseSuccessRate || 0) >= minimumJsonParse
    && Number(admissibilityRate || 0) >= minimumAdmissibility
    && Number(results.length ? identityBoundCount / results.length : 0) >= minimumIdentity
    && (semanticRows.length === 0 || Number(metrics.semanticAccuracy) >= minimumSemantic)
    && (actionRows.length === 0 || Number(metrics.actionWindowAccuracy) >= minimumAction)
    && localProvider.status !== LOCAL_VISION_STATUS.DRY_RUN
    && localProvider.status !== LOCAL_VISION_STATUS.UNAVAILABLE
    && localProvider.available !== false;
  return {
    schemaVersion: LOCAL_VIDEO_REVIEW_SCHEMA_VERSION,
    qualificationOnly: true,
    productionEvidenceWritten: false,
    productionEvidence: false,
    s15StateWritten: false,
    s15Evidence: false,
    stateWrites: false,
    capability: LOCAL_VIDEO_REVIEW_CAPABILITY,
    providerId: LOCAL_VIDEO_REVIEW_PROVIDER_ID,
    backend: localProvider.backend || backend,
    modelId: localProvider.modelId || null,
    status: localProvider.status || (localProvider.available === false ? LOCAL_VISION_STATUS.UNAVAILABLE : LOCAL_VISION_STATUS.AVAILABLE),
    transmission: "none",
    qualificationPassed,
    metrics,
    thresholds: {minimumCases, minimumSchemaSuccess: minimumSchema, minimumJsonParseSuccess: minimumJsonParse, minimumAdmissibility, minimumCandidateIdentityBinding: minimumIdentity, minimumSemanticAccuracy: minimumSemantic, minimumActionWindowAccuracy: minimumAction},
    providerProbe: clone(localProvider.probe || null),
    results,
  };
}

export const buildLocalVisionResponseSchema = buildLocalVideoReviewSchema;
export const validateLocalVideoReview = validateLocalVideoReviewJson;
export const runQualificationBenchmark = runLocalVisionQualificationBenchmark;

export {
  createLocalVisionProvider,
  LOCAL_VISION_STATUS,
};
