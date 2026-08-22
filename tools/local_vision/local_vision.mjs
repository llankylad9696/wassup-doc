#!/usr/bin/env node
// Qualification-only local vision entrypoint. It deliberately lives outside build/tools so local
// experiments cannot impersonate a production stage or mutate S15 state.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const CONFIG = JSON.parse(fs.readFileSync(path.join(HERE, "config.json"), "utf8"));

function fail(message, code = 2) {
  console.error(`local vision: ${message}`);
  process.exitCode = code;
  return null;
}

function run(exe, args, options = {}) {
  const captureErrors = options.captureErrors === true;
  const spawnOptions = {...options};
  delete spawnOptions.captureErrors;
  const result = spawnSync(exe, args, {
    cwd: ROOT,
    shell: false,
    windowsHide: true,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    ...spawnOptions,
  });
  if (result.error && !captureErrors) throw result.error;
  return result;
}

async function storageModule() {
  const candidates = [
    "./local_vision_storage.mjs",
    "./local_vision_resolver.mjs",
    "./storage_resolver.mjs",
  ];
  for (const name of candidates) {
    try { return await import(pathToFile(name)); } catch (error) {
      if (error?.code !== "ERR_MODULE_NOT_FOUND") throw error;
    }
  }
  throw new Error("local vision storage resolver is missing");
}

function pathToFile(name) { return new URL(name, import.meta.url).href; }

async function resolveStorage() {
  const mod = await storageModule();
  const resolver = mod.resolveLocalVisionStorage || mod.resolveStorage || mod.getLocalVisionStorage;
  if (typeof resolver !== "function") throw new Error("storage resolver exports no supported resolver function");
  const value = await resolver({config: CONFIG});
  if (!value || typeof value !== "object") throw new Error("storage resolver returned no status");
  return value;
}

function effectiveEnv(storage) {
  const env = {
    ...process.env,
    CUDA_VISIBLE_DEVICES: "",
    // Keep a failed model fetch from holding the laptop indefinitely. These are child-process
    // settings only; they do not change the production provider retry policy.
    HF_HUB_DOWNLOAD_TIMEOUT: process.env.HF_HUB_DOWNLOAD_TIMEOUT || "30",
    HF_HUB_ETAG_TIMEOUT: process.env.HF_HUB_ETAG_TIMEOUT || "15",
  };
  for (const [key, value] of Object.entries(storage.env || storage.environment || {})) {
    if (value) env[key] = value;
  }
  return env;
}

function print(value) { console.log(JSON.stringify(value, null, 2)); }

function directoryBytes(directory) {
  let total = 0;
  if (!fs.existsSync(directory)) return total;
  for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
    const full = path.join(directory, entry.name);
    try {
      total += entry.isDirectory() ? directoryBytes(full) : fs.statSync(full).size;
    } catch { /* a concurrently written cache entry is measured conservatively */ }
  }
  return total;
}

function resolvePython311() {
  const probe = run("py", ["-3.11", "-c", "import sys; print(sys.executable)"]);
  if (probe.status !== 0 || !probe.stdout.trim()) return null;
  return probe.stdout.trim().split(/\r?\n/).at(-1).trim();
}

function venvPython(storage) {
  const dir = storage.pythonEnvironment || storage.venv || path.join(storage.paths?.base || ROOT, "local-vision", "venv");
  return {dir, python: path.join(dir, "Scripts", "python.exe")};
}

async function setup() {
  const storage = await resolveStorage();
  if (storage.capabilities?.heavyweightModels?.available === false) {
    print({schemaVersion: 1, status: "deferred-heavyweight-unavailable", qualificationOnly: true, storage});
    return;
  }
  const basePython = resolvePython311();
  if (!basePython) throw new Error("Python 3.11 is not installed; refusing a different interpreter for the measured environment");
  const {dir, python} = venvPython(storage);
  fs.mkdirSync(dir, {recursive: true});
  if (!fs.existsSync(python)) {
    const created = run(basePython, ["-m", "venv", dir], {env: effectiveEnv(storage)});
    if (created.status !== 0) throw new Error(`venv creation failed: ${created.stderr || created.stdout}`);
  }
  const pip = run(python, ["-m", "pip", "install", "--disable-pip-version-check", "-r", path.join(HERE, "requirements.txt")], {
    env: effectiveEnv(storage),
    stdio: "inherit",
  });
  if (pip.status !== 0) throw new Error(`measured stack installation failed with exit ${pip.status}`);
  print({schemaVersion: 1, status: "ready", qualificationOnly: true, python, storage,
    cudaPolicy: "disabled", modelDownloads: "not-run"});
}

function parseModels(value) {
  return String(value || "siglip,florence,smolvlm500").split(",").map(x => x.trim()).filter(Boolean);
}

async function benchmark(args) {
  const storage = await resolveStorage();
  const fixtureOnly = args.includes("--fixture-only");
  const allowDownload = args.includes("--download-models");
  const modelArg = args.find(value => value.startsWith("--models="));
  const models = parseModels(modelArg?.slice("--models=".length));
  const modelTimeoutMs = Number(process.env.LOCAL_VISION_MODEL_TIMEOUT_MS || 120000);
  const {python} = venvPython(storage);
  const reportCacheDir = storage.paths?.cache || path.join(ROOT, "build", "runtime", "local-vision");
  const modelCacheDir = storage.paths?.huggingface || path.join(storage.paths?.models || reportCacheDir, "huggingface");
  fs.mkdirSync(reportCacheDir, {recursive: true});
  fs.mkdirSync(modelCacheDir, {recursive: true});
  const report = {
    schemaVersion: 1,
    contractVersion: CONFIG.contractVersion,
    providerId: CONFIG.providerId,
    qualificationOnly: true,
    productionEvidence: false,
    host: {platform: process.platform, arch: process.arch, cpu: os.cpus()[0]?.model || null, ramBytes: os.totalmem()},
    storage,
    modelCacheDir,
    reportCacheDir,
    cudaPolicy: "disabled",
    promotionDecision: CONFIG.qualification.promotionDecision,
    startedAt: new Date().toISOString(),
    deterministic: null,
    models: [],
  };
  if (fixtureOnly) {
    const result = run(pythonExists(python) ? python : resolvePython311() || "python", [path.join(HERE, "benchmark.py"), "--fixture-only", "--cache-dir", modelCacheDir], {env: effectiveEnv(storage)});
    report.deterministic = parseJsonLine(result.stdout) || {status: result.status === 0 ? "pass" : "failed", stderr: result.stderr};
  } else {
    for (const model of models) {
      const bytesBefore = directoryBytes(modelCacheDir);
      const result = run(pythonExists(python) ? python : resolvePython311() || "python", [path.join(HERE, "benchmark.py"), "--model", model, "--cache-dir", modelCacheDir, ...(allowDownload ? ["--allow-download"] : [])], {env: effectiveEnv(storage), stdio: "pipe", timeout: Number.isFinite(modelTimeoutMs) && modelTimeoutMs > 0 ? modelTimeoutMs : 120000, captureErrors: true});
      const parsed = parseJsonLine(result.stdout) || {status: "failed", model, errorClass: result.error?.code || "BENCHMARK_JSON_MISSING", stderr: result.stderr};
      parsed.downloadBytes = Math.max(0, directoryBytes(modelCacheDir) - bytesBefore);
      report.models.push(parsed);
      if (result.status !== 0 && result.status !== 2) break;
    }
  }
  report.finishedAt = new Date().toISOString();
  report.estimatedCandidates = {five: report.models.map(x => x.modelResult?.estimatedSecondsFor5 ?? null), hundred: report.models.map(x => x.modelResult?.estimatedSecondsFor100 ?? null)};
  const outDir = path.join(reportCacheDir, "local-vision");
  fs.mkdirSync(outDir, {recursive: true});
  const out = path.join(outDir, `benchmark-${Date.now()}.json`);
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  print({...report, reportPath: out});
}

function pythonExists(python) { return python && fs.existsSync(python); }
function parseJsonLine(value) {
  const lines = String(value || "").trim().split(/\r?\n/).reverse();
  for (const line of lines) { try { return JSON.parse(line); } catch { /* diagnostics can precede JSON */ } }
  return null;
}

async function preprocess(args) {
  const storage = await resolveStorage();
  const video = args.find(value => !value.startsWith("--"));
  if (!video) throw new Error("preprocess requires a video path");
  const mod = await import(pathToFile("./local_vision_preprocess.mjs"));
  const fn = mod.preprocessVideo || mod.preprocessLocalVideo || mod.buildPreprocessManifest;
  if (typeof fn !== "function") throw new Error("preprocessor exports no supported function");
  const {python} = venvPython(storage);
  const manifest = await fn(video, {
    root: ROOT,
    storage,
    config: CONFIG,
    cacheDir: storage.paths?.cache,
    pythonPath: pythonExists(python) ? python : (process.env.LOCAL_VISION_PYTHON || "python"),
    force: args.includes("--force"),
  });
  print({qualificationOnly: true, productionEvidence: false, manifest});
}

async function qualify(args) {
  const mod = await import(pathToFile("./local_vision_qualification.mjs"));
  const fn = mod.runLocalVisionQualificationBenchmark;
  if (typeof fn !== "function") throw new Error("qualification harness exports no benchmark function");
  const fixtureArg = args.find(value => value.startsWith("--fixtures="));
  const fixturePath = fixtureArg ? path.resolve(ROOT, fixtureArg.slice("--fixtures=".length)) : null;
  const fixtureDoc = fixturePath ? JSON.parse(fs.readFileSync(fixturePath, "utf8")) : null;
  const cases = Array.isArray(fixtureDoc) ? fixtureDoc : (Array.isArray(fixtureDoc?.cases) ? fixtureDoc.cases : []);
  const dryRun = args.includes("--dry-run");
  const backendArg = args.find(value => value.startsWith("--backend="));
  const backend = backendArg?.slice("--backend=".length) || "deterministic";
  const storage = await resolveStorage();
  const {python} = venvPython(storage);
  const provider = mod.createLocalVisionProvider({
    backend,
    dryRun,
    pythonCommand: pythonExists(python) ? python : (resolvePython311() || "python"),
  });
  const report = await fn({
    cases,
    provider,
    backend,
    dryRun,
    benchmarkPolicy: {
      minimumCases: CONFIG.qualification.fixtureMode ? 5 : 1,
      minimumSchemaSuccess: 1,
      minimumSemanticAccuracy: 1,
      minimumActionWindowAccuracy: 1,
    },
  });
  print({...report, fixturePath, promotionDecision: CONFIG.qualification.promotionDecision});
}

const [command = "help", ...args] = process.argv.slice(2);
try {
  if (command === "setup") await setup();
  else if (command === "benchmark") await benchmark(args);
  else if (command === "preprocess") await preprocess(args);
  else if (command === "qualify") await qualify(args);
  else print({usage: ["setup", "benchmark [--fixture-only|--download-models]", "preprocess <video>", "qualify"], qualificationOnly: true});
} catch (error) {
  fail(`${error?.message || error}`);
}
