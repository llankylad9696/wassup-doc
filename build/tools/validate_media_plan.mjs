#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {flagValue} from "./lib/files.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {flattenedQueries, validateSearchPasses, apiTiers, sourcingTierOrder} from "./lib/sourcing_policy.mjs";
import {EVIDENCE_CARD_TIER, evidenceCardEligibility} from "./lib/evidence_card.mjs";
import {loadChannelStandards, evaluateVisualStandards} from "./lib/channel_standards.mjs";
import {readJson as readSharedJson} from "./lib/files.mjs";
import {resolveDomainStrategy} from "./lib/domain_strategy.mjs";

const TERMINAL_OUTCOMES = new Set(["selected", "generated-selected", "designed-selected", "owned-selected"]);
const substantive = (input, length) => typeof input === "string" && input.trim().length >= length;
const POOL_PROJECTION_FIELDS = Object.freeze([
  "flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256",
]);

async function validateCoverageProjection({root, plan, errors}) {
  const hasProjectionFields = POOL_PROJECTION_FIELDS.some(field => Object.hasOwn(plan, field));
  if (plan.flowId === undefined && !hasProjectionFields) return;
  const {FLOW_IDS, createFlowIdentity, hashCanonical, resolveMediaFlow} = await import("./lib/media_flow_identity.mjs");
  const selection = resolveMediaFlow(Object.hasOwn(plan, "flowId") ? {requestedFlowId: plan.flowId} : {});
  if (!selection.ok) {
    errors.push(`${selection.code}: ${selection.reason.message}`);
    return;
  }
  if (selection.flowId === FLOW_IDS.LEGACY) {
    if (hasProjectionFields) errors.push("legacy-per-slot-v1 cannot carry pool coverage projection fields");
    return;
  }
  const missing = ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256"]
    .filter(field => !Object.hasOwn(plan, field));
  if (missing.length) errors.push(`pool-first coverage projection is missing ${missing.join(", ")}`);
  if (errors.length) return;

  try {
    const {COVERAGE_PROJECTION_VERSION, loadCoverageResearchLedger, projectCoverageEntities} = await import("./lib/entity_manifest.mjs");
    const {ledger, sourceLedger} = loadCoverageResearchLedger({root, episode: plan.episode});
    const beatsFile = path.join(root, "scripts", String(plan.episode), "beats.json");
    const beatsDoc = readSharedJson(beatsFile);
    const beats = Array.isArray(beatsDoc) ? beatsDoc : beatsDoc.beats;
    const expectedEntities = projectCoverageEntities({beats, items: plan.items, ledger});
    const expectedProjectionHash = hashCanonical(expectedEntities);
    if (plan.coverageProjectionVersion !== COVERAGE_PROJECTION_VERSION) errors.push("coverageProjectionVersion does not match the deterministic S09 projection contract");
    if (plan.coverageEntitiesSha256 !== expectedProjectionHash || hashCanonical(plan.coverageEntities) !== expectedProjectionHash) errors.push("coverageEntitiesSha256 does not match the current deterministic beat/ledger projection");
    const sourcePlan = structuredClone(plan);
    for (const field of POOL_PROJECTION_FIELDS) delete sourcePlan[field];
    if (plan.sourcePlanSha256 !== hashCanonical(sourcePlan)) errors.push("sourcePlanSha256 does not match the retained schema-v3 slot plan");
    if (plan.sourceLedgerSha256 !== hashCanonical(sourceLedger)) errors.push("sourceLedgerSha256 does not match the current verified research ledgers");

    const profileFile = path.join(root, "build", "intelligence", "channel_profile.json");
    if (!fs.existsSync(profileFile)) throw new Error("channel profile is required for the pool-first flow identity");
    const profile = readSharedJson(profileFile);
    const channelId = profile.channel_id || profile.channelId;
    const strategyId = plan.domainStrategy || plan.strategyId;
    if (!channelId || !strategyId) throw new Error("channel and strategy identity are required for the pool-first flow identity");
    const profileSha256 = hashCanonical(profile);
    const expectedIdentity = createFlowIdentity({flowId: FLOW_IDS.POOL_FIRST, episode: plan.episode, channelId, strategyId, profileSha256});
    if (plan.flowIdentitySha256 !== expectedIdentity.flowIdentitySha256) errors.push("flowIdentitySha256 does not match the current episode/channel/strategy/profile identity");
  } catch (error) {
    errors.push(`coverage projection is invalid: ${error.message}`);
  }
}

export async function validateMediaPlan({root = process.cwd(), planPath = "build/media_plan.json"} = {}) {
const ROOT = path.resolve(root);
const PLAN = path.resolve(ROOT, planPath);
const REGISTRY = path.join(ROOT, "build", "config", "provider_registry.json");
const API_TIERS = apiTiers(ROOT);
const intelligence = readSharedJson(path.join(ROOT, "build", "config", "storyboard_intelligence.json"));
if (!fs.existsSync(PLAN)) throw new Error(`media plan missing: ${path.relative(ROOT, PLAN)}`);
if (!fs.existsSync(REGISTRY)) throw new Error("provider registry missing");
const plan = readSharedJson(PLAN);
const registry = readSharedJson(REGISTRY);
const errors = [];
await validateCoverageProjection({root: ROOT, plan, errors});
const profileFile = path.join(ROOT,"build","intelligence","channel_profile.json");
const channelProfile = fs.existsSync(profileFile) ? readSharedJson(profileFile) : {};
if (fs.existsSync(path.join(ROOT, "build", "config", "domain_strategies.json"))) try {
  const strategy = resolveDomainStrategy(ROOT, {channelProfile});
  if (!/^[a-f0-9]{64}$/i.test(String(plan.domainStrategyPolicySha256 || ""))) errors.push("domainStrategyPolicySha256 is missing or malformed");
  else if (plan.domainStrategyPolicySha256 !== strategy.provenance.configSha256) errors.push("domainStrategyPolicySha256 does not match the current domain-strategy policy; rerun S09 authoring");
} catch (error) { errors.push(`cannot resolve current domain-strategy policy: ${error.message}`); }
const channelStandards = loadChannelStandards(ROOT,channelProfile,{required:Boolean(channelProfile.channel_id)});
let channelVisualWarnings=[];
if(channelStandards){
  const checked=evaluateVisualStandards({standards:channelStandards,plan,phase:"plan"});
  errors.push(...checked.errors.map(message=>"channel-standards-visual-hard-fail: "+message));
  channelVisualWarnings=checked.warnings;
}
const scriptBeatsFile = path.join(ROOT, "scripts", String(plan.episode || ""), "beats.json");
let scriptBeatIds = new Set();
try {
  const scriptDoc = readSharedJson(scriptBeatsFile);
  scriptBeatIds = new Set((Array.isArray(scriptDoc) ? scriptDoc : scriptDoc.beats || []).map(beat => beat?.id).filter(Boolean));
} catch (error) { errors.push(`cannot read canonical script beats for lineage: ${error.message}`); }

if (plan.schemaVersion !== 3 || !/^EP\d{3}$/i.test(plan.episode || "") || !(Number(plan.durationSec) > 0) || !Array.isArray(plan.items) || !plan.items.length) {
  errors.push("schemaVersion 3, EP episode id, positive durationSec, and non-empty items[] are required");
}

const names = new Set();
for (const item of plan.items || []) {
  const label = item.name || "unnamed item";
  if (!item.name || names.has(item.name)) errors.push(`${label}: name must be present and unique`);
  names.add(item.name);
  if (!item.beatId || !item.allocationId || !Number.isInteger(Number(item.rung)) || Number(item.rung) < 1) errors.push(`${label}: beatId, allocationId, and positive integer rung are required`);
  if (typeof item.scriptBeatId !== "string" || !scriptBeatIds.has(item.scriptBeatId)) errors.push(`${label}: scriptBeatId must exactly name a canonical scripts/${plan.episode}/beats.json beat`);
  if (!item.tier || !item.mediaType || !item.lane || !item.productionClass) errors.push(`${label}: tier, mediaType, lane, and productionClass are required`);
  if (!Number.isFinite(item.timelineStartSec) || !Number.isFinite(item.timelineEndSec) || item.timelineEndSec <= item.timelineStartSec) errors.push(`${label}: exact positive timeline bounds are required`);
  if (!substantive(item.narrativeContext, 40) || !substantive(item.visualIntent || item.intendedUse, 30)) errors.push(`${label}: substantive narrativeContext and visualIntent are required before any search`);
  if (!Array.isArray(item.mustShow) || !item.mustShow.length || item.mustShow.some(entry => !substantive(entry, 8))) errors.push(`${label}: substantive mustShow[] is required`);
  if (!Array.isArray(item.mustAvoid) || !item.mustAvoid.length || item.mustAvoid.some(entry => !substantive(entry, 8))) errors.push(`${label}: substantive mustAvoid[] is required`);
  const queries = flattenedQueries(item);
  if (API_TIERS.has(item.tier)) errors.push(...validateSearchPasses(item, label));
  if (API_TIERS.has(item.tier) && JSON.stringify(queries) !== JSON.stringify(item.queryFamilies || [])) errors.push(`${label}: queryFamilies must exactly flatten searchPasses in pass order`);
  if (!Array.isArray(item.fallbackLadder) || !item.fallbackLadder.length || new Set(item.fallbackLadder).size !== item.fallbackLadder.length || item.fallbackLadder[Number(item.rung) - 1] !== item.tier) errors.push(`${label}: tier must occupy its exact unique fallbackLadder rung`);
  if (item.planningError?.code === "S09_EVIDENCE_SOURCE_MISSING") errors.push(`${label}: S09_EVIDENCE_SOURCE_MISSING — evidence-bearing beats must bind a cited source record with non-empty claim text before S15`);
  if (item.evidenceBearing === true && evidenceCardEligibility(item).reason === "no-source-record" && item.planningError?.code !== "S09_EVIDENCE_SOURCE_MISSING") errors.push(`${label}: S09_EVIDENCE_SOURCE_MISSING — evidence-bearing beats must bind a cited source record with non-empty claim text before S15`);
  if (item.treatmentClass === "credited-commentary-excerpt") {
    if (item.tier !== "owned-library" || item.outcome !== "owned-selected" || item.mediaType !== "video" || !substantive(item.excerptId, 3)) errors.push(`${label}: credited commentary excerpts must be registered owned-library video selections with excerptId`);
    if (Number(item.timelineEndSec) - Number(item.timelineStartSec) > 6.05) errors.push(`${label}: credited commentary excerpt exceeds the 6s editorial cap`);
  }
  if (API_TIERS.has(item.tier) && !["selected", "documented-miss"].includes(item.outcome)) errors.push(`${label}: API outcome must be selected or documented-miss`);
  if (!API_TIERS.has(item.tier) && !["documented-miss", "generated-selected", "designed-selected", "owned-selected"].includes(item.outcome)) errors.push(`${label}: non-API outcome is invalid`);
  if (item.tier === EVIDENCE_CARD_TIER) {
    const eligibility = evidenceCardEligibility(item);
    if (!eligibility.eligible) errors.push(`${label}: evidence-card rung is not eligible (${eligibility.reason})`);
    if (item.assignmentResolution && item.assignmentResolution !== "evidence-card") errors.push(`${label}: evidence-card rung must declare assignmentResolution=evidence-card`);
    if (!Array.isArray(item.evidenceSources) || !item.evidenceSources.length) errors.push(`${label}: evidence-card rung requires bound source records`);
  }
}

const order = sourcingTierOrder(registry);
for (const allocationId of [...new Set((plan.items || []).map(item => item.allocationId))]) {
  const chain = plan.items.filter(item => item.allocationId === allocationId).sort((a, b) => Number(a.rung) - Number(b.rung));
  const prefix = `${allocationId}:`;
  if (chain.some((item, index) => Number(item.rung) !== index + 1)) errors.push(`${prefix} rungs must be consecutive from 1`);
  const terminals = chain.filter(item => TERMINAL_OUTCOMES.has(item.outcome));
  if (terminals.length !== 1 || terminals[0] !== chain.at(-1)) errors.push(`${prefix} exactly one terminal selection must be the final rung`);
  if (chain.slice(0, -1).some(item => item.outcome !== "documented-miss")) errors.push(`${prefix} every earlier rung must be a documented miss`);
  for (const field of ["beatId", "scriptBeatId", "lane", "productionClass", "timelineStartSec", "timelineEndSec", "narrativeContext", "visualIntent", "searchPasses", "queryFamilies", "fallbackLadder", "excludedTierRationales"]) {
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

// 2026-07-17 hardcoded, no-escape-hatch rule: gen.mjs's hook-chapter renderer refuses to render
// unless the hook window (beats matching hook_*/subscribe_ask) supplies at least 5 distinct
// concrete visual allocations (build/gen.mjs's buildChapter ch0_intro check, hookVisuals.length
// >= Math.ceil((107.6-60.8)/10) == 5) -- a single static card for the whole hook span is refused
// at render time. Enforced HERE too, at plan-validation time, so a plan is never allowed to reach
// storyboarding/sourcing without enough hook allocations already planned -- this must not be
// discovered late at gen.mjs. No flag or override bypasses this; fix the plan's hook beats.
// DERIVED, NOT FIXED (2026-08-06): this was the literal 5, obtained by evaluating
// ceil((107.6-60.8)/10) for ONE episode's hook and freezing the answer. A shorter hook then
// over-required visuals and a longer one under-required them -- the constant encoded an episode,
// not a rule. Compute the same expression from THIS plan's actual hook window instead; the
// seconds-per-visual divisor (the real rule, mirroring gen.mjs's hook sub-segment cadence) is the
// only number left, and it is overridable per channel in storyboard_intelligence.json.
const hookItems = (plan.items || []).filter(item => /^(hook_|subscribe_ask)/.test(item.beatId || ""));
const hookAllocationIds = new Set(hookItems.map(item => item.allocationId));
const hookStarts = hookItems.map(item => Number(item.timelineStartSec)).filter(Number.isFinite);
const hookEnds = hookItems.map(item => Number(item.timelineEndSec)).filter(Number.isFinite);
const configuredHookCadence = intelligence.timeline?.hookSecondsPerVisual;
if (configuredHookCadence !== undefined && (!Number.isFinite(Number(configuredHookCadence)) || Number(configuredHookCadence) <= 0)) {
  throw new Error("storyboard_intelligence.json timeline.hookSecondsPerVisual must be a positive number");
}
const HOOK_SECONDS_PER_VISUAL = configuredHookCadence === undefined ? 10 : Number(configuredHookCadence);
if (!hookStarts.length || !hookEnds.length) {
  // Fail closed: with no measurable hook window there is no way to know how many visuals it needs.
  errors.push("no hook_*/subscribe_ask allocation carries finite timelineStartSec/timelineEndSec -- the hook visual-density floor cannot be evaluated");
} else {
  const hookSpanSec = Math.max(...hookEnds) - Math.min(...hookStarts);
  const hookMinAllocations = Math.max(1, Math.ceil(hookSpanSec / HOOK_SECONDS_PER_VISUAL));
  if (hookAllocationIds.size < hookMinAllocations) errors.push(`hook window spans ${hookSpanSec.toFixed(1)}s but has only ${hookAllocationIds.size} distinct allocation(s) across hook_*/subscribe_ask beats; gen.mjs requires a fresh concrete visual roughly every ${HOOK_SECONDS_PER_VISUAL}s, i.e. at least ${hookMinAllocations} -- add more hook sub-segment allocations before sourcing/storyboarding, not after`);
}

// 2026-07-18 hardcoded, no-escape-hatch rule (calibrated after this session's EP021 multi-clip
// b-roll work -- three separate failed attempts to get this right the first time, see git history
// on this file). audit_layout.mjs's ITEM STORYBOARD OUTPUT / ITEM B-ROLL FLOOR gates require each
// item's designed locked-storyboard segment chain (buildStoryboardSchedule, panelDur capped at 8s
// each) to cover a large share of that item's phase-B release window -- discovered on EP021 only
// at the very end of the pipeline (post-gen, post-audit) because nothing checked it earlier.
// audit_layout.mjs's real phaseBLen is measured FROM THE RENDERED HTML (chip/segment end times),
// not a pure function of plan data -- it cannot be reproduced exactly before rendering. Instead,
// this uses `needSegments = max(4, ceil(rawWindow * 0.38 / 8))`, a factor regression-fit against
// all 15 EP021 pantry items' REAL observed segment requirements this session (verified: estimate
// >= actual need for every item, with a modest ~0.7 extra allocation per item on average -- not
// perfectly tight, but far cheaper than a stricter formula that over-required by 2-3x per item).
// This will usually ask for slightly more allocations than strictly necessary -- intentional:
// modest over-sourcing is cheap, discovering a coverage gap after a full render/audit cycle is
// not. If a future episode's real numbers drift from this factor, recalibrate it the same way:
// run the actual pipeline once, record real needed-segment counts from audit_layout.mjs's ITEM
// B-ROLL FLOOR output, and refit. No flag or override bypasses this; fix the plan's per-item
// allocation count before sourcing, not after.
// The three numbers in the estimate below (coverage factor, panel cap, minimum) were regression-fit
// against ONE channel's real items. They stay as documented defaults but are now overridable in
// storyboard_intelligence.json (timeline.brollFloor) so a channel whose audit_layout.mjs numbers
// differ can recalibrate in DATA, exactly as the comment above instructs, instead of editing this
// gated validator. A present-but-malformed override throws rather than falling back (2026-08-06).
const DEFAULT_BROLL_FLOOR = {coverageFactor: 0.38, panelMaxSec: 8, minimumSegments: 4};
const BROLL_FLOOR = {...DEFAULT_BROLL_FLOOR};
for (const [key, configured] of Object.entries(intelligence.timeline?.brollFloor || {})) {
  if (!(key in DEFAULT_BROLL_FLOOR)) throw new Error(`storyboard_intelligence.json timeline.brollFloor.${key} is not a recognised setting`);
  if (!Number.isFinite(Number(configured)) || Number(configured) <= 0) throw new Error(`storyboard_intelligence.json timeline.brollFloor.${key} must be a positive number`);
  BROLL_FLOOR[key] = Number(configured);
}
{
  const dataMjsPath = path.join(ROOT, "build", "data.mjs");
  if (fs.existsSync(dataMjsPath)) {
    const dataModule = await import(`${pathToFileURL(dataMjsPath).href}?t=${Date.now()}`);
    if (!Array.isArray(dataModule.ITEMS)) throw new Error("build/data.mjs exists but does not export ITEMS[]; cannot evaluate the item b-roll floor pre-check (fail closed, not silently skipped)");
    const ITEMS = dataModule.ITEMS;
    const byN = new Map(ITEMS.map(it => [it.n, it]));
    const sorted = [...ITEMS].sort((a, b) => a.announce - b.announce);
    // 2026-07-22 (granularity-mismatch remediation): this used to iterate per-SHOT beatId
    // (e.g. "item01_shot002") and compare that ONE shot's allocation count against a floor
    // computed from the WHOLE ITEM's phase-B window (~50-80s) -- comparing item-level need
    // against shot-level supply. The media-plan author gives every shot its own single
    // allocationId by design (one shot = one primary visual slot), so no individual shot could
    // ever reach 4 distinct allocations; this made the gate fail on nearly every real API-sourced
    // shot regardless of actual content sufficiency. The gate's own comment above is explicit
    // that it measures "each ITEM's...segment chain...cover a large share of THAT ITEM's
    // phase-B window" -- an item-level aggregate, not a per-shot count. Fixed to aggregate
    // allocations across every shot sharing an item's number prefix, matching that stated intent.
    const itemNumbers = new Set([...(plan.items || [])].filter(item => /^item\d+_/.test(item.beatId || "")).map(item => Number(item.beatId.match(/^item(\d+)_/)[1])));
    for (const n of itemNumbers) {
      const it = byN.get(n);
      // Fail closed: a plan beatId referencing an item number absent from build/data.mjs's
      // ITEMS[] is a genuine plan/data.mjs mismatch (stale plan or renumbered item), not a
      // reason to silently skip that item's b-roll floor check.
      if (!it) { errors.push(`item${n} appears in the media plan (beatId prefix item${String(n).padStart(2, "0")}_) but has no matching entry in build/data.mjs's ITEMS[] -- plan and data.mjs are out of sync`); continue; }
      const idx = sorted.findIndex(x => x.n === n);
      const nextAnnounce = idx >= 0 && idx < sorted.length - 1 ? sorted[idx + 1].announce : it.end;
      const windowEnd = it.exit ?? nextAnnounce;
      // Fail closed rather than let a missing exit/end on the last item silently produce NaN
      // (Math.max(3,NaN) is NaN, and every downstream numeric comparison against NaN is false --
      // the per-item b-roll floor would then silently pass for that item).
      if (!Number.isFinite(windowEnd) || !Number.isFinite(it.announce)) { errors.push(`item${n}: cannot compute its b-roll floor window -- build/data.mjs is missing a finite exit/end or announce for this item`); continue; }
      const rawWindow = Math.max(3, windowEnd - it.announce);
      const needSegments = Math.max(BROLL_FLOOR.minimumSegments, Math.ceil((rawWindow * BROLL_FLOOR.coverageFactor) / BROLL_FLOOR.panelMaxSec));
      const itemPrefix = `item${String(n).padStart(2, "0")}_`;
      // 2026-07-21 (incident remediation): this used to also require
      // item.productionClass === "sourced-b-roll", a value the author never
      // actually produces (real values are product-proof/context-action/source-document/
      // designed-takeover) -- the literal could never match, so this always evaluated to 0
      // distinct allocations and every beat needing multiple segments failed unconditionally,
      // making `npm run media:plan` permanently unusable. API_TIERS.has(item.tier) alone already
      // correctly excludes designed-takeover items (always tier:"designed-scene", never an API
      // tier), so it was already doing the real filtering work on its own.
      const allocIds = new Set((plan.items || []).filter(item => item.beatId?.startsWith(itemPrefix) && API_TIERS.has(item.tier)).map(item => item.allocationId));
      // generated-last and designed-scene items never have a sourced-b-roll display chain at
      // all -- their whole coverage is the designed/generated still, exempt. (2026-07-22: added
      // designed-selected alongside the existing generated-selected exemption -- a designed
      // motion-graphics card is not b-roll by definition and was never going to accumulate
      // distinct sourced allocations; this gate only ever meant to measure real sourced footage.)
      // Counted per-item now too: a handful of designed/generated shots within an item don't
      // exempt the whole item, they just don't count toward or against its real b-roll variety.
      const nonBrollCount = (plan.items || []).filter(item => item.beatId?.startsWith(itemPrefix) && (item.outcome === "generated-selected" || item.outcome === "designed-selected")).length;
      const shotCount = new Set((plan.items || []).filter(item => item.beatId?.startsWith(itemPrefix)).map(item => item.beatId)).size;
      const allBrollExempt = shotCount > 0 && nonBrollCount === shotCount;
      if (!allBrollExempt && allocIds.size < needSegments) {
        errors.push(`item${n} has only ${allocIds.size} distinct sourced-b-roll allocation(s) across its shots but needs an estimated ${needSegments} to safely clear audit_layout.mjs's ITEM B-ROLL FLOOR gate for its ~${rawWindow.toFixed(1)}s item window -- add ${needSegments - allocIds.size} more distinct allocation(s) somewhere within item${n} before sourcing`);
      }
    }
  }
}

if (errors.length) throw new Error(`MEDIA PLAN REFUSED:\n- ${errors.join("\n- ")}`);
for(const warning of channelVisualWarnings)console.warn("CHANNEL STANDARDS VISUAL WARNING: "+warning);
console.log(`MEDIA PLAN PASS: ${plan.items.length} rungs across ${new Set(plan.items.map(item => item.allocationId)).size} allocations, exact ${Number(plan.durationSec).toFixed(3)}s coverage`);
return {episode: plan.episode, itemCount: plan.items.length, allocationCount: new Set(plan.items.map(item => item.allocationId)).size, durationSec: Number(plan.durationSec)};
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const planPath = flagValue(args, "--plan") || "build/media_plan.json";
  verifyGateIntegrity("validate_media_plan.mjs");
  await validateMediaPlan({root: process.cwd(), planPath});
}
