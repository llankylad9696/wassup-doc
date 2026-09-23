import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(MODULE_DIR, "..", "track_subject.py");
const DEFAULT_CACHE_RELATIVE = path.join("build", "runtime", "media-cache", "subject-tracking");
const PYTHON_MISSING = "PYTHON_OPENCV_MISSING";

export class SubjectTrackingError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "SubjectTrackingError";
    this.code = code;
    this.details = details;
  }
}

const finite = value => typeof value === "number" && Number.isFinite(value);
const text = value => String(value ?? "").trim();
const normalizedPath = value => path.resolve(String(value));

function sha256File(file) {
  try {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  } catch (error) {
    throw new SubjectTrackingError("VIDEO_UNREADABLE", `Cannot read reviewed video: ${error.message}`, { file });
  }
}

function normalizeBbox(bbox) {
  const value = typeof bbox === "string" ? JSON.parse(bbox) : bbox;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new SubjectTrackingError("INVALID_BBOX", "bbox must be an object");
  const result = Object.fromEntries(["x", "y", "w", "h"].map(key => [key, Number(value[key])]));
  if (["x", "y", "w", "h"].some(key => !finite(result[key]))) throw new SubjectTrackingError("INVALID_BBOX", "bbox x/y/w/h must be finite numbers");
  if (result.x < 0 || result.y < 0 || result.w <= 0 || result.h <= 0 || result.x + result.w > 1 || result.y + result.h > 1) {
    throw new SubjectTrackingError("INVALID_BBOX", "bbox must be normalized, positive, and inside the frame");
  }
  return result;
}

function normalizeWindow({ startTime, endTime, window } = {}) {
  const start = Number(startTime ?? window?.startTime ?? window?.start ?? 0);
  const end = Number(endTime ?? window?.endTime ?? window?.end);
  if (!finite(start) || !finite(end) || start < 0 || end <= start) throw new SubjectTrackingError("INVALID_WINDOW", "startTime/endTime must define a positive non-negative window");
  return { startTime: start, endTime: end };
}

function normalizeFps(fps) {
  const value = Number(fps);
  if (!finite(value) || value <= 0 || value > 240) throw new SubjectTrackingError("INVALID_FPS", "fps must be in the range (0, 240]");
  return value;
}

export function cacheKey({ videoSha256, startTime, endTime, bbox, fps }) {
  const identity = JSON.stringify({ videoSha256, startTime, endTime, bbox, fps });
  return crypto.createHash("sha256").update(identity).digest("hex");
}

function jsonFile(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { return null; }
}

function validResult(value) {
  if (!value || value.ok !== true || !Array.isArray(value.keyframes) || !value.keyframes.length) return false;
  return value.keyframes.every(row => ["t", "x", "y", "w", "h", "confidence"].every(key => finite(Number(row[key]))));
}

function lostFraction(value) {
  if (finite(Number(value.lostFraction))) return Number(value.lostFraction);
  const rows = Array.isArray(value.keyframes) ? value.keyframes : [];
  return rows.length ? rows.filter(row => row.lost === true || Number(row.confidence) < 0.43).length / rows.length : 1;
}

function candidatePythonCommands() {
  const configured = text(process.env.SUBJECT_TRACKING_PYTHON);
  const rows = [];
  if (configured) rows.push({ executable: configured, prefix: [] });
  if (process.platform === "win32") {
    rows.push({ executable: "py", prefix: ["-3.14"] });
    rows.push({ executable: "py", prefix: ["-3"] });
  }
  rows.push({ executable: "python", prefix: [] }, { executable: "python3", prefix: [] });
  return rows;
}

function probePython(command) {
  try {
    const result = spawnSync(command.executable, [...command.prefix, "-c", "import cv2,sys; sys.stdout.write(cv2.__version__)"], {
      encoding: "utf8", windowsHide: true, shell: false, timeout: 15000, maxBuffer: 1024 * 1024,
    });
    if (result.status === 0 && /^4\.13(?:\.|$)/.test(String(result.stdout || "").trim())) return { ...command, version: String(result.stdout).trim() };
    if (result.status === 0 && String(result.stdout || "").trim()) return { ...command, version: String(result.stdout).trim() };
  } catch { /* try next interpreter */ }
  return null;
}

export function resolvePython() {
  for (const command of candidatePythonCommands()) {
    const found = probePython(command);
    if (found) return found;
  }
  throw new SubjectTrackingError(PYTHON_MISSING, "Python with importable OpenCV is unavailable; install Python 3.14 + OpenCV 4.13 or set SUBJECT_TRACKING_PYTHON", { script: SCRIPT });
}

function ensureCacheDir(root, cacheDir) {
  const directory = normalizedPath(cacheDir || path.join(root || process.cwd(), DEFAULT_CACHE_RELATIVE));
  fs.mkdirSync(directory, { recursive: true });
  return directory;
}

function writeJsonAtomic(file, value) {
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  fs.renameSync(temp, file);
}

function readError(result) {
  const output = String(result?.stdout || "").trim().split(/\r?\n/).filter(Boolean).pop() || "";
  try { return JSON.parse(output); } catch { return null; }
}

/**
 * Run the deterministic OpenCV precompute and cache the exact input identity.
 * The return value is { keyframes, lostFraction, tracker, cacheHit, ... }.
 */
export function trackSubject({ video, startTime, endTime, window, bbox, fps, root = process.cwd(), cacheDir, pythonCommand } = {}) {
  const videoFile = normalizedPath(video || "");
  if (!video || !fs.existsSync(videoFile) || !fs.statSync(videoFile).isFile()) throw new SubjectTrackingError("VIDEO_UNREADABLE", `Reviewed video does not exist: ${video}`, { video });
  const timing = normalizeWindow({ startTime, endTime, window });
  const normalizedFps = normalizeFps(fps);
  const normalizedBbox = normalizeBbox(bbox);
  const videoSha256 = sha256File(videoFile);
  const key = cacheKey({ videoSha256, ...timing, bbox: normalizedBbox, fps: normalizedFps });
  const directory = ensureCacheDir(root, cacheDir);
  const cacheFile = path.join(directory, `${key}.json`);
  const cached = jsonFile(cacheFile);
  if (validResult(cached)) {
    const fraction = lostFraction(cached);
    if (fraction > 0.2) throw new SubjectTrackingError("TRACK_LOST", `Subject track lost for ${(fraction * 100).toFixed(1)}% of the window`, { ...cached, cacheHit: true, cacheFile });
    return { ...cached, videoSha256, cacheKey: key, cacheHit: true, cacheFile };
  }
  const command = pythonCommand ? (typeof pythonCommand === "string" ? { executable: pythonCommand, prefix: [] } : pythonCommand) : resolvePython();
  const result = spawnSync(command.executable, [...(command.prefix || []), SCRIPT, "--video", videoFile, "--start-time", String(timing.startTime), "--end-time", String(timing.endTime), "--bbox-json", JSON.stringify(normalizedBbox), "--fps", String(normalizedFps)], {
    encoding: "utf8", windowsHide: true, shell: false, timeout: 10 * 60 * 1000, maxBuffer: 16 * 1024 * 1024,
  });
  const parsedError = readError(result);
  if (result.error && result.error.code === "ENOENT") throw new SubjectTrackingError(PYTHON_MISSING, `Python executable not found: ${command.executable}`, { command });
  if (!parsedError?.ok || result.status !== 0 || !validResult(parsedError)) {
    const code = parsedError?.error?.code === PYTHON_MISSING ? PYTHON_MISSING : "TRACKING_FAILED";
    throw new SubjectTrackingError(code, parsedError?.error?.message || String(result.stderr || "tracking process failed").trim(), { command, status: result.status, stderr: result.stderr });
  }
  const output = { ...parsedError, video: videoFile, videoSha256, cacheKey: key, cacheHit: false, cacheFile, input: { ...timing, bbox: normalizedBbox, fps: normalizedFps, python: command.executable } };
  writeJsonAtomic(cacheFile, output);
  const fraction = lostFraction(output);
  if (fraction > 0.2) throw new SubjectTrackingError("TRACK_LOST", `Subject track lost for ${(fraction * 100).toFixed(1)}% of the window`, output);
  return output;
}

function lerp(a, b, amount) { return a + (b - a) * amount; }

/** Interpolate normalized tracking boxes at a composition-seek time. */
export function interpolateKeyframes(keyframes, time) {
  if (!Array.isArray(keyframes) || !keyframes.length) return null;
  const rows = [...keyframes].sort((a, b) => Number(a.t) - Number(b.t));
  const target = Number(time);
  if (!finite(target)) throw new SubjectTrackingError("INVALID_TIME", "interpolation time must be finite");
  if (target <= Number(rows[0].t)) return { ...rows[0] };
  if (target >= Number(rows.at(-1).t)) return { ...rows.at(-1) };
  const nextIndex = rows.findIndex(row => Number(row.t) >= target);
  const before = rows[nextIndex - 1], after = rows[nextIndex];
  const span = Number(after.t) - Number(before.t);
  const amount = span > 0 ? (target - Number(before.t)) / span : 0;
  return {
    t: target,
    x: lerp(Number(before.x), Number(after.x), amount),
    y: lerp(Number(before.y), Number(after.y), amount),
    w: lerp(Number(before.w), Number(after.w), amount),
    h: lerp(Number(before.h), Number(after.h), amount),
    confidence: lerp(Number(before.confidence), Number(after.confidence), amount),
    lost: Boolean(before.lost || after.lost),
  };
}

export const SUBJECT_TRACKING_DEFAULT_CACHE = DEFAULT_CACHE_RELATIVE;
