import fs from "node:fs";
import path from "node:path";
import {spawn} from "node:child_process";
import {renameWithRetry} from "./files.mjs";

const DEFAULT_BASE = "http://localhost:20128/v1";
const text = value => String(value ?? "").trim();

function originFor(base) {
  const value = text(base || DEFAULT_BASE);
  let url;
  try { url = new URL(value); } catch { return null; }
  const host = url.hostname.toLowerCase();
  if (!(["localhost", "127.0.0.1", "::1"].includes(host))) return null;
  return `${url.protocol}//${url.host}`;
}

export function isLocalOmniRouteBase(base) { return Boolean(originFor(base)); }

async function healthy(origin, {fetchImpl = globalThis.fetch, timeoutMs = 5000} = {}) {
  if (typeof fetchImpl !== "function") return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${origin}/`, {method: "GET", redirect: "manual", signal: controller.signal});
    return Number(response?.status || 0) >= 200 && Number(response?.status || 0) < 400;
  } catch { return false; }
  finally { clearTimeout(timer); }
}

// Command + leading args that start the OmniRoute CLI. On Windows the npm shim is a .cmd, which
// Node refuses to spawn without a shell (EINVAL), and shell:true is banned here — so run the
// package's own JS entry with this node binary instead.
export function cliCommand({platform = process.platform, appData = process.env.APPDATA || "", exists = fs.existsSync} = {}) {
  if (platform === "win32") {
    const entry = path.join(appData, "npm", "node_modules", "omniroute", "bin", "omniroute.mjs");
    if (exists(entry)) return {command: process.execPath, args: [entry]};
    const typed = new Error(`OmniRoute CLI not installed (expected ${entry}; npm install -g omniroute)`);
    typed.code = "omniroute-not-installed";
    throw typed;
  }
  return {command: "omniroute", args: []};
}

export async function ensureOmniRoute({root = process.cwd(), base = DEFAULT_BASE, fetchImpl = globalThis.fetch, spawnImpl = spawn, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), timeoutMs = 180_000} = {}) {
  // Cold start measured at ~2 min on this machine (2026-09-24: Next.js server + catalog warm-up before
  // the listener answers), so the default wait is 3 min.
  const origin = originFor(base);
  if (!origin) return {ok: true, skipped: true, reason: "non-localhost-base"};
  if (await healthy(origin, {fetchImpl})) return {ok: true, started: false, origin};
  let child;
  try {
    const {command, args} = cliCommand();
    child = spawnImpl(command, [...args, "serve", "--daemon", "--no-open", "--no-tray"], {
      cwd: root, detached: true, stdio: "ignore", shell: false, windowsHide: true,
    });
    child?.unref?.();
  } catch (error) {
    const typed = new Error(`OmniRoute failed to start: ${error?.message || error}`);
    typed.code = "omniroute-start-failed";
    typed.cause = error;
    throw typed;
  }
  const deadline = Date.now() + Math.max(0, Number(timeoutMs) || 0);
  while (Date.now() <= deadline) {
    if (await healthy(origin, {fetchImpl, timeoutMs: 5000})) return {ok: true, started: true, origin};
    await sleep(Math.min(500, Math.max(50, deadline - Date.now())));
  }
  const typed = new Error(`OmniRoute did not become healthy within ${timeoutMs}ms`);
  typed.code = "omniroute-start-failed";
  throw typed;
}

export function touchOmniRouteLease(root = process.cwd(), {now = new Date()} = {}) {
  const file = path.join(root, "build", "runtime", "omniroute_lease.json");
  const value = {schemaVersion: 1, lastUsedAt: new Date(now).toISOString()};
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value)}\n`, {flag: "wx"});
  renameWithRetry(temp, file, {removeSourceOnFailure: true});
  return {file, ...value};
}

export async function prepareOmniRouteRequest({root = process.cwd(), base = DEFAULT_BASE, fetchImpl = globalThis.fetch, spawnImpl = spawn, sleep, timeoutMs} = {}) {
  return ensureOmniRoute({root, base, fetchImpl, spawnImpl, sleep, timeoutMs});
}
