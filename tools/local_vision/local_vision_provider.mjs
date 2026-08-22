/**
 * Qualification-only local visual provider adapters.
 *
 * This module deliberately does not register a provider, write a ledger, or touch any S15
 * artifact.  It is a small boundary for an isolated benchmark process to ask whether a local
 * backend is present and, when one is explicitly wired by the caller, invoke it.  A missing
 * Python/model dependency is an unavailable capability, never an invitation to fall back to a
 * different model or to manufacture a verdict.
 */

import {spawnSync} from "node:child_process";

export const LOCAL_VIDEO_REVIEW_CAPABILITY = "local-video-review";
export const LOCAL_VIDEO_REVIEW_PROVIDER_ID = "local-video-review";
export const LOCAL_VISION_PROVIDER_SCHEMA_VERSION = 1;

export const LOCAL_VISION_STATUS = Object.freeze({
  AVAILABLE: "available",
  UNAVAILABLE: "unavailable",
  DRY_RUN: "dry-run",
});

/**
 * The names are intentionally small and explicit.  They describe an experiment lane and are not
 * production routing identifiers.  The package list is only used for a read-only import probe;
 * this module never installs packages or downloads model weights.
 */
export const LOCAL_VISION_BACKENDS = Object.freeze({
  deterministic: Object.freeze({
    id: "deterministic",
    family: "deterministic",
    modelId: null,
    packages: [],
  }),
  siglip: Object.freeze({
    id: "siglip",
    family: "siglip",
    modelId: "google/siglip-base-patch16-224",
    packages: ["transformers", "PIL", "numpy"],
  }),
  "siglip-openvino": Object.freeze({
    id: "siglip-openvino",
    family: "siglip",
    modelId: "google/siglip-base-patch16-224",
    packages: ["openvino", "transformers", "PIL", "numpy"],
  }),
  florence: Object.freeze({
    id: "florence",
    family: "florence",
    modelId: "microsoft/Florence-2-base",
    packages: ["transformers", "torch", "PIL", "numpy"],
  }),
  smolvlm: Object.freeze({
    id: "smolvlm",
    family: "smolvlm",
    modelId: "HuggingFaceTB/SmolVLM2-500M-Video-Instruct",
    packages: ["transformers", "torch", "PIL", "numpy"],
  }),
  "smolvlm-256m": Object.freeze({
    id: "smolvlm-256m",
    family: "smolvlm",
    modelId: "HuggingFaceTB/SmolVLM2-256M-Video-Instruct",
    packages: ["transformers", "torch", "PIL", "numpy"],
  }),
});

const BACKEND_ALIASES = new Map([
  ["openvino", "siglip-openvino"],
  ["openvino-cpu", "siglip-openvino"],
  ["openvino-intel-gpu", "siglip-openvino"],
  ["openvino-siglip", "siglip-openvino"],
  ["siglip_openvino", "siglip-openvino"],
  ["florence-2", "florence"],
  ["florence2", "florence"],
  ["smolvlm2", "smolvlm"],
  ["smolvlm-500m", "smolvlm"],
  ["smolvlm2-500m", "smolvlm"],
  ["smolvlm500", "smolvlm"],
  ["smolvlm256m", "smolvlm-256m"],
  ["smolvlm2-256m", "smolvlm-256m"],
  ["smolvlm256", "smolvlm-256m"],
]);

function finiteNonNegative(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function normalizeBackend(value = "deterministic") {
  const raw = String(value || "deterministic").trim().toLowerCase();
  const id = BACKEND_ALIASES.get(raw) || raw;
  return LOCAL_VISION_BACKENDS[id] || null;
}

function importName(name) {
  // Python imports differ from package display names used in diagnostics.
  if (name === "PIL") return "PIL";
  if (name === "optimum-intel") return "optimum.intel";
  return name;
}

function pythonProbeScript(packages) {
  const imports = packages.map((name) => `import ${importName(name)}`).join("; ");
  return [
    "import sys",
    imports || "pass",
    "print(sys.version.split()[0])",
  ].join("; ");
}

/**
 * Read-only Python/backend probe.  It is synchronous on purpose: qualification startup should
 * make one bounded decision before any media work begins.  Callers may supply spawnSyncImpl in
 * tests or an orchestrator that owns its own process sandbox.
 */
export function probeLocalVisionBackend({
  backend = "deterministic",
  pythonCommand = process.env.LOCAL_VISION_PYTHON || "python",
  timeoutMs = 10_000,
  spawnSyncImpl = spawnSync,
} = {}) {
  const definition = normalizeBackend(backend);
  if (!definition) {
    return {
      schemaVersion: LOCAL_VISION_PROVIDER_SCHEMA_VERSION,
      capability: LOCAL_VIDEO_REVIEW_CAPABILITY,
      providerId: LOCAL_VIDEO_REVIEW_PROVIDER_ID,
      backend: String(backend || ""),
      status: LOCAL_VISION_STATUS.UNAVAILABLE,
      available: false,
      reason: "unknown-local-backend",
      missingPackages: [],
    };
  }
  if (definition.family === "deterministic") {
    return {
      schemaVersion: LOCAL_VISION_PROVIDER_SCHEMA_VERSION,
      capability: LOCAL_VIDEO_REVIEW_CAPABILITY,
      providerId: LOCAL_VIDEO_REVIEW_PROVIDER_ID,
      backend: definition.id,
      family: definition.family,
      modelId: definition.modelId,
      status: LOCAL_VISION_STATUS.AVAILABLE,
      available: true,
      reason: "deterministic-backend-available",
      missingPackages: [],
      pythonCommand: null,
      pythonVersion: null,
    };
  }

  const command = String(pythonCommand || "python").trim() || "python";
  const timeout = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Number(timeoutMs) : 10_000;
  let result;
  try {
    result = spawnSyncImpl(command, ["-c", pythonProbeScript(definition.packages)], {
      encoding: "utf8",
      timeout,
      windowsHide: true,
      maxBuffer: 16 * 1024,
    });
  } catch (error) {
    return unavailableProbe(definition, `python-probe-error:${error?.code || error?.message || "unknown"}`, command);
  }
  const status = Number(result?.status);
  const signal = result?.signal;
  const stderr = String(result?.stderr || "").trim();
  const stdout = String(result?.stdout || "").trim();
  if (status === 0 && !signal) {
    return {
      schemaVersion: LOCAL_VISION_PROVIDER_SCHEMA_VERSION,
      capability: LOCAL_VIDEO_REVIEW_CAPABILITY,
      providerId: LOCAL_VIDEO_REVIEW_PROVIDER_ID,
      backend: definition.id,
      family: definition.family,
      modelId: definition.modelId,
      status: LOCAL_VISION_STATUS.AVAILABLE,
      available: true,
      reason: "python-backend-imports-available",
      missingPackages: [],
      pythonCommand: command,
      pythonVersion: stdout.split(/\r?\n/)[0] || null,
    };
  }
  const reason = result?.error?.code
    ? `python-unavailable:${result.error.code}`
    : signal
      ? `python-probe-timeout:${signal}`
      : `missing-python-dependencies:${stderr.split(/\r?\n/)[0] || `exit-${status}`}`;
  return unavailableProbe(definition, reason, command, stderr);
}

function unavailableProbe(definition, reason, pythonCommand, stderr = "") {
  return {
    schemaVersion: LOCAL_VISION_PROVIDER_SCHEMA_VERSION,
    capability: LOCAL_VIDEO_REVIEW_CAPABILITY,
    providerId: LOCAL_VIDEO_REVIEW_PROVIDER_ID,
    backend: definition.id,
    family: definition.family,
    modelId: definition.modelId,
    status: LOCAL_VISION_STATUS.UNAVAILABLE,
    available: false,
    reason: String(reason || "local-backend-unavailable"),
    missingPackages: [...definition.packages],
    pythonCommand,
    pythonVersion: null,
    diagnostics: stderr ? stderr.slice(0, 500) : null,
  };
}

function dryRunReview(request = {}) {
  const mustShow = Array.isArray(request.mustShow) ? request.mustShow : [];
  const mustAvoid = Array.isArray(request.mustAvoid) ? request.mustAvoid : [];
  const candidateId = String(request.candidateId || request.candidate?.id || "candidate");
  const actionRequired = request.actionRequired !== false;
  return {
    verifiedContent: `Dry-run only: no visual inference was performed for ${candidateId}.`,
    scorecard: {semantic: 0, action: 0, tone: 0, audienceFit: 0, editability: 0, quality: 0},
    reason: "Deterministic dry-run validates transport and schema shape only; it is not visual evidence.",
    mustShowEvidence: mustShow.map((requirement) => ({requirement, evidence: "Not evaluated in deterministic dry-run."})),
    mustAvoidEvidence: mustAvoid.map((exclusion) => ({exclusion, verifiedAbsent: false, evidence: "Not evaluated in deterministic dry-run."})),
    // Keep the transport fixture schema-valid even for an action-required case.  The score is
    // deliberately zero and the text says no inference occurred, so this cannot be mistaken for
    // an admissible visual judgement.
    actionVisibleFrom: actionRequired ? 0 : null,
    actionVisibleUntil: actionRequired ? 1 : null,
    hasCameraMotion: false,
  };
}

/**
 * Construct an isolated provider handle.  `invoke` is intentionally injected by the benchmark
 * runner; no package import, model load, download, or production route is attempted here.
 */
export function createLocalVisionProvider({
  backend = "deterministic",
  dryRun = false,
  probe,
  invoke,
  pythonCommand,
  timeoutMs,
  spawnSyncImpl,
} = {}) {
  const definition = normalizeBackend(backend);
  const probeResult = probe && typeof probe === "object"
    ? {...probe}
    : probeLocalVisionBackend({backend, pythonCommand, timeoutMs, spawnSyncImpl});
  const dryRunUsable = Boolean(dryRun && definition?.family === "deterministic");
  const status = dryRunUsable ? LOCAL_VISION_STATUS.DRY_RUN : probeResult.status;
  const available = dryRunUsable || probeResult.available === true;
  const provider = {
    schemaVersion: LOCAL_VISION_PROVIDER_SCHEMA_VERSION,
    capability: LOCAL_VIDEO_REVIEW_CAPABILITY,
    providerId: LOCAL_VIDEO_REVIEW_PROVIDER_ID,
    backend: definition?.id || String(backend || ""),
    family: definition?.family || null,
    modelId: definition?.modelId || null,
    transmission: "none",
    status,
    available,
    dryRun: dryRunUsable,
    modelLoadMs: finiteNonNegative(probeResult.modelLoadMs),
    probe: probeResult,
    async review(request = {}) {
      if (dryRunUsable) return {ok: true, status: LOCAL_VISION_STATUS.DRY_RUN, output: dryRunReview(request), latencyMs: 0, modelLoadMs: 0};
      if (!available) {
        return {
          ok: false,
          status: LOCAL_VISION_STATUS.UNAVAILABLE,
          errorClass: "LOCAL_PROVIDER_UNAVAILABLE",
          reason: probeResult.reason || "local backend unavailable",
          output: null,
        };
      }
      if (typeof invoke !== "function") {
        return {
          ok: false,
          status: LOCAL_VISION_STATUS.UNAVAILABLE,
          errorClass: "LOCAL_BACKEND_NOT_WIRED",
          reason: "backend is present but no isolated invoke function was supplied",
          output: null,
        };
      }
      try {
        const result = await invoke({
          capability: LOCAL_VIDEO_REVIEW_CAPABILITY,
          providerId: LOCAL_VIDEO_REVIEW_PROVIDER_ID,
          backend: definition?.id || String(backend || ""),
          modelId: definition?.modelId || null,
          transmission: "none",
          request,
        });
        return {
          ok: result?.ok !== false,
          status: result?.status || LOCAL_VISION_STATUS.AVAILABLE,
          output: result?.output ?? result?.text ?? result,
          text: typeof result?.text === "string" ? result.text : undefined,
          latencyMs: finiteNonNegative(result?.latencyMs),
          modelLoadMs: finiteNonNegative(result?.modelLoadMs),
          resources: result?.resources || null,
          errorClass: result?.errorClass || null,
          reason: result?.reason || null,
        };
      } catch (error) {
        return {
          ok: false,
          status: LOCAL_VISION_STATUS.UNAVAILABLE,
          errorClass: "LOCAL_BACKEND_ERROR",
          reason: String(error?.message || error || "local backend invocation failed"),
          output: null,
        };
      }
    },
  };
  return provider;
}

export function listLocalVisionBackends() {
  return Object.values(LOCAL_VISION_BACKENDS).map((definition) => ({...definition, packages: [...definition.packages]}));
}

// Friendly aliases for an orchestrator that treats provider probing and creation as separate
// steps.  They intentionally point at the same implementation so the capability contract cannot
// drift between names.
export const probeLocalVisionProvider = probeLocalVisionBackend;
export const LOCAL_VIDEO_REVIEW = LOCAL_VIDEO_REVIEW_CAPABILITY;

export {normalizeBackend};
