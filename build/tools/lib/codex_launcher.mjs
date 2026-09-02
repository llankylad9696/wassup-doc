import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

export function resolveCodexLauncher({
  configuredPath = process.env.CODEX_CLI_PATH,
  platform = process.platform,
  exists = fs.existsSync,
  where = (name) => spawnSync("where.exe", [name], { encoding: "utf8" }),
} = {}) {
  const unavailable = (error) => ({ found: false, runnable: false, error });
  const pathApi = platform === "win32" ? path.win32 : path;
  const isAbsoluteLike = (candidate) => {
    if (!candidate || typeof candidate !== "string") return false;
    return path.isAbsolute(candidate)
      || pathApi.isAbsolute(candidate)
      || /^[a-zA-Z]:[\\/]/.test(candidate)
      || /^\\\\/.test(candidate);
  };
  const describe = (launcher) => {
    if (platform === "win32" && /\.ps1$/i.test(launcher))
      return {
        found: true,
        runnable: true,
        launcher,
        executable: "powershell.exe",
        prefixArgs: [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          launcher,
        ],
      };
    if (platform === "win32" && /\.exe$/i.test(launcher))
      return {
        found: true,
        runnable: true,
        launcher,
        executable: launcher,
        prefixArgs: [],
      };
    if (platform === "win32")
      return {
        found: true,
        runnable: false,
        launcher,
        error:
          "Codex CMD/BAT or unsupported launcher is not shell-safe; configure a resolved .exe or .ps1 launcher",
      };
    return {
      found: true,
      runnable: true,
      launcher,
      executable: launcher,
      prefixArgs: [],
    };
  };
  if (configuredPath) {
    const candidate = String(configuredPath).trim();
    const preferred = exists(candidate)
      ? candidate
      : platform === "win32"
        ? (isAbsoluteLike(candidate) ? path.win32.resolve(candidate) : path.resolve(candidate))
        : path.resolve(candidate);
    return exists(preferred)
      ? describe(preferred)
      : unavailable(`Configured CODEX_CLI_PATH does not exist: ${preferred}`);
  }
  if (platform !== "win32")
    return unavailable(
      "Codex CLI is unavailable; configure the global reasoning adapter",
    );
  let unsafe = null;
  for (const query of ["codex.exe", "codex.ps1", "codex.cmd", "codex.bat"]) {
    const result = where(query);
    if (result?.status !== 0) continue;
    for (const line of String(result.stdout || "").split(/\r?\n/)) {
      const launcher = line.trim().replace(/^"|"$/g, "");
      if (!isAbsoluteLike(launcher) || !exists(launcher)) continue;
      const resolved = describe(launcher);
      if (resolved.runnable) return resolved;
      unsafe ??= resolved;
    }
  }
  return (
    unsafe ||
    unavailable(
      "Codex CLI is unavailable; configure the global reasoning adapter",
    )
  );
}
