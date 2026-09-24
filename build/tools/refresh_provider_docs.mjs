#!/usr/bin/env node
// WEEKLY PROVIDER-DOCS REFRESH (2026-07-27). Runs the SAME live probes preflight_media_sources.mjs
// already uses for every registered media/API provider (Pexels, Wikimedia, NARA, YouTube, etc.) --
// not a new guess at what the docs say, the actual documented endpoint/auth/response-shape check
// that already exists and is proven live. On a full pass, stamps provider_docs_audit.json's
// reviewedAt to today, so the doc audit's own staleness (checked by preflight.mjs) tracks real
// verified-live state, not a manually-remembered date.
//
// The refresh now combines the bounded live probes with the documentation/spec contract watch;
// snapshots and typed degradation records are written by provider_contract_watch.mjs.
//
// Usage: node build/tools/refresh_provider_docs.mjs
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { stampFreshness } from "./lib/freshness.mjs";

const ROOT = process.cwd();

export const run = ({ root = ROOT, spawn = spawnSync } = {}) => {
  const docsAudit = path.join(root, "build", "config", "provider_docs_audit.json"), probeScript = path.join(root, "build", "tools", "preflight_media_sources.mjs"), watchScript = path.join(root, "build", "tools", "provider_contract_watch.mjs"), statusFile = path.join(root, "build", "runtime", "maintenance", "provider_docs.json");
  const result = spawn(process.execPath, [probeScript], { cwd: root, shell: false, encoding: "utf8", timeout: 180000, maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) {
    console.error((result.stdout || "") + (result.stderr || ""));
    if (result.error) console.error(`spawn error: ${result.error.message}`);
    throw new Error("REFRESH FAILED CLOSED -- one or more registered providers did not live-probe successfully; runtime provider-doc verification was NOT refreshed.");
  }
  console.log(result.stdout || "");
  const watch = spawn(process.execPath, [watchScript], { cwd: root, shell: false, encoding: "utf8", timeout: 180000, maxBuffer: 32 * 1024 * 1024 });
  if (watch.status !== 0) throw new Error(`PROVIDER DOC WATCH FAILED: ${(watch.stderr || watch.stdout || "unknown watch error").trim()}`);
  console.log(watch.stdout || "");
  const sourceHash = fs.existsSync(docsAudit) ? crypto.createHash("sha256").update(fs.readFileSync(docsAudit)).digest("hex") : null;
  fs.mkdirSync(path.dirname(statusFile), { recursive: true });
  stampFreshness(statusFile, { dateField: "verifiedAt", extra: { schemaVersion: 2, sourceHash, method: "provider-contract-watch" } });
  console.log(`refresh_provider_docs: provider probes plus documentation/spec watch completed.`);
  return { ok: true, statusFile, sourceHash, watch: true };
};

// pathToFileURL is the only correct way to compare argv[1] with import.meta.url: a hand-built
// `file://${argv[1]}` never matches on Windows (drive letter, no third slash) and never matches a
// path containing spaces (this repo's own path has one), which left a filename `endsWith` test as
// the real guard -- so renaming this file silently turned the tool into a no-op.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyGateIntegrity("refresh_provider_docs.mjs");
  try { run(); } catch (error) { console.error(`refresh_provider_docs: ${error.message}`); process.exit(1); }
}
