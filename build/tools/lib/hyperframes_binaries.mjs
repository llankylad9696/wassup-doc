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

export const HYPERFRAMES_BROWSER_STABILITY_ARGS = Object.freeze([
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

export function withHyperframesSpawnOptions(options = {}) {
  return { ...options, env: withHyperframesBinaryEnv(options.env || process.env) };
}
