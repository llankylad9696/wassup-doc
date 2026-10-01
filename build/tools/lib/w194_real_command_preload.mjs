import dns from "node:dns";
import dgram from "node:dgram";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import childProcess from "node:child_process";
import {syncBuiltinESMExports} from "node:module";
import {PassThrough} from "node:stream";
import path from "node:path";
import fs from "node:fs";
import {readW194DryrunContext} from "./w194_dryrun_guard.mjs";

const mode = process.env.W194_REAL_COMMAND_DRYRUN;
const context = readW194DryrunContext(process.cwd(), mode);
const blockedStatus = 78;

function log(kind, detail) {
  process.stderr.write(`[W194-${kind}] ${detail}\n`);
}

function localAddress(host) {
  const value = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
  return value === "localhost" || value === "127.0.0.1" || value === "::1";
}

function blockedError(detail) {
  const error = new Error(`W194 dry-run blocked external network access (${detail})`);
  error.code = "W194_EGRESS_BLOCKED";
  return error;
}

function deniedFetch(input) {
  const value = input instanceof URL ? input.href : String(input?.url || input || "unknown");
  let host = "unknown";
  try { host = new URL(value).hostname; } catch {}
  if (localAddress(host)) return null;
  log("PROVIDER-STUB", `host=${host} status=503`);
  return new Response(JSON.stringify({error: {type: "w194-provider-stub", message: "provider response stubbed; no network request was sent"}}), {
    status: 503,
    headers: {"content-type": "application/json", "x-w194-dryrun-stub": "provider-unavailable"},
  });
}

function hostnameFrom(args) {
  for (const value of args) {
    if (typeof value === "string") {
      try { return new URL(value).hostname; } catch {}
    }
    if (value && typeof value === "object") {
      const host = value.hostname || value.host || value.servername;
      if (host) return String(host).replace(/^\[|\]$/g, "");
    }
  }
  return "unknown";
}

function guardedSocket(original, label) {
  return function (...args) {
    const host = hostnameFrom(args);
    if (localAddress(host)) return original.apply(this, args);
    throw blockedError(`${label} host=${host}`);
  };
}

function guardedRequest(original, label) {
  return function (...args) {
    const host = hostnameFrom(args);
    if (localAddress(host)) return original.apply(this, args);
    throw blockedError(`${label} host=${host}`);
  };
}

function guardedDns(original, label) {
  return function (...args) {
    const host = args.find(value => typeof value === "string") || "unknown";
    if (localAddress(host)) return original.apply(this, args);
    const callback = [...args].reverse().find(value => typeof value === "function");
    const error = blockedError(`${label} host=${host}`);
    if (callback) {
      queueMicrotask(() => callback(error));
      return;
    }
    throw error;
  };
}

const blockedExecutables = new Set([
  "aria2c", "codex", "claude", "curl", "gemini", "http", "httpie", "wget", "youtube-dl", "yt-dlp",
]);
const allowedExecutables = new Set([
  "ffmpeg", "ffprobe", "git", "node", "taskkill", "where",
]);

function executableName(command) {
  return path.basename(String(command || "")).toLowerCase().replace(/\.(?:exe|cmd|bat)$/i, "");
}

function blockedExecutable(command, args = []) {
  const name = executableName(command);
  if (blockedExecutables.has(name)) return name;
  const values = (Array.isArray(args) ? args : []).map(String);
  if (name === "cmd") {
    const commandIndex = values.findIndex(value => /^\/c$/i.test(value));
    const shellCommand = commandIndex < 0 ? "" : values.slice(commandIndex + 1).join(" ").trim().replace(/^['"]|['"]$/g, "");
    const approvedStageRunner = /^(?:"(?:[^"]*[\\/])?node(?:\.exe)?"|(?:[^"\s]*[\\/])?node(?:\.exe)?)\s+"?build[\\/]tools[\\/]stage_runner\.mjs(?:\s|"?$)/i.test(shellCommand);
    if (!approvedStageRunner) return "cmd-shell-not-approved";
    return null;
  }
  if (name === "git" && values.some(value => /^(?:push|fetch|pull|clone|ls-remote|remote|submodule|daemon|serve|upload-pack|receive-pack|send-pack|--remote)$/i.test(value))) return "git-network-command";
  if ((name === "ffmpeg" || name === "ffprobe") && values.some(value => /(?:https?|ftp|rtmps?|rtmpe|rtmpt|tcp|udp|rtp|tls|srt|rist|icecast|mms|mmsh|mmst|crypto|concat):/i.test(value))) return "media-network-input";
  if (allowedExecutables.has(name)) return null;
  return name || "unknown-executable";
}

function fakeChild(reason) {
  const child = new childProcess.ChildProcess();
  child.stdin = null;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.pid = undefined;
  child.kill = () => false;
  child.ref = () => child;
  child.unref = () => child;
  queueMicrotask(() => {
    child.stderr.end(`[W194-EGRESS-BLOCKED] ${reason}\n`);
    child.stdout.end();
    child.emit("close", blockedStatus, null);
  });
  return child;
}

function guardedSpawn(original) {
  return function (command, args, options) {
    const denied = blockedExecutable(command, args);
    if (!denied) return original.call(this, command, args, options);
    log("EGRESS-BLOCKED", `executable=${denied}`);
    return fakeChild(`executable not allowed in offline dry-run: ${denied}`);
  };
}

function guardedSpawnSync(original) {
  return function (command, args, options) {
    const denied = blockedExecutable(command, args);
    if (!denied) return original.call(this, command, args, options);
    const message = `[W194-EGRESS-BLOCKED] executable not allowed in offline dry-run: ${denied}\n`;
    log("EGRESS-BLOCKED", `executable=${denied}`);
    const encoding = options?.encoding;
    const bytes = Buffer.from(message);
    return {pid: 0, output: [null, encoding ? message : bytes, encoding ? message : bytes], stdout: encoding ? message : bytes, stderr: encoding ? message : bytes, status: blockedStatus, signal: null, error: undefined};
  };
}

if (context && mode === "smoke" && process.env.W194_REAL_COMMAND_DRYRUN_SMOKE_CHILD === "1") {
  const mainPath = process.argv[1] ? path.resolve(process.cwd(), process.argv[1]) : "";
  const relative = mainPath ? path.relative(context.root, mainPath).replaceAll("\\", "/") : "";
  if (!relative || relative.startsWith("../") || path.isAbsolute(relative) ||
      !(relative.startsWith("build/tools/") || relative === "build/gen.mjs") || !fs.existsSync(mainPath)) {
    log("SMOKE-FAIL", "package target is missing or outside the copied engine tools");
    process.exit(1);
  }
  const safeEnv = {};
  for (const key of ["PATH", "Path", "PATHEXT", "SYSTEMROOT", "SystemRoot", "TEMP", "TMP", "WINDIR", "windir"]) {
    if (process.env[key]) safeEnv[key] = process.env[key];
  }
  const check = childProcess.spawnSync(process.execPath, ["--check", mainPath], {
    cwd: context.root,
    encoding: "utf8",
    env: safeEnv,
    shell: false,
    windowsHide: true,
    timeout: 15000,
  });
  if (check.stdout) process.stdout.write(check.stdout);
  if (check.stderr) process.stderr.write(check.stderr);
  if (check.status === 0) {
    process.stdout.write(`${JSON.stringify({w194Dryrun: "argument-wiring-smoke", target: relative, argumentsReceived: Math.max(0, process.argv.length - 2), syntaxCheck: "passed"})}\n`);
  }
  process.exit(check.status ?? 1);
}

if (context && mode === "full") {
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async (input, options) => {
    const response = deniedFetch(input);
    return response || nativeFetch(input, options);
  };
  http.request = guardedRequest(http.request, "http");
  http.get = guardedRequest(http.get, "http.get");
  https.request = guardedRequest(https.request, "https");
  https.get = guardedRequest(https.get, "https.get");
  net.connect = guardedSocket(net.connect, "net.connect");
  net.createConnection = guardedSocket(net.createConnection, "net.createConnection");
  net.Socket.prototype.connect = guardedSocket(net.Socket.prototype.connect, "Socket.connect");
  tls.connect = guardedSocket(tls.connect, "tls.connect");
  dns.lookup = guardedDns(dns.lookup, "dns.lookup");
  dns.resolve = guardedDns(dns.resolve, "dns.resolve");
  for (const method of ["lookup", "resolve", "resolve4", "resolve6", "resolveAny", "resolveCname", "resolveMx", "resolveNaptr", "resolveNs", "resolveSoa", "resolveSrv", "resolveTxt", "reverse"]) {
    if (typeof dns.promises?.[method] === "function") dns.promises[method] = async hostname => {
      if (localAddress(hostname) && method === "lookup") return {address: "127.0.0.1", family: 4};
      throw blockedError(`dns.promises.${method} host=${hostname}`);
    };
  }
  dgram.createSocket = function () { throw blockedError("dgram socket"); };
  if (typeof globalThis.WebSocket === "function") {
    const NativeWebSocket = globalThis.WebSocket;
    globalThis.WebSocket = class extends NativeWebSocket {
      constructor(url, protocols) {
        const host = hostnameFrom([url]);
        if (!localAddress(host)) throw blockedError(`WebSocket host=${host}`);
        super(url, protocols);
      }
    };
  }
  childProcess.spawn = guardedSpawn(childProcess.spawn);
  childProcess.spawnSync = guardedSpawnSync(childProcess.spawnSync);
  childProcess.execFile = function (command, args, options, callback) {
    const denied = blockedExecutable(command, Array.isArray(args) ? args : []);
    if (!denied) return originalExecFile.call(this, command, args, options, callback);
    log("EGRESS-BLOCKED", `executable=${denied}`);
    const cb = [options, callback].find(value => typeof value === "function");
    if (cb) queueMicrotask(() => cb(Object.assign(new Error(`offline dry-run blocked executable: ${denied}`), {code: "W194_EGRESS_BLOCKED"}), "", ""));
    return fakeChild(`executable not allowed in offline dry-run: ${denied}`);
  };
  const originalExecFile = childProcess.execFile;
  childProcess.execFileSync = function (command, args, options) {
    const denied = blockedExecutable(command, Array.isArray(args) ? args : []);
    if (!denied) return originalExecFileSync.call(this, command, args, options);
    log("EGRESS-BLOCKED", `executable=${denied}`);
    throw blockedError(`executable=${denied}`);
  };
  const originalExecFileSync = childProcess.execFileSync;
  childProcess.exec = function (command, options, callback) {
    log("EGRESS-BLOCKED", "shell=exec");
    const cb = [options, callback].find(value => typeof value === "function");
    if (cb) queueMicrotask(() => cb(Object.assign(new Error("offline dry-run blocked shell command"), {code: "W194_EGRESS_BLOCKED"}), "", ""));
    return fakeChild("shell command may use external network");
  };
  childProcess.execSync = function () { throw blockedError("shell=execSync"); };
  childProcess.fork = function (modulePath, args, options) {
    const originalFork = originalChildFork;
    const denied = blockedExecutable(process.execPath, []);
    if (!denied) return originalFork.call(this, modulePath, args, options);
    return fakeChild(`executable not allowed in offline dry-run: ${denied}`);
  };
  const originalChildFork = childProcess.fork;
  syncBuiltinESMExports();
}
