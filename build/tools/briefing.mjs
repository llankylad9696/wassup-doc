#!/usr/bin/env node
// S07 EPISODE BRIEFING — emit the current production arsenal and write a durable acknowledgement.
// Normal production reaches this stage through the persistent supervisor. This tool validates
// the already-established episode mode/profile context; it does not introduce a human stop.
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

// PRODUCTION MODE CONTEXT
// `autopilot --watch` establishes the policy-defined mode during S01-S03. A standalone S07 run
// must therefore fail closed when that durable context is absent instead of inventing a mode or
// asking an operator to make a routine per-episode choice.
{
  const mp = path.join(ROOT, "build", "production_mode.json");
  if (!fs.existsSync(mp)) {
    console.error("✘ BRIEFING REFUSED: build/production_mode.json is missing.");
    console.error("  Normal production: npm.cmd run autopilot -- --watch");
    console.error("  Diagnostic/manual mode declaration: npm run mode -- <mode> --episode EPxxx");
    process.exit(1);
  }
  try {
    const m = JSON.parse(fs.readFileSync(mp, "utf8"));
    if (!m.mode || !m.episode || !m.declaredAt) {
      console.error("✘ BRIEFING REFUSED: build/production_mode.json is missing mode/episode/declaredAt.");
      console.error("  Resume through the canonical supervisor so startup state can be reconciled safely.");
      process.exit(1);
    }
    console.log(`PRODUCTION MODE: ${m.mode} (episode ${m.episode}, declared ${m.declaredAt}${m.switchedFrom ? `, switched from ${m.switchedFrom}` : ""})`);
  } catch {
    console.error("✘ production_mode.json unreadable");
    process.exit(1);
  }
}

// CHANNEL PROFILE CONTEXT
// Keep exactly one template authority. When the active profile is absent, surface the canonical
// template rather than maintaining a second hard-coded schema in this tool.
{
  const intDir = path.join(ROOT, "build", "intelligence");
  const cpPath = path.join(intDir, "channel_profile.json");
  const canonicalTemplate = path.join(intDir, "channel_profile.json.template");
  if (!fs.existsSync(cpPath)) {
    fs.mkdirSync(intDir, { recursive: true });
    if (!fs.existsSync(canonicalTemplate)) {
      console.error("✘ CHANNEL PROFILE TEMPLATE MISSING: build/intelligence/channel_profile.json.template");
      process.exit(1);
    }
    console.error("⚠ NO build/intelligence/channel_profile.json — the canonical template is available at:");
    console.error("  build/intelligence/channel_profile.json.template");
    console.error("  Complete the profile from real channel/project evidence before stages that require it.");
  }
}

console.log(`EPISODE BRIEFING — ${path.basename(ROOT)} — ${new Date().toISOString().slice(0, 10)}`);
console.log("Use this inventory when authoring the media plan and later storyboard. Reuse valid owned");
console.log("evidence first; any suitable listed capability left unused should be a deliberate choice.");

H("API SOURCES (credential presence only; connectivity is proven separately)");
const env = fs.existsSync(path.join(ROOT, ".env")) ? fs.readFileSync(path.join(ROOT, ".env"), "utf8") : "";
const escapeRe = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
for (const provider of JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/provider_registry.json"), "utf8")).providers) {
  const missing = provider.keys.filter(key => !new RegExp(`^${escapeRe(key)}=.+$`, "m").test(env) || new RegExp(`^${escapeRe(key)}=PENDING\\s*$`, "m").test(env));
  const state = missing.length ? (provider.required ? "MISSING/REQUIRED" : "PENDING/OPTIONAL") : "READY";
  console.log(`  ${state}  ${provider.name} - ${provider.capabilities.join(", ")} (${provider.route})${missing.length ? `; missing ${missing.join(", ")}` : ""}`);
}
console.log("  S08 media preflight proves connectivity/capability; key presence never proves a route works.");

H("STYLE PROFILES (build/style_profiles/)");
for (const f of list("build/style_profiles", [".json"])) {
  try {
    const prof = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "style_profiles", f), "utf8"));
    console.log(`  ${prof.id.padEnd(18)} cuts/min=${(prof.pacing?.cutsPerMinute || []).join("-")}  hook<=${prof.hook?.coldOpenMaxSec}s  — detect: ${(prof.detect || []).slice(0, 2).join(" | ")}`);
  } catch (error) {
    console.log(`  ${f.padEnd(18)} ⚠ UNUSABLE — ${error.message}`);
  }
}
console.log("  Runtime profile/strategy data should carry channel, niche, audience and format differences;");
console.log("  universal engine source must not be edited merely to start a different channel/project.");

H("ASSET LIBRARIES (reuse before reacquisition)");
for (const [dir, label] of [
  ["assets/history", "review evidence"], ["assets/library", "owned reusable media"], ["assets/cutouts", "verified cutouts"],
  ["assets/cutouts/logos", "logos"], ["assets/nano", "episode AI cutouts"], ["assets/generated", "generated residuals"],
  ["assets/openmedia", "open-license media"], ["assets/bgm", "BGM"], ["assets/sfx", "SFX"],
  ["assets/fonts", "fonts"], ["fonts", "fonts (root)"],
]) {
  const items = list(dir, [".mp4", ".jpg", ".png", ".mp3", ".wav", ".ttf", ".woff2"]);
  if (items.length) console.log(`  ${dir} — ${label} (${items.length}${items.truncated ? ` shown, +${items.truncated} more` : ""}): ${items.join(", ")}`);
}

H("CARD CATALOG + ZONES")
const geoPath = path.join(ROOT, "build", "audit_geometry.json");
if (fs.existsSync(geoPath)) {
  const g = JSON.parse(fs.readFileSync(geoPath, "utf8"));
  console.log(`  audited card types: ${Object.keys(g.types || {}).join(", ") || "(none)"}`);
  console.log(`  full-frame takeovers: ${(g.fullFrame || []).join(", ")}`);
}
for (const f of ["brand/frame.md", "branding/frame.md"])
  if (fs.existsSync(path.join(ROOT, f))) console.log(`  design spec: ${f}`);

H("SKILLS")
console.log("  /hyperframes · /hyperframes-creative · /hyperframes-core · /hyperframes-animation");
console.log("  /hyperframes-keyframes · /hyperframes-media · /hyperframes-cli · /hyperframes-registry");
const at = [path.join(ROOT, ".agents", "skills", "animate-text"), path.join(os.homedir(), ".claude", "skills", "animate-text")].find(p => fs.existsSync(p));
if (at) {
  const specs = list(path.relative(ROOT, path.join(at, "assets", "specs")), [".json"], 40).map(f => f.replace(".json", ""));
  console.log(`  /animate-text${specs.length ? ` — ${specs.join(", ")}` : ""}`);
}

H("MOTION / COMPOSITION ARSENAL")
console.log("  SVG diagrams · magnifier callouts · split comparisons · checklists · odometers · timelines");
console.log("  maps · transcript-synced keywords · Ken Burns · parallax cutouts · charts · tickers");
console.log(`  transitions library: ${process.env.TRANSITIONS_LIBRARY_PATH || "(optional; set TRANSITIONS_LIBRARY_PATH)"}`);

H("HARD RULES")
console.log("  No fabricated evidence · no provisional media application · no hidden broad recovery");
console.log("  Hash/provenance bind final assets · generated media is residual-only · deterministic gates decide");
console.log("  S21 converges in 1-3 reviews · S25 is supervisor-owned · S27 semantic QA precedes delivery");

H("LESSONS")
for (const [file, label] of [["SUITE_LESSONS.md", "suite-wide"], ["LESSONS.md", "channel-local"]]) {
  const p = path.join(ROOT, file);
  if (fs.existsSync(p)) {
    const lines = fs.readFileSync(p, "utf8").split("\n").filter(l => l.startsWith("- ["));
    console.log(`  ${file} (${label}, ${lines.length} entries) — last 5:`);
    console.log(lines.length ? lines.slice(-5).map(l => "  " + l).join("\n") : "  (none yet)");
  } else console.log(`  (no ${file} yet)`);
}

console.log("\n✔ S07 briefing complete. The supervisor may continue to S08; storyboard convergence occurs at S21.");

try {
  fs.writeFileSync(path.join(ROOT, "build", "briefing_ack.json"),
    `${JSON.stringify({ ranAt: new Date().toISOString() }, null, 2)}\n`);
} catch (e) {
  console.error(`⚠ Could not write build/briefing_ack.json (${e.message}) — downstream evidence checks will not find the S07 stamp.`);
}
