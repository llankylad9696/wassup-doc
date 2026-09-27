/** Depth Anything V2 Small ONNX depth-map and 2.5D split suggestion boundary. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const rootPath = (root) => path.resolve(root || process.cwd());
const rel = (root, file) => path.relative(rootPath(root), path.resolve(file)).replaceAll("\\", "/");
const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const text = (v) => String(v ?? "").trim();
export class DepthMapError extends Error { constructor(code, message, details = {}) { super(message); this.name = "DepthMapError"; this.code = code; this.details = details; } }

function pythonCandidate(root) { const exe = path.join(rootPath(root), "build/runtime/venv-cv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python"); return fs.existsSync(exe) ? { executable: exe, prefix: [] } : (process.platform === "win32" ? { executable: "py", prefix: ["-3.14"] } : { executable: "python3", prefix: [] }); }

const INFERENCE = String.raw`import cv2, json, numpy as np, onnxruntime as ort, sys
model, image_file, depth_file, out_w, out_h = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5])
image = cv2.imread(image_file, cv2.IMREAD_COLOR)
if image is None: raise RuntimeError('OpenCV could not decode the still')
rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
model_input = cv2.resize(rgb, (518, 518), interpolation=cv2.INTER_CUBIC).astype(np.float32) / 255.0
model_input = (model_input - np.array([0.485, 0.456, 0.406], dtype=np.float32)) / np.array([0.229, 0.224, 0.225], dtype=np.float32)
model_input = np.transpose(model_input, (2, 0, 1))[None, ...]
session = ort.InferenceSession(model, providers=['CPUExecutionProvider'])
input_name = session.get_inputs()[0].name
raw = np.asarray(session.run(None, {input_name: model_input})[0]).squeeze().astype(np.float32)
raw = np.nan_to_num(raw, nan=0.0, posinf=1.0, neginf=0.0)
lo, hi = float(np.min(raw)), float(np.max(raw))
normalized = (raw - lo) / (hi - lo) if hi > lo else np.zeros_like(raw)
resized = cv2.resize(normalized, (out_w, out_h), interpolation=cv2.INTER_LINEAR)
depth16 = np.clip(resized * 65535.0, 0, 65535).astype(np.uint16)
if not cv2.imwrite(depth_file, depth16): raise RuntimeError('OpenCV could not write the 16-bit depth PNG')
print(json.dumps({'input': input_name, 'modelOutput': list(np.asarray(raw).shape), 'min': lo, 'max': hi, 'width': out_w, 'height': out_h, 'bitDepth': 16}))`;

export function createDepthMap({ sourceFile, renderWidth, renderHeight, root = process.cwd(), modelFile = path.join(rootPath(root), "build/runtime/tools/depth-anything-v2-small.onnx"), outputFile, suggestionFile, stillFocus = null, threshold = 0.55, focusWeight = 0.35, edgeInpaintMarginPx = 12, timeoutMs = 120_000, runner = spawnSync, python = null, runInference = null, retentionLifetimeClass = "cache", retentionEvictAfter = "render" } = {}) {
  const startedAt = Date.now();
  const source = path.resolve(sourceFile || ""); if (!fs.existsSync(source)) throw new DepthMapError("DEPTH_SOURCE_MISSING", `source is missing: ${sourceFile}`); if (!fs.existsSync(modelFile)) throw new DepthMapError("DEPTH_MODEL_MISSING", `Depth Anything V2 Small ONNX is missing: ${modelFile}`); if (!(Number(renderWidth) > 0 && Number(renderHeight) > 0)) throw new DepthMapError("DEPTH_RENDER_SIZE_INVALID", "renderWidth and renderHeight must be positive");
  const sourceSha256 = sha256(source), modelSha256 = sha256(modelFile), destination = path.resolve(outputFile || path.join(rootPath(root), "build/runtime/media-cache/depth", `${sourceSha256.slice(0, 24)}-${renderWidth}x${renderHeight}.png`)), suggestion = path.resolve(suggestionFile || `${destination}.json`); if (!destination.startsWith(`${rootPath(root)}${path.sep}`) || !suggestion.startsWith(`${rootPath(root)}${path.sep}`)) throw new DepthMapError("DEPTH_OUTPUT_OUTSIDE_ROOT", "depth outputs must stay inside repository root"); fs.mkdirSync(path.dirname(destination), { recursive: true }); fs.mkdirSync(path.dirname(suggestion), { recursive: true });
  const command = python || pythonCandidate(root), execution = typeof runInference === "function" ? runInference({ source, modelFile, destination, renderWidth, renderHeight, timeoutMs }) : runner(command.executable, [...(command.prefix || []), "-c", INFERENCE, modelFile, source, destination, String(renderWidth), String(renderHeight)], { encoding: "utf8", windowsHide: true, shell: false, timeout: Number(timeoutMs), maxBuffer: 4 * 1024 * 1024 }); if (execution?.status !== 0 || !fs.existsSync(destination)) throw new DepthMapError("DEPTH_INFERENCE_FAILED", text(execution?.stderr || execution?.error?.message).slice(-500) || "Depth Anything inference failed", { status: execution?.status, stdout: execution?.stdout, timedOut: execution?.error?.code === "ETIMEDOUT" });
  const depthSha256 = sha256(destination), focus = stillFocus?.focus || stillFocus?.saliency?.focus || stillFocus || null, split = { mode: "suggestion-only", depthThreshold: Number(threshold), closerIsHigher: true, subject: { rule: "depth >= depthThreshold", combineWithStillFocus: true }, background: { rule: "depth < depthThreshold" }, stillFocus: focus ? { focus, weight: Number(focusWeight), maskFile: stillFocus?.mask?.file || stillFocus?.maskFile || null } : null };
  const record = { schemaVersion: 1, kind: "depth-map", sourceFile: rel(root, source), sourceSha256, depthFile: rel(root, destination), depthSha256, model: { id: "depth-anything-v2-small", file: rel(root, modelFile), sha256: modelSha256, license: "Apache-2.0", baseModelRepo: "https://huggingface.co/depth-anything/Depth-Anything-V2-Small", onnxRepo: "https://huggingface.co/onnx-community/depth-anything-v2-small" }, renderResolution: { width: Number(renderWidth), height: Number(renderHeight) }, bitDepth: 16, semantics: "normalized relative inverse depth; higher values are nearer", splitSuggestion: split, edgeInpainting: { method: "content-aware-inpaint-after-mask-dilation", marginPx: Number(edgeInpaintMarginPx) }, retention: { lifetimeClass: String(retentionLifetimeClass), evictAfter: String(retentionEvictAfter) } };
  record.runtimeMs = Date.now() - startedAt;
  const runtimeMs = Date.now() - startedAt;
  fs.writeFileSync(suggestion, `${JSON.stringify(record, null, 2)}\n`); return { status: "created", depthFile: rel(root, destination), suggestionFile: rel(root, suggestion), runtimeMs, record };
}
