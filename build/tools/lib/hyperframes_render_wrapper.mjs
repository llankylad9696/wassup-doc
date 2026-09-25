import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { withHyperframesSpawnOptions } from "./hyperframes_binaries.mjs";

/** Canonical GPU-only HyperFrames render wrapper used by W69 visual fixtures. */
export function renderHyperFramesGpu({ root, projectDir, outputFile, fps = 30, timeoutMs = 30 * 60 * 1000, quality = "draft" } = {}) {
  const projectRoot = path.resolve(root || process.cwd());
  const composition = path.resolve(projectDir || "");
  const output = path.resolve(outputFile || "");
  if (!composition.startsWith(`${projectRoot}${path.sep}`) || !output.startsWith(`${projectRoot}${path.sep}`)) throw new Error("hyperframes-render-wrapper: project and output must remain under the repository root");
  if (!Number.isFinite(Number(fps)) || Number(fps) < 1 || Number(fps) > 60) throw new Error("hyperframes-render-wrapper: fps must be between 1 and 60");
  const cli = path.join(projectRoot, "node_modules", "hyperframes", "bin", "hyperframes.mjs");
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
    env: { ...process.env, PRODUCER_FORCE_SCREENSHOT: process.env.PRODUCER_FORCE_SCREENSHOT || "true" },
  }));
  const elapsedSeconds = (performance.now() - started) / 1000;
  if (result.status !== 0 || !fs.existsSync(output)) {
    const diagnostic = `${result.stdout || ""}\n${result.stderr || ""}`.trim();
    const error = new Error(`HyperFrames GPU render failed (exit=${result.status}):\n${diagnostic || result.error?.message || "no diagnostic"}`);
    error.classification = result.error?.code === "ETIMEDOUT" ? "timeout" : "render-failed";
    throw error;
  }
  return { elapsedSeconds, outputFile: path.relative(projectRoot, output).replaceAll("\\", "/"), bytes: fs.statSync(output).size, gpu: args.includes("--gpu") };
}
