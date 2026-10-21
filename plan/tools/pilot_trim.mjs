#!/usr/bin/env node
// Pilot rehearsal trim (DECISIONS "2026-10-21 Pilot rehearsal before the full EP001 run", user 2026-10-21).
// Rewrites the authored P01 package of a SCRATCH channel copy to a short pilot that keeps every chapter: per chapter it keeps the
// first K paragraphs plus every paragraph that carries a declared structure anchor (hook, payoff, re-hooks, open loops, ending
// tease), K = 1, 2, 3 ... until the real package validator passes. The package is rewritten through the engine's own
// writeP01Package, so every hash binding (authoring_manifest, standards_preflight, structure.json, beats/script/narration) is real.
// Facts: plan/orders/W702a/report.md and plan/orders/W704a/report.md. Design: plan/orders/W704/W704.opus.md ("Pilot consequence").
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
const errorChars = Number(process.env.PILOT_TRIM_ERROR_CHARS || 600);
if (!/^EP\d{3}$/.test(episode)) throw new Error("usage: pilot_trim.mjs --episode EP### [--max-per-section N]");
const rehearsalRoot = path.join(engineRoot, ".tmp", "rehearsal") + path.sep;
if (!path.resolve(root).startsWith(rehearsalRoot)) throw new Error(`pilot_trim refuses ${root}: run it only inside ${rehearsalRoot}`);

const {writeP01Package} = await import(pathToFileURL(path.join(engineRoot, "build/tools/lib/script_authoring.mjs")));
const {materializeResearchInput} = await import(pathToFileURL(path.join(engineRoot, "build/tools/lib/author_episode.mjs")));
const {AUTHORED_STRUCTURE_KIND} = await import(pathToFileURL(path.join(engineRoot, "build/tools/lib/authored_structure.mjs")));
const dir = path.join(root, "scripts", episode);
const read = name => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
// Claims/sources come from the channel research ledger through the same A02->A04 conversion the real run uses.
const research = JSON.parse(fs.readFileSync(materializeResearchInput(root, episode), "utf8"));
const files = ["script.md", "narration.txt", "beats.json", "sources.json", "pronunciations.json", "authoring_manifest.json", "standards_preflight.json", "structure.json"];
const original = Object.fromEntries(files.map(name => [name, fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name)) : null]));
const metadataFile = path.join(root, "metadata", episode, "youtube.md");
const originalMetadata = fs.existsSync(metadataFile) ? fs.readFileSync(metadataFile) : null;
const beats = read("beats.json").beats, manifest = read("authoring_manifest.json");
const declaration = original["structure.json"] ? JSON.parse(original["structure.json"].toString("utf8")) : null;
if (declaration?.kind !== AUTHORED_STRUCTURE_KIND) throw new Error("pilot_trim needs an A04 package with its authored structure declaration (scripts/<EP>/structure.json)");
const title = (/^#\s+(.+)$/mu.exec(original["script.md"].toString("utf8")) || [])[1]?.trim();
if (!title) throw new Error("scripts/<episode>/script.md has no '# title' line");
const profile = JSON.parse(fs.readFileSync(path.join(root, "build", "intelligence", "channel_profile.json"), "utf8"));
const channel = {...profile, locale: profile.locale || profile.audience?.locale || profile.audience?.language || "en-GB"};

// Rebuild the chapter draft the package came from: chapters of paragraphs, keyed by chapterBeatId (W704 package beats).
const chapters = [];
for (const beat of beats) {
  if (beat.sectionStart === true || !chapters.length) chapters.push({beatId: beat.chapterBeatId || beat.id, title: beat.sectionTitle || "", paragraphs: []});
  chapters.at(-1).paragraphs.push(beat);
}
const anchorPhrases = [declaration.hook?.physicalContradictionPhrase, declaration.hook?.stakePhrase, declaration.firstMechanismPayoff?.anchor,
  ...(declaration.rehooks || []).map(row => row.anchor), ...(declaration.openLoops || []).flatMap(row => [row.open, row.payoff])].filter(Boolean);
const NEXT = /\b(?:in|on)\s+(?:the|our)\s+next\s+(?:story|episode|video|film|chapter)\b/iu;
const carriesAnchor = paragraph => anchorPhrases.some(phrase => String(paragraph.narration).includes(phrase)) || NEXT.test(String(paragraph.narration));
const structure = {
  hookContradiction: declaration.hook?.physicalContradictionPhrase, hookStake: declaration.hook?.stakePhrase, promisePhrase: declaration.hook?.promisePhrase,
  firstMechanismPayoff: declaration.firstMechanismPayoff?.anchor, rehooks: (declaration.rehooks || []).map(row => row.anchor),
  openLoops: (declaration.openLoops || []).map(row => ({open: row.open, payoff: row.payoff})),
};
const selectedDraft = manifest.drafts?.find(row => row.hashes?.outputSha256 === manifest.hashes?.selectedDraftSha256) || manifest.drafts?.at(-1) || {};

function restore() {
  for (const [name, bytes] of Object.entries(original)) {
    const file = path.join(dir, name);
    if (bytes === null) fs.rmSync(file, {force: true}); else fs.writeFileSync(file, bytes);
  }
  if (originalMetadata !== null) fs.writeFileSync(metadataFile, originalMetadata);
}

let lastError = null;
for (let perSection = 1; perSection <= maxPerSection; perSection++) {
  const kept = chapters.map(chapter => ({...chapter, paragraphs: chapter.paragraphs.filter((paragraph, index) => index < perSection || carriesAnchor(paragraph))
    .map(paragraph => ({...paragraph, sectionStart: undefined, sectionTitle: undefined}))}));
  const final = {
    title, draftIndex: Math.max(4, Number(selectedDraft.draftIndex) || 4), beats: kept, structure,
    authoringDrafts: (manifest.drafts || []).map(row => ({...row})), routes: manifest.routes?.configured || {}, taskCallCounts: manifest.routes?.callCounts || {},
    ...(manifest.packageBrief ? {packageBrief: manifest.packageBrief} : {}),
  };
  try {
    writeP01Package({root, episode, final, research, channel});
    const keptParagraphs = kept.flatMap(chapter => chapter.paragraphs);
    const seconds = keptParagraphs.reduce((sum, beat) => sum + (Number(beat.approxDurationSec) || 0), 0);
    const report = {schemaVersion: 1, kind: "pilot-trim", episode, perSection, chapters: chapters.length, beatsKept: keptParagraphs.length, beatsOriginal: beats.length,
      approxSeconds: Math.round(seconds), keptBeatIds: keptParagraphs.map(beat => beat.id), at: new Date().toISOString()};
    fs.writeFileSync(path.join(dir, "pilot_trim.json"), `${JSON.stringify(report, null, 2)}\n`);
    console.log(`PILOT_TRIM PASS perSection=${perSection} chapters=${chapters.length} beats=${keptParagraphs.length}/${beats.length} approxSeconds=${report.approxSeconds}`);
    process.exit(0);
  } catch (error) {
    lastError = error;
    console.log(`PILOT_TRIM perSection=${perSection} rejected: ${String(error.message).slice(0, errorChars)}`);
    restore();
  }
}
console.error(`PILOT_TRIM FAIL: no per-chapter size up to ${maxPerSection} passes the package validator; last: ${String(lastError?.message).slice(0, errorChars)}`);
process.exit(1);
