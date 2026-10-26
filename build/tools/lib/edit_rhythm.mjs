import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {validate as validateSchema} from "./schema_check.mjs";

export const RHYTHM_P10_INVARIANTS = Object.freeze([
  "one-text-graphic-plus-captions",
  "animated-overlay-count-outside-hero",
  "minimum-text-read-time",
  "first-introduction-lower-third-only",
  "caption-safe-area-and-subject-collision",
  "same-treatment-spacing",
  "heavy-beat-followed-by-rest",
  "strategy-hero-count-band",
]);

const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => Number.isFinite(Number(value));
const normalize = value => String(value || "").trim().toLowerCase();
const source = (file, sha256) => ({path: String(file || "").replaceAll("\\", "/"), sha256: String(sha256 || "").replace(/^sha256:/, "").toLowerCase()});
const typed = (code, message, details = {}) => Object.assign(new Error(message), {code, ...details});

export function hashFile(file) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw typed("SCHEMA_MISMATCH", `rhythm source is missing: ${file}`);
  return digest(fs.readFileSync(file));
}

export function loadEditRhythmPolicy(root = process.cwd()) {
  const file = path.join(root, "build", "config", "edit_rhythm_policy.json");
  let policy;
  try { policy = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw typed("SCHEMA_MISMATCH", `edit rhythm policy cannot be read: ${error.message}`); }
  if (policy.schemaVersion !== 1 || !isObject(policy.readingSpeedWpm) || !isObject(policy.graphicsBudget) || !isObject(policy.rest) || !Array.isArray(policy.treatments?.graphicCategories)) throw typed("SCHEMA_MISMATCH", "edit rhythm policy is malformed");
  return {policy, source: source("build/config/edit_rhythm_policy.json", hashFile(file))};
}

export function verifyEditRhythmPlanSources({rhythmPlan, root = process.cwd(), runConfig = null, adoptedEngineTreeHash = null} = {}) {
  if (rhythmPlan?.schemaVersion !== "EditRhythmPlanV1" || !isObject(rhythmPlan.sourceHashes)) throw typed("SCHEMA_MISMATCH", "rhythm plan source map is missing");
  const frozenTree = runConfig?.adoptedEngineTreeHash, currentTree = adoptedEngineTreeHash || frozenTree;
  if (!/^[a-f0-9]{64}$/.test(frozenTree || "") || currentTree !== frozenTree) throw typed("STALE_CHECKPOINT", "rhythm policy and strategy are not bound to the current P00 engine tree");
  const expectedSources = {channelStandards: null, channelProfile: "build/intelligence/channel_profile.json", audienceBrief: "production/AUDIENCE_STYLE.md",
    domainStrategy: "build/config/domain_strategies.json", rhythmPolicy: "build/config/edit_rhythm_policy.json", rhythmImplementation: "build/tools/lib/edit_rhythm.mjs"};
  for (const [key, expectedPath] of Object.entries(expectedSources)) {
    const row = rhythmPlan.sourceHashes[key];
    if (!row || (expectedPath && row.path.replaceAll("\\", "/") !== expectedPath)) throw typed("SCHEMA_MISMATCH", `rhythm plan source ${key} is missing or names an unexpected path`);
  }
  for (const [key, row] of Object.entries(rhythmPlan.sourceHashes)) {
    if (!row?.path || !/^[a-f0-9]{64}$/.test(row.sha256 || "")) throw typed("SCHEMA_MISMATCH", `rhythm plan source ${key} is malformed`);
    const relative = row.path.replaceAll("\\", "/"), file = path.resolve(root, relative), inside = path.relative(root, file);
    if (inside.startsWith("..") || path.isAbsolute(inside) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw typed("STALE_CHECKPOINT", `rhythm source is missing or escapes the project: ${relative}`);
    if (hashFile(file) !== row.sha256) throw typed("STALE_CHECKPOINT", `rhythm source changed after P07: ${relative}`);
    const frozen = runConfig?.inputHashes?.[relative];
    if (["channelStandards", "channelProfile"].includes(key) && frozen !== `sha256:${row.sha256}`) throw typed("STALE_CHECKPOINT", `rhythm source is not frozen by P00: ${relative}`);
    if (["domainStrategy", "rhythmPolicy"].includes(key) && currentTree !== frozenTree) throw typed("STALE_CHECKPOINT", `engine-owned rhythm source is not frozen by P00: ${relative}`);
  }
  try {
    const standards = JSON.parse(fs.readFileSync(path.join(root, rhythmPlan.sourceHashes.channelStandards.path), "utf8").replace(/^\uFEFF/, ""));
    const brief = rhythmPlan.sourceHashes.audienceBrief;
    if (!standards.audience?.provenance?.some(row => row.path === brief.path && String(row.sha256 || "").replace(/^sha256:/, "") === brief.sha256)) throw new Error("audience brief provenance differs from the P00-frozen channel standards");
    const strategyConfig = JSON.parse(fs.readFileSync(path.join(root, rhythmPlan.sourceHashes.domainStrategy.path), "utf8").replace(/^\uFEFF/, ""));
    if (strategyConfig.strategies?.[rhythmPlan.strategyId]?.id !== rhythmPlan.strategyId) throw new Error("rhythm strategy identity is absent from the frozen strategy registry");
  } catch (error) {
    if (error.code) throw error;
    throw typed("STALE_CHECKPOINT", `rhythm derivation source cross-check failed: ${error.message}`);
  }
  return true;
}

function sourceMetric(standards, key, label) {
  const metric = standards?.metrics?.[key];
  const distribution = metric?.competitorDistribution;
  const value = Number(distribution?.median ?? metric?.target);
  if (!metric || !Number.isFinite(value) || value <= 0 || !Number.isInteger(distribution?.n) || distribution.n < 1 || distribution.status !== "measured") throw typed("SCHEMA_MISMATCH", `channel standards lack a measured ${label} (${key})`);
  return value;
}

function styleSection(section, durationMs) {
  if (section.styleSection && ["hook", "build", "body", "finale"].includes(section.styleSection)) return section.styleSection;
  const at = Number(section.startMs || 0);
  if (at < 30_000) return "hook";
  if (at < 120_000) return "build";
  if (at >= Math.max(120_000, durationMs - 60_000)) return "finale";
  return "body";
}

function standardsSection(style) {
  return ({hook: "hook_0_30s", build: "build_30_120s", body: "body", finale: "final_60s"})[style];
}

function strategySection(strategyRaw, style) {
  const sections = strategyRaw?.adaptiveContract?.sections;
  const key = style === "hook" ? "coldOpen" : style === "finale" ? "finale" : style === "build" ? "build" : "body";
  const value = sections?.[key] || sections?.body || Object.values(sections || {}).find(row => row?.retention?.heroMomentsPerFiveMinutes);
  if (!value?.retention?.heroMomentsPerFiveMinutes || !value?.spatial?.minSameModeSpacingSec || !value?.hook?.firstPayoffMaxSec) throw typed("SCHEMA_MISMATCH", `domain strategy lacks rhythm bounds for ${key}`);
  return {key, value};
}

function measuredReadingSpeed(audienceProfile, policy) {
  const raw = audienceProfile?.reading_speed;
  const rate = finite(raw) ? Number(raw) : Number(policy.readingSpeedWpm[normalize(raw)]);
  if (!Number.isFinite(rate) || rate <= 0) throw typed("SCHEMA_MISMATCH", "approved audience brief must declare a recognized reading_speed");
  return rate;
}

export function deriveEditRhythmBudgets({standards, strategyRaw, strategyId, audienceProfile, audienceBrief, sections, sourceHashes = {}, policy: policyArg, policySource = null} = {}) {
  if (!standards || standards.kind !== "channel-quality-standards" || standards.status !== "active" || !Array.isArray(sections) || !sections.length) throw typed("SCHEMA_MISMATCH", "rhythm derivation requires active channel standards and timed script sections");
  if (typeof audienceBrief !== "string" || audienceBrief.trim().length < 24 || /intentionally unset|to be selected|template/i.test(audienceBrief)) throw typed("SCHEMA_MISMATCH", "a channel-owned audience brief is required for edit rhythm");
  if (!strategyId || !strategyRaw || strategyRaw.id !== strategyId) throw typed("SCHEMA_MISMATCH", "resolved domain strategy identity is missing");
  const loaded = policyArg ? {policy: policyArg, source: policySource} : loadEditRhythmPolicy();
  const policy = loaded.policy;
  const standardsPath = standards.__file || sourceHashes.channelStandards?.path;
  const standardsHash = standards.__sha256 || sourceHashes.channelStandards?.sha256;
  const standardSource = source(standardsPath, standardsHash);
  const profileSource = source(sourceHashes.channelProfile?.path || "build/intelligence/channel_profile.json", sourceHashes.channelProfile?.sha256);
  const briefSource = source(sourceHashes.audienceBrief?.path || "production/AUDIENCE_STYLE.md", sourceHashes.audienceBrief?.sha256);
  const strategySource = source(sourceHashes.domainStrategy?.path || "build/config/domain_strategies.json", sourceHashes.domainStrategy?.sha256);
  const finalPolicySource = loaded.source || policySource;
  const sources = {channelStandards: standardSource, channelProfile: profileSource, audienceBrief: briefSource, domainStrategy: strategySource, rhythmPolicy: finalPolicySource,
    ...(sourceHashes.rhythmImplementation ? {rhythmImplementation: source(sourceHashes.rhythmImplementation.path, sourceHashes.rhythmImplementation.sha256)} : {})};
  for (const [name, row] of Object.entries(sources)) if (!row?.path || !/^[a-f0-9]{64}$/.test(row.sha256)) throw typed("SCHEMA_MISMATCH", `rhythm source ${name} is not hash-bound`);
  const durationMs = Math.max(...sections.map(row => Number(row.endMs || 0)));
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0) throw typed("SCHEMA_MISMATCH", "rhythm sections need finite positive timeline bounds");
  const readingSpeedWpm = measuredReadingSpeed(audienceProfile, policy);
  const globalStrategy = strategyRaw.adaptiveContract?.sections?.coldOpen || Object.values(strategyRaw.adaptiveContract?.sections || {}).find(row => row?.retention?.heroMomentsPerFiveMinutes);
  const heroBand = globalStrategy?.retention?.heroMomentsPerFiveMinutes;
  if (!Number.isInteger(heroBand?.min) || !Number.isInteger(heroBand?.max) || heroBand.min < 0 || heroBand.max < heroBand.min) throw typed("SCHEMA_MISMATCH", "domain strategy lacks a valid heroMomentsPerFiveMinutes band");
  const scale = durationMs / 300_000;
  const heroMomentCount = {min: Math.ceil(scale * heroBand.min), max: Math.max(Math.ceil(scale * heroBand.min), Math.ceil(scale * heroBand.max))};
  const normalizedSections = sections.map(row => {
    const startMs = Number(row.startMs), endMs = Number(row.endMs);
    if (!row.sectionId || !Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || endMs <= startMs || !Array.isArray(row.beatIds) || !row.beatIds.length) throw typed("SCHEMA_MISMATCH", "rhythm section has missing identity, timing, or beats");
    return {...row, startMs, endMs, styleSection: styleSection(row, durationMs)};
  }).sort((a, b) => a.startMs - b.startMs);
  const resultSections = normalizedSections.map(row => {
    const style = row.styleSection, standardKey = standardsSection(style), {key: strategyKey, value: strategic} = strategySection(strategyRaw, style);
    const cutsKey = `visual.cutsPerMinute.${standardKey}`;
    const cutsPerMinute = sourceMetric(standards, cutsKey, "cuts per minute");
    const shotKey = `visual.shotLengthSec.${standardKey}`;
    const shotMetric = standards.metrics?.[shotKey] || standards.metrics?.["visual.shotLengthSec.body"];
    const shotMedian = Number(shotMetric?.competitorDistribution?.median);
    if (!Number.isFinite(shotMedian) || shotMedian <= 0 || shotMetric?.competitorDistribution?.status !== "measured") throw typed("SCHEMA_MISMATCH", `channel standards lack measured shot length for ${style}`);
    const retention = strategic.retention, spatial = strategic.spatial;
    const overlaysPerMinute = Math.min(Number(policy.graphicsBudget.maximumOverlaysPerMinute), Math.max(0, Number((cutsPerMinute * Number(policy.graphicsBudget.overlayCutShare)).toFixed(2))));
    const localHeroMax = Math.ceil(((row.endMs - row.startMs) / 300_000) * Number(retention.heroMomentsPerFiveMinutes.max));
    const spacing = Math.max(Number(spatial.minSameModeSpacingSec), Number(retention.callbackMinSpacingSec || 0));
    const aslBand = strategyRaw.lookProfile?.aslTargetBand;
    if (!Array.isArray(aslBand) || !finite(aslBand[0]) || !finite(aslBand[1]) || Number(aslBand[0]) <= 0 || Number(aslBand[1]) < Number(aslBand[0])) throw typed("SCHEMA_MISMATCH", "domain strategy lacks lookProfile.aslTargetBand");
    const restWindowMinSec = Math.max(Number(policy.rest.minimumWindowSec), Number(aslBand[0]));
    const sourceRows = {
      cutsPerMinute: standardSource,
      shotLengthSec: standardSource,
      heroMomentCount: source(sourceHashes.domainStrategy?.path || strategySource.path, strategySource.sha256),
      heroSpacingMinSec: source(sourceHashes.domainStrategy?.path || strategySource.path, strategySource.sha256),
      readingTimeFloorSecPerWord: {path: profileSource.path, sha256: profileSource.sha256},
      restWindowMinSec: source(sourceHashes.domainStrategy?.path || strategySource.path, strategySource.sha256),
      audienceBrief: briefSource,
      graphicsBudget: loaded.source || policySource,
    };
    if (!sourceRows.graphicsBudget?.path || !/^[a-f0-9]{64}$/.test(sourceRows.graphicsBudget.sha256)) throw typed("SCHEMA_MISMATCH", "rhythm policy source is not hash-bound");
    return {sectionId: row.sectionId, startMs: row.startMs, endMs: row.endMs, beatIds: [...new Set(row.beatIds)], styleSection: style,
      heroMomentCountBand: {min: 0, max: localHeroMax},
      graphicsBudget: {overlaysPerMinute, signatureTreatmentsPerSection: Math.min(localHeroMax, Number(policy.graphicsBudget.signatureTreatmentsPerHeroBeat) * localHeroMax)},
      readingTimeFloorSecPerWord: Number((60 / readingSpeedWpm).toFixed(4)), restWindowMinSec,
      heroSpacingMinSec: spacing, hookPayoffMaxSec: Number(strategic.hook.firstPayoffMaxSec),
      sources: sourceRows, derivedInputs: {cutsPerMinute, shotLengthSec: shotMedian, heroMomentCount: retention.heroMomentsPerFiveMinutes,
        minSameModeSpacingSec: spatial.minSameModeSpacingSec, callbackMinSpacingSec: retention.callbackMinSpacingSec || 0, aslTargetBand: aslBand}};
  });
  const strategic = strategySection(strategyRaw, "hook").value;
  const heroSpacingMinSec = Math.max(Number(strategic.spatial.minSameModeSpacingSec), Number(strategic.retention.callbackMinSpacingSec || 0));
  return {strategyId, episodeDurationMs: durationMs, heroMomentCount, heroSpacingMinSec, readingSpeedWpm,
    restWindowMinSec: Math.max(Number(policy.rest.minimumWindowSec), Number(strategyRaw.lookProfile.aslTargetBand[0])), hookPayoffSec: strategic.hook.firstPayoffMaxSec,
    patternChangeSec: policy.youtube.patternChangeSec, sections: resultSections, sources, policy};
}

function beatIndex(beats = []) {
  const rows = new Map();
  for (const row of beats) {
    if (!row?.beatId || !finite(row.startMs ?? row.wordStartMs) || !finite(row.endMs ?? row.wordEndMs)) continue;
    const startMs = Number(row.startMs ?? row.wordStartMs), endMs = Number(row.endMs ?? row.wordEndMs);
    const prior = rows.get(row.beatId);
    rows.set(row.beatId, prior ? {...prior, startMs: Math.min(prior.startMs, startMs), endMs: Math.max(prior.endMs, endMs)} : {...row, startMs, endMs});
  }
  return rows;
}

export function materializeEditRhythmPlan({draft, bounds, episodeId, beats, directorReceipt, policy = bounds?.policy} = {}) {
  if (!isObject(draft) || !Array.isArray(draft.sections) || !Array.isArray(beats) || !bounds) throw typed("MODEL_OUTPUT_INVALID", "Opus rhythm draft is incomplete");
  const byBeat = beatIndex(beats), expectedSections = new Map(bounds.sections.map(row => [row.sectionId, row]));
  const sections = draft.sections.map(section => {
    const derived = expectedSections.get(section.sectionId);
    if (!derived) throw typed("MODEL_OUTPUT_INVALID", `rhythm draft names unknown section ${section.sectionId}`);
    const intensityCurve = Array.isArray(section.intensityCurve) ? section.intensityCurve.map(row => ({beatId: row.beatId, intensity: Number(row.intensity)})) : [];
    const restWindows = (section.restWindows || []).map(row => {
      const after = byBeat.get(row.afterBeatId), beat = byBeat.get(row.beatId);
      if (!after || !beat || beat.startMs < after.endMs) throw typed("MODEL_OUTPUT_INVALID", "rhythm rest window does not follow its declared heavy beat");
      const startMs = beat.startMs, endMs = startMs + Math.ceil(derived.restWindowMinSec * 1000);
      if (endMs > beat.endMs) throw typed("MODEL_OUTPUT_INVALID", `rest window after ${after.beatId} does not fit in ${beat.beatId}`);
      return {afterBeatId: after.beatId, beatId: beat.beatId, startMs, endMs};
    });
    return {sectionId: derived.sectionId, startMs: derived.startMs, endMs: derived.endMs, heroBeatIds: [...(section.heroBeatIds || [])], intensityCurve, restWindows,
      graphicsBudget: {...derived.graphicsBudget}, readingTimeFloorSecPerWord: derived.readingTimeFloorSecPerWord, sources: derived.sources};
  });
  const plan = {schemaVersion: "EditRhythmPlanV1", episodeId, strategyId: bounds.strategyId, sourceHashes: Object.fromEntries(Object.entries(bounds.sources).map(([key, row]) => [key, row])),
    derivedBounds: {episodeDurationMs: bounds.episodeDurationMs, heroMomentCount: bounds.heroMomentCount, heroSpacingMinSec: bounds.heroSpacingMinSec,
      readingSpeedWpm: bounds.readingSpeedWpm, restWindowMinSec: bounds.restWindowMinSec},
    heroBeatIds: sections.flatMap(row => row.heroBeatIds), sections, hookPlan: draft.hookPlan, directorReceipt};
  const errors = validateEditRhythmPlan(plan, bounds, beats, policy);
  if (errors.length) throw typed("MODEL_OUTPUT_INVALID", `Opus rhythm plan rejected: ${errors.join("; ")}`, {errors});
  return plan;
}

export function validateEditRhythmPlan(plan, bounds, beats, policy = bounds?.policy) {
  const errors = [];
  if (plan?.schemaVersion !== "EditRhythmPlanV1" || !/^EP\d{3}$/.test(plan?.episodeId || "")) errors.push("EditRhythmPlanV1 identity is invalid");
  if (!bounds || !Array.isArray(plan?.sections) || !Array.isArray(beats)) return [...errors, "rhythm validation inputs are incomplete"];
  const known = beatIndex(beats), expectedSections = new Map(bounds.sections.map(row => [row.sectionId, row])), seen = new Set();
  if (plan.strategyId !== bounds.strategyId) errors.push("plan strategy differs from derived strategy");
  const receipt = plan.directorReceipt, routeEvidence = receipt?.routeEvidence;
  if (!isObject(routeEvidence) || routeEvidence.requestId !== receipt?.requestId || routeEvidence.provider !== receipt?.provider || routeEvidence.selectedModel !== receipt?.model) errors.push("rhythm director receipt does not bind its provider route evidence");
  if (plan.sections.length !== expectedSections.size) errors.push("plan section coverage is incomplete");
  for (const section of plan.sections) {
    const derived = expectedSections.get(section.sectionId);
    if (!derived) { errors.push(`unknown section ${section.sectionId}`); continue; }
    const sectionBeatIds = derived.beatIds;
    const curveIds = (section.intensityCurve || []).map(row => row.beatId);
    if (new Set(curveIds).size !== curveIds.length || curveIds.length !== sectionBeatIds.length || sectionBeatIds.some(id => !curveIds.includes(id))) errors.push(`intensity curve does not cover each beat exactly once in ${section.sectionId}`);
    for (const row of section.intensityCurve || []) if (!known.has(row.beatId) || !finite(row.intensity) || row.intensity < 0 || row.intensity > 1) errors.push(`invalid intensity point ${row.beatId}`);
    if (JSON.stringify(section.graphicsBudget) !== JSON.stringify(derived.graphicsBudget)) errors.push(`graphics budget changed from channel-derived bounds in ${section.sectionId}`);
    if (Number(section.readingTimeFloorSecPerWord) !== derived.readingTimeFloorSecPerWord) errors.push(`reading-time floor changed from audience-derived bound in ${section.sectionId}`);
    if (Number(section.startMs) !== derived.startMs || Number(section.endMs) !== derived.endMs) errors.push(`timeline bounds changed in ${section.sectionId}`);
    for (const id of section.heroBeatIds || []) {
      if (!sectionBeatIds.includes(id) || seen.has(id)) errors.push(`unknown or duplicate hero beat ${id}`);
      seen.add(id);
    }
    for (const window of section.restWindows || []) {
      const after = known.get(window.afterBeatId), beat = known.get(window.beatId);
      if (!after || !beat || !sectionBeatIds.includes(window.afterBeatId) || !sectionBeatIds.includes(window.beatId) || beat.startMs < after.endMs || window.startMs !== beat.startMs || window.endMs - window.startMs < derived.restWindowMinSec * 1000 || window.endMs > beat.endMs) errors.push(`invalid or too-short rest window in ${section.sectionId}`);
    }
    const curve = new Map((section.intensityCurve || []).map(row => [row.beatId, row.intensity]));
    for (const id of sectionBeatIds) if (curve.get(id) >= Number(policy.rest.heavyIntensityThreshold) && !(section.restWindows || []).some(row => row.afterBeatId === id)) errors.push(`heavy beat ${id} has no following rest window`);
  }
  if (seen.size < bounds.heroMomentCount.min || seen.size > bounds.heroMomentCount.max) errors.push(`hero count ${seen.size} is outside strategy band ${bounds.heroMomentCount.min}-${bounds.heroMomentCount.max}`);
  const heroTimes = [...seen].map(id => known.get(id)?.startMs).filter(Number.isFinite).sort((a, b) => a - b);
  for (let index = 1; index < heroTimes.length; index++) if ((heroTimes[index] - heroTimes[index - 1]) / 1000 < bounds.heroSpacingMinSec) errors.push("hero beats violate domain-strategy spacing");
  const opening = known.get(plan.hookPlan?.openingBeatId), payoff = known.get(plan.hookPlan?.payoffBeatId), first = [...known.values()].sort((a, b) => a.startMs - b.startMs)[0];
  if (!opening || !payoff || opening.beatId !== first?.beatId || payoff.startMs / 1000 > Number(bounds.hookPayoffSec)) errors.push("hook plan opening/payoff is outside the strategy hook bound");
  for (const id of plan.hookPlan?.patternChangeBeatIds || []) if (!known.has(id)) errors.push(`hook pattern change names unknown beat ${id}`);
  const schemaFile = path.join(process.cwd(), "build", "schemas", "EditRhythmPlanV1.schema.json");
  if (fs.existsSync(schemaFile)) errors.push(...validateSchema(plan, JSON.parse(fs.readFileSync(schemaFile, "utf8"))).map(error => `schema: ${error}`));
  return [...new Set(errors)];
}

function treatmentCategory(id, categories = {}) {
  const raw = categories?.[id];
  if (typeof raw === "string") return raw;
  return raw?.category || raw?.family || raw?.kind || "";
}
function categoryMatch(id, categories, values) { return values.includes(treatmentCategory(id, categories)) || values.includes(normalize(treatmentCategory(id, categories))) || values.some(value => normalize(id).includes(normalize(value))); }
function paramsOf(row) { return Object.fromEntries((row?.parameterOptions || []).filter(item => item && typeof item.name === "string").map(item => [item.name, item.value])); }
function getTextValues(value, key = "", out = []) {
  if (typeof value === "string") { if (["text", "title", "label", "caption", "main", "secondary", "quote", "name", "value"].includes(normalize(key)) && value.trim()) out.push(value.trim()); return out; }
  if (Array.isArray(value)) { for (const item of value) getTextValues(item, key, out); return out; }
  if (isObject(value)) for (const [name, nested] of Object.entries(value)) getTextValues(nested, name, out);
  return out;
}
function wordsIn(text) { return String(text || "").trim().match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) || []; }
function eventFrom(row, type, categories, policy) {
  const params = paramsOf(row), treatmentId = String(row.treatmentId || "");
  const text = getTextValues(params).join(" ");
  const textBearing = Boolean(text.trim()) || categoryMatch(treatmentId, categories, policy.treatments.textTreatmentPatterns);
  const animated = row.animated === true || params.animated === true || params.motion === true || categoryMatch(treatmentId, categories, policy.treatments.animatedTreatmentPatterns);
  const category = treatmentCategory(treatmentId, categories);
  const graphic = type === "overlay" || categoryMatch(treatmentId, categories, policy.treatments.graphicCategories);
  const heavy = categoryMatch(treatmentId, categories, policy.treatments.heavyCategories);
  const bounds = params.bounds || params.box || params.bbox || params.rect || null;
  return {type, beatId: row.beatId, treatmentId, startMs: Number(row.startMs ?? row.wordStartMs), endMs: Number(row.endMs ?? row.wordEndMs),
    sectionId: row.sectionId || null, entityId: params.entityId || row.entityId || null, lowerThird: /lower[-_ ]?third/i.test(treatmentId) || params.kind === "lower-third",
    text, wordCount: wordsIn(text).length, textBearing, animated, graphic, heavy, category, bounds, params, row};
}

function intersects(a, b, tolerance = 0) {
  if (!isObject(a) || !isObject(b)) return false;
  const ax = Number(a.x ?? a.left), ay = Number(a.y ?? a.top), aw = Number(a.width), ah = Number(a.height);
  const bx = Number(b.x ?? b.left), by = Number(b.y ?? b.top), bw = Number(b.width), bh = Number(b.height);
  if (![ax, ay, aw, ah, bx, by, bw, bh].every(Number.isFinite)) return false;
  return ax < bx + bw - tolerance && ax + aw > bx + tolerance && ay < by + bh - tolerance && ay + ah > by + tolerance;
}
function planSectionFor(plan, event) { return plan.sections.find(section => section.sectionId === event.sectionId) || plan.sections.find(section => event.startMs >= section.startMs && event.startMs < section.endMs) || null; }
function violation(code, message, event = {}) { return {code, message, ...(event.beatId ? {beatId: event.beatId} : {}), ...(event.sectionId ? {sectionId: event.sectionId} : {}), ...(event.treatmentId ? {treatmentId: event.treatmentId} : {}), ...(Number.isSafeInteger(event.startMs) ? {atMs: event.startMs} : {})}; }

export function validateAllocationFitsRhythm({allocation, overlays = [], rhythmPlan, requirements = [], treatmentCategories = {}, policy = rhythmPlan?.policy || loadEditRhythmPolicy().policy} = {}) {
  const errors = [], heroIds = new Set(rhythmPlan?.heroBeatIds || []), signatureIds = new Set(requirements.filter(row => row.kind === "signature").map(row => row.opportunityId));
  if (!rhythmPlan || rhythmPlan.schemaVersion !== "EditRhythmPlanV1") return ["P07 allocation requires a current EditRhythmPlanV1"];
  const rows = [...(allocation?.beats || []).map(row => eventFrom(row, "base", treatmentCategories, policy)), ...(overlays?.overlays || []).map(row => eventFrom(row, "overlay", treatmentCategories, policy))];
  const totals = new Map();
  for (const event of rows) {
    const section = planSectionFor(rhythmPlan, event);
    if (!section) { errors.push(`allocation event ${event.beatId} has no rhythm section`); continue; }
    const count = totals.get(section.sectionId) || {graphics: 0, signatures: 0};
    if (event.graphic) count.graphics++;
    const beat = allocation?.beats?.find(row => row.beatId === event.beatId);
    if (beat?.opportunityIds?.some(id => signatureIds.has(id)) && event.graphic) count.signatures++;
    totals.set(section.sectionId, count);
    const intensity = section.intensityCurve.find(row => row.beatId === event.beatId)?.intensity || 0;
    const heavy = event.heavy || intensity >= Number(policy.rest.heavyIntensityThreshold);
    if (beat?.opportunityIds?.some(id => signatureIds.has(id)) && !heroIds.has(event.beatId)) errors.push(`signature treatment ${event.treatmentId} is outside a declared hero beat (${event.beatId})`);
    if (heavy && !heroIds.has(event.beatId)) errors.push(`heavy treatment ${event.treatmentId} is outside a declared hero beat (${event.beatId})`);
    if (heavy && !(section.restWindows || []).some(window => window.afterBeatId === event.beatId)) errors.push(`heavy beat ${event.beatId} has no following rest window`);
    if ((event.graphic || event.animated) && (section.restWindows || []).some(window => event.startMs < window.endMs && window.startMs < event.endMs)) errors.push(`graphic or animated treatment ${event.treatmentId} occupies a rest window`);
  }
  for (const section of rhythmPlan.sections) {
    const total = totals.get(section.sectionId) || {graphics: 0, signatures: 0}, durationMs = section.endMs - section.startMs;
    if (total.graphics * 60_000 > section.graphicsBudget.overlaysPerMinute * durationMs + 1e-6) errors.push(`graphics allocation exceeds the derived overlays-per-minute budget in ${section.sectionId}`);
    if (total.signatures > section.graphicsBudget.signatureTreatmentsPerSection) errors.push(`signature treatment allocation exceeds its hero budget in ${section.sectionId}`);
  }
  return errors;
}

function buildEvents({allocation, overlays, renderGraph, treatmentCategories, policy}) {
  const events = [...(allocation?.beats || []).map(row => eventFrom(row, "base", treatmentCategories, policy)), ...(overlays?.overlays || []).map(row => eventFrom(row, "overlay", treatmentCategories, policy))];
  const graphNodes = (renderGraph?.nodes || []).filter(row => row.kind === "visual");
  for (const event of events) {
    const node = graphNodes.find(row => row.beatId === event.beatId && row.treatmentId === event.treatmentId);
    if (node) {
      const graphParams = node.treatmentParameters || {};
      event.params = {...event.params, ...graphParams};
      event.text = getTextValues(event.params).join(" ");
      event.wordCount = wordsIn(event.text).length;
      event.textBearing ||= Boolean(event.text.trim()) || categoryMatch(event.treatmentId, treatmentCategories, policy.treatments.textTreatmentPatterns);
      event.animated ||= graphParams.animated === true || graphParams.motion === true || categoryMatch(event.treatmentId, treatmentCategories, policy.treatments.animatedTreatmentPatterns);
      event.bounds ||= node.treatmentParameters?.bounds || node.treatmentParameters?.box || node.geometry?.bounds || null;
      event.subjectRegion = node.treatmentParameters?.subjectRegion || node.treatmentParameters?.subjectBbox || null;
      event.captionSafeAreaCollision ||= node.treatmentParameters?.captionSafeAreaCollision === true;
      event.subjectRegionCollision ||= node.treatmentParameters?.subjectRegionCollision === true;
    }
    event.sectionId ||= node?.sectionId || null;
  }
  return events;
}

export function computeTimelineDensity({episodeId, rhythmPlan, allocation, overlays = {}, renderGraph = null, requirements = [], treatmentCategories = {}, policy: policyArg} = {}) {
  const policy = policyArg || loadEditRhythmPolicy().policy, violations = [];
  if (!rhythmPlan || rhythmPlan.schemaVersion !== "EditRhythmPlanV1") throw typed("SCHEMA_MISMATCH", "P10 requires an EditRhythmPlanV1 from P07");
  const events = buildEvents({allocation, overlays, renderGraph, treatmentCategories, policy});
  const heroIds = new Set(rhythmPlan.heroBeatIds || []), heroBand = rhythmPlan.derivedBounds?.heroMomentCount;
  if (!heroBand || rhythmPlan.heroBeatIds.length < heroBand.min || rhythmPlan.heroBeatIds.length > heroBand.max) violations.push(violation("HERO_COUNT_OUTSIDE_STRATEGY_BAND", `hero count ${rhythmPlan.heroBeatIds.length} is outside strategy band ${heroBand?.min}-${heroBand?.max}`));
  for (const event of events) {
    const section = planSectionFor(rhythmPlan, event);
    if (!section) { violations.push(violation("RHYTHM_SECTION_MISSING", "timeline event has no declared rhythm section", event)); continue; }
    const durationSec = (event.endMs - event.startMs) / 1000, minReadSec = event.wordCount * section.readingTimeFloorSecPerWord;
    if (event.textBearing && event.wordCount === 0) violations.push(violation("TEXT_CONTENT_UNVERIFIED", `text-bearing treatment ${event.treatmentId} has no bound text for read-time checking`, event));
    if (event.textBearing && durationSec + 1e-6 < minReadSec) violations.push(violation("TEXT_READ_TIME_TOO_SHORT", `${event.treatmentId} lasts ${durationSec.toFixed(2)}s; ${event.wordCount} words need ${minReadSec.toFixed(2)}s`, event));
    if (event.textBearing && event.row?.text === undefined && !event.text) violations.push(violation("TEXT_CONTENT_UNVERIFIED", `text-bearing treatment ${event.treatmentId} has no rendered text payload`, event));
    if (event.graphic && !event.bounds) violations.push(violation("GRAPHIC_GEOMETRY_UNVERIFIED", `graphic ${event.treatmentId} has no bound placement geometry`, event));
    if (event.captionSafeAreaCollision || intersects(event.bounds, policy.geometry?.captionSafeArea, Number(policy.geometry?.normalizedTolerance || 0))) violations.push(violation("CAPTION_SAFE_AREA_COLLISION", `${event.treatmentId} overlaps the caption safe area`, event));
    if (event.subjectRegionCollision || intersects(event.bounds, event.subjectRegion, Number(policy.geometry?.normalizedTolerance || 0))) violations.push(violation("SUBJECT_REGION_COLLISION", `${event.treatmentId} overlaps the subject region`, event));
    if (event.lowerThird && event.entityId) {
      const introductions = (requirements || []).filter(row => row.entityId === event.entityId || row.subjectEntityId === event.entityId).map(row => Number(row.wordStartMs ?? row.timing?.startMs)).filter(Number.isFinite);
      const earliest = Math.min(...introductions);
      if (Number.isFinite(earliest) && event.startMs > earliest) violations.push(violation("REPEAT_INTRODUCTION_LOWER_THIRD", `lower third for ${event.entityId} appears after its first on-screen introduction`, event));
      if (events.some(other => other !== event && other.lowerThird && other.entityId === event.entityId && other.startMs < event.startMs)) violations.push(violation("REPEAT_INTRODUCTION_LOWER_THIRD", `lower third for ${event.entityId} is repeated`, event));
    } else if (event.lowerThird) violations.push(violation("LOWER_THIRD_ENTITY_UNVERIFIED", "lower third lacks a bound named entity", event));
    if (event.heavy && !heroIds.has(event.beatId)) violations.push(violation("HEAVY_TREATMENT_OUTSIDE_HERO", `${event.treatmentId} is heavy but beat ${event.beatId} is not a declared hero`, event));
    const rest = section.restWindows?.find(window => window.afterBeatId === event.beatId);
    if (event.heavy && !rest) violations.push(violation("HEAVY_BEAT_WITHOUT_REST", `heavy beat ${event.beatId} has no following rest window`, event));
  }
  for (let left = 0; left < events.length; left++) for (let right = left + 1; right < events.length; right++) {
    const a = events[left], b = events[right];
    if (!(a.startMs < b.endMs && b.startMs < a.endMs)) continue;
    const atMs = Math.max(a.startMs, b.startMs), event = {...b, startMs: atMs};
    if (a.textBearing && b.textBearing) violations.push(violation("CONCURRENT_TEXT_GRAPHICS", `text-bearing graphics ${a.treatmentId} and ${b.treatmentId} overlap with captions`, event));
    if (a.animated && b.animated && !heroIds.has(a.beatId) && !heroIds.has(b.beatId)) violations.push(violation("ANIMATED_OVERLAYS_OUTSIDE_HERO", `animated overlays ${a.treatmentId} and ${b.treatmentId} overlap outside a declared hero beat`, event));
  }
  const spacingSec = Number(rhythmPlan.derivedBounds?.heroSpacingMinSec);
  const byTreatment = new Map();
  for (const event of events.filter(row => row.graphic).sort((a, b) => a.startMs - b.startMs)) {
    const previous = byTreatment.get(event.treatmentId);
    if (previous && (event.startMs - previous.startMs) / 1000 < spacingSec) violations.push(violation("SAME_TREATMENT_INSIDE_SPACING", `${event.treatmentId} repeats inside the ${spacingSec}s channel spacing`, event));
    byTreatment.set(event.treatmentId, event);
  }
  for (const section of rhythmPlan.sections) {
    const sectionEvents = events.filter(event => planSectionFor(rhythmPlan, event)?.sectionId === section.sectionId);
    const durationMs = section.endMs - section.startMs, graphics = sectionEvents.filter(event => event.graphic).length;
    const perMinute = graphics * 60_000 / durationMs;
    if (perMinute > section.graphicsBudget.overlaysPerMinute + 1e-6) violations.push(violation("OVERLAYS_PER_MINUTE_BUDGET", `${section.sectionId} uses ${perMinute.toFixed(2)} graphics/min against ${section.graphicsBudget.overlaysPerMinute}`, {sectionId: section.sectionId}));
  }
  const beatRows = beatIndex(allocation?.beats || []);
  for (const section of rhythmPlan.sections) for (const curve of section.intensityCurve || []) if (curve.intensity >= Number(policy.rest.heavyIntensityThreshold)) {
    const rest = section.restWindows?.find(window => window.afterBeatId === curve.beatId), after = beatRows.get(curve.beatId);
    if (!rest || !after || rest.startMs < after.endMs || rest.endMs - rest.startMs < rhythmPlan.derivedBounds.restWindowMinSec * 1000) violations.push(violation("HEAVY_BEAT_WITHOUT_REST", `heavy beat ${curve.beatId} lacks a complete following rest window`, {beatId: curve.beatId, sectionId: section.sectionId, startMs: after?.startMs}));
  }
  const normalized = violations.filter((row, index, all) => all.findIndex(item => JSON.stringify(item) === JSON.stringify(row)) === index);
  const sections = rhythmPlan.sections.map(section => {
    const sectionEvents = events.filter(event => planSectionFor(rhythmPlan, event)?.sectionId === section.sectionId), durationMs = section.endMs - section.startMs;
    return {sectionId: section.sectionId, durationMs, graphicCount: sectionEvents.filter(event => event.graphic).length,
      graphicsPerMinute: Number((sectionEvents.filter(event => event.graphic).length * 60_000 / durationMs).toFixed(3)), heroCount: section.heroBeatIds.length,
      textElements: sectionEvents.filter(event => event.textBearing).length};
  });
  return {schemaVersion: "TimelineDensityReportV1", episodeId, rhythmPlanHash: digest(Buffer.from(JSON.stringify(rhythmPlan))), status: normalized.length ? "FAIL" : "PASS",
    sections, violations: normalized, checkedInvariants: [...RHYTHM_P10_INVARIANTS]};
}

export function assertTimelineDensity(report) {
  if (!report || report.schemaVersion !== "TimelineDensityReportV1") throw typed("SCHEMA_MISMATCH", "P10 density report is malformed");
  if (report.status !== "PASS" || report.violations.length) throw typed("QA_BLOCK", `P10 timeline density rejected: ${report.violations.map(row => row.code).join(", ")}`, {densityReport: report});
  return report;
}
