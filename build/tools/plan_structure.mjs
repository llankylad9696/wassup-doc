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
import { measureScriptShape, nearestTurn } from "./lib/script_shape.mjs";
import { dominantStyleProfile } from "./lib/channel_framing.mjs";
import { resolveDomainStrategy } from "./lib/domain_strategy.mjs";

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

const domainStrategy = resolveDomainStrategy(ROOT);
const formatDnaFile = domainStrategy.sceneGrammar?.formatDnaFile || null;
const formatDnaPath = formatDnaFile ? path.resolve(ROOT, formatDnaFile) : null;
if (formatDnaPath && !formatDnaPath.startsWith(`${ROOT}${path.sep}`)) throw new Error(`plan_structure: selected domain scene grammar references an out-of-root format DNA file: ${formatDnaFile}`);
const formatDna = formatDnaPath && fs.existsSync(formatDnaPath) ? JSON.parse(fs.readFileSync(formatDnaPath, "utf8")) : {};
// "listicle_senior" was the literal fallback here (2026-08-06). It is one of four copies of "which
// format is this channel" that had drifted apart -- see lib/channel_framing.mjs. The channel's own
// weighted mix is the source of truth; FORMAT_DNA and STYLE_PROFILE remain as explicit overrides,
// and the mix answers when neither is set instead of assuming one format.
const profileId = process.env.STYLE_PROFILE || formatDna.channel?.styleProfile || dominantStyleProfile(ROOT);
const profile = readJson(`build/style_profiles/${profileId}.json`);
if (!profile) { console.error(`plan_structure: style profile ${profileId} not found`); process.exit(1); }

// ---------------------------------------------------------------------------------------------
// SCRIPT SHAPE. Measured by lib/script_shape.mjs -- the same implementation measure_script_shape.mjs
// writes its artifact from, so the planner can never disagree with the artifact a human inspected.
// Positions come from the script's own running time; a beat with no duration makes every position
// after it wrong, so that throws rather than being treated as zero.
// ---------------------------------------------------------------------------------------------
let shape;
try { shape = measureScriptShape(beats); }
catch (err) { console.error(`plan_structure: ${err.message}`); process.exit(1); }
const runtime = shape.runtimeSec;
const candidates = shape.turnCandidates;
const turnNear = (target, windowFraction) => nearestTurn(candidates, target, windowFraction);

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
// The script's own measured payoff outranks a nearby turn: script_shape locates where the opening's
// promise is actually delivered, which is the thing this section is named after. A turn near the
// ceiling is the fallback when no payoff could be located.
const measuredPayoff = shape.payoff && shape.payoff.at <= firstPayoffMax / runtime ? shape.payoff : null;
const payoffTurn = measuredPayoff
  ? { at: measuredPayoff.at, beatId: measuredPayoff.beatId, because: `delivers the opening's promise (term overlap ${measuredPayoff.overlap}, lexical)` }
  : turnNear(firstPayoffMax / runtime, 0.08);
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
  const turn = turnNear(target, 0.15);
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
  // Carried onto the plan so a downstream consumer can tell a plan derived from the cited claims
  // block apart from one derived from prose keyword matching, without re-reading the shape artifact.
  structuredTurnShare: shape.structuredTurnShare,
  narrativeUnits: shape.units.length,
  patternInterruptEverySec: patternInterruptSec || undefined,
  ...result,
};

const OUT_DIR = path.join(ROOT, "build", "intelligence");
fs.mkdirSync(OUT_DIR, { recursive: true });
const OUT = path.join(OUT_DIR, "structure_plan.json");
fs.writeFileSync(OUT, `${JSON.stringify(document, null, 2)}\n`);

if (asJson) { console.log(JSON.stringify(document, null, 2)); }
else {
  console.log(`STRUCTURE PLAN (${episode}): ${beats.length} beats, ${runtime.toFixed(0)}s, ${shape.units.length} narrative unit(s), ${candidates.length} turn candidates → ${path.relative(ROOT, OUT)}`);
  for (const s of result.sections) {
    const pos = s.position === null ? "  —  " : `${(s.position * 100).toFixed(1)}%`.padStart(6);
    console.log(`  ${pos}  ${s.id.padEnd(18)} ${s.status.padEnd(17)} ${s.because}`);
  }
  for (const note of result.scriptNotes) console.log(`  ! ${note}`);
  for (const problem of result.problems) console.log(`  ✗ ${problem}`);
  if (result.lowConfidence.length) console.log(`  note: ${result.lowConfidence.length} section(s) resolved against a low-confidence envelope (profile judgement, not measured outlier data)`);
  if (candidates.length && shape.structuredTurnShare === 0) {
    console.log(`  ! no turn is backed by the typed claims block — every position above rests on prose keyword matching (npm run script:shape -- ${episode} for the breakdown)`);
  }
}

// Ordering problems are structural corruption, not advice. Unfilled sections are NOT a failure --
// a script that genuinely has no turn at 40% is allowed to not have one.
if (result.problems.length) process.exit(1);
