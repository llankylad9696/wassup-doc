import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { withHyperframesSpawnOptions } from "./hyperframes_binaries.mjs";

export function createNetworkIsolatedHyperFramesCli(projectRoot) {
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
  const patched = original.replace(anchor, `const chromeArgs = [\n    ${networkFlags}\n    "--no-sandbox",`);
  const key = crypto.createHash("sha256").update(original).digest("hex").slice(0, 24);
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
