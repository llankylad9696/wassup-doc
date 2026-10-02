import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {QuotaUnknownError, GeminiDeadlineError} from "./gemini_admission_errors.mjs";

const sha = value => crypto.createHash("sha256").update(String(value)).digest("hex");
const hashString = value => /^[a-f0-9]{32,128}$/i.test(String(value || ""));
const priorityRank = value => value === "final-review" ? 0 : value === "high" ? 1 : 2;
const terminalAuthStatus = value => ["QUALIFIED", "qualified"].includes(String(value || ""));

function readJsonMaybe(file) {
  if (!file || !fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { return null; }
}

function routeFor(config, kind) {
  const routes = config?.geminiObserverRoutes || {};
  if (["still", "image", "contact-strip", "frames"].includes(kind)) return routes.stills || {};
  if (["embedding", "dedupe", "similarity"].includes(kind)) return routes.embeddings || {};
  if (["final-watch-through", "final-review"].includes(kind)) return routes.finalWatchThrough || {};
  return routes.temporal || {};
}

function evidenceRows(evidence) { return Array.isArray(evidence?.cells) ? evidence.cells : []; }

function isQualified(evidence, model, fingerprint) {
  if (!evidence) return false;
  const rows = evidenceRows(evidence);
  const match = rows.find(row => row.model === model && (!fingerprint || row.keyFingerprint === fingerprint));
  if (match) return terminalAuthStatus(match.status);
  const legacy = evidence.capabilities?.[model] || evidence.capabilities?.[model?.capability];
  return terminalAuthStatus(legacy?.status) && (!fingerprint || legacy?.keyFingerprints?.includes?.(fingerprint));
}

function qualifiedModelNames(evidence, models = []) {
  return models.filter(model => evidenceRows(evidence).some(row => row.model === model && terminalAuthStatus(row.status))
    || terminalAuthStatus(evidence?.capabilities?.[model]?.status));
}

export function validateGeminiObservation(value) {
  const required = ["schemaVersion", "observationId", "requestId", "task", "model", "keyFingerprint", "mediaHashes", "observedAt", "findings", "confidence", "usage", "providerRequestId", "mayAccept"];
  const allowed = new Set(required);
  if (!value || typeof value !== "object" || Array.isArray(value) || required.some(key => !(key in value))
    || Object.keys(value).some(key => !allowed.has(key)) || value.schemaVersion !== "1.0.0" || value.mayAccept !== false
    || !Array.isArray(value.mediaHashes) || !Array.isArray(value.findings)
    || !value.usage || !Number.isInteger(value.usage.inputTokens) || !Number.isInteger(value.usage.outputTokens) || !Number.isInteger(value.usage.mediaTokens)) return false;
  const forbidden = /(?:accept|verdict|allocation|treatment|delivery)/i;
  const visit = item => {
    if (Array.isArray(item)) return item.every(visit);
    if (!item || typeof item !== "object") return true;
    for (const [key, nested] of Object.entries(item)) if (!(item === value && key === "mayAccept") && forbidden.test(key)) return false;
    for (const nested of Object.values(item)) if (!visit(nested)) return false;
    return true;
  };
  return visit(value);
}

export function selectGeminiObserverModels({config, evidence, job = {}, keyCandidates = []} = {}) {
  const kind = String(job.mediaKind || job.tier || "temporal").toLowerCase();
  const route = routeFor(config, kind);
  const configured = Array.isArray(route.models) ? route.models : [route.model, ...(route.fallbackModels || [])].filter(Boolean);
  const models = qualifiedModelNames(evidence, configured);
  const anyQualifiedCandidate = model => keyCandidates.some(candidate => isQualified(evidence, model, candidate.keyFingerprint || candidate.fingerprint));
  if (kind === "embedding" || kind === "dedupe" || kind === "similarity") return models.filter(model => anyQualifiedCandidate(model));
  if (["still", "image", "contact-strip", "frames"].includes(kind)) return models.filter(model => /^gemma-4-(?:31b-it|26b-a4b-it)$/.test(model) && anyQualifiedCandidate(model));
  if (["final-watch-through", "final-review"].includes(kind)) return models.filter(model => /^gemini-3(?:\.\d+)?-flash(?:$|-)/.test(model) && !/lite|live/i.test(model) && anyQualifiedCandidate(model));
  const live = (config?.geminiObserverRoutes?.live?.models || []).filter(model => /^gemini-.*-live/.test(model));
  const liveIndependence = evidence?.capabilities?.liveIndependence || evidence?.liveIndependence || {};
  const qualifiedLive = terminalAuthStatus(liveIndependence.status) && liveIndependence.independentCapacity === true;
  const liveModels = qualifiedLive ? live.filter(model => isQualified(evidence, model) && anyQualifiedCandidate(model)) : [];
  const flash = models.filter(model => /gemini-3\.[15]-flash-lite/.test(model) && anyQualifiedCandidate(model));
  return [...liveModels, ...flash];
}

export function createGeminiReviewScheduler({admission, observer, embedding = null, config = admission?.config || {}, clock = Date, qualificationEvidence = null, qualificationPath = null, keyProvider = null, checkpointPause = null} = {}) {
  if (!admission || typeof admission.reserve !== "function") throw new TypeError("shared Gemini admission authority is required");
  if (typeof observer !== "function") throw new TypeError("Gemini observer transport is required");
  const evidencePath = qualificationPath || config?.qualificationEvidencePath || "build/qualification/gemini_evidence_v1.json";
  const root = process.cwd();
  const evidence = qualificationEvidence || readJsonMaybe(path.isAbsolute(evidencePath) ? evidencePath : path.resolve(root, evidencePath));
  const maxQueue = Math.max(1, Number(config?.geminiAdmission?.maxQueueLength || 64));
  const maxWorkers = Math.max(1, Number(config?.geminiAdmission?.maxConcurrent || 16));
  const queue = [];
  const inFlight = new Set();
  const dedupePromises = new Map();
  const queueWaiters = [];
  const latencySamples = [];
  let completed = 0;
  let failed = 0;
  let pausedReason = null;

  const now = () => {
    if (typeof clock?.now !== "function") return Date.now();
    const value = clock.now();
    return value instanceof Date ? value.getTime() : Number(value);
  };
  const notifySpace = () => { while (queueWaiters.length && queue.length < maxQueue) queueWaiters.shift()(); };

  function modelOrder(job, keys) {
    return selectGeminiObserverModels({config, evidence, job, keyCandidates: keys});
  }

  function adaptiveConcurrency(job, models, keys, tokens) {
    let rpm = 0, tpm = 0;
    const usable = new Map();
    for (const model of models) {
      const limits = config?.publishedLimits?.[model] || {};
      const candidateIds = keys.filter(key => isQualified(evidence, model, key.keyFingerprint || key.fingerprint));
      for (const key of candidateIds) usable.set(`${model}:${key.projectId}`, {limits});
    }
    for (const {limits} of usable.values()) {
      if (Number.isFinite(Number(limits.rpm))) rpm += Number(limits.rpm);
      if (Number.isFinite(Number(limits.tpm))) tpm += Number(limits.tpm) * Number(config?.geminiAdmission?.tpmFactor ?? 0.95);
    }
    const samples = admission.getMetrics?.().perKeyModel?.flatMap(row => row.latencyMs || []) || [];
    const observed = samples.filter(Number.isFinite).sort((a, b) => a - b);
    const latency = observed.length ? observed[Math.floor((observed.length - 1) * 0.75)] : Number(config?.geminiAdmission?.bootstrapLatencyMs || 1000);
    latencySamples.push(latency);
    const rpmBound = rpm ? Math.max(1, Math.ceil(rpm * latency / 60_000)) : 1;
    const tpmBound = tpm ? Math.max(1, Math.floor(tpm * latency / (60_000 * Math.max(1, tokens)))) : 1;
    const liveSlots = models.some(model => /-live/.test(model))
      ? Number(evidence?.liveIndependence?.sessionSlots || evidence?.capabilities?.liveIndependence?.sessionSlots || 0)
      : Infinity;
    return Math.max(1, Math.min(maxWorkers, rpmBound, tpmBound, Number.isFinite(liveSlots) && liveSlots > 0 ? liveSlots : maxWorkers));
  }

  async function getKeys(job) {
    const keys = Array.isArray(job.keyCandidates) ? job.keyCandidates : (typeof keyProvider === "function" ? await keyProvider(job) : []);
    return keys.filter(item => item && (item.keyFingerprint || item.fingerprint) && item.projectId);
  }

  async function dispatch(job) {
    if (job.requiresOpusDecision && job.opusAvailable === false) {
      await pauseAtCheckpoint({jobId: job.jobId, checkpointId: job.checkpointId || null, reason: "opus-unavailable"});
      return {pausedAtCheckpoint: true, errorClass: "OPUS_OUTAGE_CHECKPOINT_REQUIRED", mayAccept: false};
    }
    const keys = await getKeys(job);
    const models = modelOrder(job, keys);
    if (!models.length) throw new QuotaUnknownError("No qualified Gemini observer route has usable key evidence", {requestId: job.jobId || null});
    const finalReview = job.finalReview === true || ["final-watch-through", "final-review"].includes(String(job.mediaKind || ""));
    const idBase = String(job.jobId || crypto.randomUUID());
    let lastError = null;
    for (const [modelIndex, model] of models.entries()) {
      if (!keys.some(key => isQualified(evidence, model, key.keyFingerprint || key.fingerprint))) continue;
      const qualifiedKeys = keys.filter(key => isQualified(evidence, model, key.keyFingerprint || key.fingerprint));
      const requestId = `${idBase}:${model}:attempt-${modelIndex + 1}`;
      let reservation;
      try {
        reservation = admission.reserve({
          requestId, task: String(job.task || job.tier || "media-review"), model, candidates: qualifiedKeys,
          inputTokens: job.estimatedInputTokens, maxOutputTokens: job.maxOutputTokens,
          mediaTokens: job.mediaTokens || 0, sessionTokens: job.sessionTokens || 0,
          deadlineAt: job.deadlineAt || null, priority: finalReview ? "final-review" : job.priority || "normal",
          quotaScope: job.quotaScope || "model", isLiveSession: /-live/.test(model),
        });
      } catch (error) { lastError = error; if (error.retryable) continue; throw error; }
      const selected = qualifiedKeys.find(key => (key.keyFingerprint || key.fingerprint) === reservation.keyFingerprint);
      const started = now();
      admission.markDispatched({reservationId: reservation.reservationId, dispatchAt: started});
      try {
        const call = String(job.mediaKind || "").includes("embedding") && embedding ? embedding : observer;
        const result = await call({job: {...job, mayAccept: false}, model, requestId, keyCandidate: selected, reservation, mayAccept: false});
        if (!validateGeminiObservation(result)) throw Object.assign(new Error("Gemini observation contract rejected output"), {code: "GEMINI_OBSERVATION_INVALID"});
        const elapsed = Math.max(0, now() - started);
        latencySamples.push(elapsed);
        const usage = result.usage || {};
        admission.reconcile({reservationId: reservation.reservationId, outcome: "success", actualInputTokens: usage.inputTokens, actualOutputTokens: usage.outputTokens, actualMediaTokens: usage.mediaTokens ?? 0, providerRequestId: result.providerRequestId || null, latencyMs: elapsed});
        completed += 1;
        return {...result, requestId, model, keyFingerprint: reservation.keyFingerprint, observedAt: result.observedAt || new Date(now()).toISOString(), mayAccept: false};
      } catch (error) {
        lastError = error;
        const status = Number(error?.status || 0);
        if (status === 429 || (status === 403 && error?.quotaMetric)) {
          admission.record429({reservationId: reservation.reservationId, status, bodySanitized: error?.bodySanitized || null, quotaMetric: error?.quotaMetric || null, quotaScope: error?.quotaScope || "unknown", retryAfterMs: error?.retryAfterMs ?? null, retryAfterRaw: error?.retryAfterRaw || null, providerRequestId: error?.providerRequestId || null});
        } else {
          admission.reconcile({reservationId: reservation.reservationId, outcome: status >= 500 || !status ? "uncertain" : "failure"});
        }
        if (status >= 500 || [401, 403, 404, 429].includes(status)) continue;
        throw error;
      }
    }
    throw lastError || new QuotaUnknownError("Qualified Gemini routes were exhausted", {requestId: idBase});
  }

  function workerLimit() {
    if (!queue.length) return 0;
    const head = queue[0].job;
    const keys = Array.isArray(head.keyCandidates) ? head.keyCandidates : [];
    const models = modelOrder(head, keys);
    const tokens = Number(head.estimatedInputTokens || 0) + Number(head.mediaTokens || 0) + Number(head.maxOutputTokens || 0);
    return adaptiveConcurrency(head, models, keys, Math.max(1, tokens));
  }

  function pump() {
    notifySpace();
    if (pausedReason) return;
    while (queue.length && inFlight.size < workerLimit()) {
      const item = queue.shift();
      notifySpace();
      if (item.deadlineAt != null && item.deadlineAt <= now()) {
        item.reject(new GeminiDeadlineError("Gemini job expired while waiting in the queue", {requestId: item.job.jobId || null}));
        failed += 1;
        continue;
      }
      inFlight.add(item);
      item.done = dispatch(item.job).then(item.resolve, error => { failed += 1; item.reject(error); }).finally(() => { inFlight.delete(item); pump(); });
    }
  }

  async function drain() {
    pump();
    if (pausedReason) return {drained: false, pausedAtCheckpoint: true, reason: pausedReason, ...getQueueMetrics()};
    while (queue.length || inFlight.size) {
      const pending = [...inFlight].map(item => item.done).filter(Boolean);
      if (pending.length) await Promise.allSettled(pending);
      else await new Promise(resolve => setTimeout(resolve, 0));
      pump();
      if (pausedReason) return {drained: false, pausedAtCheckpoint: true, reason: pausedReason, ...getQueueMetrics()};
    }
    return {drained: true, ...getQueueMetrics()};
  }

  async function pauseAtCheckpoint(reason = "requested") {
    pausedReason = String(typeof reason === "object" ? reason.reason || "requested" : reason).slice(0, 160);
    if (checkpointPause) await checkpointPause(typeof reason === "object" ? reason : {reason: pausedReason});
    return {pausedAtCheckpoint: true, reason: pausedReason, ...getQueueMetrics()};
  }

  async function enqueue(job) {
    const deadlineAt = job.deadlineAt == null ? null : (typeof job.deadlineAt === "number" ? job.deadlineAt : Date.parse(job.deadlineAt));
    if (deadlineAt != null && (!Number.isFinite(deadlineAt) || deadlineAt <= now())) throw new GeminiDeadlineError("Gemini job deadline has elapsed", {requestId: job.jobId || null});
    while (queue.length >= maxQueue) {
      if (deadlineAt != null && deadlineAt <= now()) throw new GeminiDeadlineError("Gemini job expired under queue backpressure", {requestId: job.jobId || null});
      await new Promise(resolve => queueWaiters.push(resolve));
    }
    const result = new Promise((resolve, reject) => {
      queue.push({job, resolve, reject, deadlineAt});
      queue.sort((a, b) => priorityRank(a.job.priority || (a.job.finalReview ? "final-review" : "normal")) - priorityRank(b.job.priority || (b.job.finalReview ? "final-review" : "normal"))
        || (a.deadlineAt ?? Infinity) - (b.deadlineAt ?? Infinity));
    });
    pump();
    return result;
  }

  async function submit(job = {}) {
    if (!job || typeof job !== "object") throw new TypeError("Gemini review job must be an object");
    const dedupeInputs = {mediaHash: job.mediaHash, taskContractHash: job.taskContractHash, modelVersion: job.modelVersion || "configured"};
    if (!hashString(dedupeInputs.mediaHash) || !hashString(dedupeInputs.taskContractHash)) throw new QuotaUnknownError("Gemini review requires SHA-256 media and task-contract identities", {requestId: job.jobId || null});
    const dedupeKey = sha(`${dedupeInputs.mediaHash}:${dedupeInputs.taskContractHash}:${dedupeInputs.modelVersion}`);
    if (dedupePromises.has(dedupeKey)) return dedupePromises.get(dedupeKey);
    const claim = admission.claimDedupe?.({...dedupeInputs, requestId: String(job.jobId || crypto.randomUUID())}) || {claimed: true};
    if (!claim.claimed) return {deduplicated: true, requestId: claim.requestId, observationId: claim.observationId || null, status: claim.status, mayAccept: false};
    const promise = enqueue(job).then(result => {
      admission.completeDedupe?.({...dedupeInputs, observationId: result.observationId || result.requestId || null, status: result.pausedAtCheckpoint ? "paused" : "complete"});
      return result;
    }, error => {
      admission.completeDedupe?.({...dedupeInputs, status: "failed"});
      throw error;
    });
    dedupePromises.set(dedupeKey, promise);
    return promise;
  }

  async function submitStream(asyncIterable) {
    if (!asyncIterable?.[Symbol.asyncIterator]) throw new TypeError("submitStream requires an async iterable");
    const results = [];
    for await (const job of asyncIterable) results.push(submit(job));
    return Promise.all(results);
  }

  async function reserveFinalReview(job = {}) {
    const keys = await getKeys(job);
    const route = routeFor(config, "final-watch-through");
    const models = qualifiedModelNames(evidence, route.models || []);
    for (const model of models) {
      const qualifiedKeys = keys.filter(key => isQualified(evidence, model, key.keyFingerprint || key.fingerprint));
      if (!qualifiedKeys.length) continue;
      const reservation = admission.reserveFinalReviewBudget({model, candidates: qualifiedKeys});
      return submit({...job, mediaKind: "final-watch-through", finalReview: true, priority: "final-review", jobId: job.jobId || `final-review:${model}`});
    }
    throw new QuotaUnknownError("No qualified Gemini 3 flash model can reserve final-watch-through capacity");
  }

  function getQueueMetrics() {
    const ages = queue.map(item => Math.max(0, now() - (Number(item.job.queuedAt) || now())));
    return {queued: queue.length, inFlight: inFlight.size, maxQueue, maxWorkers, completed, failed, averageObservedLatencyMs: latencySamples.length ? latencySamples.reduce((sum, n) => sum + n, 0) / latencySamples.length : null, queueAgeMs: ages, oldestQueueAgeMs: ages.length ? Math.max(...ages) : 0};
  }

  return {submit, submitStream, drain, pauseAtCheckpoint, dedupe: inputs => admission.claimDedupe?.(inputs) || {claimed: true}, reserveFinalReview, getQueueMetrics};
}
