import fs from "node:fs";
import path from "node:path";

function firstExisting(candidates, existsSync) {
  const checked = [...new Set(candidates.filter(Boolean).map((candidate) => path.normalize(candidate)))];
  return { executable: checked.find((candidate) => existsSync(candidate)) || null, checked };
}

export function resolveBashExecutable({ platform = process.platform, env = process.env, existsSync = fs.existsSync } = {}) {
  const candidates = platform === "win32"
    ? [
        env.GIT_BASH_PATH,
        "C:\\Program Files\\Git\\bin\\bash.exe",
        "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
        path.join(env.LOCALAPPDATA || "", "Programs", "Git", "bin", "bash.exe"),
      ]
    : [
        env.GIT_BASH_PATH,
        env.SHELL && path.basename(env.SHELL) === "bash" ? env.SHELL : null,
        "/bin/bash",
        "/usr/bin/bash",
      ];
  return firstExisting(candidates, existsSync);
}

export function resolveNpmCli({ execPath = process.execPath, env = process.env, existsSync = fs.existsSync } = {}) {
  const binDir = path.dirname(execPath);
  const prefix = path.dirname(binDir);
  return firstExisting([
    env.npm_execpath,
    path.join(binDir, "node_modules", "npm", "bin", "npm-cli.js"),
    path.join(prefix, "lib", "node_modules", "npm", "bin", "npm-cli.js"),
    path.join(env.APPDATA || "", "npm", "node_modules", "npm", "bin", "npm-cli.js"),
    path.join(env.ProgramFiles || "", "nodejs", "node_modules", "npm", "bin", "npm-cli.js"),
  ], existsSync);
}

export function resolveMediaExecutable(name, {
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  root = process.cwd(),
  existsSync = fs.existsSync,
} = {}) {
  if (!new Set(["ffmpeg", "ffprobe"]).has(name)) throw new Error(`unsupported media executable ${name}`);
  const isWindows = platform === "win32";
  const normalizedArch = arch === "ia32" ? "ia32" : arch === "arm64" ? "arm64" : "x64";
  const envPath = name === "ffmpeg" ? env.FFMPEG_PATH : env.FFPROBE_PATH;
  const candidates = name === "ffmpeg"
    ? [
        envPath,
        path.join(root, "node_modules", "ffmpeg-static", isWindows ? "ffmpeg.exe" : "ffmpeg"),
        path.join(root, "..", "node_modules", "ffmpeg-static", isWindows ? "ffmpeg.exe" : "ffmpeg"),
        isWindows ? path.join(env.LOCALAPPDATA || "", "Microsoft", "WinGet", "Links", "ffmpeg.exe") : null,
        !isWindows ? "/usr/bin/ffmpeg" : null,
        !isWindows ? "/usr/local/bin/ffmpeg" : null,
      ]
    : [
        envPath,
        path.join(root, "node_modules", "ffprobe-static", "bin", isWindows ? "win32" : platform, normalizedArch, isWindows ? "ffprobe.exe" : "ffprobe"),
        path.join(root, "..", "node_modules", "ffprobe-static", "bin", isWindows ? "win32" : platform, normalizedArch, isWindows ? "ffprobe.exe" : "ffprobe"),
        isWindows ? path.join(env.LOCALAPPDATA || "", "Microsoft", "WinGet", "Links", "ffprobe.exe") : null,
        !isWindows ? "/usr/bin/ffprobe" : null,
        !isWindows ? "/usr/local/bin/ffprobe" : null,
      ];
  return firstExisting(candidates, existsSync);
}
