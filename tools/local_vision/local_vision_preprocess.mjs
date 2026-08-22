#!/usr/bin/env node
/**
 * Deterministic, local-only video preprocessing.
 *
 * This module deliberately stops at timestamped frames.  It does not write S15 (or any
 * other production) evidence and it does not make a semantic/admissibility decision.  The
 * output is a cacheable input to a later local or cloud review lane.
 *
 * The default scene detector is an optional PySceneDetect subprocess.  When it is not
 * installed, an ffmpeg scene-filter is attempted and, finally, a deterministic single-scene
 * fallback is used.  All command invocation is injectable, which keeps qualification tests
 * hermetic and makes the adapter usable with a separately managed Python environment.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

export const LOCAL_VISION_PREPROCESS_SCHEMA_VERSION = 1;
export const LOCAL_VISION_PREPROCESS_CONTRACT_VERSION = "local-vision-preprocess-v1";

export const DEFAULT_PREPROCESSING_CONTRACT = Object.freeze({
  version: LOCAL_VISION_PREPROCESS_CONTRACT_VERSION,
  timestampPrecision: 6,
  sceneDetector: "auto",
  sceneThreshold: 27,
  fixedIntervalSec: 2,
  representativePolicy: "scene-midpoint",
  frameFormat: "jpg",
  frameQuality: 2,
});

const MAX_COMMAND_OUTPUT = 8 * 1024 * 1024;
const HASH_CHUNK_SIZE = 1024 * 1024;

function asText(value) {
  if (value === undefined || value === null) return "";
  return Buffer.isBuffer(value) ? value.toString("utf8") : String(value);
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]));
  }
  return value;
}

/** Stable JSON is used for cache identity.  Contract key order must not affect a cache hit. */
export function stableJson(value) {
  return JSON.stringify(stableValue(value));
}

export function hashBuffer(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

/** Stream a video hash rather than loading a potentially very large file into RAM. */
export function hashFileSync(filePath) {
  const fd = fs.openSync(filePath, "r");
  const hash = crypto.createHash("sha256");
  const buffer = Buffer.allocUnsafe(HASH_CHUNK_SIZE);
  try {
    let position = 0;
    while (true) {
      const bytes = fs.readSync(fd, buffer, 0, buffer.length, position);
      if (!bytes) break;
      hash.update(buffer.subarray(0, bytes));
      position += bytes;
    }
    return hash.digest("hex");
  } finally {
    fs.closeSync(fd);
  }
}

function positiveNumber(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new TypeError(`${label} must be a finite non-negative number`);
  return n;
}

function roundTimestamp(value, precision = 6) {
  const factor = 10 ** Math.max(0, Math.min(9, Number(precision) || 6));
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
}

export function timestampString(value, precision = 6) {
  const decimals = Math.max(0, Math.min(9, Number(precision) || 6));
  return roundTimestamp(value, decimals).toFixed(decimals);
}

function normalizeContract(contract = {}) {
  const merged = { ...DEFAULT_PREPROCESSING_CONTRACT, ...(contract || {}) };
  const fixedIntervalSec = Number(merged.fixedIntervalSec);
  if (!Number.isFinite(fixedIntervalSec) || fixedIntervalSec <= 0) {
    throw new TypeError("preprocessing contract fixedIntervalSec must be greater than zero");
  }
  const sceneThreshold = Number(merged.sceneThreshold);
  if (!Number.isFinite(sceneThreshold) || sceneThreshold < 0) {
    throw new TypeError("preprocessing contract sceneThreshold must be non-negative");
  }
  return {
    version: String(merged.version || LOCAL_VISION_PREPROCESS_CONTRACT_VERSION),
    timestampPrecision: Number(merged.timestampPrecision ?? 6),
    sceneDetector: String(merged.sceneDetector || "auto"),
    sceneThreshold,
    fixedIntervalSec,
    representativePolicy: String(merged.representativePolicy || "scene-midpoint"),
    frameFormat: String(merged.frameFormat || "jpg").toLowerCase(),
    frameQuality: Number(merged.frameQuality ?? 2),
  };
}

export function preprocessingContractHash(contract = {}) {
  return hashBuffer(stableJson(normalizeContract(contract)));
}

export function preprocessingCacheKey(videoHash, contract = {}) {
  if (!/^[a-f0-9]{64}$/i.test(String(videoHash))) throw new TypeError("videoHash must be a SHA-256 hex digest");
  const normalized = normalizeContract(contract);
  const contractHash = preprocessingContractHash(normalized);
  return {
    videoHash: String(videoHash).toLowerCase(),
    contractHash,
    key: `${String(videoHash).toLowerCase()}-${contractHash}`,
    contract: normalized,
  };
}

function isWritableDirectory(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve a cache location without changing process-global TEMP or creating project evidence.
 * D: is preferred on this machine; LOCAL_VISION_CACHE_DIR is an explicit operator override.
 */
export function resolveLocalVisionCacheDir({ cacheDir, env = process.env, platform = process.platform } = {}) {
  env = env || {};
  const candidates = [];
  if (cacheDir) candidates.push(path.resolve(String(cacheDir)));
  if (env.LOCAL_VISION_CACHE_DIR) candidates.push(path.resolve(String(env.LOCAL_VISION_CACHE_DIR)));
  if (platform === "win32") candidates.push("D:\\WassupDoc\\Cache\\local-vision\\preprocess");
  if (env.XDG_CACHE_HOME) candidates.push(path.join(env.XDG_CACHE_HOME, "wassup-doc", "local-vision", "preprocess"));
  if (env.LOCALAPPDATA) candidates.push(path.join(env.LOCALAPPDATA, "WassupDoc", "local-vision", "preprocess"));
  candidates.push(path.join(os.tmpdir(), "wassup-doc-local-vision", "preprocess"));
  for (const candidate of candidates) if (isWritableDirectory(candidate)) return candidate;
  throw new Error(`no writable local-vision cache directory; tried ${candidates.join(", ")}`);
}

function defaultRunCommand(command, args, options = {}) {
  return spawnSync(command, args, {
    shell: false,
    windowsHide: true,
    encoding: "utf8",
    timeout: Number(options.timeoutMs || 120000),
    maxBuffer: MAX_COMMAND_OUTPUT,
  });
}

function runCommand(run, command, args, options = {}) {
  let result;
  try {
    result = run(command, args, options);
  } catch (error) {
    return { status: null, stdout: "", stderr: error?.message || String(error), error };
  }
  if (!result || typeof result !== "object") return { status: 1, stdout: "", stderr: "invalid command result" };
  return {
    ...result,
    status: result.status === undefined ? (result.code === undefined ? 0 : result.code) : result.status,
    stdout: asText(result.stdout),
    stderr: asText(result.stderr),
  };
}

function commandSucceeded(result) {
  return result.status === 0 && !result.error;
}

/** Probe duration using the repository's existing ffprobe installation (or an injected adapter). */
export function probeVideo(videoPath, {
  ffprobePath = process.env.FFPROBE_PATH || "ffprobe",
  runCommand: injectedRun,
  probeAdapter,
  durationSec,
} = {}) {
  if (probeAdapter) {
    const supplied = probeAdapter(videoPath);
    const duration = positiveNumber(typeof supplied === "number" ? supplied : (supplied?.durationSec ?? supplied?.duration), "durationSec");
    if (duration <= 0) throw new Error("video duration must be greater than zero");
    return { ...(supplied && typeof supplied === "object" ? supplied : {}), durationSec: duration };
  }
  if (durationSec !== undefined && durationSec !== null) {
    const duration = positiveNumber(durationSec, "durationSec");
    if (duration <= 0) throw new Error("video duration must be greater than zero");
    return { durationSec, source: "supplied" };
  }
  const run = injectedRun || defaultRunCommand;
  const result = runCommand(run, ffprobePath, [
    "-v", "error", "-show_entries", "format=duration:stream=avg_frame_rate", "-of", "json", videoPath,
  ]);
  if (!commandSucceeded(result)) {
    throw new Error(`ffprobe unavailable or failed for ${videoPath}: ${result.stderr || result.error?.message || "unknown error"}`);
  }
  let parsed;
  try { parsed = JSON.parse(result.stdout); } catch (error) {
    throw new Error(`ffprobe returned invalid JSON for ${videoPath}: ${error.message}`);
  }
  const duration = Number(parsed?.format?.duration ?? parsed?.duration ?? parsed?.streams?.find((stream) => stream?.duration !== undefined)?.duration);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error(`ffprobe returned no positive duration for ${videoPath}`);
  return { durationSec: duration, streams: parsed.streams || [], format: parsed.format || {}, source: "ffprobe" };
}

const PYSCENEDETECT_SCRIPT = String.raw`
import json, sys
try:
    from scenedetect import open_video, SceneManager
    from scenedetect.detectors import ContentDetector
except Exception as exc:
    print(json.dumps({"ok": False, "reason": "import-failed", "message": str(exc)}))
    raise SystemExit(3)
try:
    video = open_video(sys.argv[1])
    manager = SceneManager()
    manager.add_detector(ContentDetector(threshold=float(sys.argv[2])))
    manager.detect_scenes(video)
    scenes = []
    for start, end in manager.get_scene_list():
        scenes.append({"startSec": float(start.get_seconds()), "endSec": float(end.get_seconds())})
    print(json.dumps({"ok": True, "scenes": scenes}, separators=(",", ":")))
except Exception as exc:
    print(json.dumps({"ok": False, "reason": "runtime-failed", "message": str(exc)}))
    raise SystemExit(4)
`;

function parseSceneJson(text) {
  const trimmed = asText(text).trim();
  if (!trimmed) return null;
  // Python adapters should emit one JSON object.  Taking the last JSON-looking line also
  // tolerates a Python warning printed before the adapter result.
  const lines = trimmed.split(/\r?\n/).reverse();
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === "object") return parsed;
    } catch { /* keep looking */ }
  }
  return null;
}

function normaliseRawBoundary(boundary) {
  if (!boundary || typeof boundary !== "object") return null;
  const start = boundary.startSec ?? boundary.start ?? boundary.startTime ?? boundary[0];
  const end = boundary.endSec ?? boundary.end ?? boundary.endTime ?? boundary[1];
  const startSec = Number(start);
  const endSec = Number(end);
  // The ffmpeg adapter uses +Infinity for the final open interval; it is clamped to the
  // probed duration by normalizeSceneBoundaries below.
  if (!Number.isFinite(startSec) || (!Number.isFinite(endSec) && endSec !== Number.POSITIVE_INFINITY)) return null;
  return { startSec, endSec };
}

/**
 * Turn detector intervals into a contiguous, sorted, duration-bounded scene list.
 * Gaps are intentionally filled rather than silently dropped: every video timestamp belongs
 * to exactly one scene, even when an optional detector produced imperfect output.
 */
export function normalizeSceneBoundaries(boundaries, durationSec, { timestampPrecision = 6, source = "detector" } = {}) {
  const duration = positiveNumber(durationSec, "durationSec");
  if (duration <= 0) throw new Error("video duration must be greater than zero");
  const raw = (Array.isArray(boundaries) ? boundaries : [])
    .map(normaliseRawBoundary)
    .filter(Boolean)
    .map(({ startSec, endSec }) => ({
      startSec: Math.max(0, Math.min(duration, startSec)),
      endSec: Math.max(0, Math.min(duration, endSec)),
    }))
    .filter(({ endSec, startSec }) => endSec > startSec)
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
  const scenes = [];
  let cursor = 0;
  for (const interval of raw) {
    const start = Math.max(cursor, interval.startSec);
    const end = Math.max(start, interval.endSec);
    if (start > cursor) scenes.push({ startSec: cursor, endSec: start, source: "gap-fallback" });
    if (end > start) {
      scenes.push({ startSec: start, endSec: end, source });
      cursor = end;
    }
    if (cursor >= duration) break;
  }
  if (!scenes.length) scenes.push({ startSec: 0, endSec: duration, source: "single-scene-fallback" });
  else if (cursor < duration) scenes.push({ startSec: cursor, endSec: duration, source: "tail-fallback" });
  return scenes.map((scene, index) => ({
    id: `scene-${String(index + 1).padStart(3, "0")}`,
    startSec: roundTimestamp(scene.startSec, timestampPrecision),
    endSec: roundTimestamp(scene.endSec, timestampPrecision),
    durationSec: roundTimestamp(scene.endSec - scene.startSec, timestampPrecision),
    source: scene.source,
  }));
}

export const normaliseSceneBoundaries = normalizeSceneBoundaries;

export function ffmpegSceneBoundaries(videoPath, { ffmpegPath, threshold, runCommand: injectedRun } = {}) {
  const run = injectedRun || defaultRunCommand;
  // PySceneDetect's ContentDetector uses a 0-100 threshold (27 by default), while ffmpeg's
  // scene score is 0-1. Keep the public contract in PySceneDetect units and translate only at
  // this adapter boundary.
  const rawThreshold = Number(threshold);
  const ffmpegThreshold = rawThreshold > 1 ? rawThreshold / 100 : rawThreshold;
  const filter = `select='gt(scene,${Math.max(0, Math.min(1, ffmpegThreshold))})',showinfo`;
  const result = runCommand(run, ffmpegPath, [
    "-hide_banner", "-nostdin", "-loglevel", "info", "-i", videoPath,
    "-vf", filter, "-an", "-f", "null", "-",
  ]);
  if (!commandSucceeded(result)) return { ok: false, reason: result.stderr || "ffmpeg scene detector failed" };
  const points = [];
  // ffmpeg's showinfo spelling is stable, but builds occasionally add spaces or an equals
  // sign around the value. Match the label and numeric payload rather than one exact log line.
  const pattern = /pts_time[^0-9+-]*([0-9]+(?:\.[0-9]+)?)/g;
  const text = `${String(result.stdout || "")}\n${String(result.stderr || "")}`;
  let match;
  while ((match = pattern.exec(text))) points.push(Number(match[1]));
  return { ok: true, boundaries: points.map((startSec, index) => ({ startSec, endSec: points[index + 1] ?? Number.POSITIVE_INFINITY })) };
}

/**
 * Detect scene boundaries.  This returns an array for convenient use by callers; detector
 * metadata is available as non-enumerable `.detector` and `.reason` properties.  The
 * `detectSceneBoundaryResult` export returns the same information as a plain object.
 */
export function detectSceneBoundaryResult(videoPath, {
  durationSec,
  sceneDetector = "auto",
  threshold = DEFAULT_PREPROCESSING_CONTRACT.sceneThreshold,
  pythonPath = process.env.LOCAL_VISION_PYTHON || process.env.PYTHON || "python",
  ffmpegPath = process.env.FFMPEG_PATH || "ffmpeg",
  runCommand: injectedRun,
  sceneDetectorAdapter,
  timestampPrecision = 6,
} = {}) {
  const duration = positiveNumber(durationSec, "durationSec");
  const run = injectedRun || defaultRunCommand;
  let detector = "single-scene-fallback";
  let reason = "no optional detector was available";
  let boundaries = [];

  if (sceneDetectorAdapter && sceneDetector !== "fallback") {
    try {
      const supplied = sceneDetectorAdapter(videoPath, { durationSec: duration, threshold, sceneDetector });
      if (Array.isArray(supplied)) boundaries = supplied;
      else if (Array.isArray(supplied?.boundaries)) boundaries = supplied.boundaries;
      detector = supplied?.detector || "adapter";
      reason = supplied?.reason || "adapter";
    } catch (error) {
      reason = `scene adapter failed: ${error.message}`;
    }
  }

  if (!boundaries.length && ["auto", "pyscenedetect"].includes(sceneDetector) && !sceneDetectorAdapter) {
    const py = runCommand(run, pythonPath, ["-c", PYSCENEDETECT_SCRIPT, videoPath, String(threshold)]);
    const parsed = parseSceneJson(py.stdout);
    const parsedScenes = Array.isArray(parsed) ? parsed : (parsed?.scenes ?? parsed?.sceneList ?? parsed?.boundaries);
    if (commandSucceeded(py) && (parsed?.ok === undefined || parsed?.ok === true) && Array.isArray(parsedScenes)) {
      boundaries = parsedScenes;
      detector = "pyscenedetect";
      reason = "pyscenedetect subprocess";
    } else if (sceneDetector === "pyscenedetect") {
      reason = `pyscenedetect unavailable: ${parsed?.reason || py.stderr || "unknown error"}`;
    }
  }

  if (!boundaries.length && ["auto", "ffmpeg"].includes(sceneDetector)) {
    const ff = ffmpegSceneBoundaries(videoPath, { ffmpegPath, threshold, runCommand: injectedRun });
    if (ff.ok) {
      boundaries = ff.boundaries;
      detector = "ffmpeg-scene-filter";
      reason = "ffmpeg scene filter";
    } else if (sceneDetector === "ffmpeg") {
      reason = ff.reason;
    }
  }

  const scenes = normalizeSceneBoundaries(boundaries, duration, { timestampPrecision, source: detector });
  return { scenes, detector, reason, usedFallback: detector === "single-scene-fallback" || scenes.some((s) => s.source.endsWith("fallback")) };
}

export function detectSceneBoundaries(videoPath, options = {}) {
  const result = detectSceneBoundaryResult(videoPath, options);
  Object.defineProperties(result.scenes, {
    detector: { value: result.detector, enumerable: false },
    reason: { value: result.reason, enumerable: false },
    usedFallback: { value: result.usedFallback, enumerable: false },
  });
  return result.scenes;
}

export const detectScenes = detectSceneBoundaries;

/** Build a deterministic frame schedule without invoking ffmpeg. */
export function buildFramePlan(scenes, durationSec, {
  fixedIntervalSec = DEFAULT_PREPROCESSING_CONTRACT.fixedIntervalSec,
  timestampPrecision = DEFAULT_PREPROCESSING_CONTRACT.timestampPrecision,
} = {}) {
  const duration = positiveNumber(durationSec, "durationSec");
  if (duration <= 0) throw new Error("video duration must be greater than zero");
  const interval = positiveNumber(fixedIntervalSec, "fixedIntervalSec");
  if (interval <= 0) throw new Error("fixedIntervalSec must be greater than zero");
  const precision = Number(timestampPrecision);
  const records = new Map();
  const add = (timestampSec, roles, sceneId = null) => {
    const timestamp = roundTimestamp(Math.max(0, Math.min(duration, timestampSec)), precision);
    // A frame exactly at duration is not decodable for many containers.  Representative
    // points are interior; supplemental points use <= only to preserve an exact endpoint
    // when a source's duration is itself an interval boundary.
    const key = timestampString(timestamp, precision);
    const row = records.get(key) || { timestampSec: timestamp, roles: [], sceneIds: [] };
    for (const role of roles) if (!row.roles.includes(role)) row.roles.push(role);
    if (sceneId && !row.sceneIds.includes(sceneId)) row.sceneIds.push(sceneId);
    records.set(key, row);
  };
  for (const scene of Array.isArray(scenes) ? scenes : []) {
    const start = Number(scene.startSec ?? scene.start), end = Number(scene.endSec ?? scene.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    add(start + (end - start) / 2, ["scene-representative"], scene.id || null);
  }
  // Integer ticks avoid floating-point drift (e.g. 0.1 + 0.1 + ...).  The end point is
  // accepted, then skipped by extraction if it is indistinguishable from duration.
  const ticks = Math.ceil(duration / interval);
  for (let i = 0; i <= ticks; i += 1) {
    const timestamp = i * interval;
    if (timestamp > duration + 10 ** -(Math.min(9, precision) || 6)) break;
    add(timestamp, ["supplemental"]);
  }
  return [...records.values()]
    .sort((a, b) => a.timestampSec - b.timestampSec)
    .map((row, index) => ({
      id: `frame-${String(index + 1).padStart(4, "0")}`,
      timestampSec: row.timestampSec,
      timestamp: timestampString(row.timestampSec, precision),
      roles: row.roles.sort(),
      sceneIds: row.sceneIds.sort(),
      kind: row.roles.includes("scene-representative") ? "representative" : "supplemental",
      role: row.roles.includes("scene-representative") ? "representative" : "supplemental",
    }));
}

function writeJsonAtomic(filePath, value) {
  const temporary = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  try {
    fs.renameSync(temporary, filePath);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function validCacheResult(filePath, expected, cacheDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (parsed.schemaVersion !== LOCAL_VISION_PREPROCESS_SCHEMA_VERSION) return null;
    if (parsed.videoHash !== expected.videoHash || parsed.contractHash !== expected.contractHash) return null;
    if (!Array.isArray(parsed.scenes) || !Array.isArray(parsed.frames)) return null;
    for (const frame of parsed.frames) {
      if (!frame.file || !fs.existsSync(path.resolve(cacheDir, frame.file))) return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function frameRelativePath(cacheEntryDir, outPath) {
  return path.relative(cacheEntryDir, outPath).split(path.sep).join("/");
}

function materializeFrame(videoPath, frame, outPath, {
  ffmpegPath,
  frameQuality,
  runCommand: injectedRun,
  frameExtractor,
} = {}) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  if (frameExtractor) {
    const supplied = frameExtractor.length >= 2
      ? frameExtractor(videoPath, frame.timestampSec, outPath, frame)
      : frameExtractor({ videoPath, timestampSec: frame.timestampSec, timestamp: frame.timestamp, outputPath: outPath });
    if (!fs.existsSync(outPath) && (Buffer.isBuffer(supplied) || supplied instanceof Uint8Array)) {
      fs.writeFileSync(outPath, supplied);
    }
    if (!fs.existsSync(outPath) || fs.statSync(outPath).size <= 0) throw new Error(`frameExtractor did not create a non-empty frame at ${outPath}`);
    return;
  }
  const run = injectedRun || defaultRunCommand;
  const result = runCommand(run, ffmpegPath, [
    "-hide_banner", "-loglevel", "error", "-nostdin", "-i", videoPath,
    "-ss", frame.timestamp, "-frames:v", "1", "-q:v", String(frameQuality), "-y", outPath,
  ]);
  if (!commandSucceeded(result) || !fs.existsSync(outPath) || fs.statSync(outPath).size <= 0) {
    throw new Error(`ffmpeg frame extraction failed at ${frame.timestamp}s: ${result.stderr || result.error?.message || "output was not created"}`);
  }
}

/**
 * Preprocess a video and materialize only cache artifacts.  The returned object is safe to pass
 * to a review adapter, but it is intentionally not a production evidence attestation.
 */
export function preprocessVideo(videoPath, options = {}) {
  const absoluteVideoPath = path.resolve(String(videoPath));
  if (!fs.existsSync(absoluteVideoPath) || !fs.statSync(absoluteVideoPath).isFile()) {
    throw new Error(`video does not exist: ${absoluteVideoPath}`);
  }
  // Keep the explicit `contract` object authoritative, while accepting top-level knobs for
  // small orchestrators that do not carry a contract envelope yet.  They are folded into the
  // same cache identity, so a changed top-level value cannot accidentally reuse old frames.
  const suppliedContract = options.contract || options.preprocessingContract || {
    ...(options.config?.contractVersion ? { version: options.config.contractVersion } : {}),
  };
  const contract = normalizeContract({
    ...suppliedContract,
    ...(options.sceneDetector === undefined ? {} : { sceneDetector: options.sceneDetector }),
    ...(options.sceneThreshold === undefined ? {} : { sceneThreshold: options.sceneThreshold }),
    ...(options.fixedIntervalSec === undefined ? {} : { fixedIntervalSec: options.fixedIntervalSec }),
    ...(options.timestampPrecision === undefined ? {} : { timestampPrecision: options.timestampPrecision }),
  });
  const videoHash = hashFileSync(absoluteVideoPath);
  const key = preprocessingCacheKey(videoHash, contract);
  const cacheRoot = resolveLocalVisionCacheDir({
    cacheDir: options.cacheDir ?? options.cacheRoot ?? options.storage?.paths?.cache ?? options.storage?.cache,
    env: options.env,
    platform: options.platform,
  });
  const cacheEntryDir = path.join(cacheRoot, videoHash, key.contractHash);
  const resultPath = path.join(cacheEntryDir, "preprocess.json");
  if (!options.force) {
    const cached = validCacheResult(resultPath, key, cacheEntryDir);
    if (cached) {
      // The content-keyed artifact may be reused by a byte-identical copy at another path.
      // Report the current input path to the caller without rewriting the cache artifact.
      return { ...cached, videoPath: absoluteVideoPath, cache: { hit: true, key: key.key, directory: cacheEntryDir } };
    }
  }

  const probe = probeVideo(absoluteVideoPath, {
    ffprobePath: options.ffprobePath || options.ffprobe || process.env.FFPROBE_PATH || "ffprobe",
    runCommand: options.runCommand,
    probeAdapter: options.probeAdapter,
    durationSec: options.durationSec,
  });
  const durationSec = roundTimestamp(probe.durationSec, contract.timestampPrecision);
  const detection = detectSceneBoundaryResult(absoluteVideoPath, {
    durationSec,
    sceneDetector: contract.sceneDetector,
    threshold: contract.sceneThreshold,
    pythonPath: options.pythonPath,
    ffmpegPath: options.ffmpegPath || options.ffmpeg || process.env.FFMPEG_PATH || "ffmpeg",
    runCommand: options.runCommand,
    sceneDetectorAdapter: options.sceneDetectorAdapter,
    timestampPrecision: contract.timestampPrecision,
  });
  const plan = buildFramePlan(detection.scenes, durationSec, contract);
  fs.mkdirSync(cacheEntryDir, { recursive: true });
  const frameDir = path.join(cacheEntryDir, "frames");
  const extension = contract.frameFormat.replace(/[^a-z0-9]/g, "") || "jpg";
  for (const frame of plan) {
    const filename = `${frame.id}-${frame.timestamp}.${extension}`;
    const outputPath = path.join(frameDir, filename);
    materializeFrame(absoluteVideoPath, frame, outputPath, {
      ffmpegPath: options.ffmpegPath || options.ffmpeg || process.env.FFMPEG_PATH || "ffmpeg",
      frameQuality: contract.frameQuality,
      runCommand: options.runCommand,
      frameExtractor: options.frameExtractor || options.extractFrame,
    });
    frame.file = frameRelativePath(cacheEntryDir, outputPath);
    // `file` is the portable cache-relative binding; `path`/`framePath` are convenience aliases
    // for local orchestrators that need to hand the extracted image directly to an adapter.
    frame.path = outputPath;
    frame.framePath = outputPath;
  }
  const output = {
    schemaVersion: LOCAL_VISION_PREPROCESS_SCHEMA_VERSION,
    contractVersion: contract.version,
    contractHash: key.contractHash,
    contract,
    videoPath: absoluteVideoPath,
    videoHash,
    videoSizeBytes: fs.statSync(absoluteVideoPath).size,
    durationSec,
    detector: detection.detector,
    detectorReason: detection.reason,
    usedFallback: detection.usedFallback,
    scenes: detection.scenes,
    frames: plan,
    // This marker makes it difficult for a caller to mistake a cache object for S15 evidence.
    evidenceStatus: "preprocessing-only",
  };
  writeJsonAtomic(resultPath, output);
  return { ...output, cache: { hit: false, key: key.key, directory: cacheEntryDir } };
}

export async function preprocessVideoAsync(videoPath, options = {}) {
  return preprocessVideo(videoPath, options);
}

export const preprocessLocalVideo = preprocessVideo;
export const buildPreprocessManifest = preprocessVideo;

export default preprocessVideo;
