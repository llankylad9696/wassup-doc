import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";

export const OPERATOR_UI_DEFAULT_PORT = 4318;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, "public");
const STATIC = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/style.css", ["style.css", "text/css; charset=utf-8"]],
]);
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const CACHE_TTL_MS = 2000;
const CACHE_MAX_ITEMS = 8;
const CACHE_MAX_BYTES = 8 * 1024 * 1024;

export function parseOperatorArgs(argv) {
  let root, engineRoot, port;
  const seen = new Set();
  try {
    for (let i = 0; i < argv.length; i += 1) {
      const key = argv[i];
      if (!["--root", "--engine-root", "--port"].includes(key) || seen.has(key) || !argv[i + 1]) throw 0;
      seen.add(key);
      const value = argv[++i];
      if (key === "--root") root = value;
      else if (key === "--engine-root") engineRoot = value;
      else {
        if (!/^\d+$/.test(value) || Number(value) > 65535) throw 0;
        port = Number(value);
      }
    }
  } catch {
    throw new TypeError("usage: node build/tools/operator_ui/server.mjs [--root <channel-directory>] [--engine-root <directory>] [--port <0-65535>]");
  }
  return {root: path.resolve(root ?? process.cwd()), engineRoot: engineRoot ? path.resolve(engineRoot) : null, port: port ?? OPERATOR_UI_DEFAULT_PORT};
}

function canonicalDirectory(input, label) {
  let real;
  try {
    const stat = fs.statSync(input);
    if (!stat.isDirectory()) throw new Error();
    real = fs.realpathSync(input);
  } catch {
    throw new TypeError(`${label} is not an accessible directory`);
  }
  return real;
}

function readChannel(root, engineRoot) {
  const filename = path.join(root, "build", "channel_project.json");
  let project;
  try {
    const stat = fs.lstatSync(filename);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024) throw new Error();
    project = JSON.parse(fs.readFileSync(filename, "utf8"));
  } catch {
    throw new TypeError("root must be a channel directory with a valid build/channel_project.json; neutral engine roots are not supported");
  }
  if (!project || typeof project !== "object" || Array.isArray(project) || typeof project.slug !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(project.slug) || typeof (project.name ?? project.channelName) !== "string") {
    throw new TypeError("channel configuration is invalid (expected a channel slug and name)");
  }
  if (engineRoot) {
    const declared = typeof project.engineRoot === "string" ? path.resolve(root, project.engineRoot) : null;
    if (!declared || path.resolve(declared).toLowerCase() !== path.resolve(engineRoot).toLowerCase()) {
      throw new TypeError("explicit --engine-root does not match channel_project.json engineRoot");
    }
  }
  return project;
}

function baseHeaders(contentType) {
  return {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  };
}

function send(req, res, status, body, contentType = "application/json; charset=utf-8", extra = {}) {
  const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body);
  res.writeHead(status, {...baseHeaders(contentType), "Content-Length": bytes.length, ...extra});
  if (req.method === "HEAD") res.end();
  else res.end(bytes);
}

function errorBody(code) {
  return JSON.stringify({error: {code}});
}

function validateQuery(url) {
  const allowed = new Set(["episode", "logs"]);
  for (const key of url.searchParams.keys()) if (!allowed.has(key)) return {error: "BAD_QUERY"};
  for (const key of allowed) if (url.searchParams.getAll(key).length > 1) return {error: "BAD_QUERY"};
  const episodeId = url.searchParams.get("episode");
  const logs = url.searchParams.get("logs") ?? "0";
  if (episodeId !== null && (!/^EP\d{3}$/.test(episodeId) || ["__proto__", "constructor", "prototype"].includes(episodeId))) return {error: "BAD_QUERY"};
  if (logs !== "0" && logs !== "1") return {error: "BAD_QUERY"};
  return {episodeId, includeLogs: logs === "1"};
}

function requestOriginAllowed(req, actualPort) {
  const host = req.headers.host;
  if (host !== `127.0.0.1:${actualPort}` && host !== `localhost:${actualPort}`) return false;
  const origin = req.headers.origin;
  if (origin !== undefined) {
    let parsed;
    try { parsed = new URL(origin); } catch { return false; }
    if (parsed.protocol !== "http:" || parsed.host !== host || parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) return false;
  }
  const fetchSite = req.headers["sec-fetch-site"];
  if (fetchSite && !["same-origin", "none"].includes(fetchSite.toLowerCase())) return false;
  return true;
}

function dtoEpisodeExists(dto, episodeId) {
  return Array.isArray(dto?.episodes) && dto.episodes.some(item => item && item.episodeId === episodeId);
}

function sanitizeFreeText(value, limit = 300) {
  if (typeof value !== "string") return null;
  let text = value
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "[redacted]")
    .replace(/\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|authorization)\s*[:=]\s*[^\s,;]+/gi, "[redacted]")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[redacted]")
    .replace(/(?:[A-Z]:\\|\\\\)[^\s<>"']+/gi, "[path]")
    .replace(/(^|\s)\/(?:[^\s<>"']+)/g, "$1[path]")
    .replace(/\bhttps?:\/\/[^\s<>"']+/gi, "[url]");
  return text.slice(0, limit);
}

function sanitizeSnapshot(dto) {
  if (!dto || typeof dto !== "object" || Array.isArray(dto) || dto.schemaVersion !== "OperatorSnapshotV1") throw new TypeError("snapshot DTO is invalid");
  const safe = structuredClone(dto);
  if (Array.isArray(safe.stages)) for (const stage of safe.stages) {
    if (stage && typeof stage === "object" && typeof stage.errorSummary === "string") stage.errorSummary = sanitizeFreeText(stage.errorSummary);
  }
  if (Array.isArray(safe.diagnostics)) for (const diagnostic of safe.diagnostics) {
    if (diagnostic && typeof diagnostic === "object" && typeof diagnostic.summary === "string") diagnostic.summary = sanitizeFreeText(diagnostic.summary);
  }
  if (safe.logs && typeof safe.logs === "object") for (const stream of [safe.logs.stdout, safe.logs.stderr]) {
    if (stream && Array.isArray(stream.lines)) stream.lines = stream.lines.slice(-200).map(line => sanitizeFreeText(line, 2000) ?? "");
  }
  return safe;
}

export async function createOperatorServer({root, engineRoot = null, port = OPERATOR_UI_DEFAULT_PORT, readSnapshot} = {}) {
  root = canonicalDirectory(path.resolve(root ?? process.cwd()), "channel root");
  if (engineRoot !== null) engineRoot = canonicalDirectory(path.resolve(engineRoot), "engine root");
  const channelProject = readChannel(root, engineRoot);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new TypeError("port must be an integer from 0 through 65535");
  if (readSnapshot !== undefined && typeof readSnapshot !== "function") throw new TypeError("readSnapshot must be a function");

  const cache = new Map();
  const inFlight = new Map();
  let actualPort = port;
  let closed = false;
  let closePromise = null;

  async function snapshotFor({episodeId, includeLogs}) {
    const key = `${episodeId ?? ""}\u0000${includeLogs ? "1" : "0"}`;
    const now = Date.now();
    const cached = cache.get(key);
    if (cached && cached.expiresAt > now) {
      cache.delete(key);
      cache.set(key, cached);
      return cached.dto;
    }
    if (cached) cache.delete(key);
    if (inFlight.has(key)) return inFlight.get(key);
    const pending = (async () => {
      const reader = readSnapshot ?? (await import("../lib/operator_ui_snapshot.mjs")).readOperatorSnapshot;
      if (typeof reader !== "function") throw new Error("SNAPSHOT_READER_UNAVAILABLE");
      const dto = sanitizeSnapshot(await reader({root, engineRoot, episodeId, includeLogs}));
      const body = Buffer.from(JSON.stringify(dto));
      if (body.length > MAX_RESPONSE_BYTES) throw new Error("SNAPSHOT_TOO_LARGE");
      cache.set(key, {dto, bytes: body.length, expiresAt: Date.now() + CACHE_TTL_MS});
      let total = 0;
      for (const entry of cache.values()) total += entry.bytes;
      while (cache.size > CACHE_MAX_ITEMS || total > CACHE_MAX_BYTES) {
        const oldest = cache.keys().next().value;
        total -= cache.get(oldest).bytes;
        cache.delete(oldest);
      }
      return dto;
    })();
    inFlight.set(key, pending);
    try { return await pending; }
    finally { if (inFlight.get(key) === pending) inFlight.delete(key); }
  }

  const server = http.createServer(async (req, res) => {
    if (closed) { send(req, res, 503, errorBody("SERVER_CLOSED")); return; }
    if (!requestOriginAllowed(req, actualPort)) { send(req, res, 421, errorBody("REQUEST_ORIGIN_REJECTED")); return; }
    if (req.method !== "GET" && req.method !== "HEAD") { send(req, res, 405, errorBody("METHOD_NOT_ALLOWED"), undefined, {Allow: "GET, HEAD"}); return; }
    let url;
    try { url = new URL(req.url ?? "/", `http://127.0.0.1:${actualPort}`); }
    catch { send(req, res, 400, errorBody("BAD_REQUEST")); return; }
    if (STATIC.has(url.pathname)) {
      if (url.search || url.hash) { send(req, res, 404, errorBody("NOT_FOUND")); return; }
      const [name, type] = STATIC.get(url.pathname);
      try {
        const file = path.join(PUBLIC, name);
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_RESPONSE_BYTES) throw new Error();
        send(req, res, 200, fs.readFileSync(file), type);
      } catch { send(req, res, 503, errorBody("STATIC_ASSET_UNAVAILABLE")); }
      return;
    }
    if (url.pathname !== "/api/snapshot") { send(req, res, 404, errorBody("NOT_FOUND")); return; }
    const query = validateQuery(url);
    if (query.error) { send(req, res, 400, errorBody(query.error)); return; }
    try {
      const dto = await snapshotFor(query);
      if (query.episodeId !== null && !dtoEpisodeExists(dto, query.episodeId)) { send(req, res, 404, errorBody("EPISODE_NOT_FOUND")); return; }
      const body = Buffer.from(JSON.stringify(dto));
      if (body.length > MAX_RESPONSE_BYTES) { send(req, res, 503, errorBody("SNAPSHOT_TOO_LARGE")); return; }
      send(req, res, 200, body);
    } catch {
      send(req, res, 503, errorBody("SNAPSHOT_UNAVAILABLE"));
    }
  });
  server.on("upgrade", (_req, socket) => {
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
  });

  await new Promise((resolve, reject) => {
    const onError = error => { server.removeListener("listening", onListening); reject(error); };
    const onListening = () => { server.removeListener("error", onError); resolve(); };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, "127.0.0.1");
  });
  actualPort = server.address().port;
  const url = `http://127.0.0.1:${actualPort}/`;
  function close() {
    if (closePromise) return closePromise;
    closed = true;
    cache.clear();
    closePromise = new Promise(resolve => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
    return closePromise;
  }
  return {url, close};
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let app;
  try {
    const options = parseOperatorArgs(process.argv.slice(2));
    app = await createOperatorServer(options);
    process.stdout.write(`Operator UI listening at ${app.url}\n`);
    let stopping = false;
    const stop = async () => {
      if (stopping) return;
      stopping = true;
      await app.close();
      process.exit(0);
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } catch (error) {
    const code = error?.code === "EADDRINUSE" ? "PORT_IN_USE" : "STARTUP_FAILED";
    process.stderr.write(`${code}: ${error?.message || "operator UI could not start"}\n`);
    process.exitCode = 1;
  }
}
