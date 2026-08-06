#!/usr/bin/env node
// EPISODE BRIEFING — PRODUCTION_MASTER.md §2 step 0.5. Run (and READ) before storyboarding.
// Prints the FULL live arsenal — keys, asset libraries, card catalog, skills, effect
// vocabularies, rules pointers — so nothing is under-utilised at storyboard time.
// Usage: npm run briefing
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("briefing.mjs");

const ROOT = process.cwd();
const list = (dir, exts = null, max = 60) => {
  const p = path.join(ROOT, dir);
  if (!fs.existsSync(p)) return [];
  const all = fs.readdirSync(p).filter(f => !exts || exts.some(e => f.toLowerCase().endsWith(e)));
  const items = all.slice(0, max);
  if (all.length > max) items.truncated = all.length - max;
  return items;
};
const H = (t) => console.log(`\n━━━ ${t} ━━━`);

// PRODUCTION MODE GATE (2026-07-13 dual-agent workflow): briefing is the first pipeline tool an
// episode touches, so it enforces the mode stop — no build/production_mode.json, no briefing.
// The agent must ASK THE USER which mode at production start; this is a hard artifact gate.
{
  const mp = path.join(ROOT, "build", "production_mode.json");
  if (!fs.existsSync(mp)) {
    console.error("✘ BRIEFING REFUSED: no build/production_mode.json — the production-mode declaration is the");
    console.error("  FIRST user-facing stop of every episode (PRODUCTION_MASTER §0). ASK THE USER which mode:");
    console.error("    claude-only  — Claude runs pipeline; NanoBanana prompts handed to user (STOP #1)");
    console.error("    codex-only   — Codex runs pipeline; GPT Image 2.0 generates images (gates unchanged)");
    console.error("    claude+codex — either agent, cross-agent resume; Codex generates images");
    console.error("  then: npm run mode -- <mode> --episode EPxxx");
    process.exit(1);
  }
  try {
    const m = JSON.parse(fs.readFileSync(mp, "utf8"));
    if (!m.mode || !m.episode || !m.declaredAt) {
      console.error("✘ BRIEFING REFUSED: build/production_mode.json is missing mode/episode/declaredAt — a malformed");
      console.error("  mode declaration does not satisfy the hard artifact gate. Re-run: npm run mode -- <mode> --episode EPxxx");
      process.exit(1);
    }
    console.log(`PRODUCTION MODE: ${m.mode} (episode ${m.episode}, declared ${m.declaredAt}${m.switchedFrom ? `, switched from ${m.switchedFrom}` : ""})`);
  } catch { console.error("✘ production_mode.json unreadable"); process.exit(1); }
}
// WEIGHTED CHANNEL PROFILE (2026-07-13 architecture upgrade, doc §3 P1): briefing authors the
// template when missing; storyboard.mjs hard-requires the completed file at draft. Per-project,
// NOT synced — the SCHEMA is shared (build/schemas/channel_profile.schema.json), the data is
// each channel's own audience model.
{
  const intDir = path.join(ROOT, "build", "intelligence");
  const cpPath = path.join(intDir, "channel_profile.json");
  if (!fs.existsSync(cpPath)) {
    fs.mkdirSync(intDir, { recursive: true });
    fs.writeFileSync(cpPath + ".template", JSON.stringify({
      _template: "AGENT: complete every field from REAL evidence, rename to channel_profile.json. storyboard.mjs refuses drafts without it (confidence>=0.6, evidence[] substantive). Schema: build/schemas/channel_profile.schema.json",
      primary_niche: null, format: null,
      profile_mix: { explainer: null, documentary: null, listicle_senior: null },
      audience: { age_range: null, knowledge_level: null, region: null, language: null, reading_speed: null, visual_sensitivity: null },
      editorial: { authority_level: null, evidence_burden: null, sensationalism: null, visual_density: null },
      confidence: null, evidence: [],
    }, null, 2) + "\n");
    console.error(`⚠ NO build/intelligence/channel_profile.json — template written to channel_profile.json.template.`);
    console.error(`  Complete it from real signals (script terminology, host framing, competitor set) BEFORE storyboarding — storyboard.mjs hard-fails without it.`);
  }
}

console.log(`EPISODE BRIEFING — ${path.basename(ROOT)} — ${new Date().toISOString().slice(0, 10)}`);
console.log("Storyboard against THIS inventory. Anything listed here that fits a beat and");
console.log("goes unused must be a deliberate choice, not ignorance. (master §2.0.5)");

H("API SOURCES (keys in .env — all verified sources)");
const env = fs.existsSync(path.join(ROOT, ".env")) ? fs.readFileSync(path.join(ROOT, ".env"), "utf8") : "";
/* Provider inventory is single-sourced from build/config/provider_registry.json. */
// Key names come from provider_registry.json and are interpolated into a RegExp, so they must be
// escaped (2026-08-06): an unescaped '.' in a key like "API.KEY" is a wildcard, and "APIXKEY=..."
// in .env would then satisfy the presence test -- a genuinely missing credential reported READY.
const escapeRe = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
for (const provider of JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/provider_registry.json"), "utf8")).providers) {
  const missing = provider.keys.filter(key => !new RegExp(`^${escapeRe(key)}=.+$`, "m").test(env) || new RegExp(`^${escapeRe(key)}=PENDING\\s*$`, "m").test(env));
  const state = missing.length ? (provider.required ? "MISSING/REQUIRED" : "PENDING/OPTIONAL") : "READY";
  console.log(`  ${state}  ${provider.name} - ${provider.capabilities.join(", ")} (${provider.route})${missing.length ? `; missing ${missing.join(", ")}` : ""}`);
}
console.log("  Connectivity is mandatory: npm run media:preflight. Key presence alone never proves a search ran.");

H("STYLE PROFILE (select BEFORE storyboarding — build/style_profiles/)");
for (const f of list("build/style_profiles", [".json"])) {
  try {
    const prof = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "style_profiles", f), "utf8"));
    console.log(`  ${prof.id.padEnd(18)} cuts/min=${(prof.pacing?.cutsPerMinute || []).join("-")}  hook<=${prof.hook?.coldOpenMaxSec}s  — detect: ${(prof.detect || []).slice(0, 2).join(" | ")}`);
  } catch (error) {
    // Was a bare `catch {}`: a corrupt profile simply vanished from the briefing, so the agent
    // picked from a silently-shortened list and only discovered the file was unusable much later,
    // at storyboard.mjs's hard failure. Briefing exists to report readiness -- say it out loud.
    console.log(`  ${f.padEnd(18)} ⚠ UNUSABLE — ${error.message} (storyboard.mjs will hard-fail if this profile is selected)`);
  }
}
console.log("  Detect the format/audience from the script if unstated; the storyboard MUST declare");
console.log("  styleProfile (storyboard.mjs rejects drafts without one). A competitor EDIT_DNA in");
console.log("  briefs/ overrides profile numbers — study one with: npm run study -- <url> --video");
console.log("  Context-first flow: define intent/must-show/must-avoid and exact media type; inventory owned media; query every capable provider in the tier; independently compare/reject; descend one rung only after an attested miss; generate last.");
console.log("  Pexels, Pixabay, and Unsplash are compared together for stock images. Historical, open-media, logo, and audio tiers likewise use every configured capable provider, never the first result from one API.");

H("ASSET LIBRARIES (reuse FIRST — never re-fetch what we own)");
for (const [dir, label] of [
  ["assets/history", "unified API selections/review evidence"], ["assets/library", "reviewed user-owned reusable media"], ["assets/cutouts", "verified rgba cutouts"],
  ["assets/cutouts/logos", "brand logos"], ["assets/nano", "episode AI cutouts"],
  ["assets/generated", "AI-generated images, last-resort tier (generated_image_profile.json)"], ["assets/openmedia", "open-license web media (tier 4b)"],
  ["assets/bgm", "BGM tracks"], ["assets/sfx", "SFX"], ["assets/fonts", "fonts"], ["fonts", "fonts (root)"],
]) {
  const items = list(dir, [".mp4", ".jpg", ".png", ".mp3", ".wav", ".ttf", ".woff2"]);
  if (items.length) console.log(`  ${dir} (${items.length}${items.truncated ? ` shown, +${items.truncated} more not listed` : ""}): ${items.join(", ")}`);
}

H("CARD CATALOG + ZONES (frame.md is the design spec; geometry = audited truth)");
const geoPath = path.join(ROOT, "build", "audit_geometry.json");
if (fs.existsSync(geoPath)) {
  const g = JSON.parse(fs.readFileSync(geoPath, "utf8"));
  console.log(`  audited card types: ${Object.keys(g.types || {}).join(", ") || "(stub — derive from frame.md!)"}`);
  console.log(`  full-frame takeovers: ${(g.fullFrame || []).join(", ")}`);
}
for (const f of ["brand/frame.md", "branding/frame.md"])
  if (fs.existsSync(path.join(ROOT, f))) console.log(`  design spec: ${f} — READ IT (palette, typography, card specs)`);

H("SKILLS (invoke per master §14 map — first choice always)");
console.log("  /hyperframes (route) · /hyperframes-creative (storyboard: house-style + video-composition");
console.log("  density, episode identity §10a) · /hyperframes-core (contract) · /hyperframes-animation");
console.log("  (rules/blueprints/adapters — hero moment §10b) · /hyperframes-keyframes (FLIP/paths/masks/");
console.log("  SVG-morph/3D — MANDATORY for keyframe work) · /hyperframes-media (audio engine, transcribe");
console.log("  --model!) · /hyperframes-cli (--json, snapshot smoke) · /hyperframes-registry (add blocks)");
const at = [path.join(ROOT, ".agents", "skills", "animate-text"), path.join(os.homedir(), ".claude", "skills", "animate-text")].find(p => fs.existsSync(p));
if (at) {
  const specs = list(path.relative(ROOT, path.join(at, "assets", "specs")), [".json"], 40).map(f => f.replace(".json", ""));
  console.log(`  /animate-text — ${specs.length || 24} named text effects${specs.length ? ": " + specs.join(", ") : ""}`);
}

H("MOTION ARSENAL (master §10 — rotate widely, ≥1 hero moment §10b)");
console.log("  Core cards + expansion: SVG draw-on diagrams, magnifier callout, split do/don't, checklist,");
console.log("  odometer rolls, timeline ribbon, map pins, karaoke keyword (transcript-synced), Ken Burns");
console.log("  photos, parallax cutouts, comparison bars/donuts, ticker. Registry (npx hyperframes add):");
console.log("  news-ticker, lt-* lower thirds, motion-blur, vignette, shimmer-sweep, morph-text,");
console.log("  texture-mask-text, data-chart, us-map*/world-map, flowchart, logo-outro, 15+ caption styles.");
// P2e fix (2026-07-27): this used to hardcode an absolute machine-specific path outside this
// repo, breaking on any other machine/user. TRANSITIONS_LIBRARY_PATH env var makes it configurable
// per-environment; the hint degrades gracefully instead of asserting a path that may not exist.
console.log(`  Transitions library: ${process.env.TRANSITIONS_LIBRARY_PATH || "(set TRANSITIONS_LIBRARY_PATH to surface this hint)"} (reskin, don't rebuild)`);

H("HARD RULES CHECKPOINTS (full text: PRODUCTION_MASTER.md)");
console.log("  §4 RETENTION/AVD #1: NO looping b-roll (audit-enforced) · hook ≤30s strictest (each visual");
console.log("  once, interrupt <25s, sign-off before build) · floors are minimums · ≥2 events/beat");
console.log("  §5 zones/no-overlap (audited) · §6 cutout QA + chroma-green prompts · §7 sourcing hierarchy");
console.log("  §8 gates: audit --full + snapshot smoke before render · §10a episode identity (theme/season)");
console.log("  §14 first choice always — degradations flagged in cue plan + state, never silent");

H("LESSONS (read BOTH files fully before storyboarding)");
for (const [file, label] of [["SUITE_LESSONS.md", "suite-wide"], ["LESSONS.md", "channel-local"]]) {
  const p = path.join(ROOT, file);
  if (fs.existsSync(p)) {
    const lines = fs.readFileSync(p, "utf8").split("\n").filter(l => l.startsWith("- ["));
    console.log(`  ${file} (${label}, ${lines.length} entries) — last 5:`);
    console.log(lines.length ? lines.slice(-5).map(l => "  " + l).join("\n") : "  (none yet)");
  } else console.log(`  (no ${file} yet)`);
}

console.log("\n✔ Briefing complete. Storyboard may begin — cue plan must open with the episode-identity");
console.log("  decision (§10a) and the hook sign-off (§4).");

// P2f fix (2026-07-27): S07's EXECUTION_MAP evidence was "stdout-read-by-agent" -- unverifiable,
// since nothing captures whether the agent actually ran (and read) this stage versus merely
// claiming to have. A real stamp file gives S08+ something checkable.
try {
  fs.writeFileSync(path.join(ROOT, "build", "briefing_ack.json"),
    `${JSON.stringify({ ranAt: new Date().toISOString() }, null, 2)}\n`);
} catch (e) {
  console.error(`⚠ Could not write build/briefing_ack.json (${e.message}) — S08+ evidence checks for this stamp will not find it.`);
}
