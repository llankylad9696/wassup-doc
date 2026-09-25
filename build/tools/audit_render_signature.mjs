#!/usr/bin/env node
// Render-signature audit — Phase 4 (2026-07-21, TwelveLabs competitor-parity gate). Measures
// episode-wide cut rhythm and pacing, rejects renderer-owned automatic accents/transitions, and
// binds any rendered catalog transition to its current authored storyboard decision and policy.
// Usage: node build/tools/audit_render_signature.mjs videos/EPxxx/chapters
import fs from "node:fs";
import path from "node:path";
import {catalogItemPolicyStatus, validateAuthoredCatalogTransition} from "./lib/hyperframes_catalog.mjs";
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
// Renderer-owned accents are categorically disabled. Storyboard-authored catalog transitions
// are checked separately against their exact item, reason, and channel policy.
const ACCENT_BUDGET = { radialblur: 0, lightleak: 0, glitch: 0, whippan: 0, total: 0 };
const PROFILE = path.join(ROOT, "build", "config", "render_signature_profile.json");
function loadProfile() {
  if (!fs.existsSync(PROFILE)) return { CUT_PACING: DEFAULT_CUT_PACING };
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
  const CUT_PACING = {...DEFAULT_CUT_PACING};
  for (const key of Object.keys(DEFAULT_CUT_PACING)) {
    const n = positive(doc.cutPacing?.[key], `cutPacing.${key}`);
    if (n !== null) CUT_PACING[key] = n;
  }
  // An unknown key is a typo, and a typo in a ceiling file is a silently-unenforced ceiling.
  for (const key of Object.keys(doc.cutPacing || {})) if (!(key in DEFAULT_CUT_PACING)) throw new Error(`build/config/render_signature_profile.json cutPacing.${key} is not a recognised ceiling`);
  return { CUT_PACING };
}
const { CUT_PACING } = loadProfile();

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

// ---- 2. Reject renderer-owned accent layers and match authored catalog transitions to the
// actual rendered chapter markup. HTML is the authority for emitted transitions; final.json is
// the authoring authority for item, reason, and policy.
if (fs.existsSync(chaptersDir)) {
  const counts = { radialblur: 0, lightleak: 0, glitch: 0, whippan: 0 };
  const renderedTransitionIds = new Set();
  const chapterDirs = fs.readdirSync(chaptersDir).filter((d) => fs.existsSync(path.join(chaptersDir, d, "index.html")));
  if (!chapterDirs.length) fail(`chaptersDir "${chaptersDir}" exists but contains no chapter subdirectory with index.html -- cannot count rendered transition-accent firings`);
  for (const ch of chapterDirs) {
    const html = fs.readFileSync(path.join(chaptersDir, ch, "index.html"), "utf8");
    counts.radialblur += (html.match(/tl\.fromTo\('#accent-radialblur'/g) || []).length;
    counts.lightleak += (html.match(/tl\.fromTo\('#accent-lightleak'/g) || []).length;
    if (/accent-glitch|tl\.fromTo\('[^']+',\{x:-140\},\{x:0,duration:0\.22,ease:'power4\.out'\}|data-(?:auto|automatic)-transition/i.test(html)) fail(`${ch}: rendered a forbidden automatic transition accent or transition`);
    for (const match of html.matchAll(/data-transition-treatment=["']([^"']+)["']/g)) renderedTransitionIds.add(match[1].toLowerCase());
  }
  const total = counts.radialblur + counts.lightleak + counts.glitch + counts.whippan;
  for (const [kind, cap] of Object.entries(ACCENT_BUDGET)) {
    if (kind === "total") continue;
    if (counts[kind] > cap) fail(`renderer-owned ${kind} transition accent fired ${counts[kind]} times; the permitted automatic budget is ${cap}`);
  }
  if (total > ACCENT_BUDGET.total) {
    fail(`${total} total renderer-owned transition accents fired; the permitted automatic budget is ${ACCENT_BUDGET.total}`);
  }
  const storyboardPath = path.join(ROOT, "build", "storyboard", "final.json");
  const authoredTransitionIds = new Set();
  if (renderedTransitionIds.size && !fs.existsSync(storyboardPath)) fail("rendered transition markers exist but build/storyboard/final.json is missing");
  if (fs.existsSync(storyboardPath)) {
    const storyboard = JSON.parse(fs.readFileSync(storyboardPath, "utf8"));
    const catalogPath = path.join(ROOT, "build", "runtime", "maintenance", "hyperframes_catalog_index.json");
    const profilePath = path.join(ROOT, "build", "intelligence", "channel_profile.json");
    const catalog = fs.existsSync(catalogPath) ? JSON.parse(fs.readFileSync(catalogPath, "utf8")) : null;
    const profile = fs.existsSync(profilePath) ? JSON.parse(fs.readFileSync(profilePath, "utf8")) : null;
    for (const beat of storyboard.beats || []) {
      const transition = beat.transition || beat.media?.transition;
      const id = String(transition?.treatmentId || transition?.kind || beat.media?.transitionTreatmentId || "").toLowerCase();
      if (!id) continue;
      const reason = String(transition?.reason || beat.transitionReason || beat.creativeIntent?.transitionReason || beat.creativeIntent?.rationale || "").trim();
      if (reason.length < 24) fail(`storyboard transition ${id} on ${beat.id || "unknown beat"} lacks its required editorial seam reason`);
      if (!catalog?.items || !profile?.catalogPolicy) {
        fail(`storyboard transition ${id} cannot be checked without the current full catalog index and channel policy`);
        continue;
      }
      const item = catalog.items.find(row => String(row.id).toLowerCase() === id);
      if (!item) { fail(`storyboard transition ${id} is missing from the current full catalog`); continue; }
      const status = catalogItemPolicyStatus(item, profile.catalogPolicy);
      if (!status.allowed) { fail(`storyboard transition ${id} is excluded by the current channel catalogPolicy (${status.excludedBy})`); continue; }
      try { validateAuthoredCatalogTransition({item, policy: profile.catalogPolicy, reason, source: "storyboard"}); }
      catch (error) { fail(`storyboard transition ${id} is invalid: ${error.message}`); continue; }
      authoredTransitionIds.add(id);
    }
  }
  for (const id of renderedTransitionIds) if (!authoredTransitionIds.has(id)) fail(`rendered transition ${id} has no permitted authored storyboard decision`);
  for (const id of authoredTransitionIds) if (!renderedTransitionIds.has(id)) fail(`authored storyboard transition ${id} is absent from rendered chapters`);
  console.log(`  authored transitions: ${renderedTransitionIds.size} rendered ids matched ${authoredTransitionIds.size} policy-approved storyboard ids; renderer-owned accents/transitions 0 permitted`);
} else {
  fail(`chaptersDir "${chaptersDir}" does not exist — cannot count rendered transition-accent firings`);
}

console.log(ok ? "\n✔ RENDER SIGNATURE PASS" : "\n✘ RENDER SIGNATURE FAILURES — see above");
process.exit(ok ? 0 : 1);
