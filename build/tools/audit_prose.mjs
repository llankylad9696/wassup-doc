#!/usr/bin/env node
// PLACEHOLDER / META-PROSE DETECTOR (2026-07-14, Codex-incident remediation, Fix 4+7).
// THE DEFECT CLASS: the EP021 materializer rendered the storyboard's own production metadata
// (spoken_summary / query / rationale text, "BEAT item17_bouillon · EXPLICITLY AUTHORED ASSET")
// on screen as if it were a designed visual — and every existing gate passed, because each one
// checks a proxy (file exists, class absent, contrast ok), not WHAT THE VIEWER READS.
// This gate reads the actual visible text: chapter-HTML text nodes + <text> content of every
// referenced local SVG + data.mjs viewer-facing copy fields, and hard-fails on:
//   1. meta-vocabulary tokens (BEAT, storyboard, rationale, placeholder, cue-id patterns, ...);
//   2. any >=8-word string that appears verbatim in final.json's media.rationale /
//      spoken_summary / reuseRationale / thematicReason, or review.json rejection text;
//   3. production-voice patterns ("the episode uses", "no reviewed clip", ...);
//   German equivalents included (Platzhalter, einfügen, Storyboard-Begründung ...).
// Also (Fix 7): duplicate-key lint on data.mjs object literals (introTeaser-defined-twice bug),
// and (Fix 6): a cheap SVG text-overflow heuristic (chars × fontSize × 0.6 vs viewBox width —
// documented as a heuristic, catches gross overflow, not sub-pixel truth).
// Wired UNCONDITIONALLY by audit_all.mjs. Usage: node build/tools/audit_prose.mjs <chaptersDir>
import fs from "node:fs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("audit_prose.mjs");
import path from "node:path";

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const chaptersDir = argv.find(a => !a.startsWith("--"));
if (!chaptersDir) { console.error("usage: audit_prose.mjs <chaptersDir>"); process.exit(2); }

const errs = [];

// ---------- 1. collect production-side text corpora ----------
const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
const productionStrings = new Set(); // >=8-word strings from final.json/review.json
// A beat's own `cue` is the REAL narration passage it anchors to — legitimately supposed to
// appear on screen as a caption. Auto-authored fields like heroMoment.rationale routinely embed
// that same cue verbatim for traceability ("Anchors window N (X-Ys): <cue>") — that is not a
// leaked internal-metadata string, it's the rationale responsibly quoting real narration. Strip
// every known cue substring out of a candidate string before deciding whether what's LEFT still
// reads as genuine internal-only commentary (>=8 words of it).
const knownCues = [];
const collectFrom = (v) => {
  if (typeof v !== "string") return;
  let n = norm(v);
  for (const cue of knownCues) if (cue && n.includes(cue)) n = n.split(cue).join(" ");
  // Store the CUE-STRIPPED string, not the raw original — otherwise a rationale that legitimately
  // embeds a real narration cue (e.g. "Anchors window N (X-Ys): <cue>") still carries that cue
  // substring into productionStrings, and later the cue's own legitimate on-screen caption text
  // false-matches via checkVisibleText's substring inclusion check against the untouched original.
  n = n.replace(/\s+/g, " ").trim();
  if (n.split(" ").filter(Boolean).length >= 8) productionStrings.add(n);
};
const walkDoc = (obj, keys) => {
  if (!obj || typeof obj !== "object") return;
  for (const [k, v] of Object.entries(obj)) {
    if (keys.includes(k)) collectFrom(v);
    if (v && typeof v === "object") walkDoc(v, keys);
  }
};
const finalP = path.join(ROOT, "build", "storyboard", "final.json");
const reviewP = path.join(ROOT, "build", "storyboard", "review.json");
if (fs.existsSync(finalP)) {
  try {
    const finalDoc = JSON.parse(fs.readFileSync(finalP, "utf8"));
    for (const b of finalDoc.beats || []) if (typeof b.cue === "string" && b.cue.trim()) knownCues.push(norm(b.cue));
    walkDoc(finalDoc, ["rationale", "spoken_summary", "reuseRationale", "thematicReason", "query", "visual_intent"]);
  }
  catch { errs.push("build/storyboard/final.json unreadable — prose cross-match cannot run (fail-closed)"); }
}
if (fs.existsSync(reviewP)) {
  try { walkDoc(JSON.parse(fs.readFileSync(reviewP, "utf8")), ["reason", "note", "rejected_because", "detail"]); }
  catch { errs.push("build/storyboard/review.json unreadable — prose cross-match cannot run (fail-closed)"); }
}

// ---------- 2. detectors ----------
// meta-vocabulary: tokens that belong to the PRODUCTION, never on a viewer's screen.
// case-insensitive, language-neutral where possible + German equivalents.
const META_PATTERNS = [
  /\bBEAT\s+[a-z0-9_]+/i,               // "BEAT item17_bouillon"
  /\bEXPLICITLY AUTHORED\b/i,
  /\bAUTHORED (?:ASSET|VARIANT)\b/i,
  /\bstoryboard\b/i,
  /\brationale\b/i,
  /\bcandidate\b/i,
  /\bvariant \d+\b/i,
  /\bplaceholder\b/i, /\bPlatzhalter\b/i,
  /\bTODO\b/, /\bTBD\b/,
  /\binsert here\b/i, /\bhier einfügen\b/i,
  /\brejected\b/i, /\babgelehnt\b/i,
  /\breviewed clip\b/i,
  /\bspoken[_ ]summary\b/i,
  /\bviewer[_ ]takeaway\b/i,
  /\bmust[_ ]show\b/i,
  /\b(?:hook_open|hook_close|closing_bridge)\b/i,   // cue-id patterns
  /\bb\d+_[a-z0-9_]+\b/i,                            // beat-id pattern b12_xxx
  /\bitem\d+_[a-z0-9]+\b/i,                          // item17_bouillon style beat ids
];
// production voice: sentences about the production itself
const VOICE_PATTERNS = [
  /\bthe episode uses\b/i,
  /\bwe could not\b/i,
  /\bno reviewed clip\b/i,
  /\bthis beat\b/i,
  /\bdesigned card\b/i,
  /\bevidence-led visual treatment\b/i,
  /\bkein(?:e)? geprüfte[rs]? Clip\b/i,
  /\bdiese Szene wird\b/i,
];

function checkVisibleText(text, where) {
  const t = String(text || "").trim();
  if (!t) return;
  for (const re of META_PATTERNS)
    if (re.test(t)) { errs.push(`${where}: META-VOCABULARY on screen — /${re.source}/ matched in "${t.slice(0, 120)}"`); return; }
  for (const re of VOICE_PATTERNS)
    if (re.test(t)) { errs.push(`${where}: PRODUCTION VOICE on screen — /${re.source}/ matched in "${t.slice(0, 120)}"`); return; }
  const n = norm(t);
  if (n.split(" ").length >= 8) {
    for (const p of productionStrings) {
      if (p.includes(n) || n.includes(p)) {
        errs.push(`${where}: VERBATIM PRODUCTION TEXT on screen — visible string matches final.json/review.json metadata: "${t.slice(0, 120)}"`);
        return;
      }
    }
  }
}

// ---------- 3. HTML text nodes + referenced local SVGs ----------
const stripTags = (html) => html
  .replace(/<script[\s\S]*?<\/script>/gi, " ")
  .replace(/<style[\s\S]*?<\/style>/gi, " ")
  .replace(/<!--[\s\S]*?-->/g, " ");

function svgChecks(svgPath, where) {
  let svg; try { svg = fs.readFileSync(svgPath, "utf8"); } catch { return; }
  const vbW = (() => { const m = svg.match(/viewBox="\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+[\d.]+\s*"/); return m ? parseFloat(m[1]) : (svg.match(/\bwidth="(\d+)/) ? parseFloat(svg.match(/\bwidth="(\d+)/)[1]) : null); })();
  const textRe = /<text([^>]*)>([\s\S]*?)<\/text>/gi;
  let m;
  while ((m = textRe.exec(svg))) {
    const attrs = m[1];
    const content = m[2].replace(/<[^>]+>/g, "").trim();
    checkVisibleText(content, `${where} → ${path.basename(svgPath)} <text>`);
    // SVG TEXT OVERFLOW HEURISTIC (documented heuristic: chars × font-size × 0.6 avg glyph width)
    if (vbW) {
      const fsM = attrs.match(/font-size="?([\d.]+)/);
      const xM = attrs.match(/\bx="?([\d.]+)/);
      const fsz = fsM ? parseFloat(fsM[1]) : 16;
      const x = xM ? parseFloat(xM[1]) : 0;
      const estW = content.length * fsz * 0.6;
      if (x + estW > vbW * 1.02)
        errs.push(`${where} → ${path.basename(svgPath)}: SVG TEXT OVERFLOW (heuristic) — "${content.slice(0, 60)}" est ${Math.round(estW)}px from x=${x} exceeds viewBox width ${vbW}`);
    }
  }
}

if (fs.existsSync(chaptersDir)) {
  for (const ch of fs.readdirSync(chaptersDir, { withFileTypes: true }).filter(d => d.isDirectory())) {
    const htmlP = path.join(chaptersDir, ch.name, "index.html");
    if (!fs.existsSync(htmlP)) continue;
    const raw = fs.readFileSync(htmlP, "utf8");
    // caption bars (cc-bar/cc-text) are verbatim transcript renderings of the SPOKEN narration —
    // they trace to the audio, not to production metadata, and the narrator legitimately may say
    // words like "rejected". Exclude them from the meta-vocab scan (they are covered by the
    // caption-overlap gate + audit_text spellcheck instead).
    const body = stripTags(raw).replace(/<div class="cc-bar"[\s\S]*?<\/div><\/div>/g, " ");
    // visible text nodes: text between tags
    const nodeRe = />([^<>{}]+)</g;
    let m;
    while ((m = nodeRe.exec(body))) {
      const t = m[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').trim();
      if (t.length < 3) continue;
      checkVisibleText(t, `${ch.name}/index.html`);
    }
    // referenced local SVGs
    // Any LOCAL svg reference, not just assets/brand/branding-rooted ones: an SVG parked under
    // images/ or media/ renders exactly the same text on screen, and restricting the scan to
    // three directory names meant those files were never opened and their meta-prose/overflow
    // never checked. Remote and inline-data references are skipped (nothing local to read); the
    // ROOT containment check below still governs what actually gets opened.
    const svgRefs = new Set([...raw.matchAll(/(?:src|href)="((?!https?:|data:|\/\/)[^"]+\.svg)"|url\(['"]?((?!https?:|data:|\/\/)[^'")]+\.svg)['"]?\)/gi)]
      .map(x => (x[1] || x[2]).replace(/^(\.\.\/)+/, "")));
    for (const rel of svgRefs) {
      const abs = path.join(ROOT, rel);
      // Stripping only a LEADING "../" run (above) does not stop an embedded "../../" segment
      // elsewhere in the path (e.g. "assets/../../etc/passwd.svg") from escaping ROOT once
      // path.join normalizes it -- enforce real containment before ever reading the file.
      if (!(abs + path.sep).startsWith(ROOT + path.sep)) continue;
      if (fs.existsSync(abs)) svgChecks(abs, ch.name);
    }
  }
} else {
  errs.push(`chapters dir ${chaptersDir} does not exist`);
}

// ---------- 4. data.mjs viewer-facing copy fields (Fix 7: copy-field hygiene) ----------
const dataP = path.join(ROOT, "build", "data.mjs");
if (fs.existsSync(dataP)) {
  const src = fs.readFileSync(dataP, "utf8");
  // copy fields the generator renders on screen
  const copyRe = /\b(orgDetail|sub|store|caption|copy|line1|line2|title|desc|body|quote)\s*:\s*(["'`])((?:\\\2|(?!\2).)*)\2/g;
  let m;
  while ((m = copyRe.exec(src))) checkVisibleText(m[3], `data.mjs field "${m[1]}"`);
  // duplicate-key lint within a single object literal (the introTeaser-defined-twice bug):
  // brace-depth scanner over the source text; string/template contents are blanked first.
  const blanked = src
    .replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g, (s) => s[0] + " ".repeat(s.length - 2) + s[0])
    .replace(/\/\/[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, " "));
  const stack = [new Map()];
  const keyRe = /([A-Za-z_$][\w$]*)\s*:/y;
  for (let i = 0; i < blanked.length; i++) {
    const c = blanked[i];
    if (c === "{") stack.push(new Map());
    else if (c === "}") { if (stack.length > 1) stack.pop(); }
    else if (/[A-Za-z_$]/.test(c) && (i === 0 || /[\s,{(]/.test(blanked[i - 1]))) {
      keyRe.lastIndex = i;
      const km = keyRe.exec(blanked);
      if (km) {
        const cur = stack[stack.length - 1];
        const line = blanked.slice(0, i).split("\n").length;
        if (cur.has(km[1]))
          errs.push(`data.mjs: DUPLICATE KEY "${km[1]}" in the same object literal (lines ${cur.get(km[1])} and ${line}) — the later definition silently wins (introTeaser-defined-twice bug class)`);
        else cur.set(km[1], line);
        i += km[1].length - 1;
      }
    }
  }
}

if (errs.length) {
  for (const e of errs) console.error("  ✘ PROSE FAIL: " + e);
  console.error(`\n✘ ${errs.length} placeholder/meta-prose violation(s) — production metadata must NEVER be viewer-visible.`);
  process.exit(1);
}
console.log("✓ prose gate: no meta-vocabulary, production voice, verbatim metadata, SVG overflow, or duplicate data.mjs keys");
