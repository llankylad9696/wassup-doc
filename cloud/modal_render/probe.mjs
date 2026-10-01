#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import ffmpeg from "ffmpeg-static";
import { redactSensitiveText } from "../../build/tools/lib/http.mjs";
import { readModalWorkspaces, collectChapterInputs } from "../../build/tools/lib/render_providers/provider.mjs";
import { ModalRenderProvider } from "../../build/tools/lib/render_providers/modal.mjs";

const ROOT = process.cwd();
const FIXTURE_ROOT = path.join(ROOT, "build/fixtures/cloud_render_probe");
const CHAPTER = path.join(FIXTURE_ROOT, "chapter");
const REFERENCE = path.join(FIXTURE_ROOT, "reference.mp4");
const CLOUD = path.join(FIXTURE_ROOT, "modal.mp4");
const LEDGER = path.join(ROOT, "build/runtime/render_workspace_ledger.json");
const RUN_ID = `probe-${crypto.randomUUID()}`;
const PROFILE = process.argv.slice(2).find(arg => arg.startsWith("--profile="))?.slice("--profile=".length) || "munyad123";

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: "utf8", windowsHide: true, shell: false,
    maxBuffer: 8 * 1024 * 1024, ...options });
  if (result.status !== 0) {
    const diagnostic = redactSensitiveText(String(result.stderr || result.stdout || result.error?.message || "")).trim().slice(-1400);
    throw new Error(`${path.basename(command)} failed (${result.status ?? "spawn"})${diagnostic ? `: ${diagnostic}` : ""}`);
  }
  return result;
}

function stageFixture() {
  fs.mkdirSync(CHAPTER, { recursive: true });
  fs.writeFileSync(path.join(CHAPTER, "synthetic.svg"), `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 1920 1080"><rect width="1920" height="1080" fill="#101d2b"/><circle cx="960" cy="465" r="230" fill="#21c5aa"/><path d="M0 850 Q480 720 960 850 T1920 850 V1080 H0Z" fill="#ffba55"/></svg>\n`);
  fs.writeFileSync(path.join(CHAPTER, "index.html"), `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#101d2b}#stage{position:relative;width:1920px;height:1080px;overflow:hidden}.clip{position:absolute;inset:0;width:1920px;height:1080px}.label{position:absolute;left:150px;top:120px;color:#fff;font:600 64px Arial,sans-serif;letter-spacing:4px}</style></head><body><main id="stage" data-composition-id="cloud-render-probe" data-start="0" data-duration="2" data-fps="30" data-width="1920" data-height="1080"><section class="clip" data-start="0" data-duration="2" data-track-index="1"><img src="./synthetic.svg" width="1920" height="1080"><div class="label">CLOUD RENDER PROBE</div></section></main></body></html>\n`);
}

function readLocalLedger() {
  try { return JSON.parse(fs.readFileSync(LEDGER, "utf8")); } catch { return { schemaVersion: 1, workspaces: {} }; }
}

function writeLedger(workspaceId, metrics) {
  const ledger = readLocalLedger();
  ledger.workspaces ||= {};
  ledger.workspaces[workspaceId] ||= { cycles: {} };
  const month = new Date().toISOString().slice(0, 7);
  const cycle = ledger.workspaces[workspaceId].cycles[month] ||= { estimatedUsd: 0, renders: 0 };
  cycle.probes ||= [];
  cycle.probes.push({ runId: RUN_ID, profile: workspaceId, fixture: "build/fixtures/cloud_render_probe/chapter", ...metrics, recordedAt: new Date().toISOString() });
  cycle.estimatedUsd += metrics.totalCostEstimateUsd;
  cycle.renders += 1;
  fs.mkdirSync(path.dirname(LEDGER), { recursive: true });
  const temporary = `${LEDGER}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(ledger, null, 2)}\n`);
  fs.renameSync(temporary, LEDGER);
}

function measureSsim(reference, cloud) {
  const result = run(ffmpeg, ["-hide_banner", "-i", reference, "-i", cloud, "-lavfi", "[0:v][1:v]ssim", "-f", "null", process.platform === "win32" ? "NUL" : "/dev/null"]);
  const text = `${result.stdout || ""}\n${result.stderr || ""}`;
  const match = text.match(/All:([0-9.]+)/);
  if (!match) throw new Error("FFmpeg did not report an SSIM score");
  return Number(match[1]);
}

try {
  if (!fs.existsSync(ffmpeg)) throw new Error("project ffmpeg-static binary is unavailable");
  const workspace = readModalWorkspaces().find(item => item.profile === PROFILE);
  if (!workspace) throw new Error(`Modal profile '${PROFILE}' has no complete credential pair`);
  stageFixture();
  const inputs = collectChapterInputs(ROOT, path.relative(ROOT, CHAPTER));
  if (!fs.existsSync(path.join(ROOT, "build/production_mode.json"))) {
    throw new Error("local render requires the current channel's declared production mode; refusing to create or re-pin production state in the engine worktree");
  }
  const localStarted = performance.now();
  if (!process.env.npm_execpath) throw new Error("probe must run through npm so render:ch receives its signed stage context");
  run(process.execPath, [process.env.npm_execpath, "run", "render:ch", "--", path.relative(ROOT, CHAPTER)]);
  if (!fs.existsSync(path.join(CHAPTER, "render.mp4"))) throw new Error("local fixture render did not create render.mp4");
  fs.copyFileSync(path.join(CHAPTER, "render.mp4"), REFERENCE);
  const localRenderMs = performance.now() - localStarted;
  const manifest = {
    videoId: "cloud-render-probe", renderRunId: RUN_ID, shardId: "fixture", chapterId: "fixture",
    localInputRoot: ROOT, chapterPath: path.relative(ROOT, CHAPTER).replaceAll("\\", "/"), inputFiles: inputs,
    frameRange: [0, 59], frameCount: 60, expectedFrameCount: 60, expectedDurationSeconds: 2,
    estimatedSeconds: 60, rendererGitSha: "0".repeat(64), renderContractSha: "0".repeat(64), assetManifestSha: "0".repeat(64),
  };
  const deployStarted = performance.now();
  let deployMs = null;
  const provider = new ModalRenderProvider({
    workspaceId: workspace.workspaceId, tokenId: workspace.tokenId, tokenSecret: workspace.tokenSecret,
    clientFactory: async auth => { const { ModalClient } = await import("modal"); return new ModalClient({ ...auth, logLevel: "error" }); },
    cliRunner(args, auth, extraEnv = {}) {
      const env = { ...process.env, ...extraEnv, MODAL_TOKEN_ID: auth.tokenId, MODAL_TOKEN_SECRET: auth.tokenSecret };
      const started = performance.now();
      const result = spawnSync(process.env.PYTHON || "python", ["-m", "modal", ...args], {
        cwd: ROOT, env, shell: false, windowsHide: true, encoding: "utf8", maxBuffer: 8 * 1024 * 1024,
      });
      if (args[0] === "deploy") deployMs = performance.now() - started;
      if (result.status !== 0) throw new Error(`Modal ${args[0]} failed (${result.status ?? "spawn"}); provider output suppressed`);
      return result;
    },
  });
  let result;
  try {
    await provider.prepareRun([manifest]);
    const deployedAt = performance.now();
    result = await provider.renderShard({ ...manifest, resources: { cpu: 2, memoryGiB: 4 }, maxContainers: 1 });
    const totalElapsedMs = performance.now() - deployedAt;
    fs.copyFileSync(result.localOutputPath, CLOUD);
    const transientRunRoot = path.resolve(result.localOutputPath, "..", "..", "..");
    fs.rmSync(transientRunRoot, { recursive: true, force: true });
    const ssim = measureSsim(REFERENCE, CLOUD);
    const totalCostEstimateUsd = (2 * (result.totalWorkerMs + result.startupMs) / 1000 * 0.0000131) +
      (4 * (result.totalWorkerMs + result.startupMs) / 1000 * 0.00000222);
    const metrics = {
      deployMs: Math.round(deployMs ?? 0), coldStartMs: result.startupMs,
      perFrameMs: result.renderMs / result.frameCount, renderMs: result.renderMs,
      workerMs: result.totalWorkerMs, totalElapsedMs: Math.round(totalElapsedMs), localRenderMs: Math.round(localRenderMs),
      frameCount: result.frameCount, durationSeconds: 2, ssim, byteIdentical: fs.readFileSync(REFERENCE).equals(fs.readFileSync(CLOUD)),
      totalCostEstimateUsd, costRate: { cpuSecondUsd: 0.0000131, gibSecondUsd: 0.00000222 },
    };
    writeLedger(workspace.workspaceId, metrics);
    if (ssim < 0.999 && !metrics.byteIdentical) throw new Error(`probe render differs from local reference (SSIM ${ssim})`);
    if (totalCostEstimateUsd >= 0.5) throw new Error("probe cost estimate reached the authorized limit");
    console.log(JSON.stringify({ status: "passed", profile: workspace.profile, ...metrics }));
  } finally {
    await provider.cleanupRuns();
    await provider.close();
  }
} catch (error) {
  console.error(`Modal render probe failed: ${error.message}`);
  process.exitCode = 1;
}
