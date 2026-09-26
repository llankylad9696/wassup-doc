import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {renameWithRetry} from "./files.mjs";

const MODEL_REPO = "StemSplitio/htdemucs-ft-vocals-onnx";
const MODEL_REVISION = "7e980e0032d9f70bfb7c436ddf8ac8eaffc62bfe";
const MODEL_ID = MODEL_REPO + "@" + MODEL_REVISION + "/htdemucs_ft_vocals.onnx";
const MODEL_LICENSE = "MIT (model card; https://huggingface.co/StemSplitio/htdemucs-ft-vocals-onnx)";
const HELPER = path.join(path.dirname(fileURLToPath(import.meta.url)), "sot_voice_isolate.py");

function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function pythonPath(root) {
  return process.env.SOT_PYTHON || path.join(root, "build", "runtime", "venv-cv", "Scripts", "python.exe");
}

export function buildVoiceIsolationArgs({ inputFile, outputFile, modelPath, helperPath = HELPER, style = "standard", targetLufs = -18, ffmpegPath = process.env.FFMPEG_PATH || "ffmpeg", workDir } = {}) {
  if (!inputFile || !outputFile || !modelPath) throw new Error("voice isolation requires inputFile, outputFile and modelPath");
  if (!["standard", "phone-call", "archival"].includes(style)) throw new Error("unsupported SOT audio style: " + style);
  return [helperPath, "--input", inputFile, "--output", outputFile, "--model", modelPath, "--style", style, "--target-lufs", String(targetLufs), "--ffmpeg", ffmpegPath, ...(workDir ? ["--work-dir", workDir] : [])];
}

export function createSotMixDirective({ sotId, file, lufs, duckMusicDb = -18, ambienceDb = -30, narrationGap = null, fadeInMs = 80, fadeOutMs = 120 } = {}) {
  if (!file || !Number.isFinite(Number(lufs))) throw new Error("mix directive requires an output file and measured LUFS");
  return {
    sotId: String(sotId || ""),
    file,
    lufs: Number(lufs),
    duckMusicDb: Number(duckMusicDb),
    ambienceDb: Number(ambienceDb),
    narrationGap: narrationGap || { leadInMs: 150, leadOutMs: 250 },
    fadeInMs: Number(fadeInMs),
    fadeOutMs: Number(fadeOutMs),
  };
}

async function writeResponseStream(response, file) {
  const { Readable } = await import("node:stream");
  const { pipeline } = await import("node:stream/promises");
  await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(file, { flags: "wx" }));
}

export async function ensureSotVoiceModel({ root = process.cwd(), fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== "function") throw new Error("voice model setup requires fetch");
  const directory = path.join(root, "build", "runtime", "tools", "sot-audio-isolation", MODEL_REVISION);
  const modelPath = path.join(directory, "htdemucs_ft_vocals.onnx");
  const inferencePath = path.join(directory, "infer.py");
  fs.mkdirSync(directory, { recursive: true });
  const base = "https://huggingface.co/" + MODEL_REPO + "/resolve/" + MODEL_REVISION + "/";
  for (const [name, file] of [["htdemucs_ft_vocals.onnx", modelPath], ["infer.py", inferencePath]]) {
    if (fs.existsSync(file)) continue;
    const temporary = file + "." + process.pid + ".tmp";
    try {
      const response = await fetchImpl(base + name, { redirect: "follow" });
      if (!response.ok || !response.body) throw new Error("voice model download failed for " + name + " (HTTP " + response.status + ")");
      await writeResponseStream(response, temporary);
      renameWithRetry(temporary, file, {removeSourceOnFailure: true});
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  return { modelId: MODEL_ID, modelPath, inferencePath, modelSha256: sha256File(modelPath), modelLicense: MODEL_LICENSE, revision: MODEL_REVISION };
}

export async function isolateSotVoice({
  root = process.cwd(), inputFile, outputFile = null, sotId = "", style = "standard", targetLufs = -18,
  duckMusicDb = -18, ambienceDb = -30, narrationGap = null, fadeInMs = 80, fadeOutMs = 120,
  modelPath = null, modelMetadata = null, runner = spawnSync, python = pythonPath(root),
  ffmpegPath = process.env.FFMPEG_PATH || "ffmpeg", workDir = null, referenceMusicHz = null,
} = {}) {
  const model = modelMetadata || (modelPath ? { modelPath, modelId: MODEL_ID, modelSha256: sha256File(modelPath), modelLicense: MODEL_LICENSE } : await ensureSotVoiceModel({ root }));
  if (!fs.existsSync(model.modelPath)) throw new Error("voice separation model is missing: " + model.modelPath);
  const output = outputFile || path.join(root, "build", "runtime", "media-cache", "sot", String(sotId || "voice") + "-dialogue.wav");
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const args = buildVoiceIsolationArgs({ inputFile, outputFile: output, modelPath: model.modelPath, style, targetLufs, ffmpegPath, workDir });
  if (referenceMusicHz !== null) args.push("--reference-music-hz", String(referenceMusicHz));
  const result = runner(python, args, { encoding: "utf8", windowsHide: true, shell: false, timeout: 30 * 60_000, maxBuffer: 8 * 1024 * 1024 });
  if (result.status !== 0 || !fs.existsSync(output)) throw new Error("SOT voice isolation failed: " + String(result.stderr || result.error?.message || result.stdout || "no output").slice(-1200));
  let metrics;
  try { metrics = JSON.parse(String(result.stdout || "").trim().split(/\r?\n/).at(-1)); }
  catch (error) { throw new Error("SOT voice helper returned invalid metrics: " + error.message); }
  const outputSha256 = sha256File(output);
  const mixDirective = createSotMixDirective({ sotId, file: path.relative(root, output).replaceAll("\\", "/"), lufs: metrics.measuredLufs, duckMusicDb, ambienceDb, narrationGap, fadeInMs, fadeOutMs });
  return {
    status: "isolated",
    outputFile: output,
    outputSha256,
    modelId: model.modelId || MODEL_ID,
    modelSha256: model.modelSha256 || sha256File(model.modelPath),
    modelLicense: model.modelLicense || MODEL_LICENSE,
    measuredLufs: metrics.measuredLufs,
    targetLufs: Number(targetLufs),
    musicReductionDb: metrics.musicReductionDb ?? null,
    musicReductionMethod: metrics.musicReductionMethod || null,
    speechBandRetentionDb: metrics.speechBandRetentionDb ?? null,
    style,
    mixDirective,
  };
}
