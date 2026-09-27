// Host capability probes shared by startup and model stages.
// These are deliberately narrow: they prove the exact cross-process paths used by
// quota/ledger state, without modifying provider state or attempting ACL repair.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import {renameWithRetry} from "./files.mjs";

const sha = value => crypto.createHash("sha256").update(String(value)).digest("hex");

function sharedRoot() {
  const base = process.env.WASSUP_DOC_DATA_DIR || process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(base, "WassupDoc");
}

export function sharedCapabilityPaths() {
  const root = sharedRoot();
  return {
    quotaFile: process.env.WASSUP_DOC_QUOTA_FILE
      ? path.resolve(process.env.WASSUP_DOC_QUOTA_FILE)
      : path.join(root, "quota", "llm_gemini_usage.json"),
    ledgerFile: path.join(root, "media-knowledge", "ledger.sqlite3"),
  };
}

function probeWritableFile(file, label) {
  const parent = path.dirname(file);
  try {
    fs.mkdirSync(parent, { recursive: true });
    const temp = path.join(parent, `.capability-${process.pid}-${crypto.randomUUID()}.tmp`);
    fs.writeFileSync(temp, "host-capability-probe\n", { flag: "wx" });
    const renamed = `${temp}.renamed`;
    renameWithRetry(temp, renamed, {removeSourceOnFailure: true});
    fs.rmSync(renamed, { force: true });
    return { name: label, ok: true, path: parent };
  } catch (error) {
    return { name: label, ok: false, path: parent, code: error?.code || "unknown", error: error?.message || String(error) };
  }
}

function probeLock(file, label) {
  const lock = `${file}.lock`;
  try {
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    let created = false;
    try {
      fs.mkdirSync(lock); created = true;
      try { fs.writeFileSync(path.join(lock, "owner.json"), `${JSON.stringify({pid: process.pid, acquiredAt: new Date().toISOString()})}\n`, {flag: "wx"}); }
      catch (error) { fs.rmSync(lock, {recursive: true, force: true}); throw error; }
    }
    catch (error) {
      // An existing lock belongs to another live writer and proves the path is usable.
      if (error?.code === "EEXIST") return { name: label, ok: true, path: lock, busy: true };
      throw error;
    }
    return { name: label, ok: true, path: lock, created, cleanup: () => { if (created) fs.rmSync(lock, { recursive: true, force: true }); } };
  } catch (error) {
    return { name: label, ok: false, path: lock, code: error?.code || "unknown", error: error?.message || String(error) };
  }
}

export function probeHostCapabilities({ paths = sharedCapabilityPaths() } = {}) {
  const checks = [];
  const quotaWrite = probeWritableFile(paths.quotaFile, "shared quota directory writable+renameable");
  checks.push(quotaWrite);
  const quotaLock = probeLock(paths.quotaFile, "shared quota lock claimable");
  checks.push(quotaLock);
  const ledgerWrite = probeWritableFile(paths.ledgerFile, "shared media-ledger directory writable+renameable");
  checks.push(ledgerWrite);
  const cleanup = checks.filter(check => typeof check.cleanup === "function");
  for (const check of cleanup) { try { check.cleanup(); } catch {} delete check.cleanup; }
  const failures = checks.filter(check => !check.ok);
  const blocker = failures[0] || null;
  const fingerprint = blocker
    ? `host-capability:${sha(JSON.stringify({ name: blocker.name, path: blocker.path, code: blocker.code || "unknown" })).slice(0, 24)}`
    : null;
  return {
    ok: failures.length === 0,
    checkedAt: new Date().toISOString(),
    checks,
    fingerprint,
    blocker: blocker ? {
      kind: "host-capability",
      capability: blocker.name,
      path: blocker.path,
      code: blocker.code || "unknown",
      error: blocker.error || "capability probe failed",
      fingerprint,
      remediation: "Grant the production worker identity write/create/rename access to the shared LocalAppData WassupDoc data directory, then resume autopilot. The agent will not change Windows ACLs.",
    } : null,
  };
}
