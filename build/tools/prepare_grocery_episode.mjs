#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { verifyGateIntegrityForMode } from "./lib/gate_integrity.mjs";

// GATE-BOOTSTRAP NOTE (2026-07-21): this is the first stage in the documented flow, run before
// `npm run mode` declares a baseline -- the ordinary verifyGateIntegrity() would hard-fail here on
// the (correctly, at this point) missing build/production_mode.json, exactly like production_mode.mjs
// itself can't gate-check its own bootstrap run. Use the same mode-aware variant production_mode.mjs
// uses: it returns false (no-op) when no manifest is pinned yet (a brand-new project's very first
// episode), but on every subsequent episode -- once a baseline exists from a prior `npm run mode` --
// it DOES catch HARDCODED-tier drift in this file before intake proceeds, closing the previously
// undocumented gap where an edited copy of this file could run once with zero detection.
verifyGateIntegrityForMode("prepare_grocery_episode.mjs");

const ROOT = process.cwd();
const args = process.argv.slice(2);

function value(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : "";
}

function fail(message, code = 2) {
  console.error(`PREPARE FAILED: ${message}`);
  process.exit(code);
}

function sha256(file) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(file));
  return hash.digest("hex");
}

function atomicCopy(source, destination) {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const temporary = `${destination}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  fs.copyFileSync(source, temporary);
  fs.renameSync(temporary, destination);
}

function atomicJson(destination, document) {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const temporary = `${destination}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  fs.writeFileSync(temporary, `${JSON.stringify(document, null, 2)}\n`, "utf8");
  fs.renameSync(temporary, destination);
}

const episode = String(args.find((entry) => /^EP\d{3}$/i.test(entry)) || "").toUpperCase();
const audioInput = value("--audio");
const scriptInput = value("--script");
const replace = args.includes("--replace");

if (!episode || !audioInput || !scriptInput) {
  fail(
    'usage: npm.cmd run prepare:episode -- EP001 --audio "C:\\path\\voice.mp3" --script "C:\\path\\script.md" [--replace]',
  );
}

const audioSource = path.resolve(audioInput);
const scriptSource = path.resolve(scriptInput);
if (!fs.existsSync(audioSource) || !fs.statSync(audioSource).isFile()) fail(`audio file not found: ${audioSource}`);
if (!fs.existsSync(scriptSource) || !fs.statSync(scriptSource).isFile()) fail(`script file not found: ${scriptSource}`);
if (path.extname(audioSource).toLowerCase() !== ".mp3") fail("audio must be a final MP3");
if (![".md", ".txt"].includes(path.extname(scriptSource).toLowerCase())) {
  fail("script must be Markdown (.md) or plain text (.txt)");
}

const scriptText = fs.readFileSync(scriptSource, "utf8").trim();
if (scriptText.length < 500) fail(`script is too short to be a final long-form package (${scriptText.length} characters)`);
const placeholderPattern=/\[(?:placeholder|host to fill|insert)[^\]]*\]|\b(?:TBD|TODO)\b|<[^>\r\n]{2,80}>/i;
if(placeholderPattern.test(scriptText))fail("script contains unresolved placeholders; final intake must be production-ready");

const audioDestination = path.join(ROOT, "assets", "TH_Converted.mp3");
const scriptDestination = path.join(ROOT, "scripts", episode, "script.md");
const narrationDestination = path.join(ROOT, "scripts", episode, "narration.txt");
const intakeDestination = path.join(ROOT, "build", "intake", `${episode}.json`);
const destinations = [audioDestination, scriptDestination, narrationDestination, intakeDestination];
const existing = destinations.filter((file) => fs.existsSync(file));
if (existing.length && !replace) {
  fail(`episode intake already exists; inspect it or rerun with --replace:\n${existing.join("\n")}`);
}

atomicCopy(audioSource, audioDestination);
fs.mkdirSync(path.dirname(scriptDestination), { recursive: true });
const scriptTemporary = `${scriptDestination}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
fs.writeFileSync(scriptTemporary, `${scriptText}\n`, "utf8");
fs.renameSync(scriptTemporary, scriptDestination);
const narrationTemporary = `${narrationDestination}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
fs.writeFileSync(narrationTemporary, `${scriptText}\n`, "utf8");
fs.renameSync(narrationTemporary, narrationDestination);

const record = {
  schemaVersion: 1,
  channel: "Grocery Verdict",
  episode,
  preparedAt: new Date().toISOString(),
  inputs: {
    audio: {
      originalPath: audioSource,
      file: path.relative(ROOT, audioDestination).replaceAll("\\", "/"),
      bytes: fs.statSync(audioDestination).size,
      sha256: sha256(audioDestination),
    },
    script: {
      originalPath: scriptSource,
      file: path.relative(ROOT, scriptDestination).replaceAll("\\", "/"),
      narrationFile: path.relative(ROOT, narrationDestination).replaceAll("\\", "/"),
      bytes: fs.statSync(scriptDestination).size,
      characters: scriptText.length,
      sha256: sha256(scriptDestination),
    },
  },
  allowedModes: ["claude-only", "codex-only", "claude+codex"],
  suggestedMode: "claude+codex",
  status: "staged-not-declared",
};
atomicJson(intakeDestination, record);

console.log(`GROCERY VERDICT INTAKE READY: ${episode}`);
console.log(`audio  -> ${audioDestination}`);
console.log(`script -> ${scriptDestination}`);
console.log(`voice  -> ${narrationDestination}`);
console.log(`record -> ${intakeDestination}`);
console.log("");
console.log("NEXT (interactive user terminal):");
console.log(`  $env:PRODUCTION_AGENT='user'; npm.cmd run mode -- claude+codex --episode ${episode}`);
console.log("  npm.cmd run preflight");
