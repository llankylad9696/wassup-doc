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
  if (index < 0) return "";
  const next = args[index + 1];
  // A missing value used to swallow the NEXT FLAG as the value: `--audio --script foo.md` set the
  // audio path to the literal "--script" and produced "audio file not found: <cwd>\--script"
  // instead of the usage message. Treat a flag-shaped token as no value at all.
  if (next === undefined || next.startsWith("--")) return "";
  return next;
}

// The channel name is channel DATA, not a constant: it used to be the literal "Grocery Verdict" in
// the intake record and the success banner, so shipping another show meant editing this gated tool.
// production/CHANNEL_PROFILE.md is the channel's own identity file (HARDCODED gate data) and
// already carries it. No name there is a hard failure -- stamping an intake record with an unknown
// channel is worse than refusing to stage one.
function channelName() {
  const file = path.join(ROOT, "production", "CHANNEL_PROFILE.md");
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch (error) { fail(`cannot read production/CHANNEL_PROFILE.md for the channel name (${error.message})`); }
  const match = text.match(/^[-*]\s*Name:\s*(.+?)\s*$/m);
  if (!match) fail("production/CHANNEL_PROFILE.md has no \"- Name: <channel>\" line -- the intake record must record a real channel");
  return match[1];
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
    'usage: npm.cmd run prepare:episode -- <EPxxx> --audio "C:\\path\\voice.mp3" --script "C:\\path\\script.md" [--replace]',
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
// assets/TH_Converted.mp3 is the pipeline-wide "current episode audio" path (lib/episode_mode.mjs
// resolves it for every downstream tool), so it is deliberately NOT per-episode. The hazard that
// creates: --replace overwrites it, and any EARLIER episode's intake record still names that exact
// path with the old sha256 -- so that episode's integrity record silently starts describing a
// different file. Refuse rather than corrupt it; the earlier episode must be finished and reset
// (reset_episode.mjs) before the next one is staged.
if (replace && fs.existsSync(audioDestination)) {
  const audioRel = path.relative(ROOT, audioDestination).replaceAll("\\", "/");
  const currentSha = sha256(audioDestination);
  const intakeDir = path.join(ROOT, "build", "intake");
  for (const entry of fs.existsSync(intakeDir) ? fs.readdirSync(intakeDir) : []) {
    if (!entry.endsWith(".json") || entry.toUpperCase() === `${episode}.json`.toUpperCase()) continue;
    let prior = null;
    try { prior = JSON.parse(fs.readFileSync(path.join(intakeDir, entry), "utf8")); } catch { continue; }
    if (prior?.inputs?.audio?.file === audioRel && prior.inputs.audio.sha256 === currentSha) {
      fail(`${entry} still binds ${audioRel} by sha256; overwriting it would silently invalidate ${prior.episode || entry}'s intake record. Finish and reset that episode first (npm run reset:episode).`);
    }
  }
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
  channel: channelName(),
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

console.log(`${record.channel.toUpperCase()} INTAKE READY: ${episode}`);
console.log(`audio  -> ${audioDestination}`);
console.log(`script -> ${scriptDestination}`);
console.log(`voice  -> ${narrationDestination}`);
console.log(`record -> ${intakeDestination}`);
console.log("");
console.log("NEXT (interactive user terminal):");
console.log(`  $env:PRODUCTION_AGENT='user'; npm.cmd run mode -- claude+codex --episode ${episode}`);
console.log("  npm.cmd run preflight");
