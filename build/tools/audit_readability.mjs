#!/usr/bin/env node
// audit_readability.mjs — NET-NEW (2026-07-10 evening, Ep007 post-mortem). Fixed hold-time
// caps (6-7s) had zero relationship to how much text was actually in a card, and let up to 3
// text-dense cards overlap on screen at once — unreadable for a 55+ audience. Two gates:
//   1. DWELL: every "readable" card must stay up long enough to read (charCount/READ_CPS).
//   2. MAX-1-READABLE: no two "readable" cards may be visible at the same time, regardless of
//      screen position (a stricter, type-aware version of the spatial collision gate, which
//      only checks rect overlap — this one checks TIME overlap between any two text-dense
//      cards even when they sit in different corners of the frame).
// READ_CPS/READ_PAD/READ_FLOOR must stay in sync with build/gen.mjs's readHold().
// Usage: node build/tools/audit_readability.mjs <chaptersDir> [--json]
import fs from "node:fs";
import path from "node:path";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {readJson} from "./lib/files.mjs";
verifyGateIntegrity("audit_readability.mjs");

const argv = process.argv.slice(2);
const chaptersDir = argv.find(a => !a.startsWith("--"));
const asJson = argv.includes("--json");
if (!chaptersDir) { console.error("usage: audit_readability.mjs <chaptersDir>"); process.exit(2); }

const ROOT = process.cwd();
const READ_CPS = 12;
const READ_PAD = 1.2;
const READ_FLOOR = 3.5;
function readHold(text) {
  const len = String(text).replace(/\n/g, " ").trim().length;
  return Math.max(READ_FLOOR, Math.round((len / READ_CPS + READ_PAD) * 10) / 10);
}

// Which card types are "readable" (the viewer must read the whole thing, not just glance) vs.
// exempt identity/decorative/chrome types. Data-driven via build/audit_geometry.json's
// per-type "readable" field when present; falls back to this default classification.
const DEFAULT_READABLE = new Set([
  "statc", "statc_mid", "compbars", "citstrip", "medchip",
  "pstory", "promises", "hookstat", "listrev", "intro_stat",
]);
let GEO = { types: {} };
const geoPath = path.join(ROOT, "build", "audit_geometry.json");
if (fs.existsSync(geoPath)) GEO = readJson(geoPath);
function isReadable(type) {
  const t = GEO.types?.[type];
  if (t && typeof t.readable === "boolean") return t.readable;
  return DEFAULT_READABLE.has(type);
}

const timesOverlap = (a, b) => a.start < b.start + b.dur - 0.02 && b.start < a.start + a.dur - 0.02;
const isChrome = (c) => /rail|bug|grain|tint|cc-bar|cc_/i.test(c.id) || /rail|bug|grain|tint|cc-bar/i.test(c.type);

function parseChapter(file) {
  const html = fs.readFileSync(file, "utf8");
  const cards = [];
  // BUG FIX (2026-07-20): same defect as audit_layout.mjs -- see its identical fix comment.
  // The style attribute used to be required by this pattern but its capture was never read --
  // so any card-host positioned by class instead of an inline style silently vanished from the
  // audit and had neither its dwell time nor its overlaps checked. Timing/id attributes are the
  // only ones this gate actually needs.
  const hostRe = /<div(?=[^>]*\bclass="card-host\b)(?=[^>]*\bdata-card-id="([^"]*)")(?=[^>]*\bdata-start="([\d.]+)")(?=[^>]*\bdata-duration="([\d.]+)")[^>]*>([\s\S]*?)(?=<div(?=[^>]*\bclass="(?:card-host|cc-bar)\b)|<audio|<\/div>\s*<script|$)/g;
  let m;
  while ((m = hostRe.exec(html))) {
    const inner = m[4];
    const typeM = inner.match(/<div class="card(?: [\w-]+)?"[^>]*>\s*<div class="([a-z][\w-]*)/) ||
                  inner.match(/<div class="(?!card")([a-z][\w-]*)/);
    const type = typeM ? typeM[1] : m[1].replace(/[\d_]+$/, "");
    const plainText = inner.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ").trim();
    cards.push({ id: m[1], start: parseFloat(m[2]), dur: parseFloat(m[3]), type, text: plainText });
  }
  return cards;
}

const chapters = fs.readdirSync(chaptersDir)
  .filter(d => fs.existsSync(path.join(chaptersDir, d, "index.html")))
  .map(d => ({ id: d, file: path.join(chaptersDir, d, "index.html") }));
if (!chapters.length) { console.error(`no chapters with index.html under ${chaptersDir}`); process.exit(2); }

console.log("\n━━━ READABILITY (dwell time + max-1-readable-card-at-once) ━━━\n");
let anyFail = false;
const results = [];
for (const ch of chapters) {
  const cards = parseChapter(ch.file).filter(c => !isChrome(c));
  const readable = cards.filter(c => isReadable(c.type));
  const fails = [];

  // Gate 1: dwell time
  for (const c of readable) {
    if (!c.text) {
      // FAIL CLOSED: parseChapter strips <svg> before extracting text, so a readable card whose
      // copy is drawn entirely as SVG yields "" here. Skipping it silently gave that card zero
      // dwell scrutiny — a 0.5s statc would have passed the 3.5s floor with no indication it was
      // never evaluated. A card this gate cannot measure is a failure, not a pass.
      fails.push(`DWELL UNEVALUATABLE ${c.id}(${c.type}) @${c.start.toFixed(1)}s — readable card exposes no HTML text (copy is inside <svg>?), so its dwell time cannot be checked; render its copy as text nodes or mark the type non-readable in build/audit_geometry.json`);
      continue;
    }
    const need = readHold(c.text);
    if (c.dur < need - 0.5) { // 0.5s tolerance absorbs Q()/readRoom() clamp rounding noise
      fails.push(`DWELL ${c.id}(${c.type}) ${c.dur.toFixed(1)}s < ${need.toFixed(1)}s needed for ${c.text.length} chars @${c.start.toFixed(1)}s`);
    }
  }

  // Gate 2: no two readable cards simultaneously
  for (let i = 0; i < readable.length; i++) for (let j = i + 1; j < readable.length; j++) {
    const a = readable[i], b = readable[j];
    if (timesOverlap(a, b)) {
      fails.push(`SIMULTANEOUS-READABLE ${a.id}(${a.type}) × ${b.id}(${b.type}) @${Math.max(a.start, b.start).toFixed(1)}s — only one readable card may be on screen at a time`);
    }
  }

  results.push({ id: ch.id, fails });
  if (fails.length) anyFail = true;
  console.log(`${fails.length ? "FAIL" : "PASS"}  ${ch.id}  ${readable.length} readable card(s)  ${fails.length ? `${fails.length} issue(s)` : "clean"}`);
  for (const f of fails) console.log(`   ✗ ${f}`);
}
console.log(`\n${chapters.length - results.filter(r => r.fails.length).length}/${chapters.length} chapters clean`);
if (asJson) console.log(JSON.stringify(results, null, 2));
process.exit(anyFail ? 1 : 0);
