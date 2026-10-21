#!/usr/bin/env node
// Pilot rehearsal trim (DECISIONS "2026-10-21 Pilot rehearsal before the full EP001 run", user 2026-10-21).
// Rewrites the authored P01 package of a SCRATCH channel copy to a short pilot that keeps every chapter: per section it keeps
// the first K beats (K = 1, 2, 3 ... until the real package validator passes). The package is rewritten through the engine's
// own writeP01Package, so every hash binding (authoring_manifest, standards_preflight, beats/script/narration) is the real one.
// Facts this relies on: plan/orders/W702a/report.md (P02 needs every chapter; no runtime minimum; chapter starts >= 10 s apart).
// Usage (run from the scratch channel root): node <engine>/plan/tools/pilot_trim.mjs --episode EP001 [--max-per-section 4]
// Refuses to run outside <engine>/.tmp/rehearsal/ so the real channel package can never be trimmed.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";

const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const root = process.cwd();
const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const episode = String(flag("--episode", "")).toUpperCase();
const maxPerSection = Number(flag("--max-per-section", "4"));
if (!/^EP\d{3}$/.test(episode)) throw new Error("usage: pilot_trim.mjs --episode EP### [--max-per-section N]");
const rehearsalRoot = path.join(engineRoot, ".tmp", "rehearsal") + path.sep;
if (!path.resolve(root).startsWith(rehearsalRoot)) throw new Error(`pilot_trim refuses ${root}: run it only inside ${rehearsalRoot}`);

const {writeP01Package} = await import(pathToFileURL(path.join(engineRoot, "build/tools/lib/script_authoring.mjs")));
const dir = path.join(root, "scripts", episode);
const read = name => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
// Claims/sources come from the channel research ledger through the same A02->A04 conversion the real run uses
// (materializeResearchInput), so a stale package copy (the September EP001 sources.json has mojibake) cannot leak in.
const {materializeResearchInput} = await import(pathToFileURL(path.join(engineRoot, "build/tools/lib/author_episode.mjs")));
const research = JSON.parse(fs.readFileSync(materializeResearchInput(root, episode), "utf8"));
const original = {
  beats: read("beats.json"), sources: read("sources.json"), manifest: read("authoring_manifest.json"),
  files: Object.fromEntries(["script.md", "narration.txt", "beats.json", "sources.json", "pronunciations.json", "authoring_manifest.json", "standards_preflight.json"]
    .map(name => [name, fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name)) : null])),
};
const metadataFile = path.join(root, "metadata", episode, "youtube.md");
const originalMetadata = fs.existsSync(metadataFile) ? fs.readFileSync(metadataFile) : null;
const title = (/^#\s+(.+)$/mu.exec(original.files["script.md"].toString("utf8")) || [])[1]?.trim();
if (!title) throw new Error("scripts/<episode>/script.md has no '# title' line");
const profile = JSON.parse(fs.readFileSync(path.join(root, "build", "intelligence", "channel_profile.json"), "utf8"));
const channel = {...profile, locale: profile.locale || profile.audience?.locale || profile.audience?.language || "en-GB"};

const beats = original.beats.beats;
const sections = [];
for (const beat of beats) {
  if (beat.sectionStart === true || !sections.length) sections.push([]);
  sections[sections.length - 1].push(beat);
}
const selectedDraft = original.manifest.drafts?.find(row => row.hashes?.outputSha256 === original.manifest.hashes?.selectedDraftSha256) || original.manifest.drafts?.at(-1) || {};

function restore() {
  for (const [name, bytes] of Object.entries(original.files)) {
    const file = path.join(dir, name);
    if (bytes === null) fs.rmSync(file, {force: true}); else fs.writeFileSync(file, bytes);
  }
  if (originalMetadata !== null) fs.writeFileSync(metadataFile, originalMetadata);
}

let lastError = null;
for (let perSection = 1; perSection <= maxPerSection; perSection++) {
  const kept = sections.flatMap(section => section.slice(0, perSection));
  const final = {
    title,
    draftIndex: Math.max(4, Number(selectedDraft.draftIndex) || 4),
    beats: kept,
    authoringDrafts: (original.manifest.drafts || []).map(row => ({...row})),
    routes: original.manifest.routes?.configured || {},
    taskCallCounts: original.manifest.routes?.callCounts || {},
    ...(original.manifest.packageBrief ? {packageBrief: original.manifest.packageBrief} : {}),
  };
  try {
    writeP01Package({root, episode, final, research, channel});
    const seconds = kept.reduce((sum, beat) => sum + (Number(beat.approxDurationSec) || 0), 0);
    const report = {schemaVersion: 1, kind: "pilot-trim", episode, perSection, sections: sections.length, beatsKept: kept.length, beatsOriginal: beats.length,
      approxSeconds: Math.round(seconds), keptBeatIds: kept.map(beat => beat.id), at: new Date().toISOString()};
    fs.writeFileSync(path.join(dir, "pilot_trim.json"), `${JSON.stringify(report, null, 2)}\n`);
    console.log(`PILOT_TRIM PASS perSection=${perSection} sections=${sections.length} beats=${kept.length}/${beats.length} approxSeconds=${report.approxSeconds}`);
    process.exit(0);
  } catch (error) {
    lastError = error;
    console.log(`PILOT_TRIM perSection=${perSection} rejected: ${String(error.message).slice(0, Number(process.env.PILOT_TRIM_ERROR_CHARS || 600))}`);
    restore();
  }
}
console.error(`PILOT_TRIM FAIL: no per-section size up to ${maxPerSection} passes the package validator; last: ${lastError?.message}`);
process.exit(1);
