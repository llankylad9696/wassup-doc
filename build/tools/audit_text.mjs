#!/usr/bin/env node
// On-screen text spellcheck — PRODUCTION_MASTER.md §8. A single typo on screen kills premium.
// Usage: node build/tools/audit_text.mjs <chaptersDir>
// Config: build/spell_config.json { "langs": ["en"] | ["de","en"], "ignore": ["Kikkoman", ...] }
// Checks every visible word in the generated chapter HTML against hunspell dictionaries.
// Unknown words not in the ignore list → FAIL (add real brand names to ignore, fix real typos).
import fs from "node:fs";
import path from "node:path";
import nspell from "nspell";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {readJson} from "./lib/files.mjs";
verifyGateIntegrity("audit_text.mjs");

const ROOT = process.cwd();
const chaptersDir = process.argv[2];
if (!chaptersDir) { console.error("usage: audit_text.mjs <chaptersDir>"); process.exit(2); }

const cfgPath = path.join(ROOT, "build", "spell_config.json");
const cfg = fs.existsSync(cfgPath) ? readJson(cfgPath) : { langs: ["en"], ignore: [] };
const ignore = new Set((cfg.ignore || []).map(w => w.toLowerCase()));

async function loadDict(lang) {
  const mod = await import(`dictionary-${lang}`);
  const d = mod.default;
  if (typeof d === "function") return new Promise((res, rej) => d((e, dict) => e ? rej(e) : res(dict)));
  return d;
}
const spells = [];
for (const lang of cfg.langs || ["en"]) spells.push(nspell(await loadDict(lang)));
const known = (w) => spells.some(s => s.correct(w) || s.correct(w.toLowerCase()) ||
  s.correct(w[0].toUpperCase() + w.slice(1).toLowerCase()));

function visibleText(html) {
  return html
    .normalize("NFC") // NFD umlauts (u + combining mark) split words at the mark otherwise —
                      // produced ghost fragments like "bersehene"/"ndern" in Webber Ep005
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, "&").replace(/&[a-z]+;/gi, " ");
}

const chapters = fs.readdirSync(chaptersDir)
  .filter(d => fs.existsSync(path.join(chaptersDir, d, "index.html")));
let anyFail = false;
const seen = new Map(); // word -> chapters
for (const ch of chapters) {
  const text = visibleText(fs.readFileSync(path.join(chaptersDir, ch, "index.html"), "utf8"));
  // words ≥3 letters, letters incl. German umlauts; skip tokens with digits (units, stats)
  // Use lookbehind/ahead instead of \b — \b doesn’t treat umlauts (äöüÄÖÜ) as word chars,
  // so "übersehene" tokenises as "bersehene" (the ü is \W, b is \w → false boundary at b).
  // BUG FIX (2026-07-20): the mid-word charset only listed the curly apostrophe (’, U+2019)
  // TWICE, never the plain ASCII apostrophe (', U+0027) that authored/rendered text actually
  // uses ("aren't" in the real HTML is a straight quote) — every contraction tokenized as two
  // pieces at the apostrophe, and the pre-apostrophe fragment ("aren", "doesn", "isn", ...)
  // false-failed as an unknown word. Confirmed via EP001's own rendered chapters. Added ' to the
  // charset; the possessive-strip below already handled both quote styles.
  for (const m of text.matchAll(/(?<![A-Za-zÄÖÜäöüß])[A-Za-zÄÖÜäöüß][A-Za-zÄÖÜäöüß’'-]{2,}(?![A-Za-zÄÖÜäöüß])/g)) {
    const w = m[0].replace(/[’']s$/, "").replace(/-$/, "");
    if (/\d/.test(w)) continue;
    if (/^[A-ZÄÖÜ]{2,4}$/.test(w)) continue;              // short acronyms (BLS, YOY, IMF);
                                                          // longer ALL-CAPS (kick text) still checked lowercased
    if (ignore.has(w.toLowerCase())) continue;
    // hyphenated compounds pass if every part is known (shelf-stable, year-old)
    const parts = w.split(/[-–]/).filter(p => p.length > 1);
    if (parts.length && parts.every(p => ignore.has(p.toLowerCase()) || known(p))) continue;
    if (known(w)) continue;
    if (!seen.has(w)) seen.set(w, new Set());
    seen.get(w).add(ch);
  }
}
if (seen.size) {
  anyFail = true;
  console.log(`SPELLCHECK: ${seen.size} unknown word(s) — fix typos, or add real brand/proper names to build/spell_config.json ignore list:\n`);
  for (const [w, chs] of [...seen.entries()].sort()) {
    let suggestions = "-";
    try { suggestions = spells[0].suggest(w).slice(0, 3).join(", ") || "-"; } catch { suggestions = "(suggestions unavailable)"; }
    console.log(`  ✗ "${w}"  (${[...chs].join(", ")})  suggestions: ${suggestions}`);
  }
} else console.log(`SPELLCHECK PASS — all visible words known (${chapters.length} chapters, langs: ${(cfg.langs || ["en"]).join("+")})`);
process.exit(anyFail ? 1 : 0);
