import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export const HYPERFRAMES_NETWORK_ISOLATION_ARGS = Object.freeze([
  "--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE localhost,EXCLUDE 127.0.0.1,EXCLUDE ::1",
  "--proxy-server=http://127.0.0.1:9",
  "--proxy-bypass-list=localhost;127.0.0.1;[::1]",
  "--disable-background-networking",
  "--disable-webrtc",
]);

// GPU split (2026-10-27, user: "why can't we use quick sync or the nvidia gpu? or combination?"): Chrome on this Optimus laptop picks
// the Intel Iris Xe by default; --force_high_performance_gpu moves WebGL/raster to the NVIDIA MX570 A (verified by WebGL's unmasked
// renderer), leaving the Iris free for Quick Sync encoding. Measured screenshot capture at 1920x1080, heavy WebGL + 40 CSS layers:
// Iris 386/395 ms per frame, NVIDIA 349/286 ms. A single-GPU or non-Windows host ignores the switch.
export const HYPERFRAMES_BROWSER_GPU_ARGS = Object.freeze(["--force_high_performance_gpu"]);

export const HYPERFRAMES_BROWSER_STABILITY_ARGS = Object.freeze([
  ...HYPERFRAMES_BROWSER_GPU_ARGS,
  "--no-sandbox",
  "--disable-setuid-sandbox",
  "--disable-dev-shm-usage",
  "--enable-webgl",
  "--ignore-gpu-blocklist",
  "--use-gl=angle",
  "--use-angle=d3d11",
  "--enable-gpu-rasterization",
  ...HYPERFRAMES_NETWORK_ISOLATION_ARGS,
]);

export function hyperframesBrowserLaunchArgs(extra = []) {
  return [...new Set([...extra, ...HYPERFRAMES_BROWSER_STABILITY_ARGS])];
}

function absoluteExecutable(value, label) {
  const resolved = path.resolve(String(value || ""));
  if (!value || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error(`${label} executable is missing: ${resolved}`);
  }
  return resolved;
}

export function resolveHyperframesBinaries(env = process.env) {
  const managedBrowser = path.join(
    os.homedir(),
    ".cache", "hyperframes", "chrome", "chrome-headless-shell",
    "win64-152.0.7977.30", "chrome-headless-shell-win64", "chrome-headless-shell.exe",
  );
  const browserPath = env.HYPERFRAMES_BROWSER_PATH
    ? absoluteExecutable(env.HYPERFRAMES_BROWSER_PATH, "HyperFrames browser")
    : process.platform === "win32"
      ? absoluteExecutable(managedBrowser, "HyperFrames browser")
      : null;
  return {
    ffmpegPath: absoluteExecutable(env.HYPERFRAMES_FFMPEG_PATH || require("ffmpeg-static"), "FFmpeg"),
    ffprobePath: absoluteExecutable(env.HYPERFRAMES_FFPROBE_PATH || require("ffprobe-static").path, "FFprobe"),
    browserPath,
  };
}

export function withHyperframesBinaryEnv(env = process.env) {
  const { ffmpegPath, ffprobePath, browserPath } = resolveHyperframesBinaries(env);
  return {
    ...env,
    HYPERFRAMES_FFMPEG_PATH: ffmpegPath,
    HYPERFRAMES_FFPROBE_PATH: ffprobePath,
    ...(browserPath ? {HYPERFRAMES_BROWSER_PATH: browserPath} : {}),
  };
}

// `hyperframes check` run without a TTY starts a warm-check daemon (dist/warmCheckClient.js warmCheckEligible: non-TTY and not CI)
// that keeps Chrome alive for 5 minutes. Engine checks run once per throwaway project, each with its own isolated CLI copy, so the
// daemon is never reused: it only holds the project open (temp cleanup EPERM, leftover render roots) and leaves Chrome running.
// CI=1 is the CLI's own opt-out; every engine check is one-shot (2026-10-27).
export function oneShotCheckEnv(env = process.env) {
  return { ...env, CI: "1" };
}

export function withHyperframesSpawnOptions(options = {}) {
  return { ...options, env: withHyperframesBinaryEnv(options.env || process.env) };
}
