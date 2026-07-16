#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {flattenedQueries, validateSearchPasses} from "./lib/sourcing_policy.mjs";

const ROOT = process.cwd();
const args = process.argv.slice(2);
const value = flag => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : ""; };
const PLAN = path.resolve(ROOT, value("--plan") || "build/media_plan.json");
const REGISTRY = path.join(ROOT, "build", "config", "provider_registry.json");
const API_TIERS = new Set(["historical-api", "open-media-api", "stock-api", "logo-api"]);
const TERMINAL_OUTCOMES = new Set(["selected", "generated-selected", "designed-selected", "owned-selected"]);
const substantive = (input, length) => typeof input === "string" && input.trim().length >= length;

verifyGateIntegrity("validate_media_plan.mjs");
if (!fs.existsSync(PLAN)) throw new Error(`media plan missing: ${path.relative(ROOT, PLAN)}`);
if (!fs.existsSync(REGISTRY)) throw new Error("provider registry missing");
const plan = JSON.parse(fs.readFileSync(PLAN, "utf8"));
const registry = JSON.parse(fs.readFileSync(REGISTRY, "utf8"));
const errors = [];

if (plan.schemaVersion !== 3 || !/^EP\d{3,4}$/i.test(plan.episode || "") || !(Number(plan.durationSec) > 0) || !Array.isArray(plan.items) || !plan.items.length) {
  errors.push("schemaVersion 3, EP episode id, positive durationSec, and non-empty items[] are required");
}

const names = new Set();
for (const item of plan.items || []) {
  const label = item.name || "unnamed item";
  if (!item.name || names.has(item.name)) errors.push(`${label}: name must be present and unique`);
  names.add(item.name);
  if (!item.beatId || !item.allocationId || !Number.isInteger(Number(item.rung)) || Number(item.rung) < 1) errors.push(`${label}: beatId, allocationId, and positive integer rung are required`);
  if (!item.tier || !item.mediaType || !item.lane || !item.productionClass) errors.push(`${label}: tier, mediaType, lane, and productionClass are required`);
  if (!Number.isFinite(item.timelineStartSec) || !Number.isFinite(item.timelineEndSec) || item.timelineEndSec <= item.timelineStartSec) errors.push(`${label}: exact positive timeline bounds are required`);
  if (!substantive(item.narrativeContext, 40) || !substantive(item.visualIntent || item.intendedUse, 30)) errors.push(`${label}: substantive narrativeContext and visualIntent are required before any search`);
  if (!Array.isArray(item.mustShow) || !item.mustShow.length || item.mustShow.some(entry => !substantive(entry, 8))) errors.push(`${label}: substantive mustShow[] is required`);
  if (!Array.isArray(item.mustAvoid) || !item.mustAvoid.length || item.mustAvoid.some(entry => !substantive(entry, 8))) errors.push(`${label}: substantive mustAvoid[] is required`);
  const queries = flattenedQueries(item);
  if (API_TIERS.has(item.tier)) errors.push(...validateSearchPasses(item, label));
  if (API_TIERS.has(item.tier) && JSON.stringify(queries) !== JSON.stringify(item.queryFamilies || [])) errors.push(`${label}: queryFamilies must exactly flatten searchPasses in pass order`);
  if (!Array.isArray(item.fallbackLadder) || !item.fallbackLadder.length || new Set(item.fallbackLadder).size !== item.fallbackLadder.length || item.fallbackLadder[Number(item.rung) - 1] !== item.tier) errors.push(`${label}: tier must occupy its exact unique fallbackLadder rung`);
  if (API_TIERS.has(item.tier) && !["selected", "documented-miss"].includes(item.outcome)) errors.push(`${label}: API outcome must be selected or documented-miss`);
  if (!API_TIERS.has(item.tier) && !["documented-miss", "generated-selected", "designed-selected", "owned-selected"].includes(item.outcome)) errors.push(`${label}: non-API outcome is invalid`);
}

const order = registry.policy?.fallbackOrder || [];
for (const allocationId of [...new Set((plan.items || []).map(item => item.allocationId))]) {
  const chain = plan.items.filter(item => item.allocationId === allocationId).sort((a, b) => Number(a.rung) - Number(b.rung));
  const prefix = `${allocationId}:`;
  if (chain.some((item, index) => Number(item.rung) !== index + 1)) errors.push(`${prefix} rungs must be consecutive from 1`);
  const terminals = chain.filter(item => TERMINAL_OUTCOMES.has(item.outcome));
  if (terminals.length !== 1 || terminals[0] !== chain.at(-1)) errors.push(`${prefix} exactly one terminal selection must be the final rung`);
  if (chain.slice(0, -1).some(item => item.outcome !== "documented-miss")) errors.push(`${prefix} every earlier rung must be a documented miss`);
  for (const field of ["beatId", "lane", "productionClass", "timelineStartSec", "timelineEndSec", "narrativeContext", "visualIntent", "searchPasses", "queryFamilies", "fallbackLadder", "excludedTierRationales"]) {
    if (new Set(chain.map(item => JSON.stringify(item[field]))).size !== 1) errors.push(`${prefix} ${field} drifted inside the fallback chain`);
  }
  const ladder = chain[0]?.fallbackLadder || [];
  const indexes = ladder.map(tier => order.indexOf(tier));
  if (indexes.some(index => index < 0) || indexes.some((index, i) => i > 0 && index <= indexes[i - 1])) errors.push(`${prefix} fallback ladder violates registry order`);
  if (JSON.stringify(chain.map(item => item.tier)) !== JSON.stringify(ladder.slice(0, chain.length))) errors.push(`${prefix} attempted rungs must be the unskipped ladder prefix`);
  const designedOnly = /designed|takeover|motion-graphic/i.test(chain[0]?.productionClass || "");
  if (designedOnly && (ladder.length !== 1 || ladder[0] !== "designed-scene" || chain.at(-1)?.outcome !== "designed-selected")) errors.push(`${prefix} planned designed takeovers must remain one designed-scene allocation`);
}

const primary = (plan.items || []).filter(item => item.lane === "visual-primary" && TERMINAL_OUTCOMES.has(item.outcome)).sort((a, b) => a.timelineStartSec - b.timelineStartSec);
const tolerance = 0.05;
if (!primary.length) errors.push("visual-primary terminal allocations are required");
else {
  if (Math.abs(primary[0].timelineStartSec) > tolerance) errors.push("visual-primary timeline must start at 0");
  for (let index = 1; index < primary.length; index++) {
    const delta = primary[index].timelineStartSec - primary[index - 1].timelineEndSec;
    if (Math.abs(delta) > tolerance) errors.push(`visual-primary ${delta > 0 ? "gap" : "overlap"} between ${primary[index - 1].allocationId} and ${primary[index].allocationId}`);
  }
  if (Math.abs(primary.at(-1).timelineEndSec - Number(plan.durationSec)) > tolerance) errors.push("visual-primary timeline must end at durationSec");
}

if (errors.length) throw new Error(`MEDIA PLAN REFUSED:\n- ${errors.join("\n- ")}`);
console.log(`MEDIA PLAN PASS: ${plan.items.length} rungs across ${new Set(plan.items.map(item => item.allocationId)).size} allocations, exact ${Number(plan.durationSec).toFixed(3)}s coverage`);
