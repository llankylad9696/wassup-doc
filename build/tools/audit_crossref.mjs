#!/usr/bin/env node
// CROSS-REFERENCE GATE (2026-07-13, user-directed, all projects) — catches a defect class
// nothing else in the pipeline checks: an on-screen STAT NUMBER that doesn't trace back to
// anything actually said in the episode. A typo'd digit, a copy-paste error from research
// notes, or a fabricated figure would sail through every existing gate (contrast, layout,
// spellcheck, timing) since none of them read for FACTUAL correctness — only presence/shape.
// This compares every ITEMS[].stat.value in build/data.mjs against the union of the episode
// script (EpXXX_*SCRIPT*.md) and the real transcript (word-level JSON) — if the number doesn't
// appear in EITHER source, it's flagged. Checking both (not just transcript alone) absorbs the
// rare case where AssemblyAI itself mistranscribes a spoken digit.
// Usage: node build/tools/audit_crossref.mjs EPXXX
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import { resolveTranscript } from "./lib/transcript_path.mjs";
import {extractAsrText} from "./lib/job_revision.mjs";
import {readJson} from "./lib/files.mjs";
verifyGateIntegrity("audit_crossref.mjs");

const ROOT = process.cwd();
const EP = process.argv[2];
if (!EP) { console.error("usage: audit_crossref.mjs EPXXX"); process.exit(2); }
if (!/^EP\d{3,4}$/i.test(EP)) { console.error(`FAIL: EP argument must look like EPXXX, got "${EP}"`); process.exit(2); }

// Pull every digit run out of a body of text, normalized (strip thousands separators,
// currency/percent symbols) so "1,600" / "$1,600" / "1600" all compare equal.
function extractNumbers(text) {
  const out = new Set();
  for (const m of String(text).matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const n = m[0].replace(/,/g, "");
    if (n) out.add(n);
  }
  return out;
}

// BUG FIX (2026-07-20): a flat readdirSync(ROOT) never finds anything, because the codebase's
// OWN canonical script path is scripts/<EP>/script.md (see validate_script_package.mjs's
// `required` list) -- a subdirectory, not the project root. Check the canonical path first,
// then fall back to the flat-root glob for any episode that predates that convention.
const scriptCandidates = [];
const canonicalScript = path.join(ROOT, "scripts", EP, "script.md");
if (fs.existsSync(canonicalScript)) scriptCandidates.push(canonicalScript);
else {
  const epEscaped = EP.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  scriptCandidates.push(...fs.readdirSync(ROOT)
    .filter(f => new RegExp(`${epEscaped}.*script|script.*${epEscaped}`, "i").test(f) && /\.(md|txt)$/i.test(f))
    .map(f => path.join(ROOT, f))
    .filter(f => fs.statSync(f).isFile()));
}
let scriptText = "";
for (const f of scriptCandidates) scriptText += "\n" + fs.readFileSync(f, "utf8");
if (!scriptCandidates.length) { console.error(`FAIL: no script file found for ${EP} (checked scripts/${EP}/script.md and *${EP}*script*.md in the project root) — script provenance is mandatory`); process.exit(2); }

// PRECEDENCE FIX (2026-08-07): this listed TH_Converted.json ahead of the audio.json the
// producer writes, so a stale legacy file would shadow the fresh transcript. See
// lib/transcript_path.mjs.
let transcriptPath;
try { transcriptPath = resolveTranscript(ROOT, EP).path; }
catch (error) { console.error(`FAIL: ${error.message}`); process.exit(2); }
const transcript = readJson(transcriptPath);
const transcriptText = extractAsrText(transcript);
const sourceNumbers = new Set([...extractNumbers(scriptText), ...extractNumbers(transcriptText)]);
// Also index the sources NUMERICALLY. String equality alone treats "1.5" and "1.50" (or "0.5"
// and ".5" once normalized) as different numbers, so a stat that genuinely IS spoken in the
// script fails this gate purely on decimal formatting. Numeric equality is the semantics this
// check actually wants; it can only ever match a value that really occurs in a source.
const sourceNumeric = new Set();
for (const n of sourceNumbers) { const v = Number(n); if (Number.isFinite(v)) sourceNumeric.add(v); }

const dataPath = path.join(ROOT, "build", "data.mjs");
if (!fs.existsSync(dataPath)) { console.error("FAIL: no build/data.mjs"); process.exit(2); }
const mod = await import(`${pathToFileURL(dataPath).href}?t=${Date.now()}`);
if (!Array.isArray(mod.ITEMS)) { console.error("FAIL: build/data.mjs does not export an ITEMS array"); process.exit(2); }
const { ITEMS } = mod;

console.log(`\n━━━ CROSS-REFERENCE: on-screen stats vs script+transcript (${EP}) ━━━\n`);
console.log(`source numbers found: ${sourceNumbers.size} (script: ${scriptCandidates.length} file(s), transcript: ${transcript.segments?.length || 0} segments)`);

let fails = 0;
for (const it of ITEMS) {
  if (!it.stat || it.stat.value == null) continue;
  const val = String(it.stat.value);
  const valNormalized = val.replace(/,/g, "");
  const valNumeric = Number(valNormalized);
  const numericHit = Number.isFinite(valNumeric) && sourceNumeric.has(valNumeric);
  if (!sourceNumbers.has(val) && !sourceNumbers.has(valNormalized) && !numericHit) {
    fails++;
    console.error(`✘ UNVERIFIED STAT: ITEMS[${it.n}].stat.value = ${val}${it.stat.suffix || ""} ("${it.stat.label || ""}") — this number does not appear anywhere in the script or the transcript. Either it's a typo, a fabricated/misremembered figure, or genuinely research-only (not spoken) — verify against the source before shipping.`);
  }
}

if (fails) {
  console.error(`\n${fails} stat(s) could not be traced to the script or transcript — fix or explicitly confirm as research-only before render.`);
  process.exit(1);
}
console.log(`\n✔ All ${ITEMS.filter(it => it.stat?.value != null).length} on-screen stat(s) trace to the script or transcript.`);
process.exit(0);
