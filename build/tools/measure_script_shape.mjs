#!/usr/bin/env node
// MEASURE SCRIPT SHAPE (2026-08-06). Step 2 of STRUCTURE_INTELLIGENCE.md.
//
// Writes build/intelligence/script_shape.json: where THIS story turns, how its information is
// distributed, and where the opening's promise is delivered. plan_structure.mjs consumes it.
//
// Reads the script package only. No credentials, no network, no outlier data — the evidence layer
// (step 3) is a separate input to the same reconciler and does not belong here.
//
// Usage: node build/tools/measure_script_shape.mjs <EPxxx> [--json]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { measureScriptShape } from "./lib/script_shape.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const asJson = args.includes("--json");
const episode = args.find((a) => /^EP\d{3}$/i.test(a))?.toUpperCase();
if (!episode) { console.error("usage: node build/tools/measure_script_shape.mjs <EPxxx> [--json]"); process.exit(1); }

verifyGateIntegrity("measure_script_shape.mjs");

const beatsFile = path.join(ROOT, "scripts", episode, "beats.json");
if (!fs.existsSync(beatsFile)) {
  console.error(`measure_script_shape: ${path.relative(ROOT, beatsFile)} is missing — shape is measured from the script, so there is nothing to measure.`);
  process.exit(1);
}
let beatsDoc;
try { beatsDoc = JSON.parse(fs.readFileSync(beatsFile, "utf8")); }
catch (err) { console.error(`measure_script_shape: ${path.relative(ROOT, beatsFile)} is unparseable — ${err.message}`); process.exit(1); }
const beats = Array.isArray(beatsDoc) ? beatsDoc : (beatsDoc.beats || []);

let shape;
try { shape = measureScriptShape(beats); }
catch (err) { console.error(`measure_script_shape: ${err.message}`); process.exit(1); }

const document = { schemaVersion: 1, episode, measuredAt: new Date().toISOString(), ...shape };

const OUT_DIR = path.join(ROOT, "build", "intelligence");
fs.mkdirSync(OUT_DIR, { recursive: true });
const OUT = path.join(OUT_DIR, "script_shape.json");
fs.writeFileSync(OUT, `${JSON.stringify(document, null, 2)}\n`);

if (asJson) { console.log(JSON.stringify(document, null, 2)); }
else {
  console.log(`SCRIPT SHAPE (${episode}): ${shape.beats} beats, ${shape.runtimeSec.toFixed(0)}s, ${shape.units.length} narrative unit(s), ${shape.turnCandidates.length} turn candidate(s) → ${path.relative(ROOT, OUT)}`);
  for (const u of shape.units) {
    console.log(`  unit ${u.index}  ${(u.startsAt * 100).toFixed(1).padStart(5)}%  ${String(u.beats).padStart(2)} beats  ${u.durationSec.toFixed(0).padStart(4)}s  ${u.citedClaimsPer30Sec.toFixed(2)} cited claims/30s  — ${u.because}`);
  }
  for (const c of shape.turnCandidates) {
    console.log(`  turn  ${(c.at * 100).toFixed(1).padStart(5)}%  ${c.beatId}  w=${c.weight}${c.structured ? " [structured]" : ""}  ${c.because}`);
  }
  if (shape.payoff) {
    console.log(`  payoff at ${(shape.payoff.at * 100).toFixed(1)}% (${shape.payoff.beatId}), term overlap ${shape.payoff.overlap} with the opening — lexical, treat as indicative`);
  } else {
    const best = shape.payoffSearch?.best;
    console.log(`  payoff: NOT LOCATED — no beat reaches ${shape.payoffSearch?.threshold} term overlap with the opening.` +
      (best ? ` Closest was ${best.beatId} at ${best.overlap}.` : "") +
      ` The opening may promise something the script never returns to, or may open on terms it then drops.`);
  }
  if (shape.unitsCollapsed) console.log(`  ! ${shape.unitsCollapsed}`);

  // These two lines are the honesty of the artifact, and they belong on screen rather than only in
  // the JSON. A plan built entirely from prose keywords should not read the same as one built from
  // the cited claims block.
  if (shape.turnCandidates.length) {
    const pct = (shape.structuredTurnShare * 100).toFixed(0);
    console.log(`  ${pct}% of turns have a structured (claims-derived) signal; the rest are lexical heuristics over narration.`);
    if (shape.structuredTurnShare === 0) {
      console.log(`  ! No turn is backed by the typed claims block. Every position below rests on prose keyword matching.`);
      console.log(`    Authoring claims per SCRIPT_RESEARCH_CONTRACT.md is what turns this measurement into evidence.`);
    }
  }
  if (shape.uncitedClaimFields.length) {
    console.log(`  ! ${shape.uncitedClaimFields.length} beat(s) carry UNCITED structured claims — excluded from turn weighting here, and rejected outright by audit_crossref:`);
    for (const u of shape.uncitedClaimFields) console.log(`      ${u.beatId}: ${u.fields.join(", ")}`);
  }
}

// A script with no turns is a real finding about the script, not a tool failure: it means nothing
// in the narration or the claims block changes direction anywhere. Reported, exit 0 — the planner
// downstream is what decides whether an unfilled structure is acceptable.
if (!shape.turnCandidates.length) {
  console.log(`  ! No turn candidates at all. Every structural position downstream will resolve to "unfilled".`);
}
