import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {redactPersistedSecrets} from "./secret_redaction.mjs";
import {readJsonStreamSync, writeJsonStreamSync} from "./streaming_json.mjs";

// BOM-tolerant: agent-authored JSON written through PowerShell starts with U+FEFF.
export const readJson = file => readJsonStreamSync(file);

// CLI values are absent when the option is missing, has no following token, or is followed by
// another option. This keeps `--input --out ...` from turning `--out` into an input filename.
export function flagValue(argv, flag, fallback = "") {
  const values = Array.isArray(argv) ? argv : [];
  const index = values.indexOf(flag);
  const next = index >= 0 ? values[index + 1] : undefined;
  return index >= 0 && typeof next === "string" && next.trim().length > 0 && !next.startsWith("--") ? next : fallback;
}

// Windows refuses a rename (EPERM/EACCES/EBUSY) while another process or an AV/indexer scan briefly holds
// the destination or temp file open. That is transient: retry with short backoff instead of failing a
// stage (Video 1's S02 cursor refresh died on exactly this, 2026-09-26). Other errors fail immediately.
const TRANSIENT_RENAME = new Set(["EPERM", "EACCES", "EBUSY"]);
// removeSourceOnFailure: the source is a private temp file; never leave it behind when the rename finally fails.
export function renameWithRetry(from, to, {attempts = 8, baseDelayMs = 25, removeSourceOnFailure = false} = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try { fs.renameSync(from, to); return; }
    catch (error) {
      if (!TRANSIENT_RENAME.has(error?.code) || attempt >= attempts) {
        if (removeSourceOnFailure) try { fs.rmSync(from, {force: true}); } catch {}
        throw error;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, baseDelayMs * 2 ** (attempt - 1));
    }
  }
}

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
  try {
    writeJsonStreamSync(tmp, redactPersistedSecrets(value), {pretty: true});
    renameWithRetry(tmp, file, {removeSourceOnFailure: true});
  } catch (error) { fs.rmSync(tmp, {force: true}); throw error; }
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

// SYMLINK CONTAINMENT (2026-08-06): path.resolve only normalises "..", it does not follow links, so
// a symlink INSIDE the repo pointing anywhere on disk used to pass this check and let a caller read
// or write outside the project. Resolving the real path closes that, but realpathSync throws on a
// path that does not exist yet -- and assertInside is called on OUTPUT paths before they are created
// (reset_episode's --json-plan, every manifest writer). So walk up to the deepest ancestor that DOES
// exist, take its real path, and re-attach the not-yet-created tail: the tail cannot itself be a
// symlink, because it is not on disk.
function realpathOfDeepestExisting(target) {
  let head = target;
  const tail = [];
  for (;;) {
    try { return path.join(fs.realpathSync(head), ...tail.reverse()); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      const parent = path.dirname(head);
      if (parent === head) return target; // reached the filesystem root without finding anything real
      tail.push(path.basename(head));
      head = parent;
    }
  }
}
export function assertInside(root, target) {
  const base = realpathOfDeepestExisting(path.resolve(root));
  const resolved = realpathOfDeepestExisting(path.resolve(target));
  if (resolved !== base && !resolved.startsWith(`${base}${path.sep}`)) throw new Error(`Path escapes project root: ${target}`);
  // Return the LEXICAL resolution, not the real one: callers use this value to build further paths
  // and to record artifact locations, and swapping in a link-resolved path would silently rewrite
  // those. Containment is what this function asserts; it is not a path-canonicaliser.
  return path.resolve(target);
}

export function timestamp() {
  return new Date().toISOString();
}
