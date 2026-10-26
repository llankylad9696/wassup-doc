import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const EPISODE = /^EP\d{3}$/u;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const DIMENSIONS = Object.freeze(["structureArchetype", "hookType", "chapterOpenerFamilies", "treatmentFamilies", "musicCueFamilies", "thumbnailCompositionClasses", "titleFormula"]);
const MENU_KEYS = Object.freeze({structureArchetype: "structureArchetypes", hookType: "hookTypes", chapterOpenerFamilies: "chapterOpenerFamilies", treatmentFamilies: "treatmentFamilies", musicCueFamilies: "musicCueFamilies", thumbnailCompositionClasses: "thumbnailCompositionClasses", titleFormula: "titleFormulas"});
const lexical = (a, b) => String(a).localeCompare(String(b), "en");
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort(lexical).map(key => [key, stable(value[key])])) : value;
const stableJson = value => JSON.stringify(stable(value));
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const fail = (code, message) => { throw Object.assign(new Error(message), {code, errorClass: code}); };
const numberEntry = row => row && typeof row === "object" && Number.isFinite(row.value) && typeof row.basis === "string" && row.basis.trim() && typeof row.provisional === "boolean";

export const EPISODE_CHOICE_DIMENSIONS = DIMENSIONS;
export const EPISODE_CHOICE_MENU_KEYS = MENU_KEYS;

/** Validate the unpinned, evidence-backed policy used by channel-level freshness checks. */
export function validateFreshnessPolicy(policy) {
  const errors = [];
  if (policy?.schemaVersion !== "ChannelFreshnessPolicyV1") errors.push("schemaVersion must be ChannelFreshnessPolicyV1");
  if (!policy?.validationEpisode || !["provisional", "measured"].includes(policy.validationEpisode.status) || typeof policy.validationEpisode.basis !== "string" || !policy.validationEpisode.basis.trim()) errors.push("validationEpisode status and basis are required");
  for (const [name, row] of [["windowEpisodes", policy?.windowEpisodes], ["selectionPenalty", policy?.selectionPenalty]]) if (!numberEntry(row) || row.value < 0 || name === "windowEpisodes" && (!Number.isInteger(row.value) || row.value < 1)) errors.push(`${name} requires a non-negative value, basis, and provisional label`);
  const required = {
    structureArchetype: ["cooldownEpisodes"], hookType: ["cooldownEpisodes"],
    chapterOpenerFamilies: ["maxShareWithinEpisode", "maxShareAcrossWindow", "cooldownPenalty"],
    treatmentFamilies: ["cooldownPenalty"], musicCueFamilies: ["cooldownEpisodes"],
    thumbnailCompositionClasses: ["windowEpisodes", "maxRepeatsInWindow"], titleFormula: ["cooldownEpisodes"],
  };
  if (!policy?.dimensions || typeof policy.dimensions !== "object" || Array.isArray(policy.dimensions)) errors.push("dimensions must be an object");
  for (const [dimension, fields] of Object.entries(required)) {
    const row = policy?.dimensions?.[dimension];
    if (!row || typeof row !== "object" || Array.isArray(row)) { errors.push(`dimension ${dimension} is missing`); continue; }
    for (const field of fields) if (!numberEntry(row[field]) || row[field].value < 0) errors.push(`${dimension}.${field} requires a non-negative value, basis, and provisional label`);
    for (const field of ["cooldownEpisodes", "windowEpisodes", "maxRepeatsInWindow"]) if (row[field] && !Number.isInteger(row[field].value)) errors.push(`${dimension}.${field}.value must be an integer`);
    for (const field of ["maxShareWithinEpisode", "maxShareAcrossWindow"]) if (row[field] && row[field].value > 1) errors.push(`${dimension}.${field}.value must not exceed one`);
  }
  return {ok: errors.length === 0, errors};
}

export function loadFreshnessPolicy({root = process.cwd()} = {}) {
  const file = path.resolve(root, "build/config/channel_freshness_policy.json");
  let policy;
  try { policy = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { fail("FRESHNESS_POLICY_INVALID", `channel freshness policy is unavailable: ${error.message}`); }
  const checked = validateFreshnessPolicy(policy);
  if (!checked.ok) fail("FRESHNESS_POLICY_INVALID", checked.errors.join("; "));
  return policy;
}

function assertChoices(choices) {
  if (!choices || choices.schemaVersion !== "EpisodeChoicesV1" || typeof choices.structureArchetype !== "string" || !choices.structureArchetype.trim() ||
      typeof choices.hookType !== "string" || !choices.hookType.trim() || typeof choices.titleFormula !== "string" || !choices.titleFormula.trim() ||
      !Array.isArray(choices.chapterOpenerFamilies) || !choices.chapterOpenerFamilies.length || choices.chapterOpenerFamilies.some(value => typeof value !== "string" || !value.trim()) ||
      !Array.isArray(choices.treatmentFamilies) || choices.treatmentFamilies.some(value => typeof value !== "string" || !value.trim()) ||
      !Array.isArray(choices.musicCueFamilies) || choices.musicCueFamilies.some(value => typeof value !== "string" || !value.trim()) ||
      !Array.isArray(choices.thumbnailCompositionClasses) || !choices.thumbnailCompositionClasses.length || choices.thumbnailCompositionClasses.some(value => typeof value !== "string" || !value.trim()) ||
      typeof choices.angleStatement !== "string" || !choices.angleStatement.trim() || typeof choices.differentiationNote !== "string" || !choices.differentiationNote.trim()) {
    fail("FRESHNESS_CHOICES_INVALID", "EpisodeChoicesV1 is missing a required channel-format choice or original angle evidence");
  }
  return choices;
}

/** Hash every channel-format dimension while leaving prose evidence independently reviewable. */
export function episodeChoicesSignature(choices) {
  assertChoices(choices);
  const projection = Object.fromEntries(DIMENSIONS.map(dimension => [dimension, choices[dimension]]));
  return sha256(stableJson(projection));
}

export function freshnessPolicyHash(policy) {
  const checked = validateFreshnessPolicy(policy);
  if (!checked.ok) fail("FRESHNESS_POLICY_INVALID", checked.errors.join("; "));
  return sha256(stableJson(policy));
}

function ledgerFile(root, channelSlug) {
  if (!SLUG.test(String(channelSlug || ""))) fail("FRESHNESS_LEDGER_INVALID", "channel freshness ledger requires a channel research slug");
  const base = path.resolve(root), file = path.resolve(base, "research", "channels", channelSlug, "freshness_ledger.jsonl");
  if (!file.startsWith(`${base}${path.sep}`)) fail("FRESHNESS_LEDGER_INVALID", "channel freshness ledger path escapes the project root");
  return file;
}

function verifyLedgerRow(row, index) {
  if (row?.schemaVersion !== "FreshnessLedgerRowV1" || typeof row.channelId !== "string" || !row.channelId.trim() || !EPISODE.test(String(row.episodeId || "")) ||
      !Number.isFinite(Date.parse(row.deliveredAt)) || !/^[a-f0-9]{64}$/u.test(row.finalSha256 || "") || !/^[a-f0-9]{64}$/u.test(row.freshnessPolicyHash || "") ||
      !/^[a-f0-9]{64}$/u.test(row.episodeChoicesSignature || "") || row.episodeChoicesSignature !== episodeChoicesSignature(row.episodeChoices)) {
    fail("FRESHNESS_LEDGER_INVALID", `freshness ledger row ${index + 1} has an invalid identity or episode-choice signature`);
  }
  const {rowHash, ...body} = row;
  if (!/^[a-f0-9]{64}$/u.test(rowHash || "") || rowHash !== sha256(stableJson(body))) fail("FRESHNESS_LEDGER_INVALID", `freshness ledger row ${index + 1} hash does not recompute`);
  return row;
}

/** Read the channel-owned ledger in append order; malformed evidence fails closed. */
export function readFreshnessLedger({root = process.cwd(), channelSlug} = {}) {
  const file = ledgerFile(root, channelSlug);
  if (!fs.existsSync(file)) return [];
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) fail("FRESHNESS_LEDGER_INVALID", "freshness ledger is not a regular file");
  return fs.readFileSync(file, "utf8").split(/\r?\n/u).filter(Boolean).map((line, index) => {
    let row;
    try { row = JSON.parse(line); } catch { fail("FRESHNESS_LEDGER_INVALID", `freshness ledger row ${index + 1} is malformed JSON`); }
    return verifyLedgerRow(row, index);
  });
}

const normalizedValues = value => Array.isArray(value) ? value.map(String) : [String(value || "")].filter(Boolean);
const choiceValues = (choices, dimension) => normalizedValues(choices?.[dimension]);
const priorRows = ({ledgerRows = [], episodeId = null, limit = Number.MAX_SAFE_INTEGER} = {}) => ledgerRows.filter(row => row.episodeId !== episodeId).slice(-limit).reverse();
const recentCount = (rows, dimension, target) => rows.reduce((sum, row) => sum + choiceValues(row.episodeChoices, dimension).filter(value => value === target).length, 0);

/** Compute the bounded ranking penalty from delivered channel history. */
export function freshnessPenalty({dimension, choice, ledgerRows = [], policy, episodeId = null} = {}) {
  const dimensionPolicy = policy?.dimensions?.[dimension];
  if (!dimensionPolicy || !Number.isFinite(policy?.selectionPenalty?.value)) fail("FRESHNESS_POLICY_INVALID", `freshness policy has no ranking rule for ${dimension}`);
  const window = Math.max(1, Math.floor(policy.windowEpisodes.value));
  const recent = priorRows({ledgerRows, episodeId, limit: window});
  const perChoice = dimensionPolicy.cooldownPenalty?.value ?? policy.selectionPenalty.value;
  const appearances = recentCount(recent, dimension, choice);
  return Math.min(100, appearances * perChoice);
}

function coolsDown(choices, dimension, candidate, ledgerRows, policy, episodeId) {
  if (dimension === "thumbnailCompositionClasses") {
    const row = policy.dimensions.thumbnailCompositionClasses;
    const recent = priorRows({ledgerRows, episodeId, limit: row.windowEpisodes.value});
    return recentCount(recent, dimension, candidate) >= row.maxRepeatsInWindow.value;
  }
  const cooldown = policy.dimensions?.[dimension]?.cooldownEpisodes?.value || 0;
  if (!cooldown) return false;
  return priorRows({ledgerRows, episodeId, limit: cooldown}).some(row => choiceValues(row.episodeChoices, dimension).includes(candidate));
}

function rankEntries({dimension, entries, ledgerRows, policy, episodeId}) {
  if (!Array.isArray(entries) || !entries.length) fail("FRESHNESS_MENU_INVALID", `format menu ${MENU_KEYS[dimension]} is empty`);
  const seen = new Set();
  return entries.map(entry => {
    if (!entry || typeof entry.id !== "string" || !entry.id.trim() || !Number.isFinite(entry.weight) || !Array.isArray(entry.evidenceRefs) || typeof entry.basis !== "string" || !entry.basis.trim() || seen.has(entry.id))
      fail("FRESHNESS_MENU_INVALID", `format menu ${MENU_KEYS[dimension]} contains a malformed or duplicate choice`);
    seen.add(entry.id);
    const penalty = freshnessPenalty({dimension, choice: entry.id, ledgerRows, policy, episodeId});
    const cooldown = coolsDown(null, dimension, entry.id, ledgerRows, policy, episodeId);
    return {...entry, cooldownPenalty: penalty, coolingDown: cooldown, score: entry.weight - penalty - (cooldown ? 1000 : 0)};
  }).sort((a, b) => b.score - a.score || lexical(a.id, b.id));
}

function chooseOne({dimension, menu, ledgerRows, policy, episodeId}) {
  const ranked = rankEntries({dimension, entries: menu?.[MENU_KEYS[dimension]], ledgerRows, policy, episodeId});
  const selected = ranked.find(row => !row.coolingDown);
  if (!selected) fail("FRESHNESS_MENU_EXHAUSTED", `all ${dimension} choices are within their freshness cooldown`);
  return {selected, ranked};
}

function chooseOpenerMix({menu, ledgerRows, policy, episodeId, chapterCount}) {
  const dimension = "chapterOpenerFamilies";
  const ranked = rankEntries({dimension, entries: menu?.[MENU_KEYS[dimension]], ledgerRows, policy, episodeId}).filter(row => !row.coolingDown);
  if (ranked.length < 2) fail("FRESHNESS_MENU_EXHAUSTED", "chapter-opener freshness requires at least two eligible menu families");
  const count = Math.max(2, chapterCount);
  const cap = Math.floor(policy.dimensions.chapterOpenerFamilies.maxShareWithinEpisode.value * count + 1e-9);
  if (cap < 1 || cap * ranked.length < count) fail("FRESHNESS_POLICY_INVALID", "chapter-opener cap cannot be satisfied by the current menu");
  const result = [], used = new Map();
  while (result.length < count) {
    const next = ranked.find(row => (used.get(row.id) || 0) < cap);
    if (!next) fail("FRESHNESS_MENU_EXHAUSTED", "chapter-opener menu cannot satisfy the within-episode share cap");
    result.push(next.id); used.set(next.id, (used.get(next.id) || 0) + 1);
    ranked.push(ranked.shift());
  }
  return {selected: result, ranked};
}

/** Rank the profile's choices and select a varied episode plan without changing its identity anchors. */
export function chooseEpisodeFormat({formatMenu, ledgerRows = [], policy, episodeId, chapterCount = 3, angleStatement, differentiationNote} = {}) {
  const validPolicy = validateFreshnessPolicy(policy);
  if (!validPolicy.ok) fail("FRESHNESS_POLICY_INVALID", validPolicy.errors.join("; "));
  if (!EPISODE.test(String(episodeId || ""))) fail("FRESHNESS_CHOICES_INVALID", "format selection requires the active episode identity");
  const selected = {}, rankings = {};
  for (const dimension of ["structureArchetype", "hookType", "treatmentFamilies", "musicCueFamilies", "thumbnailCompositionClasses", "titleFormula"]) {
    const row = chooseOne({dimension, menu: formatMenu, ledgerRows, policy, episodeId});
    selected[dimension] = row.selected.id; rankings[dimension] = row.ranked;
  }
  const opener = chooseOpenerMix({menu: formatMenu, ledgerRows, policy, episodeId, chapterCount});
  selected.chapterOpenerFamilies = opener.selected; rankings.chapterOpenerFamilies = opener.ranked;
  // A delivery must have three composition choices for the current three-variant thumbnail package.
  const thumbnailMenu = rankEntries({dimension: "thumbnailCompositionClasses", entries: formatMenu.thumbnailCompositionClasses, ledgerRows, policy, episodeId}).filter(row => !row.coolingDown);
  if (thumbnailMenu.length < 3) fail("FRESHNESS_MENU_EXHAUSTED", "three distinct eligible thumbnail composition classes are required");
  selected.thumbnailCompositionClasses = thumbnailMenu.slice(0, 3).map(row => row.id);
  const treatmentMenu = rankEntries({dimension: "treatmentFamilies", entries: formatMenu.treatmentFamilies, ledgerRows, policy, episodeId});
  selected.treatmentFamilies = treatmentMenu.filter(row => row.score > 0).slice(0, Math.min(4, treatmentMenu.length)).map(row => row.id);
  const musicMenu = rankEntries({dimension: "musicCueFamilies", entries: formatMenu.musicCueFamilies, ledgerRows, policy, episodeId}).filter(row => !row.coolingDown);
  if (!musicMenu.length) fail("FRESHNESS_MENU_EXHAUSTED", "music-cue menu has no eligible mood family");
  selected.musicCueFamilies = [musicMenu[0].id];
  const choices = assertChoices({schemaVersion: "EpisodeChoicesV1", ...selected,
    angleStatement: String(angleStatement || "").trim(), differentiationNote: String(differentiationNote || "").trim()});
  return {episodeChoices: choices, rankings};
}

function shareRows({choices, rows, dimension}) {
  const counts = new Map();
  for (const row of rows) for (const value of choiceValues(row.episodeChoices, dimension)) counts.set(value, (counts.get(value) || 0) + 1);
  return counts;
}

/** Apply hard channel-level cooldowns and caps to all seven recorded freshness dimensions. */
export function assessFreshnessGate({episodeChoices, ledgerRows = [], policy, episodeId = null} = {}) {
  assertChoices(episodeChoices);
  const validPolicy = validateFreshnessPolicy(policy);
  if (!validPolicy.ok) fail("FRESHNESS_POLICY_INVALID", validPolicy.errors.join("; "));
  const windowSize = Math.max(1, Math.floor(policy.windowEpisodes.value));
  const recent = priorRows({ledgerRows, episodeId, limit: windowSize});
  const violations = [];
  for (const dimension of ["structureArchetype", "hookType", "musicCueFamilies", "titleFormula"]) {
    for (const choice of choiceValues(episodeChoices, dimension)) if (coolsDown(null, dimension, choice, ledgerRows, policy, episodeId)) {
      violations.push({dimension, choice, rule: "cooldownEpisodes", limit: policy.dimensions[dimension].cooldownEpisodes.value});
    }
  }
  const openerPolicy = policy.dimensions.chapterOpenerFamilies;
  const openerCounts = shareRows({choices: episodeChoices, rows: [{episodeChoices}], dimension: "chapterOpenerFamilies"});
  const openerMaxWithin = Math.max(...openerCounts.values()) / episodeChoices.chapterOpenerFamilies.length;
  if (openerMaxWithin > openerPolicy.maxShareWithinEpisode.value + 1e-9) violations.push({dimension: "chapterOpenerFamilies", rule: "maxShareWithinEpisode", actual: openerMaxWithin, limit: openerPolicy.maxShareWithinEpisode.value});
  const acrossCounts = shareRows({choices: episodeChoices, rows: [...recent, {episodeChoices}], dimension: "chapterOpenerFamilies"});
  const acrossTotal = [...acrossCounts.values()].reduce((sum, value) => sum + value, 0);
  const openerMaxAcross = acrossTotal ? Math.max(...acrossCounts.values()) / acrossTotal : 0;
  if (openerMaxAcross > openerPolicy.maxShareAcrossWindow.value + 1e-9) violations.push({dimension: "chapterOpenerFamilies", rule: "maxShareAcrossWindow", actual: openerMaxAcross, limit: openerPolicy.maxShareAcrossWindow.value});
  const thumbPolicy = policy.dimensions.thumbnailCompositionClasses;
  const thumbRows = priorRows({ledgerRows, episodeId, limit: thumbPolicy.windowEpisodes.value});
  for (const choice of episodeChoices.thumbnailCompositionClasses) {
    const count = recentCount(thumbRows, "thumbnailCompositionClasses", choice) + 1;
    if (count > thumbPolicy.maxRepeatsInWindow.value) violations.push({dimension: "thumbnailCompositionClasses", choice, rule: "maxRepeatsInWindow", actual: count, limit: thumbPolicy.maxRepeatsInWindow.value});
  }
  for (const dimension of ["treatmentFamilies", "musicCueFamilies", "thumbnailCompositionClasses"]) {
    if (new Set(choiceValues(episodeChoices, dimension)).size !== choiceValues(episodeChoices, dimension).length) violations.push({dimension, rule: "duplicateChoice", limit: "unique within episode"});
  }
  return {ok: violations.length === 0, violations, metrics: {priorEpisodeCount: recent.length, windowEpisodes: windowSize, openerMaxShareWithinEpisode: openerMaxWithin, openerMaxShareAcrossWindow: openerMaxAcross, choiceSignature: episodeChoicesSignature(episodeChoices)}};
}

/** Append one immutable, idempotent P12 delivery row; episode close does not touch this channel-owned file. */
export function appendFreshnessLedgerRow({root = process.cwd(), channelSlug, channelId, episodeId, deliveredAt = new Date().toISOString(), finalSha256, episodeChoices, policy, enforceGate = true} = {}) {
  if (!SLUG.test(String(channelSlug || "")) || typeof channelId !== "string" || !channelId.trim() || !EPISODE.test(String(episodeId || "")) ||
      !Number.isFinite(Date.parse(deliveredAt)) || !/^[a-f0-9]{64}$/u.test(finalSha256 || "")) fail("FRESHNESS_LEDGER_INVALID", "delivered freshness row requires channel, episode, timestamp, final hash, and choices");
  assertChoices(episodeChoices);
  const file = ledgerFile(root, channelSlug), rows = readFreshnessLedger({root, channelSlug});
  if (enforceGate) {
    const gate = assessFreshnessGate({episodeChoices, ledgerRows: rows, policy, episodeId});
    if (!gate.ok) fail("FRESHNESS_GATE_FAIL", `channel freshness gate failed: ${gate.violations.map(row => `${row.dimension}.${row.rule}`).join(", ")}`);
  }
  const body = {schemaVersion: "FreshnessLedgerRowV1", channelId, episodeId, deliveredAt, finalSha256, episodeChoices: structuredClone(episodeChoices),
    episodeChoicesSignature: episodeChoicesSignature(episodeChoices), freshnessPolicyHash: freshnessPolicyHash(policy)};
  const prior = rows.find(row => row.episodeId === episodeId);
  if (prior) {
    const {rowHash: _rowHash, deliveredAt: _deliveredAt, ...priorIdentity} = prior;
    const {deliveredAt: _bodyDeliveredAt, ...bodyIdentity} = body;
    if (stableJson(priorIdentity) !== stableJson(bodyIdentity)) fail("FRESHNESS_LEDGER_CONFLICT", `freshness ledger episode ${episodeId} already exists with different delivery content`);
    return {appended: false, row: prior, path: path.relative(root, file).replaceAll("\\", "/")};
  }
  const row = {...body, rowHash: sha256(stableJson(body))};
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.appendFileSync(file, `${JSON.stringify(row)}\n`, {encoding: "utf8", flag: "a"});
  return {appended: true, row, path: path.relative(root, file).replaceAll("\\", "/")};
}
