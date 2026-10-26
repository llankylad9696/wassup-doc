import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {validate} from "./schema_check.mjs";
import {loadTreatmentRegistry} from "./treatment_registry.mjs";
import {computeRegistryHash} from "./capability_registry.mjs";
import {treatmentDataSatisfied,candidateDataKinds} from "./treatment_data.mjs";
import {COORDINATE_TREATMENT_BINDINGS} from "./p_data_values.mjs";
import {canonicalHash} from "./data_source_router.mjs";
import {assessFreshnessGate, chooseEpisodeFormat, loadFreshnessPolicy, freshnessPenalty, readFreshnessLedger} from "./channel_freshness.mjs";

export const TREATMENT_FIT_POLICY_FILE = "build/config/treatment_fit_policy.json";
export const OPPORTUNITY_ROLES = Object.freeze(["base", "signature", "overlay", "data"]);
export const DATA_KINDS = Object.freeze(["chapter-boundary", "coordinates", "entity", "media-candidate", "model3d", "numeric-series", "paired-states", "source-claim"]);
export const FALLBACK_CODES = Object.freeze(["TREATMENT_UNQUALIFIED", "TREATMENT_UNREGISTERED", "DATA_BINDING_FAILED", "PARAMS_INVALID"]);
const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const EPISODE = /^EP\d{3}$/;
const RUN = /^run-v1-[a-f0-9]{64}$/;
const sha = text => crypto.createHash("sha256").update(text).digest("hex");
const hashUnit = text => parseInt(sha(text).slice(0, 8), 16) / 4294967296;
const isObject = value => !!value && typeof value === "object" && !Array.isArray(value);
const keys = value => Object.keys(value || {}).sort();
const exactKeys = (value, expected) => isObject(value) && JSON.stringify(keys(value)) === JSON.stringify([...expected].sort());
const unique = values => Array.isArray(values) && new Set(values).size === values.length;
const deepFreeze = value => { if (value && typeof value === "object" && !Object.isFrozen(value)) { Object.freeze(value); for (const child of Object.values(value)) deepFreeze(child); } return value; };
const fail = (code, message, details) => Object.assign(new Error(message), {code, ...(details ? {details} : {})});
const schema = name => JSON.parse(fs.readFileSync(new URL(`../../schemas/${name}.schema.json`, import.meta.url), "utf8"));

export function validateTreatmentFitPolicy(policy) {
  const errors = [];
  const top = ["schemaVersion", "rule", "roles", "legacyFamilies", "familyRoles", "nonSpecificDataKinds", "intent", "scoring", "novelty", "exploration", "shortlistSize", "baselineTreatmentIds", "usageLedgerDir", "retentionReceiptDir"];
  if (!exactKeys(policy, top)) errors.push("policy keys must exactly match the TreatmentFitPolicyV1 contract");
  if (policy?.schemaVersion !== "TreatmentFitPolicyV1") errors.push("schemaVersion must be TreatmentFitPolicyV1");
  if (typeof policy?.rule !== "string" || !policy.rule.trim()) errors.push("rule must be a non-empty string");
  if (JSON.stringify(policy?.roles) !== JSON.stringify(OPPORTUNITY_ROLES)) errors.push("roles must equal OPPORTUNITY_ROLES in order");
  if (!isObject(policy?.familyRoles) || !Object.keys(policy.familyRoles).length) errors.push("familyRoles must be a non-empty object");
  else for (const [family, roles] of Object.entries(policy.familyRoles)) if (!SLUG.test(family) || !Array.isArray(roles) || !unique(roles) || roles.some(role => !OPPORTUNITY_ROLES.includes(role))) errors.push(`familyRoles.${family} must contain unique opportunity roles`);
  if (!isObject(policy?.legacyFamilies)) errors.push("legacyFamilies must be an object");
  else for (const [id, family] of Object.entries(policy.legacyFamilies)) if (!SLUG.test(id) || !SLUG.test(family) || !policy.familyRoles?.[family]) errors.push(`legacyFamilies.${id} must map to a declared family`);
  if (!unique(policy?.nonSpecificDataKinds) || policy.nonSpecificDataKinds.some(kind => !DATA_KINDS.includes(kind))) errors.push("nonSpecificDataKinds must contain unique DATA_KINDS");
  const intent = policy?.intent;
  if (!exactKeys(intent, ["minTokenLength", "stopTokens"]) || !Number.isInteger(intent.minTokenLength) || intent.minTokenLength < 2 || intent.minTokenLength > 6 || !unique(intent.stopTokens) || intent.stopTokens.some(token => typeof token !== "string" || !/^[a-z0-9]+$/.test(token))) errors.push("intent keys, minTokenLength, or stopTokens are invalid");
  const scoreKeys = ["dataKindPoints", "dataKindCap", "primaryRolePoints", "secondaryRolePoints", "intentTokenPoints", "intentCap", "defaultFamilyWeight", "preferredTreatmentBonus"];
  const scoring = policy?.scoring;
  if (!exactKeys(scoring, scoreKeys)) errors.push("scoring keys are invalid");
  else {
    for (const key of ["dataKindPoints", "primaryRolePoints", "intentTokenPoints", "preferredTreatmentBonus"]) if (!Number.isInteger(scoring[key]) || scoring[key] < 0 || scoring[key] > 50) errors.push(`scoring.${key} must be an integer from 0 to 50`);
    for (const key of ["dataKindCap", "intentCap", "defaultFamilyWeight"]) if (!Number.isInteger(scoring[key]) || scoring[key] < 0 || scoring[key] > 100) errors.push(`scoring.${key} must be an integer from 0 to 100`);
    if (!Number.isInteger(scoring.secondaryRolePoints) || scoring.secondaryRolePoints < 0 || scoring.secondaryRolePoints > scoring.primaryRolePoints) errors.push("scoring.secondaryRolePoints must be from 0 to primaryRolePoints");
  }
  const noveltyKeys = ["withinEpisodeTreatmentPenalty", "withinEpisodeFamilyPenalty", "crossEpisodeTreatmentPenalty", "crossEpisodeWindow", "maxPenalty"];
  const novelty = policy?.novelty;
  if (!exactKeys(novelty, noveltyKeys)) errors.push("novelty keys are invalid");
  else { for (const key of noveltyKeys) if (!Number.isInteger(novelty[key]) || novelty[key] < 0) errors.push(`novelty.${key} must be a non-negative integer`); if (novelty.crossEpisodeWindow < 1 || novelty.crossEpisodeWindow > 10) errors.push("novelty.crossEpisodeWindow must be 1..10"); if (novelty.maxPenalty > 100) errors.push("novelty.maxPenalty must be <= 100"); }
  if (!exactKeys(policy?.exploration, ["share", "maxFitGap"]) || typeof policy.exploration.share !== "number" || policy.exploration.share < 0 || policy.exploration.share > 0.25 || !Number.isInteger(policy.exploration.maxFitGap) || policy.exploration.maxFitGap < 0 || policy.exploration.maxFitGap > 100) errors.push("exploration keys or values are invalid");
  if (!Number.isInteger(policy?.shortlistSize) || policy.shortlistSize < 2 || policy.shortlistSize > 8) errors.push("shortlistSize must be 2..8");
  if (!Array.isArray(policy?.baselineTreatmentIds) || !policy.baselineTreatmentIds.length || policy.baselineTreatmentIds.length > 4 || !unique(policy.baselineTreatmentIds) || policy.baselineTreatmentIds.some(id => !SLUG.test(id) || !policy.legacyFamilies?.[id])) errors.push("baselineTreatmentIds must be 1..4 unique treatments with a declared family");
  if (policy?.usageLedgerDir !== "build/retention/treatment_usage") errors.push("usageLedgerDir is invalid");
  if (policy?.retentionReceiptDir !== "build/retention/receipts") errors.push("retentionReceiptDir is invalid");
  return {ok: errors.length === 0, errors};
}

let policyCache;
export function loadTreatmentFitPolicy() {
  if (policyCache) return policyCache;
  const file = new URL("../../config/treatment_fit_policy.json", import.meta.url);
  if (!fs.existsSync(file)) throw fail("MISSING_FIELD", `treatment fit policy is missing: ${TREATMENT_FIT_POLICY_FILE}`);
  let policy;
  try { policy = JSON.parse(fs.readFileSync(file, "utf8")); } catch (error) { throw fail("SCHEMA_MISMATCH", `treatment fit policy is invalid: ${error.message}`); }
  const checked = validateTreatmentFitPolicy(policy);
  if (!checked.ok) throw fail("SCHEMA_MISMATCH", `treatment fit policy is invalid: ${checked.errors.join("; ")}`);
  policyCache = Object.freeze({policy: deepFreeze(policy), policyHash: canonicalHash(policy)});
  return policyCache;
}

export function tokenize(values, policy) {
  const stop = new Set(policy.intent.stopTokens);
  return [...new Set((Array.isArray(values) ? values : []).filter(value => typeof value === "string").flatMap(value => value.toLowerCase().split(/[^a-z0-9]+/)).filter(token => token.length >= policy.intent.minTokenLength && !stop.has(token)))].sort();
}
export function intentTokens(rule, policy) { return rule ? tokenize([rule.trigger?.event, ...(rule.trigger?.requiredFields || []), rule.treatmentFamily], policy) : []; }

export function fitCatalogFromRows({registryHash, policy, rows} = {}) {
  if (!/^[a-f0-9]{64}$/.test(registryHash || "")) throw fail("SCHEMA_MISMATCH", "registryHash must be a SHA-256 hash");
  const policyCheck = validateTreatmentFitPolicy(policy);
  if (!policyCheck.ok) throw fail("SCHEMA_MISMATCH", `treatment fit policy is invalid: ${policyCheck.errors.join("; ")}`);
  if (!Array.isArray(rows) || !rows.length) throw fail("SCHEMA_MISMATCH", "treatment fit catalog rows must be non-empty");
  const seen = new Set();
  const normalized = rows.map(row => {
    if (!exactKeys(row, ["id", "status", "family", "serves", "requiredDataKinds"]) || !SLUG.test(row.id || "") || seen.has(row.id) || !["enabled", "qualified", "blocked", "deprecated"].includes(row.status) || !policy.familyRoles[row.family] || !Array.isArray(row.serves) || row.serves.some(v => typeof v !== "string") || (row.requiredDataKinds !== null && (!Array.isArray(row.requiredDataKinds) || !unique(row.requiredDataKinds) || row.requiredDataKinds.some(k => !DATA_KINDS.includes(k))))) throw fail("SCHEMA_MISMATCH", `invalid treatment fit catalog row ${row?.id || "(unknown)"}`);
    seen.add(row.id);
    return {id: row.id, status: row.status, family: row.family, roles: [...policy.familyRoles[row.family]], serves: [...row.serves], servesTokens: tokenize([...row.serves, row.family], policy), requiredDataKinds: row.requiredDataKinds};
  }).sort((a, b) => a.id.localeCompare(b.id));
  const policyHash = canonicalHash(policy);
  const catalogHash = canonicalHash({registryHash, policyHash, rows: normalized});
  return deepFreeze({schemaVersion: "TreatmentFitCatalogV1", registryHash, policyHash, policy, rows: normalized, catalogHash});
}

export function buildTreatmentFitCatalog({root = process.cwd(), capabilitySnapshot, policy = loadTreatmentFitPolicy().policy} = {}) {
  const registry = loadTreatmentRegistry(root);
  if (computeRegistryHash(registry) !== capabilitySnapshot?.registryHash) throw fail("STALE_CHECKPOINT", "treatment registry does not match the capability snapshot");
  const snap = new Map((capabilitySnapshot.treatments || []).map(row => [row.id, row]));
  const registryIds = new Set(registry.treatments.map(row => row.id));
  for (const id of Object.keys(policy.legacyFamilies || {})) if (!registryIds.has(id)) throw fail("SCHEMA_MISMATCH", `legacy family ${id} is not a treatment registry id`);
  const rows = registry.treatments.map(t => {
    const legacy = policy.legacyFamilies[t.id];
    if (t.family && legacy) throw fail("SCHEMA_MISMATCH", `legacy family overrides the registry family of ${t.id}`);
    if (!t.family && !legacy) throw fail("SCHEMA_MISMATCH", `treatment ${t.id} has no capability family`);
    const current = snap.get(t.id);
    if (!current) throw fail("STALE_CHECKPOINT", `capability snapshot is missing treatment ${t.id}`);
    return {id: t.id, status: current.status, family: t.family || legacy, serves: Array.isArray(t.serves) ? t.serves : [], requiredDataKinds: current.requiredDataKinds};
  });
  return fitCatalogFromRows({registryHash: capabilitySnapshot.registryHash, policy, rows});
}
export function assertCatalogMatchesSnapshot(catalog, capabilitySnapshot) {
  if (!catalog) throw fail("MISSING_FIELD", "a treatment fit catalog is required");
  const a = (catalog.rows || []).map(row => row.id).sort();
  const b = (capabilitySnapshot?.treatments || []).map(row => row.id).sort();
  const statuses = new Map((capabilitySnapshot?.treatments || []).map(row => [row.id, row.status]));
  if (catalog.schemaVersion !== "TreatmentFitCatalogV1" || catalog.registryHash !== capabilitySnapshot?.registryHash || JSON.stringify(a) !== JSON.stringify(b) || catalog.rows.some(row => row.status !== statuses.get(row.id))) throw fail("STALE_CHECKPOINT", "treatment fit catalog does not match the capability snapshot");
  return true;
}
export function treatmentFitCatalogFor(context) {
  const catalog = context?.services?.treatmentFitCatalog ?? buildTreatmentFitCatalog({root: context.root, capabilitySnapshot: context.capabilitySnapshot});
  assertCatalogMatchesSnapshot(catalog, context.capabilitySnapshot);
  if (catalog.policyHash !== loadTreatmentFitPolicy().policyHash) throw fail("STALE_CHECKPOINT", "treatment fit catalog was built from a different fit policy");
  return catalog;
}
export function opportunityKindForRule(rule) { return rule.kind || (rule.requiredDataKinds.includes("source-claim") ? "data" : rule.treatmentFamily === "overlay" ? "overlay" : "signature"); }
export function bannedTreatmentIds({profile, opportunity}) {
  const v3 = profile?.schemaVersion === "ChannelProfileV3";
  const rows = v3 ? profile.guardrails?.avoids || [] : profile?.forbiddenRules || [];
  return new Set(rows.filter(row => v3 || row.scope === "channel" || row.scope === "episode" || row.trigger?.event === opportunity.trigger?.event).flatMap(row => row.treatmentIds || []));
}
export function fitTreatment({row, opportunity, rule = null, profile, catalog}) {
  const zero = code => ({fits: false, code, dataFit: 0, roleFit: 0, intentFit: 0, fit: 0, preferred: false});
  if (row.status !== "qualified") return zero("NOT_QUALIFIED");
  if (!row.roles.includes(opportunity.kind)) return zero("ROLE_MISMATCH");
  if (bannedTreatmentIds({profile, opportunity}).has(row.id)) return zero("BANNED");
  if (!Array.isArray(row.requiredDataKinds) || !treatmentDataSatisfied(row, candidateDataKinds(opportunity))) return zero("DATA_UNSATISFIED");
  if (row.requiredDataKinds.includes("coordinates")) {
    const binding = COORDINATE_TREATMENT_BINDINGS[row.id];
    const n = new Set((opportunity.dataRefs || []).filter(ref => ref.kind === "coordinates").flatMap(ref => ref.refIds || [])).size;
    if (!binding || n < binding.minPoints || (binding.maxPoints !== null && n > binding.maxPoints)) return zero("POINT_BOUNDS");
  }
  const specific = new Set((opportunity.dataRefs || []).map(ref => ref.kind).filter(kind => !catalog.policy.nonSpecificDataKinds.includes(kind)));
  const consumed = row.requiredDataKinds.filter(kind => specific.has(kind));
  const tokens = intentTokens(rule, catalog.policy);
  const hits = tokens.filter(token => row.servesTokens.includes(token));
  const preferred = Boolean(rule?.preferredTreatmentIds?.includes(row.id));
  if (rule && (specific.size > 0 || tokens.length > 0) && consumed.length === 0 && hits.length === 0 && !preferred) return zero("NO_SPECIFIC_OR_INTENT");
  const s = catalog.policy.scoring;
  const dataFit = Math.min(s.dataKindCap, s.dataKindPoints * consumed.length);
  const roleFit = row.roles[0] === opportunity.kind ? s.primaryRolePoints : s.secondaryRolePoints;
  const intentFit = Math.min(s.intentCap, s.intentTokenPoints * hits.length);
  return {fits: true, code: null, dataFit, roleFit, intentFit, fit: Math.min(100, dataFit + roleFit + intentFit), preferred};
}
export function deriveCandidateTreatmentIds({opportunity, rule = null, profile, catalog} = {}) {
  return catalog.rows.filter(row => fitTreatment({row, opportunity, rule, profile, catalog}).fits).map(row => row.id).sort();
}
export function probeOpportunityForRule(rule) {
  return {opportunityId: `probe:${rule.ruleId}`, ruleId: rule.ruleId, kind: opportunityKindForRule(rule), trigger: rule.trigger, dataRefs: rule.requiredDataKinds.map(kind => ({kind, refIds: kind === "coordinates" ? ["probe-a", "probe-b"] : ["probe"]}))};
}
export function ruleCandidateTreatmentIds({rule, profile, catalog}) { return deriveCandidateTreatmentIds({opportunity: probeOpportunityForRule(rule), rule, profile, catalog}); }
export function essentialRuleFitErrors({profile, catalog}) {
  const errors = [];
  for (const family of Object.keys(profile?.treatmentStyle?.familyWeights || {})) if (!catalog.policy.familyRoles[family]) errors.push(`treatmentStyle family ${family} is not a capability family`);
  const essentialRules = profile?.schemaVersion === "ChannelProfileV3" ? [] : profile?.essentialRules || [];
  for (const rule of essentialRules) if (rule.qualificationRequired === true && !ruleCandidateTreatmentIds({rule, profile, catalog}).length) errors.push(`essential rule ${rule.ruleId} has no qualified treatment that fits its data and context`);
  return errors;
}

function formatMenuEntryForTreatment(row, profile) {
  if (profile?.schemaVersion !== "ChannelProfileV3") return null;
  const entries = profile.formatMenu?.treatmentFamilies || [];
  return entries.find(entry => entry.id === row.family) || entries.find(entry => entry.treatmentIds?.includes(row.id)) || null;
}

export function validateTreatmentUsageRecord(value) {
  const errors = validate(value, schema("TreatmentUsageRecordV1"));
  if (Array.isArray(value?.usage) && value.usage.some((row, i) => i > 0 && value.usage[i - 1].treatmentId >= row.treatmentId)) errors.push("usage treatmentIds must be strictly ascending");
  const {recordHash, ...body} = value || {};
  if (recordHash !== canonicalHash(body)) errors.push("recordHash does not recompute");
  return {ok: errors.length === 0, errors};
}
export function buildTreatmentUsageRecord({channelId, episodeId, runId, renderGraph, catalog} = {}) {
  if (!SLUG.test(channelId || "") || !EPISODE.test(episodeId || "") || !RUN.test(runId || "") || !Array.isArray(renderGraph?.nodes)) throw fail("MISSING_FIELD", "usage record identity and render graph nodes are required");
  const counts = new Map();
  for (const node of renderGraph.nodes) if (node.kind === "visual" && typeof node.treatmentId === "string") counts.set(node.treatmentId, (counts.get(node.treatmentId) || 0) + 1);
  const usage = [...counts].map(([treatmentId, count]) => { const row = catalog.rows.find(item => item.id === treatmentId); if (!row) throw fail("SCHEMA_MISMATCH", `rendered treatment ${treatmentId} is not in the fit catalog`); return {treatmentId, family: row.family, count}; }).sort((a, b) => a.treatmentId.localeCompare(b.treatmentId));
  const record = {schemaVersion: "TreatmentUsageRecordV1", channelId, episodeId, runId, graphHash: renderGraph.graphHash, usage};
  record.recordHash = canonicalHash(record);
  return record;
}

export function buildNoveltySnapshot({root, channelId, episodeId, runId, policy} = {}) {
  if (!SLUG.test(channelId || "") || !EPISODE.test(episodeId || "") || !RUN.test(runId || "")) throw fail("MISSING_FIELD", "novelty snapshot identity is invalid");
  const receiptDir = path.join(root, policy.retentionReceiptDir);
  const current = Number(episodeId.slice(2));
  const files = fs.existsSync(receiptDir) ? fs.readdirSync(receiptDir).filter(name => /^EP\d{3}\.json$/.test(name) && Number(name.slice(2, 5)) < current).sort((a, b) => Number(b.slice(2, 5)) - Number(a.slice(2, 5))).slice(0, policy.novelty.crossEpisodeWindow) : [];
  const records = files.map(file => {
    const bytes = fs.readFileSync(path.join(receiptDir, file)); let receipt;
    try { receipt = JSON.parse(bytes.toString("utf8")); } catch { throw fail("SCHEMA_MISMATCH", `retention receipt ${file} is invalid`); }
    if (typeof receipt.runId !== "string" || !receipt.runId) throw fail("SCHEMA_MISMATCH", `retention receipt ${file} has no runId`);
    const ep = file.slice(0, 5), retentionReceiptPath = `${policy.retentionReceiptDir}/${file}`, retentionReceiptHash = sha(bytes);
    const recordPath = `${policy.usageLedgerDir}/${channelId}/${ep}/${receipt.runId}.json`, absolute = path.join(root, recordPath);
    if (!fs.existsSync(absolute)) return {episodeId: ep, status: "NO_RECORD", retentionReceiptPath, retentionReceiptHash, recordPath: null, recordHash: null, usage: []};
    let record; try { record = JSON.parse(fs.readFileSync(absolute, "utf8")); } catch { throw fail("STALE_CHECKPOINT", `treatment usage record ${recordPath} is invalid`); }
    if (!validateTreatmentUsageRecord(record).ok || record.channelId !== channelId || record.episodeId !== ep || record.runId !== receipt.runId) throw fail("STALE_CHECKPOINT", `treatment usage record ${recordPath} is invalid`);
    return {episodeId: ep, status: "RECORDED", retentionReceiptPath, retentionReceiptHash, recordPath, recordHash: record.recordHash, usage: record.usage.map(({treatmentId, count}) => ({treatmentId, count}))};
  }).sort((a, b) => a.episodeId.localeCompare(b.episodeId));
  const snapshot = {schemaVersion: "NoveltySnapshotV1", channelId, episodeId, runId, window: policy.novelty.crossEpisodeWindow, records};
  snapshot.snapshotHash = canonicalHash(snapshot);
  return snapshot;
}
export function verifyNoveltySnapshot({root, snapshot} = {}) {
  const errors = [];
  const {snapshotHash, ...body} = snapshot || {};
  if (snapshotHash !== canonicalHash(body)) errors.push("snapshotHash does not recompute");
  for (const row of snapshot?.records || []) {
    const receipt = path.join(root, row.retentionReceiptPath || "");
    if (!fs.existsSync(receipt) || sha(fs.readFileSync(receipt)) !== row.retentionReceiptHash) { errors.push(`retention receipt ${row.episodeId} is stale`); continue; }
    if (row.status === "RECORDED") {
      const file = path.join(root, row.recordPath || ""); let record;
      try { record = JSON.parse(fs.readFileSync(file, "utf8")); } catch { errors.push(`treatment usage record ${row.episodeId} is missing or invalid`); continue; }
      if (!validateTreatmentUsageRecord(record).ok || record.recordHash !== row.recordHash || JSON.stringify(record.usage.map(({treatmentId, count}) => ({treatmentId, count}))) !== JSON.stringify(row.usage)) errors.push(`treatment usage record ${row.episodeId} differs from the snapshot`);
    }
  }
  return {ok: !errors.length, errors};
}
export function loadNoveltySnapshot({root, channelId, episodeId, runId, policy} = {}) {
  const relative = `build/runtime/pipeline/${episodeId}/runs/${runId}/allocation/novelty_snapshot.json`, file = path.join(root, relative);
  if (fs.existsSync(file)) {
    let frozen; try { frozen = JSON.parse(fs.readFileSync(file, "utf8")); } catch { throw fail("STALE_CHECKPOINT", "frozen novelty snapshot is invalid"); }
    const checked = verifyNoveltySnapshot({root, snapshot: frozen});
    if (frozen.channelId !== channelId || frozen.episodeId !== episodeId || frozen.runId !== runId || !checked.ok) throw fail("STALE_CHECKPOINT", `frozen novelty snapshot is stale: ${checked.errors.join("; ")}`);
    return frozen;
  }
  const snapshot = buildNoveltySnapshot({root, channelId, episodeId, runId, policy});
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(snapshot, null, 2)}\n`, {flag: "wx"}); fs.renameSync(tmp, file);
  return snapshot;
}

export function rankChannelFormatMenu({episodeId, profile, ledgerRows = null, policy = null, chapterCount = 3, angleStatement, differentiationNote, root = process.cwd()} = {}) {
  const activePolicy = policy || loadFreshnessPolicy({root});
  const history = ledgerRows || readFreshnessLedger({root, channelSlug: profile?.channelId});
  return chooseEpisodeFormat({episodeId, formatMenu: profile?.formatMenu, ledgerRows: history, policy: activePolicy, chapterCount, angleStatement, differentiationNote});
}

export function rankEpisodeTreatments({episodeId, runId, opportunities, inventory, profile, catalog, noveltySnapshot, episodeChoices = null, freshnessLedger = null, freshnessPolicy = null, root = process.cwd()} = {}) {
  if (!EPISODE.test(episodeId || "") || !RUN.test(runId || "") || !Array.isArray(opportunities) || !opportunities.length || !Array.isArray(inventory?.usable) || !/^[a-f0-9]{64}$/.test(inventory?.candidateHash || "") || !/^[a-f0-9]{64}$/.test(profile?.profileHash || "") || catalog?.schemaVersion !== "TreatmentFitCatalogV1" || !noveltySnapshot?.snapshotHash) throw fail("MISSING_FIELD", "ranking identity, opportunities, inventory, profile, catalog, and novelty snapshot are required");
  const policy = catalog.policy, weights = profile.treatmentStyle?.familyWeights || {};
  const currentFreshnessPolicy = profile.schemaVersion === "ChannelProfileV3" ? freshnessPolicy || loadFreshnessPolicy({root}) : null;
  const currentFreshnessLedger = currentFreshnessPolicy ? freshnessLedger || readFreshnessLedger({root, channelSlug: profile.channelId}) : [];
  if (episodeChoices && currentFreshnessPolicy) {
    const gate = assessFreshnessGate({episodeChoices, ledgerRows: currentFreshnessLedger, policy: currentFreshnessPolicy, episodeId});
    if (!gate.ok) throw fail("FRESHNESS_GATE_FAIL", `P07 channel freshness caps fail: ${gate.violations.map(row => `${row.dimension}.${row.rule}`).join(", ")}`);
  }
  for (const family of Object.keys(weights)) if (!policy.familyRoles[family]) throw fail("SCHEMA_MISMATCH", `treatmentStyle family ${family} is not a capability family`);
  const profileRules = profile.schemaVersion === "ChannelProfileV3" ? [] : [...(profile.essentialRules || []), ...(profile.optionalRules || [])];
  const ruleById = new Map(profileRules.map(rule => [rule.ruleId, rule]));
  const rowById = new Map(catalog.rows.map(row => [row.id, row]));
  const crossUses = new Map(); let recordedCount = 0;
  for (const record of noveltySnapshot.records || []) if (record.status === "RECORDED") { recordedCount++; for (const usage of record.usage) crossUses.set(usage.treatmentId, (crossUses.get(usage.treatmentId) || 0) + usage.count); }
  const ordered = opportunities.filter(op => op.kind !== "audio").sort((a, b) => a.timing.startMs - b.timing.startMs || a.opportunityId.localeCompare(b.opportunityId));
  const withinT = new Map(), withinF = new Map(), rows = [];
  for (const op of ordered) {
    const rule = ruleById.get(op.ruleId) || null;
    const ranked = (op.candidateTreatmentIds || []).map(id => {
      const row = rowById.get(id); const fit = row && fitTreatment({row, opportunity: op, rule, profile, catalog});
      if (!row || !fit.fits) throw fail("STALE_CHECKPOINT", `P03 candidate ${id} no longer fits opportunity ${op.opportunityId}`);
      const available = inventory.usable.some(u => u.opportunityId === op.opportunityId && (u.treatmentOptions || []).includes(id));
      const menuWeight = Number(formatMenuEntryForTreatment(row, profile)?.weight);
      const style = (weights[row.family] ?? policy.scoring.defaultFamilyWeight) + (fit.preferred ? policy.scoring.preferredTreatmentBonus : 0) + (Number.isFinite(menuWeight) ? Math.round(menuWeight / 10) : 0);
      const withinUses = withinT.get(id) || 0, familyUses = withinF.get(row.family) || 0, cross = crossUses.get(id) || 0;
      const channelPenalty = currentFreshnessPolicy ? freshnessPenalty({dimension: "treatmentFamilies", choice: row.family, ledgerRows: currentFreshnessLedger, policy: currentFreshnessPolicy, episodeId}) : 0;
      const novelty = Math.min(policy.novelty.maxPenalty, withinUses * policy.novelty.withinEpisodeTreatmentPenalty + familyUses * policy.novelty.withinEpisodeFamilyPenalty + (recordedCount ? Math.round(cross * policy.novelty.crossEpisodeTreatmentPenalty / recordedCount) : 0) + channelPenalty);
      return {treatmentId: id, family: row.family, rank: 0, available, fit: fit.fit, dataFit: fit.dataFit, roleFit: fit.roleFit, intentFit: fit.intentFit, style, preferred: fit.preferred, novelty, withinUses, familyUses, crossUses: cross, score: fit.fit + style - novelty};
    }).sort((a, b) => b.score - a.score || b.fit - a.fit || a.treatmentId.localeCompare(b.treatmentId));
    const draw = hashUnit(`${episodeId}\0${op.opportunityId}\0exploration`), available = ranked.filter(entry => entry.available), maxFit = Math.max(-Infinity, ...available.map(entry => entry.fit));
    const pool = available.filter(entry => entry.fit >= maxFit - policy.exploration.maxFitGap);
    let exploration = {draw, explored: false, treatmentId: null};
    if (draw < policy.exploration.share && pool.length >= 2) {
      const explorer = [...pool].sort((a, b) => (a.withinUses + a.crossUses) - (b.withinUses + b.crossUses) || hashUnit(`${episodeId}\0${op.opportunityId}\0${a.treatmentId}`) - hashUnit(`${episodeId}\0${op.opportunityId}\0${b.treatmentId}`) || a.treatmentId.localeCompare(b.treatmentId))[0];
      ranked.splice(ranked.indexOf(explorer), 1); ranked.unshift(explorer); exploration = {draw, explored: true, treatmentId: explorer.treatmentId};
    }
    ranked.forEach((entry, index) => { entry.rank = index + 1; });
    const provisionalTreatmentId = ranked.find(entry => entry.available)?.treatmentId || null;
    if (provisionalTreatmentId) { const row = rowById.get(provisionalTreatmentId); withinT.set(provisionalTreatmentId, (withinT.get(provisionalTreatmentId) || 0) + 1); withinF.set(row.family, (withinF.get(row.family) || 0) + 1); }
    rows.push({opportunityId: op.opportunityId, beatId: op.beatId, kind: op.kind, startMs: op.timing.startMs, exploration, provisionalTreatmentId, ranked});
  }
  const result = {schemaVersion: "TreatmentRankingV1", episodeId, runId, channelId: profile.channelId, profileHash: profile.profileHash, policyHash: catalog.policyHash, catalogHash: catalog.catalogHash, inventoryHash: inventory.candidateHash, shortlistSize: policy.shortlistSize, baselineTreatmentIds: [...policy.baselineTreatmentIds], fallbackDepth: profile.fallbackPolicy.maxDepth, noveltySnapshot, rows};
  result.rankingHash = canonicalHash(result);
  return result;
}
export function validateTreatmentRanking(value) {
  const errors = validate(value, schema("TreatmentRankingV1"));
  const {rankingHash, ...body} = value || {};
  if (rankingHash !== canonicalHash(body)) errors.push("rankingHash does not recompute");
  const {snapshotHash, ...snapshotBody} = value?.noveltySnapshot || {};
  if (snapshotHash !== canonicalHash(snapshotBody)) errors.push("noveltySnapshot hash does not recompute");
  for (const row of value?.rows || []) { if (row.ranked.some((entry, index) => entry.rank !== index + 1) || new Set(row.ranked.map(entry => entry.treatmentId)).size !== row.ranked.length) errors.push(`ranking row ${row.opportunityId} ranks or treatment IDs are invalid`); }
  return {ok: errors.length === 0, errors};
}
export function rankedTreatmentIdsFor({ranking, opportunityId}) { return ranking?.rows?.find(row => row.opportunityId === opportunityId)?.ranked.map(entry => entry.treatmentId) || []; }
export function beatShortlist({ranking, opportunityIds, options} = {}) {
  const ids = new Set(opportunityIds || []), treatments = new Map();
  for (const row of ranking?.rows || []) if (ids.has(row.opportunityId)) for (const entry of row.ranked) if (entry.available && (options || []).some(option => option.treatmentId === entry.treatmentId)) {
    const current = treatments.get(entry.treatmentId) || {treatmentId: entry.treatmentId, minRank: Infinity, score: -Infinity};
    current.minRank = Math.min(current.minRank, entry.rank); current.score = Math.max(current.score, entry.score); treatments.set(entry.treatmentId, current);
  }
  // The ranked top N, then the plain real-media baselines (play the footage, still with motion) whenever they are available: novelty
  // pushes them out of the top N after a few uses, yet they are the uncapped backbone the channel's real-visual targets need (F22).
  const ordered = [...treatments.values()].sort((a, b) => a.minRank - b.minRank || b.score - a.score || a.treatmentId.localeCompare(b.treatmentId));
  const top = ordered.slice(0, ranking?.shortlistSize || 0), baselines = ordered.slice(top.length).filter(row => (ranking?.baselineTreatmentIds || []).includes(row.treatmentId));
  return [...top, ...baselines].map((row, index) => ({...row, rank: index + 1}));
}
export function engineFallbackChain({ranking, opportunityIds, options, selected} = {}) {
  return beatShortlist({ranking, opportunityIds, options}).filter(row => row.treatmentId !== selected.treatmentId && options.some(option => option.candidateId === selected.candidateId && option.treatmentId === row.treatmentId)).slice(0, ranking.fallbackDepth).map(row => ({treatmentId: row.treatmentId, candidateId: selected.candidateId}));
}
