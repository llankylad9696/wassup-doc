#!/usr/bin/env node
// GEMINI KEY/MODEL STATUS REPORT (2026-07-30, user-directed: "track each and every single api key
// that we use to ensure it stays within limits"). Read-only, observational -- reads the same
// shared LocalAppData usage ledger that llm_rate_tracker.mjs writes on every real call, and the same
// per-model RPM/RPD ceilings llm_routing.json already
// carries. Prints, per (model, key) combo: current RPM window count, current RPD window count,
// how close each is to its ceiling, and how long since that key was last used on any model (the
// cooldown signal llm_client.mjs's combo ordering now uses). Never writes anything, never gates
// anything -- purely a status view for the user, same spirit as episode_metrics.mjs.
import fs from "node:fs";
import path from "node:path";
import { loadEnv, credential } from "./lib/env.mjs";
import { RPM_WINDOW_MS, RPD_WINDOW_MS, quotaBucketId, quotaUsagePath } from "./lib/llm_rate_tracker.mjs";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
verifyGateIntegrity("gemini_key_status.mjs");

const ROOT = process.cwd();
const env = loadEnv(ROOT);
const routing = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "config", "llm_routing.json"), "utf8"));
const limits = routing.geminiModelLimits || {};
const models = Object.keys(limits);

const keyNames = Object.keys(env)
  .filter((name) => /^GEMINI_API_KEY(_\d+)?$/.test(name))
  .sort((a, b) => (Number(a.split("_").pop()) || 1) - (Number(b.split("_").pop()) || 1))
  .filter((name) => credential(env, name));

const standardKeyNames = keyNames.filter((name) => credential(env, name).startsWith("AIza"));

const usageFile = quotaUsagePath(ROOT);
const usage = fs.existsSync(usageFile) ? JSON.parse(fs.readFileSync(usageFile, "utf8")) : { combos: {} };
const now = Date.now();

const bucketFor = (name) => {
  const suffix = name === "GEMINI_API_KEY" ? "" : name.slice("GEMINI_API_KEY".length);
  const explicit = env[`${name}_QUOTA_GROUP`] || env[`GEMINI_QUOTA_GROUP${suffix}`];
  return quotaBucketId(explicit || credential(env, name));
};

function entriesFor(model, keyIndex) {
  const bucket = bucketFor(keyNames[keyIndex]);
  const entries = [
    ...(usage.combos[`${model}::${keyIndex}`] || []),
    ...(usage.combos[`${model}::${keyIndex}::${bucket}`] || []),
  ];
  return entries.map((e) => (typeof e === "number" ? e : e.t));
}
function fmtAge(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "never used";
  const h = ms / 3_600_000;
  if (h < 1) return `${Math.round(ms / 60000)}m ago`;
  if (h < 48) return `${h.toFixed(1)}h ago`;
  return `${(h / 24).toFixed(1)}d ago`;
}

console.log(`Gemini key/model status -- ${keyNames.length} configured keys, ${models.length} rate-limited models\n`);
if (standardKeyNames.length) console.warn(`WARNING: ${standardKeyNames.length} configured Gemini key(s) use the legacy standard-key format (${standardKeyNames.join(", ")}); Google documentation says standard keys will be rejected in September 2026. Migrate them to restricted authorization keys before then.`);

let mostRecentPerKey = new Array(keyNames.length).fill(0);
for (const model of models) {
  const rpm = limits[model]?.rpm, rpd = limits[model]?.rpd;
  console.log(`## ${model}  (rpm ${rpm}, rpd ${rpd})`);
  for (let keyIndex = 0; keyIndex < keyNames.length; keyIndex++) {
    const ts = entriesFor(model, keyIndex);
    if (!ts.length) continue; // never called on this combo -- skip the noise, still counted idle below
    const withinDay = ts.filter((t) => now - t < RPD_WINDOW_MS);
    const withinMinute = withinDay.filter((t) => now - t < RPM_WINDOW_MS);
    const last = ts.reduce((max, t) => (t > max ? t : max), 0);
    if (last > mostRecentPerKey[keyIndex]) mostRecentPerKey[keyIndex] = last;
    const rpdPct = rpd ? Math.round((withinDay.length / rpd) * 100) : 0;
    const flag = rpdPct >= 100 ? " ** OVER RPD" : rpdPct >= 90 ? " !! near RPD ceiling" : "";
    console.log(`  ${keyNames[keyIndex]}: rpd ${withinDay.length}/${rpd} (${rpdPct}%), rpm ${withinMinute.length}/${rpm}, last used ${fmtAge(now - last)}${flag}`);
  }
  console.log("");
}

console.log("## Key cooldown (most recent use on any rate-limited model tracked in llm_routing.json)");
for (let keyIndex = 0; keyIndex < keyNames.length; keyIndex++) {
  const last = mostRecentPerKey[keyIndex];
  const cooling = last && now - last < 24 * 60 * 60 * 1000;
  console.log(`  ${keyNames[keyIndex]}: ${fmtAge(last ? now - last : 0)}${cooling ? "  (< 24h -- still cooling)" : ""}`);
}
