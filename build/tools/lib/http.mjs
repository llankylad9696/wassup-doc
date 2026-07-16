import fs from "node:fs";
import path from "node:path";

const SECRET_QUERY_KEYS = /^(?:api[_-]?key|key|token|api[_-]?token|access[_-]?(?:key|token)|client[_-]?(?:id|secret)|wskey)$/i;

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
    const response = await fetch(url, {...options, signal: controller.signal, redirect: "follow"});
    if (!response.ok) {
      const body = redactSensitiveText((await response.text()).slice(0, 500));
      throw new Error(`${response.status} ${response.statusText} for ${safeUrl(url)}${body ? `: ${body}` : ""}`);
    }
    return response;
  } finally {
    clearTimeout(timer);
  }
}

export async function requestJson(url, options = {}, timeoutMs = 20000) {
  const response = await request(url, options, timeoutMs);
  const body = await response.text();
  try { return JSON.parse(body); }
  catch { throw new Error(`Non-JSON response from ${safeUrl(url)} (content-type ${response.headers.get("content-type") || "missing"}): ${redactSensitiveText(body.slice(0, 160)).replace(/\s+/g, " ")}`); }
}

export async function download(url, dest, {headers = {}, maxBytes = 800_000_000, timeoutMs = 60000, expectedKind = ""} = {}) {
  const response = await request(url, {headers}, timeoutMs);
  const length = Number(response.headers.get("content-length") || 0);
  if (length && length > maxBytes) throw new Error(`Download exceeds ${maxBytes} bytes: ${safeUrl(url)}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length) throw new Error(`Downloaded empty file: ${safeUrl(url)}`);
  if (bytes.length > maxBytes) throw new Error(`Download exceeds ${maxBytes} bytes after transfer: ${safeUrl(url)}`);
  const contentType = response.headers.get("content-type") || "";
  const actualKind = sniffKind(bytes, contentType, expectedKind);
  if (!kindAllowed(actualKind, expectedKind)) throw new Error(`Downloaded ${actualKind} instead of ${expectedKind || "media"} from ${safeUrl(url)} (content-type ${contentType || "missing"})`);
  fs.mkdirSync(path.dirname(dest), {recursive: true});
  fs.writeFileSync(dest, bytes);
  return {bytes: bytes.length, contentType, detectedKind: actualKind};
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

