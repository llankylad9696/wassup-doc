#!/usr/bin/env node
// SEQUENCE AUDITOR (2026-07-13 architecture upgrade, doc §8) — deterministic whole-timeline
// checks over the locked storyboard. Good individual clips can still make a bad video: this
// tool penalizes repetition and monotony ACROSS beats, which per-beat scorecards cannot see.
// Runs locally at ZERO token cost — it is wired into `storyboard.mjs lock` so the machine
// filters before any agent review. Hard failures exit 1 (lock refuses); WARNs print with the
// promote-on-first-defect note per the warning-to-hard-gate doctrine (SUITE_LESSONS 2026-07-12).
//
// Hard:  identical media.file on adjacent beats
//        4+ consecutive still-image beats
//        3+ consecutive beats of the same media type from the same fetched tier
// WARN:  same-location-keyword adjacency (kitchen/hospital/office/…)
//        same-creator (stock author) adjacency
// Usage: node build/tools/audit_sequence.mjs [build/storyboard/final.json]
import fs from "node:fs";
import path from "node:path";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("audit_sequence.mjs");

const ROOT = process.cwd();
const P = process.argv[2] || path.join(ROOT, "build", "storyboard", "final.json");
if (!fs.existsSync(P)) { console.error(`audit_sequence: ${P} not found`); process.exit(2); }
const doc = JSON.parse(fs.readFileSync(P, "utf8"));
const beats = doc.beats || [];
// CONFIG-DRIVEN CONSECUTIVE-STILL CEILING (2026-07-19, user-approved fix, see PIPELINE_STATE.md
// "S20 genuine architecture blocker"). This used to hardcode "4+ consecutive stills" as a literal,
// independent of storyboard_intelligence.json's sameVisualTypeConsecutiveMax -- the SAME rule
// enforced twice, by two different numbers, in two different files. That drift is exactly how a
// legitimate recalibration (done once, in the config, for a treated-still-first documentary style)
// silently failed to apply here. Single source of truth now: read the same config value
// storyboard.mjs's validateBeats() already uses.
const intel = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "config", "storyboard_intelligence.json"), "utf8"));
const MAX_CONSECUTIVE_STILLS = Number(intel.timeline?.sameVisualTypeConsecutiveMax || 3);
const isVideo = (m) => m?.mediaType === "video" || /\.(mp4|mov|webm)$/i.test(m?.file || "");
const isStill = (m) => m?.motionTreatment !== "animated-graphic" && (m?.mediaType === "image" || /\.(png|jpe?g|webp|gif)$/i.test(m?.file || ""));
const FETCHED = new Set(["pexels", "pixabay", "stock", "openmedia", "archive", "nasa"]);
// PORTABILITY (2026-08-06): this vocabulary decides which adjacent beats get the same-location
// WARN, and it was a hardcoded English+German health/home list -- a true-crime channel's
// "courtroom"/"precinct"/"crime scene" or a finance channel's "trading floor"/"bank" adjacency was
// simply invisible, and the German entries are inert for any non-German channel. The list is now
// per-channel DATA in the config this file already reads (storyboard_intelligence.json ->
// timeline.locationKeywords). Absent = the defaults below, so this channel is unchanged; present
// but malformed is a hard FAIL, because a silently-ignored keyword list is a silently-dead warn.
const DEFAULT_LOCATION_WORDS = ["kitchen", "hospital", "supermarket", "office", "clinic", "pharmacy", "living room",
  "bedroom", "bathroom", "restaurant", "park", "street", "laboratory", "gym", "waiting room", "küche",
  "krankenhaus", "apotheke", "praxis", "wohnzimmer"];
const configuredLocationWords = intel.timeline?.locationKeywords;
if (configuredLocationWords !== undefined && (!Array.isArray(configuredLocationWords) || !configuredLocationWords.length || configuredLocationWords.some(w => typeof w !== "string" || !w.trim()))) {
  console.error("audit_sequence: build/config/storyboard_intelligence.json timeline.locationKeywords must be a non-empty array of non-empty strings");
  process.exit(1);
}
const LOCATION_WORDS = (configuredLocationWords || DEFAULT_LOCATION_WORDS).map(w => w.toLowerCase());

// creator lookup from stock manifest (same-creator adjacency)
const creatorOf = (() => {
  const map = {};
  for (const mf of ["assets/stock/stock_manifest.json", "assets/openmedia/openmedia_manifest.json", "assets/archive/archive_manifest.json"]) {
    const p = path.join(ROOT, mf);
    if (!fs.existsSync(p)) continue;
    let rows;try { rows=JSON.parse(fs.readFileSync(p,"utf8")); } catch(error) { console.error(`audit_sequence: unreadable creator manifest ${mf}: ${error.message}`);process.exit(1); }
    if(!Array.isArray(rows)){console.error(`audit_sequence: unsupported creator manifest shape ${mf}`);process.exit(1);}for(const m of rows)if(m.name)map[m.name]=m.author||m.photographer||m.creator||null;
  }
  return (file) => (file ? map[path.basename(file)] || null : null);
})();

// Inspect delivered segment media when a beat has segments; beat-level metadata
// is not the same thing as the shots the viewer sees.
const media = beats.flatMap(b => {
  const segs = Array.isArray(b.segments) && b.segments.length ? b.segments : [{ media: b.media }];
  return segs.map(s => ({ ...(s.media || {}), _beatId: b.id, _sequenceContinuity:b.sequenceContinuity || null }));
});
const errs = [], warns = [];

// HARD: identical-file adjacency
for (let i = 1; i < media.length; i++) {
  if (media[i].file && media[i].file === media[i - 1].file
      && !(media[i].clipIn != null && media[i - 1].clipIn != null && media[i].clipIn !== media[i - 1].clipIn))
    errs.push(`visuals ${media[i - 1]._beatId} → ${media[i]._beatId}: identical media.file "${media[i].file}" on ADJACENT visuals (and not distinct clip intervals) — a visible repeat reads as a loop (retention hard rule §4)`);
}
// HARD: more than MAX_CONSECUTIVE_STILLS consecutive stills
let run = 0;
for (let i = 0; i <= media.length; i++) {
  if (i < media.length && isStill(media[i])) run++;
  else { if (run > MAX_CONSECUTIVE_STILLS) errs.push(`visuals ${media[i - run]._beatId} … ${media[i - 1]._beatId}: ${run} consecutive still-image visuals (max ${MAX_CONSECUTIVE_STILLS}) — motion starves out, break the run with video or animated graphic`); run = 0; }
}
// HARD: 3+ consecutive same media type from same fetched tier
run = 1;
for (let i = 1; i <= media.length; i++) {
  const same = i < media.length && FETCHED.has(media[i].source) && media[i].source === media[i - 1].source
    && isVideo(media[i]) === isVideo(media[i - 1]) && isStill(media[i]) === isStill(media[i - 1]);
  if (same) run++;
  else { if (run >= 3) errs.push(`visuals ${media[i - run]._beatId} … ${media[i - 1]._beatId}: ${run} consecutive ${isVideo(media[i - 1]) ? "video" : "still"} visuals from the same tier "${media[i - 1].source}" — vary media type/source (sequence variety, doc §8)`); run = 1; }
}
// WARN: same-location-keyword adjacency
const locOf = (b) => {
  const hay = `${b.visual_intent || ""} ${(b.must_show || []).join(" ")} ${b.media?.rationale || ""} ${b.media?.file || ""}`.toLowerCase();
  return LOCATION_WORDS.filter(w => hay.includes(w));
};
for (let i = 1; i < beats.length; i++) {
  const shared = locOf(beats[i]).filter(w => locOf(beats[i - 1]).includes(w));
  if (shared.length && beats[i].media?.file !== beats[i - 1].media?.file) {
    const reason=beats[i].sequenceContinuity?.reason;
    if(typeof reason!=="string"||reason.trim().length<30) warns.push(`beats ${beats[i - 1].id} → ${beats[i].id}: adjacent beats share location keyword(s) [${shared.join(", ")}] without a substantive sequenceContinuity.reason`);
  }
}
// WARN: same-creator adjacency
for (let i = 1; i < media.length; i++) {
  const a = creatorOf(media[i - 1].file), b = creatorOf(media[i].file);
  if (a && b && a === b && media[i].file !== media[i - 1].file) {
    const reason=media[i]._sequenceContinuity?.reason;
    if(typeof reason!=="string"||reason.trim().length<30) warns.push(`visuals ${media[i-1]._beatId} → ${media[i]._beatId}: adjacent clips from stock creator "${a}" need a substantive sequenceContinuity.reason`);
  }
}

for (const w of warns) console.error(`⚠ SEQUENCE WARN: ${w}`);
if (warns.length) console.error(`  (warning-to-hard-gate doctrine: if any WARN above ships as a real defect, promote it to a hard failure in this file — SUITE_LESSONS 2026-07-12)`);
if (errs.length) { for (const e of errs) console.error(`✘ SEQUENCE FAIL: ${e}`); process.exit(1); }
console.log(`✓ audit_sequence: ${beats.length} beats — no hard sequence defects${warns.length ? `, ${warns.length} warning(s)` : ""}`);
