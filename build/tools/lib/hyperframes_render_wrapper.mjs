import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import net from "node:net";
import { HYPERFRAMES_BROWSER_GPU_ARGS, HYPERFRAMES_NETWORK_ISOLATION_ARGS, oneShotCheckEnv, withHyperframesSpawnOptions } from "./hyperframes_binaries.mjs";
import { HYPERFRAMES_VERSION } from "./hyperframes_version.mjs";
import { killTree, spawnTree } from "./process_tree.mjs";

function isWithin(parent, child) {
  const relative = path.relative(parent, child);
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

const stderrTail = value => String(value || "").slice(-4000);

function withProjectRuntimeHome(root, env = {}) {
  const runtime = path.resolve(root, "build/runtime/hf"), home = path.join(runtime, "home"), temp = path.join(runtime, "tmp");
  fs.mkdirSync(home, {recursive: true});
  fs.mkdirSync(temp, {recursive: true});
  return {
    ...env,
    HOME: home, USERPROFILE: home,
    APPDATA: path.join(home, "AppData", "Roaming"), LOCALAPPDATA: path.join(home, "AppData", "Local"),
    XDG_CACHE_HOME: path.join(home, ".cache"), XDG_CONFIG_HOME: path.join(home, ".config"), XDG_DATA_HOME: path.join(home, ".local", "share"),
    TEMP: temp, TMP: temp, TMPDIR: temp,
  };
}

// HyperFrames playerReadyTimeout (dist render-IJUKJILU.js: "Timeout in ms for the composition player to become ready. Increase for
// complex compositions on slow hardware. Default: 45000 (45 s). Env: PRODUCER_PLAYER_READY_TIMEOUT_MS."). Measured 2026-10-27 on this
// machine (MX570A): the 121 s treatment fixture became ready in 46.8-49.7 s, so the 45 s default failed about half the renders.
// 180 s is about 3.6x the measured time, room for heavier P11 chapters; stalled captures are still caught by the HyperFrames capture
// watchdog and our render timeouts. User 2026-10-27 (verbatim): "Yes: set PRODUCER_PLAYER_READY_TIMEOUT_MS to 180000 in the render
// wrapper as proposed, then resume the update and release #1." (plan/RENDER_FAILURE_PROPOSAL_20261027.md)
export const HYPERFRAMES_PLAYER_READY_TIMEOUT_MS = 180_000;
// GPU encoding (CLAUDE.md: every render uses --gpu). HyperFrames probes each hardware H.264 encoder with a 2 s deadline
// (dist gpuEncoder canUseGpuEncoder, GPU_PROBE_TIMEOUT_MS2); Intel Quick Sync takes 2.3-6.4 s to initialise on this machine, so every
// --gpu render silently fell back to CPU libx264. Measured 2026-10-27 (10 s 1080p30): libx264 slow/CRF15 15.3 s wall, 77 s CPU,
// SSIM 0.9820; h264_qsv slow/q15 7.1 s wall, 9.6 s CPU, SSIM 0.9819. The isolated CLI copy raises only that deadline; the probe still
// decides, so a machine without a working hardware encoder still falls back. User 2026-10-27 (verbatim): "wait why can't you make the
// hyperframes fix required? why can't we use quick sync or the nvidia gpu? ... Measure/fix them now".
export const HYPERFRAMES_GPU_PROBE_ANCHOR = "var GPU_PROBE_TIMEOUT_MS2 = 2e3;";
export const HYPERFRAMES_GPU_PROBE_TIMEOUT_MS = 20_000;
const HYPERFRAMES_GPU_PROBE_PATCH_ID = `gpu-probe-timeout-${HYPERFRAMES_GPU_PROBE_TIMEOUT_MS}`;

export function resolveHyperFramesPackageRoot(projectRoot) {
  const root = path.resolve(projectRoot);
  const override = process.env.W760_HYPERFRAMES_PACKAGE_ROOT;
  if (override) {
    const candidate = path.resolve(override);
    if (!isWithin(root, candidate)) throw new Error("hyperframes-render-wrapper: package override must remain inside the current project root");
    return candidate;
  }
  return path.join(root, "node_modules", "hyperframes");
}

export function resolveHyperFramesDependencyRoot(packageRoot) {
  return path.dirname(fs.realpathSync(packageRoot));
}

function jsFiles(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...jsFiles(file));
    else if (entry.isFile() && entry.name.endsWith(".js")) files.push(file);
  }
  return files.sort((a, b) => a.localeCompare(b));
}

export function createNetworkIsolatedHyperFramesCli(projectRoot, { producerServer = false } = {}) {
  const root = path.resolve(projectRoot);
  const packageRoot = fs.realpathSync(resolveHyperFramesPackageRoot(root));
  const packageJsonPath = path.join(packageRoot, "package.json");
  if (!fs.existsSync(packageJsonPath)) throw new Error("hyperframes-render-wrapper: pinned HyperFrames package.json is missing");
  const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
  if (packageJson.version !== HYPERFRAMES_VERSION) throw new Error(`hyperframes-render-wrapper: package.json pins HyperFrames ${HYPERFRAMES_VERSION}; installed package is ${packageJson.version || "missing"}`);
  const sourceDist = path.join(packageRoot, "dist");
  const binRelative = typeof packageJson.bin === "string" ? packageJson.bin : packageJson.bin?.hyperframes;
  const sourceBin = path.resolve(packageRoot, binRelative || "bin/hyperframes.mjs");
  const sourceBinRelative = path.relative(packageRoot, sourceBin);
  if (!isWithin(packageRoot, sourceBin) || !fs.existsSync(sourceBin) || !fs.existsSync(sourceDist)) throw new Error("hyperframes-render-wrapper: pinned HyperFrames CLI bundle or package entry is missing/unsafe");
  const browserAnchor = "args: withHyperframesBrowserMarker(options.args),";
  const serverAnchor = 'var isPublicServerEntry = entryScript.endsWith("/public-server.js") || entryScript.endsWith("/src/server.ts");';
  const bundleFiles = jsFiles(sourceDist);
  let browserAnchorCount = 0, gpuProbeAnchorCount = 0;
  let serverEntrySource = null;
  const sourceDigest = crypto.createHash("sha256").update(JSON.stringify(packageJson)).update("\\0").update(HYPERFRAMES_GPU_PROBE_PATCH_ID).update("\\0");
  const patchedFiles = [];
  for (const file of bundleFiles) {
    const original = fs.readFileSync(file, "utf8");
    sourceDigest.update(path.relative(sourceDist, file).replaceAll("\\", "/")).update("\\0").update(original).update("\\0");
    const matches = original.split(browserAnchor).length - 1;
    browserAnchorCount += matches;
    gpuProbeAnchorCount += original.split(HYPERFRAMES_GPU_PROBE_ANCHOR).length - 1;
    const patched = original.replaceAll(browserAnchor, `args: withHyperframesBrowserMarker([...((options.args) || []), ${[...HYPERFRAMES_NETWORK_ISOLATION_ARGS, ...HYPERFRAMES_BROWSER_GPU_ARGS].map(value => JSON.stringify(value)).join(", ")}]),`)
      .replaceAll(HYPERFRAMES_GPU_PROBE_ANCHOR, `var GPU_PROBE_TIMEOUT_MS2 = ${HYPERFRAMES_GPU_PROBE_TIMEOUT_MS};`);
    if (original.includes(serverAnchor)) {
      if (serverEntrySource) throw new Error("hyperframes-render-wrapper: producer-server entry anchor is ambiguous");
      serverEntrySource = file;
    }
    patchedFiles.push({file, source: original, patched});
  }
  if (browserAnchorCount !== 2) throw new Error(`hyperframes-render-wrapper: expected two supported browser-launch isolation anchors, found ${browserAnchorCount}`);
  if (gpuProbeAnchorCount !== 1) throw new Error(`hyperframes-render-wrapper: expected one GPU encoder probe timeout anchor, found ${gpuProbeAnchorCount} (re-verify Intel Quick Sync encoding against this HyperFrames version)`);
  if (producerServer && !serverEntrySource) throw new Error("hyperframes-render-wrapper: producer-server entry anchor is missing");
  const sourceSha256 = sourceDigest.update(producerServer ? "producer-server" : "cli").digest("hex");
  const key = sourceSha256.slice(0, 24);
  const isolatedRoot = path.join(root, "build", "runtime", "hyperframes-network-isolated", key);
  const isolatedPackage = path.join(isolatedRoot, "node_modules", "hyperframes");
  fs.mkdirSync(isolatedPackage, {recursive: true});
  fs.cpSync(path.join(packageRoot, "bin"), path.join(isolatedPackage, "bin"), {recursive: true, force: true});
  fs.cpSync(sourceDist, path.join(isolatedPackage, "dist"), {recursive: true, force: true});
  fs.copyFileSync(packageJsonPath, path.join(isolatedPackage, "package.json"));
  // Fixture projects may expose the pinned package through a junction; resolve dependencies beside its real package target.
  const sourceModules = resolveHyperFramesDependencyRoot(packageRoot), isolatedModules = path.dirname(isolatedPackage);
  const runtimeDependencies = [
    ...Object.keys(packageJson.dependencies || {}).map(name => ({name, optional: false})),
    ...Object.keys(packageJson.optionalDependencies || {}).map(name => ({name, optional: true})),
  ].sort((a, b) => a.name.localeCompare(b.name));
  for (const {name: dependency, optional} of runtimeDependencies) {
    const source = path.resolve(sourceModules, dependency), target = path.resolve(isolatedModules, dependency);
    if (!isWithin(sourceModules, source)) throw new Error(`hyperframes-render-wrapper: installed dependency path is unsafe: ${dependency}`);
    if (!fs.existsSync(source)) {
      if (optional) continue;
      throw new Error(`hyperframes-render-wrapper: required installed dependency is missing: ${dependency}`);
    }
    fs.mkdirSync(path.dirname(target), {recursive: true});
    let linked = false;
    try { linked = fs.realpathSync(target) === fs.realpathSync(source); } catch {}
    if (!linked) {
      try { const stats = fs.lstatSync(target); if (stats.isSymbolicLink() || stats.isDirectory()) fs.rmSync(target, {recursive: true, force: true}); } catch {}
      fs.symlinkSync(source, target, "junction");
    }
  }
  for (const item of patchedFiles) if (item.patched !== item.source) fs.writeFileSync(path.join(isolatedPackage, "dist", path.relative(sourceDist, item.file)), item.patched);
  const isolatedDist = path.join(isolatedPackage, "dist");
  const isolatedBin = path.join(isolatedPackage, sourceBinRelative);
  if (producerServer) fs.copyFileSync(path.join(isolatedDist, path.relative(sourceDist, serverEntrySource)), path.join(isolatedDist, "public-server.js"));
  return {cli: isolatedBin, server: path.join(isolatedDist, "public-server.js"), sha256: sourceSha256, isolation: "chrome-host-resolver-proxy-and-background-network-denial"};
}

export function runHyperFramesCheck(projectRoot, projectDir, {timeoutMs = 120_000, env = process.env, maxBuffer = 32 * 1024 * 1024, fixtureTempRoot = null} = {}) {
  const root = path.resolve(projectRoot), composition = path.resolve(projectDir);
  let allowed = isWithin(root, composition);
  if (!allowed && fixtureTempRoot) {
    const tempRoot = path.resolve(fixtureTempRoot), osTemp = path.resolve(os.tmpdir());
    allowed = isWithin(fs.realpathSync(osTemp), fs.realpathSync(tempRoot)) && isWithin(fs.realpathSync(tempRoot), fs.realpathSync(composition));
  }
  if (!allowed) throw new Error("hyperframes-render-wrapper: check project must remain under the repository root or the explicitly bounded OS temp fixture root");
  const isolated = createNetworkIsolatedHyperFramesCli(root);
  const checked = spawnSync(process.execPath, [isolated.cli, "check", composition], withHyperframesSpawnOptions({
    cwd: root, shell: false, windowsHide: true, encoding: "utf8", timeout: timeoutMs, maxBuffer,
    env: withProjectRuntimeHome(root, {
      ...oneShotCheckEnv(env),
      HYPERFRAMES_NO_TELEMETRY: "1",
      HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", ALL_PROXY: "http://127.0.0.1:9",
      NO_PROXY: "localhost,127.0.0.1,::1", npm_config_offline: "true", npm_config_ignore_scripts: "true",
      PRODUCER_FORCE_SCREENSHOT: "true", PRODUCER_EXPERIMENTAL_FAST_CAPTURE: "false",
      PRODUCER_PLAYER_READY_TIMEOUT_MS: String(HYPERFRAMES_PLAYER_READY_TIMEOUT_MS),
    }),
  }));
  if (checked.error || checked.status !== 0) {
    const captured=[checked.stderr,checked.stdout].filter(value=>String(value||"").trim()).join("\n");
    const error=new Error(`HyperFrames check failed before render (exit=${checked.status}): ${checked.error?.message || captured || "no diagnostic"}`);
    error.stderrTail=stderrTail(checked.stderr);
    error.stdoutTail=String(checked.stdout||"").slice(-4000);
    throw error;
  }
  return {stdout: checked.stdout || "", stderr: checked.stderr || "", cliSha256: isolated.sha256};
}

/** Start the pinned local producer once so its browser lease pool survives chapter jobs. */
export async function startHyperFramesRenderSession(projectRoot, { timeoutMs = 30_000, maxDurationSeconds = 600, env = {} } = {}) {
  const root = path.resolve(projectRoot);
  const isolated = createNetworkIsolatedHyperFramesCli(root, { producerServer: true });
  const serverEntry = isolated.server;
  const port = await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => resolve(address.port));
    });
  });
  const url = `http://127.0.0.1:${port}`;
  const started = performance.now();
  const serverOptions = withHyperframesSpawnOptions({
    cwd: root,
    shell: false,
    windowsHide: true,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
    env: withProjectRuntimeHome(root, {
      ...process.env,
      ...env,
      PRODUCER_PORT: String(port),
      HYPERFRAMES_NO_TELEMETRY: "1",
      PRODUCER_MAX_CONCURRENT_RENDERS: "1",
      PRODUCER_DISABLE_HEALTH_WORKER: "1",
      PRODUCER_ENABLE_BROWSER_POOL: "true",
      PRODUCER_BROWSER_GPU_MODE: "auto",
      PRODUCER_FORCE_SCREENSHOT: "true",
      PRODUCER_EXPERIMENTAL_FAST_CAPTURE: "false",
      PRODUCER_PLAYER_READY_TIMEOUT_MS: String(HYPERFRAMES_PLAYER_READY_TIMEOUT_MS),
      FFMPEG_ENCODE_TIMEOUT_MS: String(Math.max(900_000, Math.round(maxDurationSeconds * 5_000))),
      HF_SEGMENTED_CAPTURE: "auto",
      HF_SEGMENTED_MIN_SECONDS: "130.000001",
      HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", ALL_PROXY: "http://127.0.0.1:9",
      NO_PROXY: "localhost,127.0.0.1,::1", npm_config_offline: "true", npm_config_ignore_scripts: "true",
    }),
  });
  const child = spawnTree(process.execPath, [serverEntry.replaceAll("\\", "/")], serverOptions);
  process.once("exit", () => { if (child.exitCode === null) void killTree(child); });
  let output = "";
  child.stdout.setEncoding("utf8").on("data", chunk => { output = `${output}${chunk}`.slice(-16_000); });
  child.stderr.setEncoding("utf8").on("data", chunk => { output = `${output}${chunk}`.slice(-16_000); });
  const deadline = Date.now() + timeoutMs;
  try {
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error(`HyperFrames producer exited during startup (${child.exitCode}): ${output.trim()}`);
      try {
        const response = await fetch(`${url}/health`, { signal: AbortSignal.timeout(500) });
        if (response.ok && (await response.json()).status === "ok") break;
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (Date.now() >= deadline) throw new Error(`HyperFrames producer startup timed out: ${output.trim() || "no diagnostic"}`);
  } catch (error) {
    await killTree(child);
    throw error;
  }
  const startupSeconds = (performance.now() - started) / 1000;
  let closed = false;
  return {
    startupSeconds,
    cliSha256: isolated.sha256,
    async render({ projectDir, outputPath, fps, quality, timeoutMs: renderTimeout = 30 * 60 * 1000 }) {
      if (closed) throw new Error("HyperFrames render session is closed");
      runHyperFramesCheck(root, projectDir, {timeoutMs: Math.min(600_000, renderTimeout), env});
      const requestStart = performance.now();
      let response;
      try {
        response = await fetch(`${url}/render`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ projectDir, outputPath, fps, quality: quality === "delivery" ? "high" : quality, format: "mp4", workers: 1, gpu: true }),
          signal: AbortSignal.timeout(renderTimeout),
        });
      } catch (error) {
        const wrapped = new Error(`HyperFrames producer request failed: ${error.message}`);
        wrapped.classification = error.name === "TimeoutError" ? "timeout" : "render-failed";
        throw wrapped;
      }
      const body = await response.json().catch(() => ({}));
      const elapsedSeconds = (performance.now() - requestStart) / 1000;
      if (!response.ok || body.success !== true || !fs.existsSync(outputPath)) {
        const error = new Error(`HyperFrames producer render failed (HTTP ${response.status}): ${body.error || body.stage || "output missing"}`);
        error.classification = body.errorCode || (response.status >= 500 ? "render-failed" : "invalid-render-request");
        error.renderDetails = body.errorDetails || null;
        throw error;
      }
      return { elapsedSeconds, outputFile: path.relative(root, outputPath).replaceAll("\\", "/"), bytes: fs.statSync(outputPath).size, gpu: true, perf: body.perf || null };
    },
    async close() {
      if (closed) return;
      closed = true;
      await killTree(child, "SIGTERM");
      await Promise.race([
        new Promise(resolve => child.once("exit", resolve)),
        new Promise(resolve => setTimeout(() => { void killTree(child, "SIGKILL"); resolve(); }, 2_000)),
      ]);
    },
  };
}

/** Canonical GPU-only HyperFrames render wrapper used by W69 visual fixtures. */
export function renderHyperFramesGpu({ root, projectDir, outputFile, fixtureTempRoot, fps = 30, timeoutMs = 30 * 60 * 1000, quality = "draft", networkIsolation = null, env = process.env } = {}) {
  const projectRoot = path.resolve(root || process.cwd());
  const composition = path.resolve(projectDir || "");
  const output = path.resolve(outputFile || "");
  const isWithin = (parent, child) => {
    const relative = path.relative(parent, child);
    return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  };
  const isWithinOrEqual = (parent, child) => parent === child || isWithin(parent, child);
  let outputBase = projectRoot;
  let pathsAllowed = isWithin(projectRoot, composition) && isWithin(projectRoot, output);
  if (!pathsAllowed && fixtureTempRoot) {
    const tempRoot = path.resolve(fixtureTempRoot);
    const osTemp = path.resolve(os.tmpdir());
    const realTempRoot = fs.realpathSync(tempRoot);
    const realOsTemp = fs.realpathSync(osTemp);
    const realComposition = fs.realpathSync(composition);
    const outputParent = fs.realpathSync(path.dirname(output));
    const realOutputAllowed = !fs.existsSync(output) || isWithin(realTempRoot, fs.realpathSync(output));
    pathsAllowed = isWithin(realOsTemp, realTempRoot) && isWithin(realTempRoot, realComposition) && isWithinOrEqual(realTempRoot, outputParent) && isWithin(tempRoot, output) && realOutputAllowed;
    if (pathsAllowed) outputBase = tempRoot;
  }
  if (!pathsAllowed) throw new Error("hyperframes-render-wrapper: project and output must remain under the repository root or the explicitly bounded os.tmpdir fixture root");
  if (networkIsolation === "csp-enforced") {
    const html = fs.readFileSync(path.join(composition, "index.html"), "utf8");
    if (!/Content-Security-Policy/i.test(html) || !/connect-src\s+'none'/i.test(html) || !/font-src\s+'self'\s+file:\s+data:/i.test(html)) throw new Error("hyperframes-render-wrapper: catalog render is missing its offline CSP");
  }
  if (!Number.isFinite(Number(fps)) || Number(fps) < 1 || Number(fps) > 60) throw new Error("hyperframes-render-wrapper: fps must be between 1 and 60");
  const isolated = createNetworkIsolatedHyperFramesCli(projectRoot);
  const cli = isolated.cli;
  if (!fs.existsSync(cli)) throw new Error("hyperframes-render-wrapper: pinned HyperFrames CLI is missing");
  const installed = JSON.parse(fs.readFileSync(path.join(resolveHyperFramesPackageRoot(projectRoot), "package.json"), "utf8"));
  if (installed.version !== HYPERFRAMES_VERSION) throw new Error(`hyperframes-render-wrapper: expected HyperFrames ${HYPERFRAMES_VERSION}, found ${installed.version || "unknown"}`);
  runHyperFramesCheck(projectRoot, composition, {timeoutMs: Math.min(timeoutMs, 600_000), fixtureTempRoot, env});
  const args = [cli, "render", composition, "-o", output, "--format", "mp4", "--quality", quality, "--fps", String(fps), "--workers", "1", "--browser-gpu", "--gpu"];
  const started = performance.now();
  const result = spawnSync(process.execPath, args, withHyperframesSpawnOptions({
    cwd: projectRoot,
    shell: false,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
    env: withProjectRuntimeHome(projectRoot, {
      ...env,
      HYPERFRAMES_NO_TELEMETRY: "1",
      PRODUCER_FORCE_SCREENSHOT: "true",
      PRODUCER_EXPERIMENTAL_FAST_CAPTURE: "false",
      PRODUCER_PLAYER_READY_TIMEOUT_MS: String(HYPERFRAMES_PLAYER_READY_TIMEOUT_MS),
      HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", ALL_PROXY: "http://127.0.0.1:9",
      NO_PROXY: "localhost,127.0.0.1,::1", npm_config_offline: "true", npm_config_ignore_scripts: "true",
    }),
  }));
  const elapsedSeconds = (performance.now() - started) / 1000;
  if (result.status !== 0 || !fs.existsSync(output)) {
    const diagnostic = `${result.stdout || ""}\n${result.stderr || ""}`.trim();
    const error = new Error(`HyperFrames GPU render failed (exit=${result.status}):\n${diagnostic || result.error?.message || "no diagnostic"}`);
    error.classification = result.error?.code === "ETIMEDOUT" ? "timeout" : "render-failed";
    error.stderrTail = stderrTail(result.stderr);
    throw error;
  }
  return { elapsedSeconds, outputFile: path.relative(outputBase, output).replaceAll("\\", "/"), bytes: fs.statSync(output).size, gpu: args.includes("--gpu"), browserGpu: args.includes("--browser-gpu") };
}
