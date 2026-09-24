#!/usr/bin/env node
// S07 EPISODE BRIEFING — emit the current production arsenal, resolve the channel's creative contract,
// and write a durable acknowledgement. Normal production reaches this stage through the persistent
// supervisor; this tool validates already-established episode/profile context and never adds a user stop.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {writeCreativeContract} from "./lib/creative_director.mjs";
verifyGateIntegrity("briefing.mjs");

const ROOT = process.cwd();
const CHANNEL_PROFILE = path.join(ROOT, "build", "intelligence", "channel_profile.json");
const CHANNEL_PROFILE_TEMPLATE = path.join(ROOT, "build", "intelligence", "channel_profile.json.template");
const CREATIVE_CONTRACT = path.join(ROOT, "build", "creative_contract.json");
const CHANNEL_CONFIG = path.join(ROOT, "production", "CHANNEL_PROFILE.md");
const FORMAT_DNA = path.join(ROOT, "production", "FORMAT_DNA.json");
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

// CHANNEL PROFILE + CREATIVE CONTRACT
// The profile carries project/channel/audience/format choices as runtime data. S07 resolves those inputs
// into one deterministic contract for downstream creative tools instead of baking Grocery/documentary
// assumptions into universal source. Unknown explicit styles fail closed; no silent default is allowed.
let resolvedCreativeContract = null;
{
  const intDir = path.join(ROOT, "build", "intelligence");
  if (!fs.existsSync(CHANNEL_PROFILE)) {
    fs.mkdirSync(intDir, { recursive: true });
    if (!fs.existsSync(CHANNEL_PROFILE_TEMPLATE)) {
      console.error("✘ CHANNEL PROFILE TEMPLATE MISSING: build/intelligence/channel_profile.json.template");
      process.exit(1);
    }
    console.error("✘ NO build/intelligence/channel_profile.json — canonical template:");
    console.error("  build/intelligence/channel_profile.json.template");
    console.error("  Complete the profile from real channel/project evidence before S07 can resolve creative behavior.");
    process.exit(1);
  }
  try {
    resolvedCreativeContract = writeCreativeContract(ROOT, CREATIVE_CONTRACT);
    console.log(`CREATIVE CONTRACT: ${resolvedCreativeContract.profiles.dominant} (${Object.entries(resolvedCreativeContract.profiles.mix).map(([id,w]) => `${id}=${w}`).join(", ")}) sha=${resolvedCreativeContract.contractSha256.slice(0,12)}`);
  } catch (error) {
    console.error(`✘ CREATIVE CONTRACT REFUSED: ${error.message}`);
    process.exit(1);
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
console.log("  Runtime profile/strategy data carries channel, niche, audience and format differences;");
console.log("  universal engine source must not be edited merely to start a different channel/project.");

H("RESOLVED CREATIVE CONTRACT")
console.log(`  dominant profile: ${resolvedCreativeContract.profiles.dominant}`);
console.log(`  pacing: ${(resolvedCreativeContract.pacing.cutsPerMinute || []).join("-")} cuts/min; hook <= ${resolvedCreativeContract.hook.coldOpenMaxSec}s; first payoff <= ${resolvedCreativeContract.hook.firstPayoffMaxSec}s`);
console.log(`  Foley: ${(resolvedCreativeContract.foley.densityPerMinute || []).join("-")}/min; transition guidance: ${resolvedCreativeContract.transitions.profileGuidance || resolvedCreativeContract.transitions.default}`);
console.log(`  CTA: ${resolvedCreativeContract.cta.end}`);
console.log(`  geography: ${resolvedCreativeContract.geography.rule}`);

let briefingPolicy;
try {
  const channelText = fs.readFileSync(CHANNEL_CONFIG, "utf8");
  const channel = channelText.match(/^[-*]\s*Name:\s*(.+?)\s*$/m)?.[1]?.trim();
  const profile = JSON.parse(fs.readFileSync(CHANNEL_PROFILE, "utf8"));
  const format = JSON.parse(fs.readFileSync(FORMAT_DNA, "utf8"));
  const audience = channelText.match(/^[-*]\s*Primary audience:\s*(.+?)\s*$/m)?.[1]?.trim() || profile.audience?.knowledge_level;
  const formatName = profile.format_id || profile.format || format.referenceClass;
  if (typeof channel !== "string" || !channel.trim() || typeof audience !== "string" || !audience.trim() || typeof formatName !== "string" || !formatName.trim()) {
    throw new Error("channel, audience and format are not all configured as non-empty strings");
  }
  briefingPolicy = { channel, audience, format: formatName, language: profile.audience?.language ?? null };
} catch (error) {
  console.error(`✘ BRIEFING REFUSED: could not resolve channel policy: ${error.message}`);
  process.exit(1);
}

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
    `${JSON.stringify({
      ranAt: new Date().toISOString(),
      creativeContractSha256: resolvedCreativeContract.contractSha256,
      dominantStyleProfile: resolvedCreativeContract.profiles.dominant,
      profileMix: resolvedCreativeContract.profiles.mix,
      policy: briefingPolicy,
    }, null, 2)}\n`);
} catch (e) {
  console.error(`⚠ Could not write build/briefing_ack.json (${e.message}) — downstream evidence checks will not find the S07 stamp.`);
}
