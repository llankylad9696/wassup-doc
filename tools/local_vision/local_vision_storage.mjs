import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {fileURLToPath} from "node:url";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CONFIG_PATH = path.resolve(MODULE_DIR, "config.json");

export const LOCAL_VISION_STATUS = Object.freeze({
  READY: "ready",
  DEGRADED: "degraded",
  UNAVAILABLE: "unavailable",
  ERROR: "error",
});

export const LOCAL_VISION_STORAGE_MODE = Object.freeze({
  PREFERRED: "preferred",
  FALLBACK: "fallback",
  NONE: "none",
});

export const LOCAL_VISION_CAPABILITY_STATUS = Object.freeze({
  AVAILABLE: "available",
  UNAVAILABLE: "unavailable",
});

const BYTES_PER_GIB = 1024 ** 3;
const DEFAULT_FALLBACK_MIN_FREE_BYTES = 5 * BYTES_PER_GIB;
const DEFAULT_HEAVYWEIGHT_MIN_FREE_BYTES = 8 * BYTES_PER_GIB;

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function readConfig(configPath = DEFAULT_CONFIG_PATH, fsApi = fs) {
  try {
    const raw = fsApi.readFileSync(configPath, "utf8");
    const config = JSON.parse(raw);
    if (!isRecord(config)) throw new Error("local-vision storage config must be an object");
    return config;
  } catch (error) {
    // The resolver remains useful when copied without its optional config. The returned warning
    // makes a missing/broken config visible without turning local preprocessing into a production
    // gate.
    return {
      preferred: {},
      fallback: {minimumFreeBytes: DEFAULT_FALLBACK_MIN_FREE_BYTES},
      heavyweight: {minimumFreeBytes: DEFAULT_HEAVYWEIGHT_MIN_FREE_BYTES},
      _configWarning: `could not read local-vision storage config: ${error?.message || String(error)}`,
    };
  }
}

function numberOr(value, fallback) {
  return Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : fallback;
}

function normalisePath(value, fallback) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function isAbsolutePath(value) {
  const text = String(value || "");
  return path.isAbsolute(text) || path.win32.isAbsolute(text);
}

function pathMapFromConfig(config, options) {
  const preferred = isRecord(config.preferred) ? config.preferred : {};
  const storage = isRecord(config.storage) ? config.storage : {};
  const preferredBase = normalisePath(options.preferredBase ?? preferred.base ?? storage.preferredRoot, "D:\\WassupDoc");
  const models = normalisePath(options.modelsPath ?? preferred.models,
    isAbsolutePath(storage.models) ? String(storage.models) : path.join(preferredBase, normalisePath(storage.models, "Models")));
  const scratch = normalisePath(options.scratchPath ?? preferred.scratch,
    isAbsolutePath(storage.scratch) ? String(storage.scratch) : path.join(preferredBase, normalisePath(storage.scratch, "Scratch")));
  const cache = normalisePath(options.cachePath ?? preferred.cache,
    isAbsolutePath(storage.cache) ? String(storage.cache) : path.join(preferredBase, normalisePath(storage.cache, "Cache")));
  return {
    base: preferredBase,
    models,
    scratch,
    cache,
    huggingface: path.join(models, "huggingface"),
    torch: path.join(models, "torch"),
    temp: path.join(scratch, "temp"),
  };
}

function driveRootFromConfig(config, options) {
  const preferred = isRecord(config.preferred) ? config.preferred : {};
  const storage = isRecord(config.storage) ? config.storage : {};
  const preferredBase = normalisePath(options.preferredBase ?? preferred.base ?? storage.preferredRoot, "D:\\WassupDoc");
  const inferredDrive = /^[A-Za-z]:[\\/]/.test(preferredBase) ? `${preferredBase.slice(0, 2)}\\` : "D:\\";
  return normalisePath(options.driveRoot ?? preferred.driveRoot, inferredDrive);
}

function existingAncestor(root, {fsApi = fs} = {}) {
  let current = root;
  for (let i = 0; i < 64; i += 1) {
    try {
      if (fsApi.existsSync(current)) return current;
    } catch {
      return null;
    }
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
  return null;
}

function inspectDisk(root, {fsApi = fs} = {}) {
  const constants = fsApi.constants || fs.constants;
  const result = {
    root,
    exists: false,
    readable: false,
    writable: false,
    totalBytes: null,
    freeBytes: null,
    availableBytes: null,
    status: "unavailable",
    reason: "path-missing",
  };

  let probeRoot;
  try {
    result.exists = Boolean(fsApi.existsSync(root));
    probeRoot = result.exists ? root : existingAncestor(root, {fsApi});
  } catch (error) {
    result.reason = "path-probe-failed";
    result.error = error?.message || String(error);
    return result;
  }
  if (!probeRoot) return result;

  try {
    fsApi.accessSync(probeRoot, constants.R_OK);
    result.readable = true;
  } catch {
    result.reason = "path-not-readable";
  }

  try {
    fsApi.accessSync(probeRoot, constants.W_OK);
    result.writable = true;
  } catch {
    result.reason = "path-not-writable";
  }

  try {
    if (typeof fsApi.statfsSync !== "function") throw new Error("statfsSync is unavailable");
    const stat = fsApi.statfsSync(probeRoot);
    const blockSize = numberOr(stat.bsize ?? stat.frsize, 0);
    const totalBlocks = numberOr(stat.blocks, 0);
    const availableBlocks = numberOr(stat.bavail ?? stat.bfree, 0);
    if (blockSize > 0 && totalBlocks > 0) {
      result.totalBytes = totalBlocks * blockSize;
      result.freeBytes = availableBlocks * blockSize;
      result.availableBytes = result.freeBytes;
    } else {
      throw new Error("filesystem statistics did not include block counts");
    }
  } catch (error) {
    result.diskProbeError = error?.message || String(error);
  }

  if (result.readable && result.writable && Number.isFinite(result.freeBytes)) {
    result.status = result.exists ? "ready" : "target-creatable";
    result.reason = result.exists ? "ready" : "target-creatable";
  } else if (result.readable && result.writable) {
    result.status = "capacity-unknown";
    result.reason = "capacity-unknown";
  } else {
    result.status = "unavailable";
  }
  return result;
}

function ensureWritableDirectory(directory, {fsApi = fs} = {}) {
  const constants = fsApi.constants || fs.constants;
  try {
    fsApi.mkdirSync(directory, {recursive: true});
    fsApi.accessSync(directory, constants.R_OK | constants.W_OK);
    // Access checks can be optimistic on some Windows/network filesystems. A short-lived probe
    // verifies that the exact directory can receive scratch/model metadata, then is removed.
    const probe = path.join(directory, `.local-vision-write-probe-${process.pid}-${randomUUID()}`);
    fsApi.writeFileSync(probe, "local-vision-write-probe\n", {flag: "wx"});
    fsApi.unlinkSync(probe);
    return {ok: true};
  } catch (error) {
    return {ok: false, error: error?.message || String(error)};
  }
}

function preparePaths(paths, {fsApi = fs} = {}) {
  const directories = [paths.base, paths.models, paths.scratch, paths.cache, paths.huggingface, paths.torch, paths.temp];
  const failures = [];
  for (const directory of directories) {
    const result = ensureWritableDirectory(directory, {fsApi});
    if (!result.ok) failures.push({path: directory, error: result.error});
  }
  return {ok: failures.length === 0, failures};
}

function defaultFallbackBase(config, options, osApi = os) {
  const fallback = isRecord(config.fallback) ? config.fallback : {};
  if (options.fallbackBase) return options.fallbackBase;
  const directoryName = normalisePath(fallback.directoryName, "WassupDoc\\LocalVision");
  // directoryName in the config is intentionally relative; this keeps the resolver portable and
  // avoids writing a fallback under the repository or changing Windows' machine TEMP setting.
  const tempRoot = typeof osApi.tmpdir === "function" ? osApi.tmpdir() : os.tmpdir();
  return path.join(tempRoot, ...directoryName.split(/[\\/]+/).filter(Boolean));
}

function detectResources(root, {fsApi = fs, osApi = os} = {}) {
  const cpus = typeof osApi.cpus === "function" ? osApi.cpus() : [];
  const totalMemoryBytes = typeof osApi.totalmem === "function" ? osApi.totalmem() : null;
  const freeMemoryBytes = typeof osApi.freemem === "function" ? osApi.freemem() : null;
  const disk = inspectDisk(root, {fsApi});
  return {
    cpu: {
      logicalCores: cpus.length || null,
      model: cpus[0]?.model || null,
      architecture: typeof osApi.arch === "function" ? osApi.arch() : process.arch,
    },
    memory: {
      totalBytes: Number.isFinite(totalMemoryBytes) ? totalMemoryBytes : null,
      freeBytes: Number.isFinite(freeMemoryBytes) ? freeMemoryBytes : null,
    },
    disk,
  };
}

function writableDriveProbe({driveRoot, preferredBase, options, fsApi}) {
  if (typeof options.driveAvailable === "boolean") return options.driveAvailable;
  // On non-Windows hosts a literal `D:\\` is not a drive. Tests and embedding callers can pass a
  // temporary preferredBase (or driveAvailable) to exercise the preferred path deterministically.
  if (process.platform !== "win32" && options.preferredBase && !options.driveRoot) {
    // An injected non-Windows preferredBase is a test/embedding drive stand-in. Probe its parent
    // so a caller can let the resolver create the final WassupDoc directory itself.
    return Boolean(existingAncestor(path.dirname(preferredBase), {fsApi}));
  }
  if (process.platform !== "win32" && !options.preferredBase && !options.driveRoot) return false;
  try {
    return Boolean(fsApi.existsSync(driveRoot));
  } catch {
    return false;
  }
}

function statusFor({preferredReady, fallbackReady, lightweightAvailable, heavyweightAvailable}) {
  if (preferredReady && heavyweightAvailable && lightweightAvailable) return LOCAL_VISION_STATUS.READY;
  if (fallbackReady && lightweightAvailable) return LOCAL_VISION_STATUS.DEGRADED;
  if (preferredReady || fallbackReady) return LOCAL_VISION_STATUS.DEGRADED;
  return LOCAL_VISION_STATUS.UNAVAILABLE;
}

/**
 * Resolve local-vision storage and host resources without mutating process.env or machine-wide
 * TEMP/TMP. `env` is an explicit child-process environment overlay; pass it to spawn/exec.
 */
export function resolveLocalVisionStorage(options = {}) {
  const fsApi = options.fsApi || fs;
  const osApi = options.osApi || os;
  const config = options.config || readConfig(options.configPath || DEFAULT_CONFIG_PATH, fsApi);
  const preferred = pathMapFromConfig(config, options);
  const driveRoot = driveRootFromConfig(config, options);
  const fallbackBase = defaultFallbackBase(config, options, osApi);
  const fallback = {
    base: fallbackBase,
    models: path.join(fallbackBase, "Models"),
    scratch: path.join(fallbackBase, "Scratch"),
    cache: path.join(fallbackBase, "Cache"),
  };
  fallback.huggingface = path.join(fallback.models, "huggingface");
  fallback.torch = path.join(fallback.models, "torch");
  fallback.temp = path.join(fallback.scratch, "temp");

  const preferredDisk = inspectDisk(driveRoot, {fsApi});
  const driveAvailable = writableDriveProbe({driveRoot, preferredBase: preferred.base, options, fsApi});
  const preferredPrepared = driveAvailable ? preparePaths(preferred, {fsApi}) : {ok: false, failures: []};
  const preferredResources = detectResources(driveAvailable ? preferred.base : driveRoot, {fsApi, osApi});
  const fallbackResources = detectResources(fallbackBase, {fsApi, osApi});

  // Prefer the requested external drive whenever it is available and writable. Capacity is checked
  // before declaring heavyweight models usable; an unknown capacity fails closed for that class.
  const policy = isRecord(config.hardwarePolicy) ? config.hardwarePolicy : {};
  const policyScratchBytes = Number.isFinite(Number(policy.minFreeScratchGb))
    ? Number(policy.minFreeScratchGb) * BYTES_PER_GIB
    : null;
  const heavyMin = numberOr(config.heavyweight?.minimumFreeBytes, policyScratchBytes ?? DEFAULT_HEAVYWEIGHT_MIN_FREE_BYTES);
  const lightMin = numberOr(config.fallback?.minimumFreeBytes, policyScratchBytes ?? DEFAULT_FALLBACK_MIN_FREE_BYTES);
  const preferredFree = preferredResources.disk.freeBytes ?? preferredDisk.freeBytes;
  const preferredHeavyCapacity = Number.isFinite(preferredFree) && preferredFree >= heavyMin;
  const preferredLightCapacity = Number.isFinite(preferredFree) && preferredFree >= lightMin;
  const preferredReady = preferredPrepared.ok && preferredResources.disk.writable;
  const fallbackCapacity = Number.isFinite(fallbackResources.disk.freeBytes) && fallbackResources.disk.freeBytes >= lightMin;
  const fallbackPrepared = !preferredReady && fallbackCapacity ? preparePaths(fallback, {fsApi}) : {ok: false, failures: []};
  const fallbackReady = fallbackPrepared.ok && fallbackResources.disk.writable;

  const usePreferred = preferredReady;
  const useFallback = !usePreferred && fallbackReady;
  const selected = usePreferred ? preferred : useFallback ? fallback : null;
  const lightweightAvailable = Boolean(selected) && (usePreferred ? preferredLightCapacity : fallbackCapacity);
  const heavyweightAvailable = Boolean(usePreferred && preferredHeavyCapacity);
  const status = statusFor({preferredReady: usePreferred, fallbackReady: useFallback, lightweightAvailable, heavyweightAvailable});

  let statusReason = "ready";
  if (!driveAvailable) statusReason = useFallback ? "preferred-drive-unavailable-fallback-ready" : "preferred-drive-unavailable";
  else if (!preferredPrepared.ok) statusReason = "preferred-storage-unwritable";
  else if (!preferredHeavyCapacity) statusReason = Number.isFinite(preferredFree) ? "insufficient-disk-for-heavyweight" : "disk-capacity-unknown";
  else if (!lightweightAvailable) statusReason = "insufficient-disk-for-lightweight";
  if (!selected) statusReason = "no-writable-local-vision-storage";

  const paths = selected || {
    base: preferred.base,
    models: preferred.models,
    scratch: preferred.scratch,
    cache: preferred.cache,
    huggingface: preferred.huggingface,
    torch: preferred.torch,
    temp: preferred.temp,
  };
  const env = {
    HF_HOME: paths.huggingface,
    TORCH_HOME: paths.torch,
    TEMP: paths.temp,
    TMP: paths.temp,
  };
  const warnings = [];
  if (config._configWarning) warnings.push(config._configWarning);
  if (!driveAvailable) warnings.push("D: preferred local-vision storage is unavailable; heavyweight models remain unavailable");
  if (driveAvailable && !preferredPrepared.ok) warnings.push("preferred local-vision storage is not writable");
  if (status === LOCAL_VISION_STATUS.DEGRADED) warnings.push("local-vision resolver is degraded; this result is not provider qualification");
  if (!lightweightAvailable) warnings.push("lightweight local processing is unavailable until a writable path has safe disk headroom");
  if (!heavyweightAvailable) warnings.push("heavyweight local vision is unavailable; no multi-GB model download is authorized by this resolver");

  return {
    schemaVersion: 1,
    status,
    statusReason,
    storageMode: usePreferred ? LOCAL_VISION_STORAGE_MODE.PREFERRED : useFallback ? LOCAL_VISION_STORAGE_MODE.FALLBACK : LOCAL_VISION_STORAGE_MODE.NONE,
    paths: {...paths},
    env,
    processScopedEnv: true,
    mutatesProcessEnv: false,
    drive: {
      root: driveRoot,
      available: driveAvailable,
      writable: Boolean(preferredDisk.writable || preferredPrepared.ok),
      disk: preferredDisk,
    },
    resources: {
      preferred: preferredResources,
      fallback: fallbackResources,
    },
    capabilities: {
      lightweightProcessing: {
        status: lightweightAvailable ? LOCAL_VISION_CAPABILITY_STATUS.AVAILABLE : LOCAL_VISION_CAPABILITY_STATUS.UNAVAILABLE,
        available: lightweightAvailable,
        reason: lightweightAvailable ? "safe-local-storage" : statusReason,
      },
      heavyweightModels: {
        status: heavyweightAvailable ? LOCAL_VISION_CAPABILITY_STATUS.AVAILABLE : LOCAL_VISION_CAPABILITY_STATUS.UNAVAILABLE,
        available: heavyweightAvailable,
        reason: heavyweightAvailable ? "preferred-drive-and-capacity" : (!driveAvailable ? "preferred-drive-unavailable" : statusReason),
        minimumFreeBytes: heavyMin,
      },
      modelDownloads: {
        status: heavyweightAvailable ? LOCAL_VISION_CAPABILITY_STATUS.AVAILABLE : LOCAL_VISION_CAPABILITY_STATUS.UNAVAILABLE,
        allowed: heavyweightAvailable,
      },
    },
    thresholds: {
      lightweightMinimumFreeBytes: lightMin,
      heavyweightMinimumFreeBytes: heavyMin,
    },
    warnings,
  };
}

/** Read-only host/disk probe for callers that need resource telemetry before selecting paths. */
export function detectLocalVisionResources(root, options = {}) {
  return detectResources(root, {fsApi: options.fsApi || fs, osApi: options.osApi || os});
}

/** Read-only filesystem capacity/writability probe, useful for a pre-download guard. */
export function detectLocalVisionDisk(root, options = {}) {
  return inspectDisk(root, {fsApi: options.fsApi || fs});
}

/** Return a child-process env object. The caller's environment is never changed. */
export function buildLocalVisionProcessEnv(resolution, baseEnv = process.env) {
  if (!resolution || !isRecord(resolution.env)) throw new TypeError("a local-vision resolution is required");
  return {...baseEnv, ...resolution.env};
}

/**
 * Invoke a function with the resolver's process-scoped env overlay. This deliberately passes an
 * object instead of assigning process.env, so concurrent production work cannot inherit TEMP/TMP
 * changes accidentally.
 */
export function withLocalVisionEnvironment(resolution, fn, baseEnv = process.env) {
  if (typeof fn !== "function") throw new TypeError("withLocalVisionEnvironment requires a function");
  return fn(buildLocalVisionProcessEnv(resolution, baseEnv));
}

export const LOCAL_VISION_CONFIG_PATH = DEFAULT_CONFIG_PATH;
