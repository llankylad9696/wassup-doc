#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { readModalWorkspaces, collectChapterInputs } from "../../build/tools/lib/render_providers/provider.mjs";
import { resolveHyperframesBinaries, withHyperframesSpawnOptions } from "../../build/tools/lib/hyperframes_binaries.mjs";
import { createNetworkIsolatedHyperFramesCli } from "../../build/tools/lib/hyperframes_render_wrapper.mjs";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CONFIG_PATH = path.join(ROOT, "plan/config/modal_probe.json");
const BACKEND_CONFIG_PATH = path.join(ROOT, "build/config/render_backends.json");

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8")); }
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: "utf8", windowsHide: true,
    shell: false, maxBuffer: 8 * 1024 * 1024, ...options });
  if (result.status !== 0) throw new Error(`${path.basename(command)} failed (${result.status ?? "spawn"}); output suppressed`);
  return result;
}
function parseArgs(args) {
  const parsed = { dryRun: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--dry-run") parsed.dryRun = true;
    else if (args[i] === "--channel" || args[i] === "--chapter") {
      const key = args[i].slice(2);
      if (!args[i + 1] || args[i + 1].startsWith("--")) throw new Error(`missing value for ${args[i]}`);
      parsed[key] = args[++i];
    } else throw new Error(`unknown option: ${args[i]}`);
  }
  if (!parsed.channel || !parsed.chapter) throw new Error("usage: node plan/tools/modal_probe.mjs --channel <dir> --chapter <id> [--dry-run]");
  if (parsed.chapter.includes("/") || parsed.chapter.includes("\\") || parsed.chapter === "." || parsed.chapter === "..") throw new Error("chapter must be one chapter directory name");
  return parsed;
}
function findChapter(channel, chapterId) {
  const root = path.resolve(channel);
  if (!fs.statSync(root).isDirectory()) throw new Error("channel path is not a directory");
  const videos = path.join(root, "videos");
  if (!fs.existsSync(videos)) throw new Error("channel has no videos directory");
  const matches = [];
  for (const entry of fs.readdirSync(videos, { withFileTypes: true })) {
    const candidate = path.join(videos, entry.name, "chapters", chapterId);
    if (fs.existsSync(path.join(candidate, "index.html"))) matches.push(candidate);
  }
  if (matches.length !== 1) throw new Error(matches.length ? `chapter ID is ambiguous across ${matches.length} videos` : `chapter '${chapterId}' with index.html was not found`);
  return { channel: root, chapter: matches[0], relativeChapter: path.relative(root, matches[0]).split(path.sep).join("/") };
}
function validateConfig(config, backend) {
  if (config?.schemaVersion !== 1 || !config.profile || !Number.isFinite(config.ssimMinimum) || config.ssimMinimum < 0 || config.ssimMinimum > 1 ||
      !Number.isFinite(config.maximumCostUsd) || config.maximumCostUsd <= 0 || config.maximumCostUsd >= 30 ||
      !Number.isFinite(config.minimumSpeedup) || config.minimumSpeedup <= 0 ||
      !Number.isFinite(config.resources?.cpu) || !Number.isFinite(config.resources?.memoryGiB) || !Number.isInteger(config.maxContainers) || config.maxContainers < 1) {
    throw new Error("Modal probe config is invalid");
  }
  if (!Number.isFinite(backend?.billingRates?.coreSecondUsd) || !Number.isFinite(backend?.billingRates?.gibSecondUsd) ||
      !Number.isFinite(backend?.ceilingUsdPerWorkspaceCycle) || backend.ceilingUsdPerWorkspaceCycle <= 0 || backend.ceilingUsdPerWorkspaceCycle >= 30) {
    throw new Error("Modal billing rates or the under-$30 workspace-cycle ceiling are missing from build/config/render_backends.json");
  }
}
function buildRenderCommand(chapterDir, cli = path.join(ROOT, "node_modules/hyperframes/bin/hyperframes.mjs"), outputPath = path.join(chapterDir, "render.mp4"), fps = 30) {
  if (!fs.existsSync(cli)) throw new Error("installed HyperFrames CLI is missing");
  const args = [cli, "render", chapterDir, "-o", outputPath, "--format", "mp4", "--quality", "delivery", "--fps", String(fps), "--gpu"];
  if (!args.includes("--gpu")) throw new Error("HyperFrames command must include --gpu");
  return { command: process.execPath, args };
}
function buildManifest({ chapterId, relativeChapter, inputFiles, runId, frameCount, durationSeconds, frameRate, workspaceId }) {
  const files = inputFiles.map(item => ({ source: item.path, path: item.path }));
  const chapterIndex = `${relativeChapter}/index.html`;
  if (!files.some(item => item.path === chapterIndex)) throw new Error("Modal job spec lacks chapter index.html");
  const stable = crypto.createHash("sha256").update(files.map(item => item.path).sort().join("\n")).digest("hex");
  return {
    videoId: path.basename(path.dirname(path.dirname(relativeChapter))), renderRunId: runId,
    shardId: chapterId, chapterId, chapterPath: relativeChapter, inputFiles: files,
    frameRange: [0, frameCount - 1], frameCount, expectedFrameCount: frameCount,
    expectedDurationSeconds: durationSeconds, estimatedSeconds: durationSeconds,
    frameRate,
    rendererGitSha: crypto.createHash("sha256").update("W245-modal-probe-renderer").digest("hex"),
    renderContractSha: crypto.createHash("sha256").update("W245-modal-probe-contract").digest("hex"),
    assetManifestSha: stable, workspaceId,
  };
}
function measureSsim(reference, candidate, { ffmpegPath = require("ffmpeg-static"), execute = run } = {}) {
  if (!fs.existsSync(ffmpegPath)) throw new Error("project ffmpeg-static binary is unavailable");
  const result = execute(ffmpegPath, ["-hide_banner", "-i", reference, "-i", candidate, "-lavfi", "[0:v][1:v]ssim", "-f", "null", process.platform === "win32" ? "NUL" : "/dev/null"]);
  const match = `${result.stdout || ""}\n${result.stderr || ""}`.match(/All:([0-9.]+)/);
  if (!match) throw new Error("FFmpeg did not report an SSIM score");
  return Number(match[1]);
}
function evaluateProbe(metrics, criteria) {
  const checks = {
    ssim: Number.isFinite(metrics.ssim) && metrics.ssim >= criteria.ssimMinimum,
    cost: Number.isFinite(metrics.totalCostEstimateUsd) && metrics.totalCostEstimateUsd <= criteria.maximumCostUsd,
    speedup: Number.isFinite(metrics.speedup) && metrics.speedup >= criteria.minimumSpeedup,
  };
  return { passed: Object.values(checks).every(Boolean), checks };
}
function stageInputs(channel, inputFiles, tempRoot) {
  for (const item of inputFiles) {
    const source = path.resolve(channel, item.source);
    const destination = path.resolve(tempRoot, item.path);
    if (!source.startsWith(`${channel}${path.sep}`) || !destination.startsWith(`${tempRoot}${path.sep}`) || !fs.statSync(source).isFile()) throw new Error("unsafe or missing chapter input");
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(source, destination);
  }
}
function chapterFrameCount(chapterDir) {
  const html = fs.readFileSync(path.join(chapterDir, "index.html"), "utf8");
  const duration = html.match(/data-duration=["']([0-9.]+)["']/i);
  const fps = html.match(/data-fps=["']([0-9.]+)["']/i);
  const durationSeconds = Number(duration?.[1]);
  const frameRate = Number(fps?.[1]);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || !Number.isFinite(frameRate) || frameRate <= 0) throw new Error("chapter must declare positive data-duration and data-fps values");
  return { frameCount: Math.round(durationSeconds * frameRate), durationSeconds, frameRate };
}
async function probeChapter({ channel, chapter, relativeChapter, chapterId, config, backend, credentials, dryRun, hyperframesCliPath }) {
  const inputFiles = collectChapterInputs(channel, relativeChapter);
  if (!inputFiles.length) throw new Error("chapter has no render inputs");
  const { ffprobePath } = hyperframesCliPath ? { ffprobePath: "" } : resolveHyperframesBinaries();
  const metadata = chapterFrameCount(chapter);
  const sourceChapter = path.join(channel, relativeChapter);
  const command = buildRenderCommand(sourceChapter, hyperframesCliPath, path.join(sourceChapter, "render.mp4"), metadata.frameRate);
  const runId = `probe-${crypto.randomUUID()}`;
  const job = buildManifest({ chapterId, relativeChapter, inputFiles, runId, frameCount: metadata.frameCount, durationSeconds: metadata.durationSeconds, frameRate: metadata.frameRate, workspaceId: credentials.workspaceId });
  const jobSpecValid = job.inputFiles.length > 0 && job.inputFiles.some(item => item.path === `${relativeChapter}/index.html`);
  if (!jobSpecValid || !fs.existsSync(path.join(ROOT, "cloud/modal_render/app.py"))) throw new Error("Modal render job spec or worker is missing");
  const dryResult = { status: "dry-run-valid", chapter: chapterId, localCommand: [command.command, ...command.args], modalProfile: config.profile,
    credentialsPresent: true, inputCount: inputFiles.length, criteria: { ssimMinimum: config.ssimMinimum, maximumCostUsd: config.maximumCostUsd,
      minimumSpeedup: config.minimumSpeedup, workspaceCycleCeilingUsd: backend.ceilingUsdPerWorkspaceCycle },
    modalJobSpec: { chapterPath: job.chapterPath, inputCount: job.inputFiles.length, frameRange: job.frameRange, frameRate: job.frameRate }, ffprobePresent: fs.existsSync(ffprobePath) };
  if (dryRun) return dryResult;

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wassup-modal-probe-"));
  const chapterCopy = path.join(tempRoot, relativeChapter);
  let provider;
  try {
    stageInputs(channel, inputFiles, tempRoot);
    const isolated = createNetworkIsolatedHyperFramesCli(ROOT);
    const localCommand = buildRenderCommand(chapterCopy, isolated.cli, path.join(chapterCopy, "render.mp4"), metadata.frameRate);
    const manifest = buildManifest({ chapterId, relativeChapter, inputFiles, runId, frameCount: metadata.frameCount, durationSeconds: metadata.durationSeconds, frameRate: metadata.frameRate, workspaceId: credentials.workspaceId });
    const localOutput = path.join(tempRoot, "local-reference.mp4");
    const localStarted = performance.now();
    run(localCommand.command, localCommand.args, { cwd: ROOT, ...withHyperframesSpawnOptions({ stdio: "pipe" }) });
    const localRenderMs = performance.now() - localStarted;
    if (!fs.existsSync(path.join(chapterCopy, "render.mp4"))) throw new Error("local HyperFrames render did not create render.mp4");
    fs.copyFileSync(path.join(chapterCopy, "render.mp4"), localOutput);
    const localVideo = probeVideo(localOutput);
    if (localVideo.frameCount !== metadata.frameCount) throw new Error("local render frame count differs from chapter metadata");
    const { ModalRenderProvider } = await import("../../build/tools/lib/render_providers/modal.mjs");
    provider = new ModalRenderProvider({ workspaceId: credentials.workspaceId, tokenId: credentials.tokenId, tokenSecret: credentials.tokenSecret,
      clientFactory: async auth => { const { ModalClient } = await import("modal"); return new ModalClient({ ...auth, logLevel: "error" }); } });
    const startupStarted = performance.now();
    await provider.prepareRun([manifest]);
    const startupMs = performance.now() - startupStarted;
    const cloud = await provider.renderShard({ ...manifest, resources: config.resources, maxContainers: config.maxContainers });
    const ssim = measureSsim(localOutput, cloud.localOutputPath);
    const localPerFrameMs = localRenderMs / localVideo.frameCount;
    const cloudPerFrameMs = cloud.renderMs / cloud.frameCount;
    const workerSeconds = (cloud.totalWorkerMs + cloud.startupMs) / 1000;
    const totalCostEstimateUsd = config.resources.cpu * workerSeconds * backend.billingRates.coreSecondUsd +
      config.resources.memoryGiB * workerSeconds * backend.billingRates.gibSecondUsd;
    const metrics = { localRenderMs, localPerFrameMs, modalPerFrameMs: cloudPerFrameMs, startupMs: cloud.startupMs,
      deployAndUploadMs: Math.round(startupMs), frameCount: cloud.frameCount, ssim, totalCostEstimateUsd,
      billingSource: "estimated from configured CPU/GiB-second rates; billing API data unavailable", speedup: localPerFrameMs / cloudPerFrameMs };
    const evaluation = evaluateProbe(metrics, config);
    return { status: evaluation.passed ? "passed" : "failed", profile: config.profile, chapter: chapterId, metrics, evaluation };
  } finally {
    const providerTempRoots = provider ? [...provider.runs.values()].map(state => state.temp?.root).filter(Boolean) : [];
    await provider?.cleanupRuns().catch(() => {});
    await provider?.close().catch(() => {});
    for (const tempPath of providerTempRoots) fs.rmSync(tempPath, { recursive: true, force: true });
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}
function probeVideo(file) {
  const { ffprobePath } = resolveHyperframesBinaries();
  const result = run(ffprobePath, ["-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=nb_read_frames:avg_frame_rate:width:height:format=duration", "-of", "json", file]);
  const data = JSON.parse(result.stdout);
  const stream = data.streams?.[0];
  const frameCount = Number(stream?.nb_read_frames);
  const durationSeconds = Number(data.format?.duration);
  if (!Number.isInteger(frameCount) || frameCount < 1 || !Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error("chapter render metadata is invalid");
  return { frameCount, durationSeconds };
}
async function main(args = process.argv.slice(2)) {
  process.chdir(ROOT);
  const parsed = parseArgs(args);
  const config = readJson(CONFIG_PATH), backend = readJson(BACKEND_CONFIG_PATH);
  validateConfig(config, backend);
  const found = findChapter(parsed.channel, parsed.chapter);
  const credentials = readModalWorkspaces().find(item => item.profile === config.profile);
  if (!credentials) throw new Error(`Modal profile '${config.profile}' has no complete credential pair`);
  const result = await probeChapter({ ...found, chapterId: parsed.chapter, config, backend, credentials, dryRun: parsed.dryRun });
  console.log(JSON.stringify(result, null, 2));
  return result;
}

export { buildManifest, buildRenderCommand, chapterFrameCount, evaluateProbe, findChapter, main, measureSsim, parseArgs, probeChapter, probeVideo, validateConfig };
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => { console.error(`Modal chapter probe failed: ${error.message}`); process.exitCode = 1; });
}
