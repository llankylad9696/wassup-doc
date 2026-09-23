import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const envDir = path.join(root, "build", "runtime", "venv-cv");
const python = path.join(envDir, process.platform === "win32" ? "Scripts" : "bin", process.platform === "win32" ? "python.exe" : "python");
const installFile = path.join(envDir, "INSTALL.json");
const packages = ["opencv-contrib-python==5.0.0.93", "numpy"];

function run(executable, args, options = {}) {
  const result = spawnSync(executable, args, { encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 8 * 1024 * 1024, ...options });
  if (result.error || result.status !== 0) throw new Error(`${executable} ${args.join(" ")} failed: ${result.error?.message || result.stderr || `exit ${result.status}`}`);
  return result;
}

function probe() {
  const result = run(python, ["-c", "import cv2,numpy,sys,json; print(json.dumps({'python':sys.version.split()[0],'opencv':cv2.__version__,'numpy':numpy.__version__,'csrt':bool(hasattr(cv2,'TrackerCSRT_create') or hasattr(getattr(cv2,'legacy',None),'TrackerCSRT_create')),'kcf':bool(hasattr(cv2,'TrackerKCF_create') or hasattr(getattr(cv2,'legacy',None),'TrackerKCF_create')),'saliency':bool(hasattr(cv2,'saliency'))}))"]);
  const value = JSON.parse(result.stdout.trim());
  if (!value.csrt || !value.saliency) throw new Error("OpenCV contrib probe failed: CSRT and saliency are required");
  return value;
}

function hashFiles(directory) {
  const hashes = {};
  for (const file of fs.readdirSync(directory)) {
    if (!file.endsWith(".whl")) continue;
    const full = path.join(directory, file);
    hashes[file] = { sha256: crypto.createHash("sha256").update(fs.readFileSync(full)).digest("hex"), bytes: fs.statSync(full).size };
  }
  return hashes;
}

function main() {
  fs.mkdirSync(path.dirname(envDir), { recursive: true });
  if (!fs.existsSync(python)) run(process.platform === "win32" ? "py" : "python3", process.platform === "win32" ? ["-3.14", "-m", "venv", envDir] : ["-m", "venv", envDir]);
  run(python, ["-m", "pip", "install", "--disable-pip-version-check", "--progress-bar", "off", ...packages]);
  const probeValue = probe();
  const wheelDir = fs.mkdtempSync(path.join(os.tmpdir(), "wassup-cv-wheels-"));
  try {
    run(python, ["-m", "pip", "download", "--disable-pip-version-check", "--no-deps", "--dest", wheelDir, ...packages]);
    const record = { schemaVersion: 1, createdAt: new Date().toISOString(), pythonExecutable: path.resolve(python), packages, probe: probeValue, wheels: hashFiles(wheelDir), installCommand: "py -3.14 -m venv build/runtime/venv-cv && venv-cv/Scripts/python.exe -m pip install opencv-contrib-python==5.0.0.93 numpy" };
    fs.writeFileSync(installFile, `${JSON.stringify(record, null, 2)}\n`, "utf8");
    console.log(JSON.stringify({ ok: true, status: "ready", env: path.relative(root, envDir), install: path.relative(root, installFile), probe: probeValue, wheels: record.wheels }, null, 2));
  } finally {
    fs.rmSync(wheelDir, { recursive: true, force: true });
  }
}

try { main(); } catch (error) { console.error(JSON.stringify({ ok: false, code: "CV_ENV_SETUP_FAILED", message: error.message })); process.exitCode = 1; }
