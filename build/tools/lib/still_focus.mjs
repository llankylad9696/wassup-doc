import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {renameWithRetry} from "./files.mjs";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(MODULE_DIR, "..", "still_focus.py");
const DEFAULT_CACHE_RELATIVE = path.join("build", "runtime", "media-cache", "still-focus");
const PYTHON_MISSING = "PYTHON_OPENCV_MISSING";

export class StillFocusError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "StillFocusError";
    this.code = code;
    this.details = details;
  }
}

const text = value => String(value ?? "").trim();
const finite = value => Number.isFinite(Number(value));
const asPath = value => path.resolve(String(value || ""));

function sha256File(file) {
  try { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
  catch (error) { throw new StillFocusError("IMAGE_UNREADABLE", `Cannot read reviewed still: ${error.message}`, { file }); }
}

function candidatePythonCommands(root = process.cwd()) {
  const configured = text(process.env.STILL_FOCUS_PYTHON || process.env.SUBJECT_TRACKING_PYTHON);
  const rows = [];
  const venv = path.resolve(root, "build", "runtime", "venv-cv", process.platform === "win32" ? "Scripts" : "bin", process.platform === "win32" ? "python.exe" : "python");
  if (fs.existsSync(venv)) rows.push({ executable: venv, prefix: [], isolatedVenv: true });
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
    const result = spawnSync(command.executable, [...command.prefix, "-c", "import cv2,numpy,sys,json; sys.stdout.write(json.dumps({'opencv':cv2.__version__,'numpy':numpy.__version__,'saliency':hasattr(cv2,'saliency')}))"], {
      encoding: "utf8", windowsHide: true, shell: false, timeout: 15000, maxBuffer: 1024 * 1024,
    });
    if (result.status === 0 && text(result.stdout)) return { ...command, version: JSON.parse(text(result.stdout)).opencv, build: JSON.parse(text(result.stdout)) };
  } catch { /* try next interpreter */ }
  return null;
}

export function resolvePython({ root = process.cwd() } = {}) {
  for (const command of candidatePythonCommands(root)) {
    const found = probePython(command);
    if (found) return found;
  }
  throw new StillFocusError(PYTHON_MISSING, "Python with importable OpenCV and numpy is unavailable; run setup:cv-env or set STILL_FOCUS_PYTHON", { script: SCRIPT });
}

function canonicalOptions(options = {}) {
  const parallax = Boolean(options.parallax || options.wantMask);
  const maskOutput = parallax && text(options.maskOutput) ? asPath(options.maskOutput) : null;
  return { parallax, maskOutput };
}

export function cacheKey({ imageSha256, options = {} }) {
  return crypto.createHash("sha256").update(JSON.stringify({ imageSha256, options: canonicalOptions(options) })).digest("hex");
}

function ensureCacheDir(root, cacheDir) {
  const directory = asPath(cacheDir || path.join(root || process.cwd(), DEFAULT_CACHE_RELATIVE));
  fs.mkdirSync(directory, { recursive: true });
  return directory;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

function writeJsonAtomic(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameWithRetry(temporary, file, {removeSourceOnFailure: true});
}

function validResult(value) {
  if (!value || value.ok !== true || !value.focus || !finite(value.confidence) || !text(value.method) || !value.provenance?.interpreter || !value.provenance?.opencv) return false;
  return ["x", "y", "w", "h"].every(key => finite(value.focus[key])) &&
    Number(value.focus.x) >= 0 && Number(value.focus.y) >= 0 && Number(value.focus.w) > 0 && Number(value.focus.h) > 0 &&
    Number(value.focus.x) + Number(value.focus.w) <= 1.000001 && Number(value.focus.y) + Number(value.focus.h) <= 1.000001 &&
    Array.isArray(value.faces) && (!value.mask || (text(value.mask.file) && fs.existsSync(asPath(value.mask.file))));
}

function parseProcessError(result) {
  const lines = text(result?.stdout).split(/\r?\n/).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try { return JSON.parse(lines[index]); } catch { /* continue */ }
  }
  return null;
}

/** Analyze a reviewed still and cache the exact image/options identity. */
export function analyzeStill({ image, root = process.cwd(), cacheDir, options = {}, pythonCommand } = {}) {
  const imageFile = asPath(image);
  if (!image || !fs.existsSync(imageFile) || !fs.statSync(imageFile).isFile()) throw new StillFocusError("IMAGE_UNREADABLE", `Reviewed still does not exist: ${image}`, { image });
  const normalizedOptions = canonicalOptions(options);
  const imageSha256 = sha256File(imageFile);
  const key = cacheKey({ imageSha256, options: normalizedOptions });
  const directory = ensureCacheDir(root, cacheDir);
  const cacheFile = path.join(directory, `${key}.json`);
  const cached = readJson(cacheFile);
  if (validResult(cached)) {
    return { ...cached, image: imageFile, imageSha256, cacheKey: key, cacheHit: true, cacheFile, options: normalizedOptions };
  }
  const executionOptions = normalizedOptions.parallax && !normalizedOptions.maskOutput
    ? { ...normalizedOptions, maskOutput: path.join(directory, `${key}.png`) }
    : normalizedOptions;
  const command = pythonCommand ? (typeof pythonCommand === "string" ? { executable: pythonCommand, prefix: [] } : pythonCommand) : resolvePython({ root });
  const args = [...(command.prefix || []), SCRIPT, "--image", imageFile];
  if (executionOptions.parallax) {
    args.push("--parallax");
    if (executionOptions.maskOutput) args.push("--mask-output", executionOptions.maskOutput);
  }
  const result = spawnSync(command.executable, args, { encoding: "utf8", windowsHide: true, shell: false, timeout: 5 * 60 * 1000, maxBuffer: 8 * 1024 * 1024 });
  const parsed = parseProcessError(result);
  if (result.error?.code === "ENOENT") throw new StillFocusError(PYTHON_MISSING, `Python executable not found: ${command.executable}`, { command });
  if (result.status !== 0 || !validResult(parsed)) {
    const code = parsed?.error?.code || "FOCUS_FAILED";
    throw new StillFocusError(code, parsed?.error?.message || text(result.stderr) || "still focus analysis failed", { command, status: result.status, stderr: result.stderr, stdout: result.stdout });
  }
  const output = { ...parsed, image: imageFile, imageSha256, cacheKey: key, cacheHit: false, cacheFile, options: normalizedOptions, python: command, provenance: { ...(parsed.provenance || {}), interpreter: command.executable, cv2: parsed.provenance?.opencv || command.version || null, build: parsed.provenance || command.build || null } };
  writeJsonAtomic(cacheFile, output);
  return output;
}

export const STILL_FOCUS_DEFAULT_CACHE = DEFAULT_CACHE_RELATIVE;
// Descriptive aliases keep the adapter convenient for callers that use the
// treatment name rather than the lower-level verb used by subject_tracking.mjs.
export const analyzeStillFocus = analyzeStill;
export const focusStill = analyzeStill;
