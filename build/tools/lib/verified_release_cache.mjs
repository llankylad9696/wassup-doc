import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";

export const CACHE_VERSION = "verified-release-evidence-v1";
export const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
// W721 (2026-10-24): verifier source bytes are hashed with CRLF normalized to LF, like gate hashing. The engine checkout is LF and
// channel checkouts are CRLF, so ship tooling (engine code) and channel processes computed different digests for the same
// verifier and kept invalidating each other's lineage prefix and per-release entries: EP001 P00 re-verified 45 releases (442 s).
export const sourceDigest = files => {
  const hash=crypto.createHash("sha256");
  for(const file of files){const bytes=Buffer.from(fs.readFileSync(file).toString("latin1").replace(/\r\n/g,"\n"),"latin1");hash.update(`${bytes.length}\n`);hash.update(bytes);}
  return hash.digest("hex");
};
export const cacheKey = value => digest(Buffer.from(JSON.stringify(value)));
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
// The cache lives in the repository's git common dir, never in the working tree: a cache file under build/runtime made
// repositories that do not ignore it look dirty (clean-tree test reuse switched off), and every linked worktree (release
// worktree, lane worktrees) paid the same verification again. Entries are keyed by immutable git object ids, so sharing them
// across worktrees of one repository is exact. Outside a git repository there is no cache (verification always runs).
const commonDirMemo=new Map();
function gitCommonDir(root){
  const key=path.resolve(root);
  if(!commonDirMemo.has(key)){
    const result=spawnSync("git",["rev-parse","--path-format=absolute","--git-common-dir"],{cwd:root,encoding:"utf8",windowsHide:true,shell:false});
    commonDirMemo.set(key,!result.error&&result.status===0&&String(result.stdout).trim()?path.resolve(String(result.stdout).trim()):null);
  }
  return commonDirMemo.get(key);
}
export function verifiedCacheDirectory(root,{create=false}={}){return repositoryCacheDirectory(root,"verified_release_evidence",{create});}
// One cache home per repository (shared by all its linked worktrees) for any git-object-keyed cache.
export function repositoryCacheDirectory(root,name,{create=false}={}){
  if(!/^[a-z0-9_]+$/.test(String(name)))throw new Error("repository cache name is invalid");
  const common=gitCommonDir(root);if(!common)return null;
  let current=fs.realpathSync.native(common);
  for(const part of ["tqp-cache",name]){
    current=path.join(current,part);
    if(create&&!fs.existsSync(current))fs.mkdirSync(current);
    const stat=fs.lstatSync(current);
    if(!stat.isDirectory()||stat.isSymbolicLink())throw new Error("verified release cache path is unsafe");
  }
  return current;
}
function safeDirectory(root,create=false){const dir=verifiedCacheDirectory(root,{create});if(!dir)throw new Error("no git repository: verified release cache unavailable");return dir;}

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
