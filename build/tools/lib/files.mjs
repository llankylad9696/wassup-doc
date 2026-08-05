import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  // FIX (2026-07-29): the tmp path used to be `${file}.${process.pid}.tmp` -- unique per PROCESS,
  // not per CALL. Any caller that writes the same file repeatedly from one process (e.g.
  // materializeStrips' concurrency pool flushing a shared progress checkpoint after every
  // candidate) reused the identical tmp path on every write. Confirmed live: 3 consecutive
  // EPERM-on-rename failures on the exact same file, the third only ~30 candidates into a run --
  // too fast and too repeatable to be the documented one-off AV/indexer lock. Reusing the same
  // path on every write invites exactly that kind of transient external lock (AV scanning the
  // just-written tmp file right as the next call tries to reuse the same name); a random suffix
  // per call means no two writes ever contend for the same path, regardless of timing.
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

export function safeName(value) {
  const name = value === undefined || value === null || value === "" ? "asset" : String(value);
  const cleaned = name.normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 120);
  // A name made up entirely of dots (e.g. "..", ".") must never survive intact -- used to build
  // output file paths (path.join(outDir, safeName(id) + ext)) and dots are otherwise allowed
  // through unescaped for legitimate names like "v1.2", so only reject the all-dots case.
  return cleaned && !/^\.+$/.test(cleaned) ? cleaned : "asset";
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
