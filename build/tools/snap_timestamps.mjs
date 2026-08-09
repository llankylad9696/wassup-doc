#!/usr/bin/env node
// Read-only post-serialization timing verifier. Timing is resolved upstream by author_render_input.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { resolveTranscript } from "./lib/transcript_path.mjs";
import { loadWords } from "./lib/transcript_cue.mjs";
import { resolveItemTimestamps, timingReport } from "./lib/timestamp_resolver.mjs";

verifyGateIntegrity("snap_timestamps.mjs");
const ROOT = process.cwd(), args = process.argv.slice(2);
const epArg = args.find(arg => /^EP\d+$/i.test(arg));
const dataPath = path.resolve(ROOT, args.includes("--data") ? args[args.indexOf("--data") + 1] : "build/data.mjs");
if (!fs.existsSync(dataPath)) throw new Error(`snap: missing ${path.relative(ROOT, dataPath)}`);
const before = fs.readFileSync(dataPath);
const source = before.toString("utf8");
const episode = (epArg || (source.match(/\b(EP\d{3})\b/) || [])[1] || "").toUpperCase();
if (!episode) throw new Error("snap: cannot determine episode id");
const transcriptPath = resolveTranscript(ROOT, episode, {}).path;
const { words, hash } = loadWords(transcriptPath);
const data = await import(`${pathToFileURL(dataPath).href}?sha=${crypto.createHash("sha256").update(before).digest("hex")}`);
const expected = resolveItemTimestamps({ items: data.ITEMS, words });
for (const item of expected) {
  const actual = data.ITEMS.find(row => row.n === item.n);
  if (!actual || actual.announce !== item.announce || actual.end !== item.end)
    throw new Error(`snap: ITEMS[${item.n}] differs from deterministic transcript resolution; regenerate render_input and serialize data.mjs`);
}
const after = fs.readFileSync(dataPath);
if (!before.equals(after)) throw new Error("snap: verifier mutated data.mjs");
fs.writeFileSync(path.join(ROOT, "build", "snap_report.json"), `${JSON.stringify(timingReport({ episode, transcript: path.relative(ROOT, transcriptPath).replaceAll("\\", "/"), transcriptHash: hash, items: expected }), null, 2)}\n`);
console.log(`snap verify: ${episode}; ${expected.length} items transcript-verified; data.mjs unchanged`);
