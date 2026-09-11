import { createHash } from "node:crypto";

export function canonicalExecutionMapText(text) {
  return String(text).replaceAll("\r\n", "\n").replaceAll("\r", "\n");
}

export function executionMapSha256(text) {
  return createHash("sha256").update(canonicalExecutionMapText(text)).digest("hex");
}
