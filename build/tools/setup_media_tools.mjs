#!/usr/bin/env node
/** Record verified local W29-VIS runtimes and generate deterministic look LUTs. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { generateAllLookLuts } from "./lib/look_grade.mjs";

const root = process.cwd();
const toolsRoot = path.join(root, "build", "runtime", "tools");
const hash = (file) => fs.existsSync(file) ? crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") : null;
const bytes = (file) => fs.existsSync(file) ? fs.statSync(file).size : null;
const rel = (file) => path.relative(root, file).replaceAll("\\", "/");
const runVersion = (file, args) => { try { return execFileSync(file, args, { encoding: "utf8", windowsHide: true }).trim(); } catch { return null; } };

function fileRecord(file, url, version, license) { return { path: rel(file), url, version, sha256: hash(file), bytes: bytes(file), license }; }

function main() {
  fs.mkdirSync(toolsRoot, { recursive: true });
  const luts = generateAllLookLuts({ root });
  const esrgan = path.join(toolsRoot, process.platform === "win32" ? "realesrgan-ncnn-vulkan.exe" : "realesrgan-ncnn-vulkan");
  const depth = path.join(toolsRoot, "depth-anything-v2-small.onnx");
  const modelBin = path.join(toolsRoot, "models", "realesrgan-x4plus.bin");
  const modelParam = path.join(toolsRoot, "models", "realesrgan-x4plus.param");
  const python = path.join(root, "build", "runtime", "venv-cv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  const runtime = runVersion(python, ["-c", "import json,sys,onnxruntime,numpy,cv2; print(json.dumps({'python':sys.version.split()[0],'onnxruntime':onnxruntime.__version__,'numpy':numpy.__version__,'opencv':cv2.__version__}))"]);
  const manifest = {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    installRoot: rel(toolsRoot),
    runtimes: { selected: "onnxruntime-in-existing-isolated-venv-cv", reason: "The project already owns build/runtime/venv-cv for OpenCV/still-focus; this avoids package.json/node_modules native drift.", python: rel(python), versions: runtime ? JSON.parse(runtime) : null, package: { name: "onnxruntime", version: "1.30.0", url: "https://files.pythonhosted.org/packages/4d/0a/748b86000fbf9518b5dfc5bdc1b924eeaca976203740fd9d30649e568ee6/onnxruntime-1.30.0-cp314-cp314-win_amd64.whl", sha256: "3bdd1752a8502ac1a7ccc6e878d16db6943df574d54ed7f01058a6806ae05be4", license: "MIT" } },
    tools: {
      realEsrgan: {
        release: fileRecord(esrgan, "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-windows.zip", "0.2.5.0-20220424", "BSD-3-Clause"),
        model: fileRecord(modelBin, "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-windows.zip#models/realesrgan-x4plus.bin", "realesrgan-x4plus", "BSD-3-Clause"),
        modelParam: fileRecord(modelParam, "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-windows.zip#models/realesrgan-x4plus.param", "realesrgan-x4plus", "BSD-3-Clause"),
        releaseArchiveSha256: "abc02804e17982a3be33675e4d471e91ea374e65b70167abc09e31acb412802d",
      },
      depthAnythingV2Small: {
        artifact: fileRecord(depth, "https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/4472b7362082ad9968fee890ca0f1e5aca36b93d/onnx/model.onnx", "Depth Anything V2 Small ONNX; repo revision 4472b7362082ad9968fee890ca0f1e5aca36b93d", "Apache-2.0"),
        requestedOfficialBaseRepo: "https://huggingface.co/depth-anything/Depth-Anything-V2-Small",
        artifactRepo: "https://huggingface.co/onnx-community/depth-anything-v2-small",
        limitation: "The named official base repo publishes depth_anything_v2_vits.pth, not an ONNX file at this revision; the pinned ONNX is the Apache-2.0 ONNX-community export of that Small base and remains explicitly identified.",
      },
    },
    lookLuts: luts.map((item) => ({ look: item.look, path: rel(item.file), sha256: item.sha256, size: item.size, entries: item.entries, deterministic: true })),
    ffmpeg: { source: "project dependency ffmpeg-static", version: "5.3.0", path: "node_modules/ffmpeg-static/ffmpeg.exe", license: "GPL-3.0-or-later" },
    derivativePolicy: { lifetimeClass: "cache", evictAfter: "render", originalRightsCarryOver: true, disclosure: "ai-upscaled" },
  };
  fs.writeFileSync(path.join(toolsRoot, "INSTALL.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(JSON.stringify(manifest, null, 2));
}
main();
