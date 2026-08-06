#!/usr/bin/env node
// Render-signature audit — Phase 4 (2026-07-21, TwelveLabs competitor-parity gate). Measures
// what audit_layout.mjs's per-clip static-hold cap cannot see: episode-wide cut rhythm
// (median shot length, cut frequency, cold-open pacing) and transition-accent firing volume,
// against the real, TwelveLabs-measured competitor ceilings in production/BRAND_SYSTEM.md's
// "Competitor-derived contract" and this session's fixed accent-budget redesign in gen.mjs
// (see build/analysis/TWELVELABS_COMPETITOR_ANALYSIS.md for the source numbers). These are
// ceilings, not floors or targets — they check that generated output does not exceed what the
// 5 reference channels were measured doing, never that it hits some ideal number.
// Usage: node build/tools/audit_render_signature.mjs videos/EPxxx/chapters
import fs from "node:fs";
import path from "node:path";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
verifyGateIntegrity("audit_render_signature.mjs");

const args = process.argv.slice(2);
const chaptersDir = args.find((a) => !a.startsWith("--"));
if (!chaptersDir) { console.error("usage: audit_render_signature.mjs <chaptersDir>"); process.exit(2); }
const ROOT = process.cwd();

// PORTABILITY (2026-08-06): these ceilings were measured from THIS channel's 5 reference videos,
// so they are channel data, not universal truth -- a finance or true-crime channel with a slower
// (or faster) house rhythm would have had to hand-edit this gated .mjs to ship. They now ship as
// documented DEFAULTS and can be overridden per channel by build/config/render_signature_profile.json
// (optional; absent = these defaults). The override is VALIDATED, not merged blindly: a file that
// exists but is unreadable/malformed/has a non-positive number is a hard FAIL, never a silent
// fall-back to the defaults -- an unparseable ceiling file must not quietly reinstate the ceilings
// the channel was trying to replace.
//
// Competitor-derived ceilings (production/BRAND_SYSTEM.md "Competitor-derived contract",
// 2026-07-20 TwelveLabs Pegasus analysis of 5 reference channels). Ceilings, not floors/targets.
const DEFAULT_CUT_PACING = {
  bodyMedianMaxSec: 4.2,   // measured range 1.8-4.2s; the upper bound is the ceiling to enforce
  coldOpenFloorSec: 1.2,   // fastest observed reference cold-open median; nothing may cut faster
  staticHoldMaxSec: 8.7,   // "no held static shot exceeds ~8.7s anywhere in any reference video"
};
// Fixed per-episode transition-accent budget (gen.mjs, 2026-07-21 redesign): 2 chapter-stinger-
// class firings (radial blur + light leak, each capped at 1) + 4 item-class firings (glitch +
// whip pan via ACCENT_ITEM_PICKS, capped at 2 each) = 6 total, regardless of episode length —
// matches BRAND_SYSTEM.md's qualitative "a handful of times per episode total" ceiling without
// claiming a false numeric precision the capped-at-10 TwelveLabs search-hit counts can't support.
const DEFAULT_ACCENT_BUDGET = { radialblur: 1, lightleak: 1, glitch: 2, whippan: 2, total: 6 };

const PROFILE = path.join(ROOT, "build", "config", "render_signature_profile.json");
function loadProfile() {
  if (!fs.existsSync(PROFILE)) return { CUT_PACING: DEFAULT_CUT_PACING, ACCENT_BUDGET: DEFAULT_ACCENT_BUDGET };
  let doc;
  try { doc = JSON.parse(fs.readFileSync(PROFILE, "utf8")); }
  catch (error) { throw new Error(`build/config/render_signature_profile.json exists but is unreadable (${error.message}) -- fix or delete it; a malformed ceiling override must not silently fall back to the built-in defaults it was written to replace`); }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new Error("build/config/render_signature_profile.json must be a JSON object");
  const positive = (value, where) => {
    if (value === undefined) return null; // key omitted -> keep the default for that key only
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`build/config/render_signature_profile.json ${where} must be a positive number, got ${JSON.stringify(value)}`);
    return n;
  };
  const CUT_PACING = {...DEFAULT_CUT_PACING}, ACCENT_BUDGET = {...DEFAULT_ACCENT_BUDGET};
  for (const key of Object.keys(DEFAULT_CUT_PACING)) {
    const n = positive(doc.cutPacing?.[key], `cutPacing.${key}`);
    if (n !== null) CUT_PACING[key] = n;
  }
  for (const key of Object.keys(DEFAULT_ACCENT_BUDGET)) {
    const n = positive(doc.accentBudget?.[key], `accentBudget.${key}`);
    if (n !== null) ACCENT_BUDGET[key] = n;
  }
  // An unknown key is a typo, and a typo in a ceiling file is a silently-unenforced ceiling.
  for (const key of Object.keys(doc.cutPacing || {})) if (!(key in DEFAULT_CUT_PACING)) throw new Error(`build/config/render_signature_profile.json cutPacing.${key} is not a recognised ceiling`);
  for (const key of Object.keys(doc.accentBudget || {})) if (!(key in DEFAULT_ACCENT_BUDGET)) throw new Error(`build/config/render_signature_profile.json accentBudget.${key} is not a recognised budget`);
  return { CUT_PACING, ACCENT_BUDGET };
}
const { CUT_PACING, ACCENT_BUDGET } = loadProfile();

let ok = true;
const fail = (msg) => { ok = false; console.error(`✘ RENDER SIGNATURE FAIL: ${msg}`); };

// ---- 1. Cut pacing / cold-open pacing, from the locked, compiled scene graph — the same
// authoritative per-beat timing storyboard.mjs/validate_storyboard.mjs already trust. Not
// re-derived from rendered HTML, which has no reliable declarative per-shot boundary of its own.
const compiledPath = path.join(ROOT, "build", "storyboard_compiled.json");
if (!fs.existsSync(compiledPath)) {
  fail(`build/storyboard_compiled.json is missing — cannot measure cut pacing without the compiled scene graph`);
} else {
  const compiled = JSON.parse(fs.readFileSync(compiledPath, "utf8"));
  const rows = Array.isArray(compiled.mediaRows) ? compiled.mediaRows : [];
  if (!rows.length) {
    fail(`build/storyboard_compiled.json has no mediaRows — cannot measure cut pacing`);
  } else {
    // DeepSeek sweep fix (2026-08-05): this used to trust timelineStartSec/timelineEndSec were
    // always finite numbers. A missing/non-numeric field silently produced NaN, and every downstream
    // comparison (bodyMedian > ceiling, d > staticHoldMaxSec) is false for NaN -- a real pacing
    // violation would pass the gate silently instead of failing loud, the exact "fail closed, never
    // silently pass" violation this file's own suite exists to prevent elsewhere.
    const durOf = (r) => {
      const d = Number(r.timelineEndSec) - Number(r.timelineStartSec);
      if (!Number.isFinite(d)) fail(`beat "${r.beatId || "(unknown)"}" has a non-numeric timelineStartSec/timelineEndSec -- cannot measure its duration`);
      else if (d < 0) fail(`beat "${r.beatId || "(unknown)"}" has timelineEndSec before timelineStartSec (negative duration) -- corrupt compiled storyboard row`);
      return d;
    };
    const coldOpen = rows.filter((r) => /^hook/i.test(r.beatId || ""));
    const body = rows.filter((r) => !/^hook/i.test(r.beatId || ""));
    const median = (arr) => {
      const s = arr.slice().sort((a, b) => a - b), n = s.length;
      return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null;
    };
    const bodyMedian = median(body.map(durOf));
    if (bodyMedian != null && bodyMedian > CUT_PACING.bodyMedianMaxSec) {
      fail(`body-section median shot length ${bodyMedian.toFixed(2)}s exceeds the competitor ceiling ${CUT_PACING.bodyMedianMaxSec}s (production/BRAND_SYSTEM.md cut pacing) — the episode holds shots noticeably longer than any of the 5 reference channels`);
    }
    const coldOpenMedian = median(coldOpen.map(durOf));
    if (coldOpenMedian != null && coldOpenMedian < CUT_PACING.coldOpenFloorSec) {
      fail(`cold-open median shot length ${coldOpenMedian.toFixed(2)}s is faster than the fastest observed reference cold open (${CUT_PACING.coldOpenFloorSec}s) — cuts are firing faster than any measured competitor, likely a pacing/authoring bug rather than a deliberate choice`);
    }
    // "no held STATIC shot" — a playing video clip is not static regardless of its allocation
    // window, so this ceiling only applies to image/designed rows. It also intentionally checks
    // the PRE-split compiled-storyboard window, not the post-render element list: gen.mjs's
    // emitStillShowcase already auto-splits any image/designed hold above BROLL_HOLD_MAX(7.5s)/
    // DESIGNED_HOLD_MAX(12s) into sequenced sub-cards on the same source asset (no re-sourcing
    // needed), so a long allocation here is a signal that the split path is doing real work, not
    // necessarily a defect on its own — but it's still worth surfacing so authors know which
    // beats depend on it, and it stays a hard FAIL because BROLL_HOLD_MAX/DESIGNED_HOLD_MAX were
    // never derived from this specific 8.7s competitor number and shouldn't be assumed to satisfy
    // it without a real post-render check (audit_layout.mjs's GATE 2O/2S already verify the
    // rendered chapter HTML directly for the segment-level cap; this is a second, independent
    // pre-render signal at the authoring layer, same defense-in-depth pattern as the rest of the
    // suite).
    for (const r of rows.filter((row) => row.mediaType !== "video")) {
      const d = durOf(r);
      if (d > CUT_PACING.staticHoldMaxSec) {
        fail(`beat "${r.beatId}" (${r.file || "designed"}, ${r.mediaType}) holds for ${d.toFixed(2)}s, exceeding the ${CUT_PACING.staticHoldMaxSec}s static-hold ceiling observed across all 5 reference channels combined — confirm gen.mjs's auto-split (emitStillShowcase) actually applies to this beat post-render`);
      }
    }
    const staticDurs = rows.filter((row) => row.mediaType !== "video").map(durOf);
    console.log(`  cut pacing: body median ${bodyMedian?.toFixed(2) ?? "n/a"}s (ceiling ${CUT_PACING.bodyMedianMaxSec}s), cold-open median ${coldOpenMedian?.toFixed(2) ?? "n/a"}s (floor ${CUT_PACING.coldOpenFloorSec}s), longest static hold ${staticDurs.length ? Math.max(...staticDurs).toFixed(2) : "n/a"}s (ceiling ${CUT_PACING.staticHoldMaxSec}s)`);
  }
}

// ---- 2. Transition-accent firing volume, from the actual rendered chapter markup. Accents are
// imperative GSAP timeline pushes in gen.mjs, not declarative .clip elements, so they never
// appear in build/render_plan.json's data-start/data-duration element scan — this is the one
// place in the suite where scanning generated HTML directly is the correct source, not a
// fallback.
if (fs.existsSync(chaptersDir)) {
  const counts = { radialblur: 0, lightleak: 0, glitch: 0, whippan: 0 };
  const chapterDirs = fs.readdirSync(chaptersDir).filter((d) => fs.existsSync(path.join(chaptersDir, d, "index.html")));
  if (!chapterDirs.length) fail(`chaptersDir "${chaptersDir}" exists but contains no chapter subdirectory with index.html -- cannot count rendered transition-accent firings`);
  for (const ch of chapterDirs) {
    const html = fs.readFileSync(path.join(chaptersDir, ch, "index.html"), "utf8");
    counts.radialblur += (html.match(/tl\.fromTo\('#accent-radialblur'/g) || []).length;
    counts.lightleak += (html.match(/tl\.fromTo\('#accent-lightleak'/g) || []).length;
    // glitch fires 6 tweens per call (gen.mjs's accentGlitch steps: [[0,0,0],[0.03,1,-6],...,
    // [0.18,0,0]]) -- the FIRST step [0,0,0] is NOT unique: the LAST step [0.18,0,0] emits the
    // identical string {opacity:0,x:0,duration:0.001}, so matching on it double-counted every
    // real call (confirmed live: 2 real accentGlitch() calls -> 4 regex matches). The second step
    // {opacity:1,x:-6,...} is the one truly-unique-per-burst keyframe -- match that instead.
    counts.glitch += (html.match(/tl\.to\('#accent-glitch',\{opacity:1,x:-6,duration:0\.001\}/g) || []).length;
    counts.whippan += (html.match(/tl\.fromTo\('[^']+',\{x:-140\},\{x:0,duration:0\.22,ease:'power4\.out'\}/g) || []).length;
  }
  const total = counts.radialblur + counts.lightleak + counts.glitch + counts.whippan;
  for (const [kind, cap] of Object.entries(ACCENT_BUDGET)) {
    if (kind === "total") continue;
    if (counts[kind] > cap) fail(`${kind} transition accent fired ${counts[kind]} times across the episode, exceeding the fixed per-episode budget of ${cap} (gen.mjs's ACCENT_ITEM_PICKS / chapter-stinger design)`);
  }
  if (total > ACCENT_BUDGET.total) {
    fail(`${total} total transition-accent firings across the episode exceeds the fixed budget of ${ACCENT_BUDGET.total} — production/BRAND_SYSTEM.md's "a handful of times per episode total, never a default/constant cut idiom"`);
  }
  console.log(`  transition accents: radial-blur ${counts.radialblur}/${ACCENT_BUDGET.radialblur}, light-leak ${counts.lightleak}/${ACCENT_BUDGET.lightleak}, glitch ${counts.glitch}/${ACCENT_BUDGET.glitch}, whip-pan ${counts.whippan}/${ACCENT_BUDGET.whippan}, total ${total}/${ACCENT_BUDGET.total}`);
} else {
  fail(`chaptersDir "${chaptersDir}" does not exist — cannot count rendered transition-accent firings`);
}

console.log(ok ? "\n✔ RENDER SIGNATURE PASS" : "\n✘ RENDER SIGNATURE FAILURES — see above");
process.exit(ok ? 0 : 1);
