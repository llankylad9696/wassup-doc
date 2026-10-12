import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const CACHE_VERSION = "verified-release-evidence-v1";
export const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
export const sourceDigest = files => {
  const hash=crypto.createHash("sha256");
  for(const file of files){const bytes=fs.readFileSync(file);hash.update(`${bytes.length}\n`);hash.update(bytes);}
  return hash.digest("hex");
};
export const cacheKey = value => digest(Buffer.from(JSON.stringify(value)));
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
function safeDirectory(root,create=false){
  let current=fs.realpathSync.native(root);
  for(const part of ["build","runtime","verified_release_evidence"]){
    current=path.join(current,part);
    if(create&&!fs.existsSync(current))fs.mkdirSync(current);
    const stat=fs.lstatSync(current);
    if(!stat.isDirectory()||stat.isSymbolicLink())throw new Error("verified release cache path is unsafe");
  }
  return current;
}

// Cache bytes are disposable runtime state. Reject unexpected shape or damaged bytes and run the verifier.
export function readVerifiedCache(root, kind, key) {
  if (!/^[a-z-]+$/.test(kind) || !hash(key)) return null;
  try {
    const file = path.join(safeDirectory(root),`${kind}-${key}.json`), stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2_000_000) return null;
    const entry = JSON.parse(fs.readFileSync(file, "utf8"));
    if (entry?.version !== CACHE_VERSION || entry.kind !== kind || entry.key !== key || !hash(entry.digest) ||
        digest(Buffer.from(JSON.stringify(entry.value))) !== entry.digest) return null;
    return entry.value;
  } catch { return null; }
}

export function writeVerifiedCache(root, kind, key, value) {
  if (!/^[a-z-]+$/.test(kind) || !hash(key)) return;
  let temporary;
  try {
    const dir = safeDirectory(root,true);
    const file = path.join(dir,`${kind}-${key}.json`);
    temporary = `${file}.${process.pid}.${crypto.randomBytes(8).toString("hex")}.tmp`;
    const entry = {version: CACHE_VERSION, kind, key, value, digest: digest(Buffer.from(JSON.stringify(value)))};
    fs.writeFileSync(temporary, JSON.stringify(entry), {flag: "wx", mode: 0o600});
    fs.renameSync(temporary, file);
  } catch { /* Cache failure must not affect the verified result. */ }
  finally { if (temporary) try { fs.unlinkSync(temporary); } catch {} }
}
