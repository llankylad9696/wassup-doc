#!/usr/bin/env node
// audit_content_dupe.mjs — NET-NEW (2026-07-10 evening, Ep007 post-mortem). Catches a class
// of visual mistake that rect-based collision checks CANNOT see: two cards with zero spatial
// overlap that are simultaneously on screen and say the same thing (e.g. a stepchip and a
// devhero plate both showing "Polypharmazie / Zu viele Medikamente — zu wenig Überblick" at
// once, or two citation strips both naming "AOK-Krankenhaus-Report" at the same time). This
// reads as clutter/repetition to a viewer even though no gate flagged it — the audit passed,
// the video shipped with it anyway.
// Usage: node build/tools/audit_content_dupe.mjs <chaptersDir> [--json]
import fs from "node:fs";
import path from "node:path";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("audit_content_dupe.mjs");

const argv = process.argv.slice(2);
const chaptersDir = argv.find(a => !a.startsWith("--"));
const asJson = argv.includes("--json");
if (!chaptersDir) { console.error("usage: audit_content_dupe.mjs <chaptersDir>"); process.exit(2); }

const timesOverlap = (a, b) => a.start < b.start + b.dur - 0.02 && b.start < a.start + a.dur - 0.02;
const isChrome = (c) => /rail|bug|grain|tint|cc-bar|cc_/i.test(c.id) || /rail|bug|grain|tint|cc-bar/i.test(c.type);

function normalize(s) {
  return s.toLowerCase().replace(/[§.,;:!?"„""'()\-–—]/g, " ").replace(/\s+/g, " ").trim();
}

// Similarity check tuned for this exact failure mode: one card's visible text containing the
// other's near-verbatim (substring match on a >=12-char normalized run), OR high word-set
// overlap (Jaccard >= 0.55) for near-duplicates that aren't exact substrings. Short/generic
// strings (badges like "QUELLE", numbers) are excluded via a minimum length floor so we don't
// flag trivially-shared words.
function longestCommonWordRun(a, b) {
  const wa = a.split(" "), wb = b.split(" ");
  let best = "";
  for (let i = 0; i < wa.length; i++) for (let j = 0; j < wb.length; j++) {
    let k = 0;
    while (i + k < wa.length && j + k < wb.length && wa[i + k] === wb[j + k]) k++;
    if (k > best.split(" ").filter(Boolean).length) best = wa.slice(i, i + k).join(" ");
  }
  return best;
}

function sharedRun(a, b) {
  if (a.length < 12 || b.length < 12) return null;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  // a single shared word (e.g. both cards legitimately naming the same item, like a
  // stepchip title and a devhero plate both saying "Polypharmazie") is expected and NOT
  // clutter — only flag when the shared run is >=2 words, i.e. an actual repeated phrase.
  if (shorter.includes(" ") && longer.includes(shorter)) return shorter;
  // whole-block verbatim match (e.g. identical sub/title text on two card types)
  const wa = new Set(a.split(" ").filter(w => w.length > 3));
  const wb = new Set(b.split(" ").filter(w => w.length > 3));
  if (wa.size && wb.size) {
    const inter = [...wa].filter(w => wb.has(w));
    const union = new Set([...wa, ...wb]);
    if (inter.length / union.size >= 0.55 && inter.length >= 3) return inter.join(" ");
  }
  // contiguous-phrase match (e.g. the same org/citation name repeated inside otherwise
  // different surrounding text — low overall similarity, but a real duplicated fact/name).
  const run = longestCommonWordRun(a, b);
  if (run.split(" ").filter(Boolean).length >= 3 && run.length >= 12) return run;
  return null;
}

function parseChapter(file) {
  const html = fs.readFileSync(file, "utf8");
  const cards = [];
  // per-attribute lookaheads, order/extra-class independent — see audit_layout.mjs 2026-07-20
  // BUG FIX comment: the literal `class="card-host clip"` never matches gen.mjs's
  // storyboard-media cards (`class="card-host clip storyboard-media"`), making every
  // designed-scene/storyboard-media card invisible to this scan.
  const hostRe = /<div(?=[^>]*\bclass="card-host\b)(?=[^>]*\bdata-card-id="([^"]*)")(?=[^>]*\bdata-start="([\d.]+)")(?=[^>]*\bdata-duration="([\d.]+)")[^>]*>([\s\S]*?)(?=<div(?=[^>]*\bclass="(?:card-host|cc-bar)\b)|<audio|<\/div>\s*<script|$)/g;
  let m;
  while ((m = hostRe.exec(html))) {
    const inner = m[4];
    const typeM = inner.match(/<div class="card(?: [\w-]+)?"[^>]*>\s*<div class="([a-z][\w-]*)/) ||
                  inner.match(/<div class="(?!card(?:["\s]))([a-z][\w-]*)/);
    const type = typeM ? typeM[1] : m[1].replace(/[\d_]+$/, "");
    const plainText = inner.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ").trim();
    cards.push({ id: m[1], start: parseFloat(m[2]), dur: parseFloat(m[3]), type, text: normalize(plainText) });
  }
  return cards;
}

const chapters = fs.readdirSync(chaptersDir)
  .filter(d => fs.existsSync(path.join(chaptersDir, d, "index.html")))
  .map(d => ({ id: d, file: path.join(chaptersDir, d, "index.html") }));
if (!chapters.length) { console.error(`no chapters with index.html under ${chaptersDir}`); process.exit(2); }

console.log("\n━━━ CONTENT DUPLICATION (overlays active at the same time saying the same thing) ━━━\n");
let anyFail = false;
const results = [];
for (const ch of chapters) {
  const cards = parseChapter(ch.file).filter(c => !isChrome(c) && c.text);
  const fails = [];
  for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) {
    const a = cards[i], b = cards[j];
    if (!timesOverlap(a, b)) continue;
    const shared = sharedRun(a.text, b.text);
    if (shared) fails.push(`DUPLICATE CONTENT ${a.id}(${a.type}) × ${b.id}(${b.type}) @${Math.max(a.start, b.start).toFixed(1)}s — shared: "${shared.slice(0, 80)}"`);
  }
  results.push({ id: ch.id, fails });
  if (fails.length) anyFail = true;
  console.log(`${fails.length ? "FAIL" : "PASS"}  ${ch.id}  ${fails.length ? `${fails.length} clash(es)` : "0 clashes"}`);
  for (const f of fails) console.log(`   ✗ ${f}`);
}
console.log(`\n${chapters.length - results.filter(r => r.fails.length).length}/${chapters.length} chapters clean`);
if (asJson) console.log(JSON.stringify(results, null, 2));
process.exit(anyFail ? 1 : 0);
