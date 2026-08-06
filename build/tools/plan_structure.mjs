#!/usr/bin/env node
// PLAN STRUCTURE (2026-08-06). Step 1 of STRUCTURE_INTELLIGENCE.md: replace the fixed structural
// fractions in production/FORMAT_DNA.json with positions DERIVED from the script's own shape,
// constrained by the profile's envelope rather than dictated by it.
//
// Runs against the style profile only — no outlier data, no comment mining, no new credentials.
// That is deliberate: the templating lives in the fixed fractions, and removing it does not
// require any of the data work. The evidence layer plugs into the same envelope input later.
//
// WHAT IT WILL NOT DO: fill a section the script has no turn for. That case is reported as a
// script note and the section resolves to `unfilled`. Manufacturing a re-hook to satisfy a
// template is the exact defect this stage exists to remove — see the module header in
// lib/structure_envelope.mjs.
//
// Usage: node build/tools/plan_structure.mjs <EPxxx> [--json]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { envelopeFrom, reconcileStructure } from "./lib/structure_envelope.mjs";
import { itemForBeat } from "./lib/scene_bindings.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const asJson = args.includes("--json");
const episode = args.find((a) => /^EP\d{3}$/i.test(a))?.toUpperCase();
if (!episode) { console.error("usage: node build/tools/plan_structure.mjs <EPxxx> [--json]"); process.exit(1); }

verifyGateIntegrity("plan_structure.mjs");

const readJson = (rel) => {
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
};

const scriptDir = path.join("scripts", episode);
const beatsDoc = readJson(path.join(scriptDir, "beats.json"));
if (!beatsDoc) { console.error(`plan_structure: ${scriptDir}/beats.json is missing or unparseable — structure is derived from the script, so there is nothing to derive from.`); process.exit(1); }
const beats = Array.isArray(beatsDoc) ? beatsDoc : (beatsDoc.beats || []);
if (!beats.length) { console.error("plan_structure: beats.json contains no beats"); process.exit(1); }

const formatDna = readJson("production/FORMAT_DNA.json") || {};
const profileId = formatDna.channel?.styleProfile || process.env.STYLE_PROFILE || "listicle_senior";
const profile = readJson(`build/style_profiles/${profileId}.json`);
if (!profile) { console.error(`plan_structure: style profile ${profileId} not found`); process.exit(1); }

// ---------------------------------------------------------------------------------------------
// SCRIPT SHAPE. Positions come from the script's own running time, accumulated from each beat's
// declared duration -- not from a section table. A beat with no duration makes every position
// after it wrong, so that fails rather than being treated as zero.
// ---------------------------------------------------------------------------------------------
let runtime = 0;
const timeline = [];
for (const beat of beats) {
  const dur = Number(beat.approxDurationSec ?? beat.durationSec);
  if (!(dur > 0)) {
    console.error(`plan_structure: beat ${beat.id ?? "(unnamed)"} has no positive duration; every position after it would be wrong.`);
    process.exit(1);
  }
  timeline.push({ id: beat.id, startSec: runtime, durationSec: dur, beat });
  runtime += dur;
}

/**
 * Turn candidates: where the story genuinely changes direction. Each carries the evidence that
 * makes it a turn, because a position without a reason is indistinguishable from a template.
 */
function turnCandidates() {
  const found = [];
  for (const entry of timeline) {
    const { beat } = entry;
    const text = String(beat.narration || "").toLowerCase();
    const at = entry.startSec / runtime;
    const reasons = [];

    // A contradiction or reversal marker in the narration itself.
    if (/\b(but|however|except|turns out|in fact|actually|the problem is|here'?s the catch)\b/.test(text)) {
      reasons.push("narration reverses direction");
    }
    // A question posed, or answered — open loops are the retention device the profiles name.
    if (/\?/.test(beat.narration || "")) reasons.push("poses an open question");
    // Density of cited structured claims: the substantiated moments are where a turn can land
    // without inventing anything.
    const claimCount = Object.keys(beat.claims || {}).length;
    if (claimCount >= 3) reasons.push(`${claimCount} structured claims cluster here`);

    if (reasons.length) found.push({ at, beatId: beat.id, because: reasons.join("; "), weight: reasons.length });
  }
  return found;
}

const candidates = turnCandidates();
/** Nearest genuine turn to a target position, within a window. Absent = absent; never the closest thing at any distance. */
function nearestTurn(target, windowFraction = 0.12) {
  const inWindow = candidates.filter((c) => Math.abs(c.at - target) <= windowFraction);
  if (!inWindow.length) return null;
  return inWindow.sort((a, b) => b.weight - a.weight || Math.abs(a.at - target) - Math.abs(b.at - target))[0];
}

// ---------------------------------------------------------------------------------------------
// ENVELOPES. Until the evidence layer exists these come from the profile's own declared ranges,
// treated as a two-point distribution. envelopeFrom() marks anything under n=8 as low confidence,
// which is honest: a profile range is an editorial judgement, not a measurement.
// ---------------------------------------------------------------------------------------------
const retention = profile.retention || {};
const patternInterruptSec = Number(retention.patternInterruptEverySec) || 0;
const midRoll = /(\d+)\s*-\s*(\d+)\s*%/.exec(String(retention.midRollReHook || ""));
const midRollRange = midRoll ? [Number(midRoll[1]) / 100, Number(midRoll[2]) / 100] : null;

const sections = [];
// Cold open: bounded by the profile's own hard maximum, in seconds, converted to a fraction.
const coldOpenMax = Number(profile.hook?.coldOpenMaxSec) || 20;
sections.push({
  id: "cold-open",
  proposedAt: 0,
  proposedBecause: "the episode opens here by definition",
  envelope: null,
  constraint: { minFraction: 0, maxFraction: 0 },
});
// First payoff: the promise made in the opening has to be delivered by the profile's ceiling.
const firstPayoffMax = Number(profile.hook?.firstPayoffMaxSec) || 90;
const payoffTurn = nearestTurn(firstPayoffMax / runtime, 0.08);
sections.push({
  id: "first-payoff",
  proposedAt: payoffTurn?.at,
  proposedBecause: payoffTurn && `${payoffTurn.beatId}: ${payoffTurn.because}`,
  envelope: null,
  constraint: { minFraction: coldOpenMax / runtime, maxFraction: firstPayoffMax / runtime },
});
// Mid-roll re-hook: the profile states a range; the script decides where inside it.
if (midRollRange) {
  const target = (midRollRange[0] + midRollRange[1]) / 2;
  const turn = nearestTurn(target, 0.15);
  sections.push({
    id: "mid-roll-rehook",
    proposedAt: turn?.at,
    proposedBecause: turn && `${turn.beatId}: ${turn.because}`,
    envelope: envelopeFrom([midRollRange[0], midRollRange[1]]),
    constraint: { minFraction: 0.2, maxFraction: 0.85 },
  });
}

const result = reconcileStructure(sections);
const document = {
  schemaVersion: 1,
  episode,
  plannedAt: new Date().toISOString(),
  profileId,
  runtimeSec: Number(runtime.toFixed(2)),
  beats: beats.length,
  turnCandidates: candidates.length,
  patternInterruptEverySec: patternInterruptSec || undefined,
  ...result,
};

const OUT = path.join(ROOT, "build", "structure_plan.json");
fs.writeFileSync(OUT, `${JSON.stringify(document, null, 2)}\n`);

if (asJson) { console.log(JSON.stringify(document, null, 2)); }
else {
  console.log(`STRUCTURE PLAN (${episode}): ${beats.length} beats, ${runtime.toFixed(0)}s, ${candidates.length} turn candidates → ${path.relative(ROOT, OUT)}`);
  for (const s of result.sections) {
    const pos = s.position === null ? "  —  " : `${(s.position * 100).toFixed(1)}%`.padStart(6);
    console.log(`  ${pos}  ${s.id.padEnd(18)} ${s.status.padEnd(17)} ${s.because}`);
  }
  for (const note of result.scriptNotes) console.log(`  ! ${note}`);
  for (const problem of result.problems) console.log(`  ✗ ${problem}`);
  if (result.lowConfidence.length) console.log(`  note: ${result.lowConfidence.length} section(s) resolved against a low-confidence envelope (profile judgement, not measured outlier data)`);
}

// Ordering problems are structural corruption, not advice. Unfilled sections are NOT a failure --
// a script that genuinely has no turn at 40% is allowed to not have one.
if (result.problems.length) process.exit(1);
