#!/usr/bin/env node
// Prints, one per line, every build/releases/tracesets/<sha256>.json that a release evidence file references
// (inputIdentity.traceSetSha256, W701b) and fails unless each file exists in the release root with exactly that digest.
// ship_release.sh commits these with the evidence: the 2026-10-21 ship tagged evidence whose trace sets were never committed,
// so verifyAnnotatedReleaseEvidence refused the tag ("object is missing").
// Usage: node plan/tools/release_traceset_paths.mjs <release-root> <build/releases/<hash>.<digest>.json>
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";

export function referencedTraceSets(evidence) {
  const digests = new Set();
  const walk = value => {
    if (Array.isArray(value)) { for (const item of value) walk(item); return; }
    if (!value || typeof value !== "object") return;
    for (const [key, item] of Object.entries(value)) {
      if (key === "traceSetSha256" && typeof item === "string") {
        if (!/^[a-f0-9]{64}$/u.test(item)) throw new Error(`invalid traceSetSha256 ${item}`);
        digests.add(item);
      } else walk(item);
    }
  };
  walk(evidence);
  return [...digests].sort().map(digest => `build/releases/tracesets/${digest}.json`);
}

export function verifiedTraceSetPaths(root, evidenceRelative) {
  const evidence = JSON.parse(fs.readFileSync(path.join(root, evidenceRelative), "utf8"));
  const paths = referencedTraceSets(evidence);
  for (const relative of paths) {
    const digest = path.basename(relative, ".json");
    let bytes;
    try { bytes = fs.readFileSync(path.join(root, relative)); } catch { throw new Error(`release evidence references a missing trace set: ${relative}`); }
    if (crypto.createHash("sha256").update(bytes).digest("hex") !== digest) throw new Error(`release trace set bytes do not match their digest: ${relative}`);
  }
  return paths;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [root, evidence] = process.argv.slice(2);
  if (!root || !evidence) { console.error("usage: release_traceset_paths.mjs <release-root> <evidence path>"); process.exit(2); }
  try { for (const line of verifiedTraceSetPaths(path.resolve(root), evidence)) console.log(line); }
  catch (error) { console.error(`RELEASE_TRACESETS FAILED: ${error.message}`); process.exit(1); }
}
