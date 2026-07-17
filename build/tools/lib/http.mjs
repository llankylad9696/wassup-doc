import fs from "node:fs";
import path from "node:path";
import dns from "node:dns";

// Some media hosts publish an unreachable IPv6 edge from Windows networks.
// Prefer IPv4 for deterministic outbound sourcing; HTTPS validation remains
// unchanged and all provider failures still fail closed.
dns.setDefaultResultOrder("ipv4first");

const SECRET_QUERY_KEYS = /^(?:api[_-]?key|key|token|api[_-]?token|access[_-]?(?:key|token)|client[_-]?(?:id|secret)|wskey)$/i;

// Every provider we call (archive.org's "Bots, LLMs, and Automated Access" docs are explicit
// about this; most others at least document it as best practice) expects automated/AI-agent
// requests to identify themselves with a descriptive User-Agent rather than the bare Node
// default. Set once per process via setDefaultUserAgent(); request() merges it into every
// outgoing call unless the caller already supplied its own "user-agent" header.
let defaultUserAgent = "";
export function setDefaultUserAgent(value) {
  defaultUserAgent = String(value || "");
}

function parseRetryAfterMs(response) {
  const header = response.headers.get("retry-after");
  if (!header) return 0;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const when = Date.parse(header);
  return Number.isFinite(when) ? Math.max(0, when - Date.now()) : 0;
}

function redactSensitiveText(value) {
  return String(value)
    .replace(/([?&](?:api[_-]?key|key|token|api[_-]?token|access[_-]?(?:key|token)|client[_-]?(?:id|secret)|wskey)=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/(["'](?:api[_-]?key|key|token|api[_-]?token|access[_-]?(?:key|token)|client[_-]?(?:id|secret)|wskey)["']\s*:\s*["'])[^"']+/gi, "$1[REDACTED]")
    .replace(/\b(?:sk[_-][A-Za-z0-9_-]{12,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g, "[REDACTED]");
}

export function safeUrl(value) {
  try {
    const url = new URL(value);
    for (const key of [...url.searchParams.keys()]) if (SECRET_QUERY_KEYS.test(key)) url.searchParams.set(key, "[REDACTED]");
    return url.toString();
  } catch {
    return redactSensitiveText(value);
  }
}

function sniffKind(bytes, contentType = "", expectedKind = "") {
  const type = String(contentType).split(";")[0].trim().toLowerCase();
  const ascii = Buffer.from(bytes.subarray(0, 32)).toString("ascii");
  const hex = Buffer.from(bytes.subarray(0, 16)).toString("hex");
  if (/text\/html|application\/(?:json|problem\+json)/.test(type) || /^\s*(?:<!doctype html|<html|\{\s*"(?:error|message)"\s*:)/i.test(Buffer.from(bytes.subarray(0, 256)).toString("utf8"))) return "error-document";
  if (hex.startsWith("89504e470d0a1a0a") || hex.startsWith("ffd8ff") || ascii.startsWith("GIF8") || (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") || hex.startsWith("49492a00") || hex.startsWith("4d4d002a")) return "image";
  if (ascii.startsWith("%PDF-")) return "document";
  if (hex.startsWith("1a45dfa3") || ascii.slice(4, 8) === "ftyp") return type.startsWith("audio/") || expectedKind === "audio" ? "audio" : "video";
  if (ascii.startsWith("OggS")) return type.startsWith("video/") || expectedKind === "video" ? "video" : "audio";
  if (ascii.startsWith("ID3") || hex.startsWith("fff") || ascii.startsWith("fLaC") || (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WAVE")) return "audio";
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  if (type === "application/pdf") return "document";
  return "unknown";
}

function kindAllowed(actual, expected) {
  if (!expected) return actual !== "error-document" && actual !== "unknown";
  if (expected === "map") return actual === "image" || actual === "document";
  if (expected === "document") return actual === "document" || actual === "image";
  return actual === expected;
}

export async function request(url, options = {}, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = {...(defaultUserAgent ? {"user-agent": defaultUserAgent} : {}), ...(options.headers || {})};
    const response = await fetch(url, {...options, headers, signal: controller.signal, redirect: "follow"});
    if (!response.ok) {
      const body = redactSensitiveText((await response.text()).slice(0, 500));
      const error = new Error(`${response.status} ${response.statusText} for ${safeUrl(url)}${body ? `: ${body}` : ""}`);
      error.status = response.status;
      if (response.status === 429) error.retryAfterMs = parseRetryAfterMs(response);
      throw error;
    }
    return response;
  } finally {
    clearTimeout(timer);
  }
}

export async function requestJson(url, options = {}, timeoutMs = 20000) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await request(url, options, timeoutMs);
      const body = await response.text();
      try { return JSON.parse(body); }
      catch { throw new Error(`Non-JSON response from ${safeUrl(url)} (content-type ${response.headers.get("content-type") || "missing"}): ${redactSensitiveText(body.slice(0, 160)).replace(/\s+/g, " ")}`); }
    } catch (error) {
      lastError = error;
      const message = String(error?.message || error);
      // Every provider we call documents 429 + Retry-After as the expected throttling signal
      // (Pexels, Pixabay, Unsplash, NASA, Freesound rate-limit headers; archive.org's bots.html
      // explicitly says to honor 429/Retry-After). Previously only 5xx/network errors were
      // retried here, so a 429 from any of the 19 providers was treated as immediately fatal.
      const transient = error?.name === "AbortError" || error?.status === 429 || /terminated|fetch failed|socket|ECONNRESET|ETIMEDOUT|EAI_AGAIN|^5\d\d\b/i.test(message);
      if (!transient || attempt === 3) break;
      await new Promise(resolve => setTimeout(resolve, Math.max(error?.retryAfterMs || 0, attempt * 1200)));
    }
  }
  throw lastError;
}

export async function download(url, dest, {headers = {}, maxBytes = 800_000_000, timeoutMs = 60000, expectedKind = ""} = {}) {
  let response;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      response = await request(url, {headers}, timeoutMs);
      break;
    } catch (error) {
      const message = String(error?.message || error);
      const transient = error?.name === "AbortError" || error?.status === 429 || /terminated|fetch failed|socket|ECONNRESET|ETIMEDOUT|EAI_AGAIN/i.test(message);
      if (!transient || attempt === 3) throw error;
      await new Promise(resolve => setTimeout(resolve, Math.max(error?.retryAfterMs || 0, attempt * 1500)));
    }
  }
  const length = Number(response.headers.get("content-length") || 0);
  if (length && length > maxBytes) throw new Error(`Download exceeds ${maxBytes} bytes: ${safeUrl(url)}`);
  fs.mkdirSync(path.dirname(dest), {recursive: true});
  const stream = fs.createWriteStream(dest);
  let total = 0;
  const reader = response.body?.getReader();
  if (!reader) throw new Error(`Provider returned no readable body: ${safeUrl(url)}`);
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > maxBytes) throw new Error(`Download exceeds ${maxBytes} bytes: ${safeUrl(url)}`);
      if (!stream.write(Buffer.from(part.value))) await new Promise(resolve => stream.once("drain", resolve));
    }
  } finally {
    reader.releaseLock();
    await new Promise(resolve => { stream.end(resolve); });
  }
  if (!total) throw new Error(`Downloaded empty file: ${safeUrl(url)}`);
  const sniffBuf = Buffer.alloc(32);
  const sniffFd = fs.openSync(dest, "r");
  let sniffBytesRead = 0;
  try {
    sniffBytesRead = fs.readSync(sniffFd, sniffBuf, 0, 32, 0);
  } finally {
    fs.closeSync(sniffFd);
  }
  const bytes = new Uint8Array(sniffBuf.subarray(0, sniffBytesRead));
  const contentType = response.headers.get("content-type") || "";
  const actualKind = sniffKind(bytes, contentType, expectedKind);
  if (!kindAllowed(actualKind, expectedKind)) throw new Error(`Downloaded ${actualKind} instead of ${expectedKind || "media"} from ${safeUrl(url)} (content-type ${contentType || "missing"})`);
  return {bytes: total, contentType, detectedKind: actualKind};
}

export function asUrl(base, params = {}) {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) for (const part of value) url.searchParams.append(key, part);
    else url.searchParams.set(key, String(value));
  }
  return url.toString();
}
