import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

export function safeName(value) {
  return String(value || "asset").normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 120) || "asset";
}

// P5 EFFICIENCY FIX (2026-07-27): readFileSync loaded the ENTIRE file into one Buffer just to
// hash it -- for a multi-hundred-MB chapter render.mp4 or the final episode MP4 (both hashed
// repeatedly across the pipeline), that is a real, avoidable memory spike. Hash in fixed-size
// chunks via a synchronous read loop instead -- same synchronous call signature (no caller needs
// to change to async), same digest, bounded memory regardless of file size.
const HASH_CHUNK_BYTES = 8 * 1024 * 1024;
export function sha256File(file) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(file, "r");
  try {
    const buffer = Buffer.alloc(HASH_CHUNK_BYTES);
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, buffer, 0, HASH_CHUNK_BYTES, null)) > 0) hash.update(bytesRead === HASH_CHUNK_BYTES ? buffer : buffer.subarray(0, bytesRead));
  } finally { fs.closeSync(fd); }
  return hash.digest("hex");
}

export function assertInside(root, target) {
  const base = path.resolve(root);
  const resolved = path.resolve(target);
  if (resolved !== base && !resolved.startsWith(`${base}${path.sep}`)) throw new Error(`Path escapes project root: ${target}`);
  return resolved;
}

export function timestamp() {
  return new Date().toISOString();
}
