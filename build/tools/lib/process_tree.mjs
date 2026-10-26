import fs from "node:fs";
import path from "node:path";
import { execFile as defaultExecFile, spawn as defaultSpawn } from "node:child_process";

const detachedChildren = new WeakSet();

function pathEntries(env, platform) {
  const value = env.PATH ?? env.Path ?? "";
  return String(value).split(platform === "win32" ? ";" : path.delimiter).filter(Boolean);
}

function resolveCommandPath(command, env, platform) {
  const hasPath = path.isAbsolute(command) || path.win32.isAbsolute(command) || /[\\/]/.test(command);
  if (hasPath) return path.resolve(command);
  const extensions = platform === "win32" && !/\.(?:cmd|bat)$/i.test(command)
    ? ["", ".cmd", ".bat"]
    : [""];
  for (const directory of pathEntries(env, platform)) {
    for (const extension of extensions) {
      const candidate = path.resolve(directory, `${command}${extension}`);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function resolveNode(shimDirectory, env, platform) {
  const adjacent = path.join(shimDirectory, "node.exe");
  if (fs.existsSync(adjacent)) return adjacent;
  for (const directory of pathEntries(env, platform)) {
    const candidate = path.resolve(directory, "node.exe");
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function scriptFromNpmShim(source, shimDirectory) {
  for (const line of source.split(/\r?\n/)) {
    if (!/(?:%_prog%|node(?:\.exe)?)/i.test(line) || !/\.m?js\b/i.test(line)) continue;
    const matches = [...line.matchAll(/"([^"\r\n]+\.m?js)"/ig)];
    const scriptToken = matches.map(match => match[1]).find(value => /%~?dp0%/i.test(value));
    if (!scriptToken) continue;
    const suffix = scriptToken.replace(/%~?dp0%/i, "").replace(/^[\\/]+/, "").replaceAll("\\", path.sep).replaceAll("/", path.sep);
    const script = path.resolve(shimDirectory, suffix);
    if (fs.existsSync(script)) return script;
  }
  return null;
}

/** Resolve a Windows npm shim to node.exe and its script without invoking cmd.exe. */
export function directCommand(command, env = process.env, { platform = process.platform } = {}) {
  if (typeof command !== "string" || !command.trim()) return null;
  if (platform !== "win32" || !/\.(?:cmd|bat)$/i.test(command)) return {file: command, args: []};

  const shim = resolveCommandPath(command, env, platform);
  if (!shim || !fs.existsSync(shim)) return null;
  let source;
  try { source = fs.readFileSync(shim, "utf8"); } catch { return null; }
  const script = scriptFromNpmShim(source, path.dirname(shim));
  const node = resolveNode(path.dirname(shim), env, platform);
  if (!script || !node) return null;
  return {file: node, args: [script]};
}

/**
 * `npx <bin> ...args` without npx: resolve the project's own pinned node_modules/.bin/<bin> shim (npx itself is not installed
 * locally, and a global npx could fetch another version). Returns {file, args} with the remaining arguments appended, or null when
 * the local bin is absent or unresolvable, so the caller fails closed.
 */
export function localBinCommand(root, npxArgs, env = process.env, {platform = process.platform} = {}) {
  const [bin, ...rest] = Array.isArray(npxArgs) ? npxArgs : [];
  if (typeof bin !== "string" || !/^[a-z0-9][a-z0-9._-]*$/i.test(bin)) return null;
  const shim = path.join(root, "node_modules", ".bin", platform === "win32" ? `${bin}.cmd` : bin);
  if (!fs.existsSync(shim)) return null;
  const resolved = directCommand(shim, env, {platform});
  return resolved ? {file: resolved.file, args: [...resolved.args, ...rest]} : null;
}

/** Spawn with consistent hidden-window, shell-free defaults. */
export function spawnTree(file, args, options = {}) {
  const child = defaultSpawn(file, args, {...options, shell: false, windowsHide: true});
  if (options.detached === true) detachedChildren.add(child);
  return child;
}

/** Terminate a child and its descendants where the platform supports tree kills. */
export async function killTree(child, signal = "SIGTERM", {platform = process.platform, execFile = defaultExecFile, killProcess = process.kill} = {}) {
  if (!child || !Number.isInteger(Number(child.pid)) || Number(child.pid) <= 0) return false;
  const fallback = () => {
    try { return child.kill(signal); } catch { return false; }
  };

  if (platform === "win32") {
    return new Promise(resolve => {
      let settled = false;
      const finish = value => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      try {
        execFile("taskkill.exe", ["/pid", String(child.pid), "/T", "/F"], {windowsHide: true, shell: false}, error => {
          finish(error ? fallback() : true);
        });
      } catch {
        finish(fallback());
      }
    });
  }

  if (detachedChildren.has(child)) {
    try {
      killProcess(-Number(child.pid), signal);
      return true;
    } catch {}
  }
  return fallback();
}
