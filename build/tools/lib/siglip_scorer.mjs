import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawn} from "node:child_process";

export class SiglipError extends Error {
  constructor(code, message) { super(message); this.name = "SiglipError"; this.code = code; }
}

const MODEL_RELATIVE = path.join("build", "runtime", "tools", "models", "siglip-base-patch16-224");
const MODEL_CONFIG = path.join("build", "config", "local_vision_models.json");

function modelConfig(root) {
  try {
    const config = JSON.parse(fs.readFileSync(path.join(root, MODEL_CONFIG), "utf8"));
    if (config.schemaVersion !== 1 || !Array.isArray(config.files) || config.files.length !== 5) return null;
    return config;
  } catch { return null; }
}

function pythonPath(root) {
  const selected = process.env.TQP_VENV_CV_PYTHON || path.join(root, "build", "runtime", "venv-cv", "Scripts", "python.exe");
  return fs.existsSync(selected) ? selected : null;
}

export function siglipReady(root = process.cwd()) {
  const config = modelConfig(root);
  if (!config || !pythonPath(root)) return false;
  const modelDir = path.join(root, MODEL_RELATIVE);
  for (const file of config.files) {
    const target = path.join(modelDir, file.path);
    try {
      if (!fs.statSync(target).isFile()) return false;
      const digest = crypto.createHash("sha256").update(fs.readFileSync(target)).digest("hex");
      if (digest !== file.sha256) return false;
    } catch { return false; }
  }
  return true;
}

export function scoreImageText({root = process.cwd(), images, texts, timeoutMs = 120000, spawnImpl = spawn} = {}) {
  if (!siglipReady(root)) return Promise.reject(new SiglipError("SIGLIP_UNAVAILABLE", "SigLIP model files or CV Python environment are unavailable or fail hash verification"));
  if (!Array.isArray(images) || images.length === 0 || !Array.isArray(texts) || texts.length === 0) {
    return Promise.reject(new SiglipError("SIGLIP_FAILED", "images and texts must be non-empty arrays"));
  }
  const python = pythonPath(root);
  const modelDir = path.resolve(root, MODEL_RELATIVE);
  const script = path.join(root, "build", "tools", "siglip_score.py");
  const payload = JSON.stringify({modelDir, images: images.map(value => path.resolve(root, value)), texts});
  return new Promise((resolve, reject) => {
    let stdout = "", stderr = "", settled = false;
    const child = spawnImpl(python, [script], {cwd: root, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"]});
    const timer = setTimeout(() => { child.kill(); finish(new SiglipError("SIGLIP_FAILED", `SigLIP scorer timed out after ${timeoutMs}ms`)); }, timeoutMs);
    const finish = (error, value) => { if (settled) return; settled = true; clearTimeout(timer); error ? reject(error) : resolve(value); };
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", () => finish(new SiglipError("SIGLIP_FAILED", "unable to start local SigLIP scorer")));
    child.on("close", code => {
      if (settled) return;
      if (code !== 0) return finish(new SiglipError("SIGLIP_FAILED", `local SigLIP scorer exited with code ${code}${stderr ? `: ${stderr.trim().slice(-1000)}` : ""}`));
      try { finish(null, JSON.parse(stdout)); } catch { finish(new SiglipError("SIGLIP_FAILED", "local SigLIP scorer returned invalid JSON")); }
    });
    child.stdin.end(payload);
  });
}
