import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { spawn } from "node:child_process";
import net from "node:net";
import { withHyperframesSpawnOptions } from "./hyperframes_binaries.mjs";

export function createNetworkIsolatedHyperFramesCli(projectRoot, { producerServer = false } = {}) {
  const packageRoot = path.join(projectRoot, "node_modules", "hyperframes");
  const packageJsonPath = path.join(packageRoot, "package.json");
  if (!fs.existsSync(packageJsonPath) || JSON.parse(fs.readFileSync(packageJsonPath, "utf8")).version !== "0.8.67") throw new Error("hyperframes-render-wrapper: catalog render requires the pinned HyperFrames 0.8.67 package");
  const sourceDist = path.join(packageRoot, "dist");
  const sourceCli = path.join(sourceDist, "cli.js");
  if (!fs.existsSync(sourceCli)) throw new Error("hyperframes-render-wrapper: pinned HyperFrames CLI bundle is missing");
  const original = fs.readFileSync(sourceCli, "utf8");
  const anchor = 'const chromeArgs = [\n    "--no-sandbox",';
  if (original.split(anchor).length !== 2) throw new Error("hyperframes-render-wrapper: pinned CLI has no unique browser-argument isolation anchor");
  const networkFlags = [
    '"--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE localhost,EXCLUDE 127.0.0.1,EXCLUDE ::1",',
    '"--proxy-server=http://127.0.0.1:9",',
    '"--proxy-bypass-list=localhost;127.0.0.1;[::1]",',
    '"--disable-background-networking",',
    '"--disable-webrtc",',
  ].join("\n    ");
  let patched = original.replace(anchor, `const chromeArgs = [\n    ${networkFlags}\n    "--no-sandbox",`);
  if (producerServer) {
    const serverEntryAnchor = 'isPublicServerEntry = entryScript.endsWith("/public-server.js") || entryScript.endsWith("/src/server.ts");';
    const cliDispatchAnchor = "await executeCli();";
    if (patched.split(serverEntryAnchor).length !== 2 || patched.split(cliDispatchAnchor).length !== 2) throw new Error("hyperframes-render-wrapper: pinned producer server entry anchors are missing or ambiguous");
    patched = patched.replace(serverEntryAnchor, 'isPublicServerEntry = entryScript.replaceAll("\\\\", "/").endsWith("/public-server.js") || entryScript.replaceAll("\\\\", "/").endsWith("/src/server.ts");');
    patched = patched.replace(cliDispatchAnchor, "init_server();\nif (!isPublicServerEntry) await executeCli();");
  }
  const key = crypto.createHash("sha256").update(original).update(producerServer ? "producer-server" : "cli").digest("hex").slice(0, 24);
  const isolatedRoot = path.join(projectRoot, "build", "runtime", "hyperframes-network-isolated", key);
  const isolatedPackage = path.join(isolatedRoot, "node_modules", "hyperframes");
  fs.mkdirSync(path.join(isolatedPackage, "bin"), {recursive: true});
  fs.mkdirSync(path.join(isolatedPackage, "dist"), {recursive: true});
  const sourceBin = path.join(packageRoot, "bin", "hyperframes.mjs");
  const sourcePackageJson = path.join(packageRoot, "package.json");
  for (const [source, target] of [[sourceBin, path.join(isolatedPackage, "bin", "hyperframes.mjs")], [sourcePackageJson, path.join(isolatedPackage, "package.json")]]) {
    if (!fs.existsSync(source)) throw new Error(`hyperframes-render-wrapper: required pinned CLI file is missing: ${path.relative(packageRoot, source)}`);
    fs.copyFileSync(source, target);
  }
  for (const entry of fs.readdirSync(sourceDist, {withFileTypes: true})) {
    const from = path.join(sourceDist, entry.name), to = path.join(isolatedPackage, "dist", entry.name);
    if (entry.isDirectory()) fs.cpSync(from, to, {recursive: true, dereference: false, force: true});
    else fs.copyFileSync(from, to);
  }
  fs.writeFileSync(path.join(isolatedPackage, "dist", "cli.js"), patched);
  return {cli: path.join(isolatedPackage, "bin", "hyperframes.mjs"), sha256: crypto.createHash("sha256").update(patched).digest("hex"), isolation: "chrome-host-resolver-and-csp"};
}

/** Start the pinned local producer once so its browser lease pool survives chapter jobs. */
export async function startHyperFramesRenderSession(projectRoot, { timeoutMs = 30_000, maxDurationSeconds = 600, env = {} } = {}) {
  const root = path.resolve(projectRoot);
  const isolated = createNetworkIsolatedHyperFramesCli(root, { producerServer: true });
  const isolatedDist = path.join(path.dirname(path.dirname(isolated.cli)), "dist");
  const serverEntry = path.join(isolatedDist, "public-server.js");
  const cliEntry = path.join(isolatedDist, "cli.js");
  fs.copyFileSync(cliEntry, serverEntry);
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
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      ...env,
      PRODUCER_PORT: String(port),
      PRODUCER_MAX_CONCURRENT_RENDERS: "1",
      PRODUCER_DISABLE_HEALTH_WORKER: "1",
      PRODUCER_ENABLE_BROWSER_POOL: "true",
      PRODUCER_BROWSER_GPU_MODE: "auto",
      PRODUCER_FORCE_SCREENSHOT: "false",
      PRODUCER_EXPERIMENTAL_FAST_CAPTURE: "true",
      FFMPEG_ENCODE_TIMEOUT_MS: String(Math.max(900_000, Math.round(maxDurationSeconds * 5_000))),
      HF_SEGMENTED_CAPTURE: "auto",
      HF_SEGMENTED_MIN_SECONDS: "130.000001",
      HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", ALL_PROXY: "http://127.0.0.1:9",
      NO_PROXY: "localhost,127.0.0.1,::1", npm_config_offline: "true", npm_config_ignore_scripts: "true",
    },
  });
  const child = spawn(process.execPath, [serverEntry.replaceAll("\\", "/")], serverOptions);
  process.once("exit", () => { if (child.exitCode === null) child.kill(); });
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
    child.kill();
    throw error;
  }
  const startupSeconds = (performance.now() - started) / 1000;
  let closed = false;
  return {
    startupSeconds,
    cliSha256: isolated.sha256,
    async render({ projectDir, outputPath, fps, quality, timeoutMs: renderTimeout = 30 * 60 * 1000 }) {
      if (closed) throw new Error("HyperFrames render session is closed");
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
      child.kill("SIGTERM");
      await Promise.race([
        new Promise(resolve => child.once("exit", resolve)),
        new Promise(resolve => setTimeout(() => { child.kill("SIGKILL"); resolve(); }, 2_000)),
      ]);
    },
  };
}

/** Canonical GPU-only HyperFrames render wrapper used by W69 visual fixtures. */
export function renderHyperFramesGpu({ root, projectDir, outputFile, fixtureTempRoot, fps = 30, timeoutMs = 30 * 60 * 1000, quality = "draft", networkIsolation = null } = {}) {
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
  const standardCli = path.join(projectRoot, "node_modules", "hyperframes", "bin", "hyperframes.mjs");
  const cli = networkIsolation === "csp-enforced" ? createNetworkIsolatedHyperFramesCli(projectRoot).cli : standardCli;
  if (!fs.existsSync(cli)) throw new Error("hyperframes-render-wrapper: pinned HyperFrames CLI is missing");
  const installed = JSON.parse(fs.readFileSync(path.join(projectRoot, "node_modules", "hyperframes", "package.json"), "utf8"));
  if (installed.version !== "0.8.67") throw new Error(`hyperframes-render-wrapper: W69 requires HyperFrames 0.8.67, found ${installed.version || "unknown"}`);
  const args = [cli, "render", composition, "-o", output, "--format", "mp4", "--quality", quality, "--fps", String(fps), "--workers", "1", "--gpu"];
  const started = performance.now();
  const result = spawnSync(process.execPath, args, withHyperframesSpawnOptions({
    cwd: projectRoot,
    shell: false,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
    env: {
      ...process.env,
      PRODUCER_FORCE_SCREENSHOT: process.env.PRODUCER_FORCE_SCREENSHOT || "true",
      ...(networkIsolation === "csp-enforced" ? {HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", ALL_PROXY: "http://127.0.0.1:9", NO_PROXY: "localhost,127.0.0.1,::1"} : {}),
    },
  }));
  const elapsedSeconds = (performance.now() - started) / 1000;
  if (result.status !== 0 || !fs.existsSync(output)) {
    const diagnostic = `${result.stdout || ""}\n${result.stderr || ""}`.trim();
    const error = new Error(`HyperFrames GPU render failed (exit=${result.status}):\n${diagnostic || result.error?.message || "no diagnostic"}`);
    error.classification = result.error?.code === "ETIMEDOUT" ? "timeout" : "render-failed";
    throw error;
  }
  return { elapsedSeconds, outputFile: path.relative(outputBase, output).replaceAll("\\", "/"), bytes: fs.statSync(output).size, gpu: args.includes("--gpu") };
}
