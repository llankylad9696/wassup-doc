import fs from "node:fs";
import path from "node:path";
import { sectionNameFor } from "./section_boundaries.mjs";

const DEFAULT_POLICY = path.join("build", "config", "spatial_visual_policy.json");
const DEFAULT_SOURCES = path.join("build", "config", "spatial_sources.json");

function readJson(root, rel) {
  return JSON.parse(fs.readFileSync(path.resolve(root, rel), "utf8"));
}

function assertFinite01(value, where) {
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error(`${where} must be a finite number from 0 to 1`);
}

export function loadSpatialPolicy(root = process.cwd()) {
  const policy = readJson(root, DEFAULT_POLICY);
  const sources = readJson(root, DEFAULT_SOURCES);
  if (policy.schemaVersion !== 1 || !Array.isArray(policy.modes) || !policy.modes.length) throw new Error("spatial policy is malformed");
  if (sources.schemaVersion !== 1 || !Array.isArray(sources.providers) || !sources.providers.length) throw new Error("spatial source registry is malformed");
  return {policy, sources};
}

export function normalizeSpatialIntent(value) {
  return String(value || "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function routeSpatialIntent(intent, {policy} = loadSpatialPolicy()) {
  const normalized = normalizeSpatialIntent(intent);
  if (!normalized) return [];
  const tokens = new Set(normalized.split("-").filter(Boolean));
  const ranked = [];
  for (const route of policy.intentRouting || []) {
    let score = 0;
    const matched = [];
    for (const configured of route.intents || []) {
      const key = normalizeSpatialIntent(configured);
      if (!key) continue;
      const words = key.split("-");
      const exact = normalized === key || normalized.includes(key);
      const tokenMatch = words.every(word => tokens.has(word));
      if (exact || tokenMatch) {
        // Specific multi-token intents outrank a generic single-token overlap. This is what makes
        // "worldwide animal distribution" prefer a globe over the generic map "distribution"
        // route while remaining deterministic and vocabulary-configurable.
        score += exact ? 2 * words.length : words.length;
        matched.push(configured);
      }
    }
    if (score > 0) ranked.push({mode: route.mode, score, matchedIntents: matched});
  }
  return ranked.sort((a, b) => b.score - a.score || a.mode.localeCompare(b.mode));
}

export function candidateSpatialScore(candidate, {policy} = loadSpatialPolicy()) {
  const weights = policy.selection?.rankingWeights || {};
  const dimensions = ["editorialUtility", "factualFit", "sourceAuthority", "rightsClarity", "renderReliability", "costEfficiency"];
  let total = 0;
  let weightTotal = 0;
  for (const dimension of dimensions) {
    const value = candidate?.scores?.[dimension];
    const weight = weights[dimension];
    assertFinite01(value, `candidate.scores.${dimension}`);
    if (!Number.isFinite(weight) || weight < 0) throw new Error(`spatial policy ranking weight ${dimension} is invalid`);
    total += value * weight;
    weightTotal += weight;
  }
  if (weightTotal <= 0) throw new Error("spatial policy ranking weights sum to zero");
  return Number((total / weightTotal).toFixed(6));
}

export function rankSpatialCandidates(candidates, context = {}) {
  const {policy} = context.policy ? context : loadSpatialPolicy(context.root);
  const allowedModes = new Set(policy.modes || []);
  return (candidates || [])
    .map(candidate => {
      if (!allowedModes.has(candidate.mode)) throw new Error(`unknown spatial mode: ${candidate.mode}`);
      const score = candidateSpatialScore(candidate, {policy});
      return {...candidate, score};
    })
    .filter(candidate => candidate.scores.editorialUtility >= policy.selection.minimumEditorialUtility)
    .filter(candidate => candidate.scores.factualFit >= policy.selection.minimumFactualFit)
    .sort((a, b) => b.score - a.score || String(a.assetId || "").localeCompare(String(b.assetId || "")));
}

export function shouldUseSpatialCandidate(candidate, recentSpatialBeats = [], context = {}) {
  const {policy} = context.policy ? context : loadSpatialPolicy(context.root);
  if (!candidate) return {use: false, reason: "no-candidate"};
  if (!policy.modes.includes(candidate.mode)) return {use: false, reason: "unknown-mode"};
  const now = Number(candidate.timelineStartSec);
  if (!Number.isFinite(now) || now < 0) return {use: false, reason: "invalid-timeline"};
  const sectionName = candidate.sectionName || sectionNameFor(candidate, now, context.boundaries) || "body";
  const adaptive = context.adaptiveContract?.values?.sections?.[sectionName]?.spatial;
  if (!adaptive) return {use: false, reason: "adaptive-spatial-contract-required"};
  const maximumPerFiveMinutes = Number(adaptive.maxPerFiveMinutes);
  const minimumSameModeSpacingSec = Number(adaptive.minSameModeSpacingSec);
  const fiveMinuteStart = Math.max(0, now - 300);
  const recent = (recentSpatialBeats || []).filter(row => Number.isFinite(row.timelineStartSec) && row.timelineStartSec >= fiveMinuteStart && row.timelineStartSec < now);
  if (!Number.isFinite(maximumPerFiveMinutes) || maximumPerFiveMinutes < 0 || !Number.isFinite(minimumSameModeSpacingSec) || minimumSameModeSpacingSec < 0) return {use: false, reason: "invalid-spatial-contract"};
  if (recent.length >= maximumPerFiveMinutes) return {use: false, reason: "spatial-density-cap"};
  const sameMode = [...recent].reverse().find(row => row.mode === candidate.mode);
  if (sameMode && now - sameMode.timelineStartSec < minimumSameModeSpacingSec) return {use: false, reason: "same-mode-spacing"};
  if (candidate.scores.editorialUtility < policy.selection.minimumEditorialUtility) return {use: false, reason: "editorial-utility-too-low"};
  if (candidate.scores.factualFit < policy.selection.minimumFactualFit) return {use: false, reason: "factual-fit-too-low"};
  return {use: true, reason: "eligible"};
}

function requireString(obj, key, where) {
  if (typeof obj?.[key] !== "string" || !obj[key].trim()) throw new Error(`${where}.${key} is required`);
}

export function validateSpatialAssetProvenance(provenance, context = {}) {
  const {policy, sources} = context.policy ? context : loadSpatialPolicy(context.root);
  const providerIds = new Set((sources.providers || []).map(row => row.id));
  if (!provenance || typeof provenance !== "object" || Array.isArray(provenance)) throw new Error("spatial provenance must be an object");
  for (const key of policy.assetProvenanceRequired || []) requireString(provenance, key, "provenance");
  if (!providerIds.has(provenance.providerId) && provenance.providerId !== "project-owned") throw new Error(`unregistered spatial provider: ${provenance.providerId}`);
  if (!/^[a-f0-9]{64}$/i.test(provenance.contentSha256)) throw new Error("provenance.contentSha256 must be a SHA-256 hex digest");
  if (!/^https:\/\//i.test(provenance.sourceUrl) && provenance.providerId !== "project-owned") throw new Error("external spatial sourceUrl must use https");
  if (["unknown", "unchecked", "pending"].includes(String(provenance.rightsStatus).toLowerCase())) throw new Error("spatial rights status must be resolved before use");
  return true;
}

export function validateSpatialContract(contract, context = {}) {
  const loaded = context.policy && context.sources ? context : loadSpatialPolicy(context.root);
  const {policy, sources} = loaded;
  if (!contract || typeof contract !== "object" || Array.isArray(contract)) throw new Error("spatial contract must be an object");
  if (contract.schemaVersion !== 1) throw new Error("spatial contract schemaVersion must be 1");
  requireString(contract, "mode", "spatialContract");
  if (!policy.modes.includes(contract.mode)) throw new Error(`unknown spatial mode: ${contract.mode}`);
  requireString(contract, "intent", "spatialContract");
  requireString(contract, "editorialRationale", "spatialContract");
  if (!Number.isFinite(contract.timelineStartSec) || contract.timelineStartSec < 0) throw new Error("spatialContract.timelineStartSec must be non-negative");
  if (!Number.isFinite(contract.timelineEndSec) || contract.timelineEndSec <= contract.timelineStartSec) throw new Error("spatialContract.timelineEndSec must be greater than start");
  if (!contract.camera || typeof contract.camera !== "object") throw new Error("spatialContract.camera is required");
  requireString(contract.camera, "move", "spatialContract.camera");
  if (!Array.isArray(contract.assets) || !contract.assets.length) throw new Error("spatialContract.assets must contain at least one materialized asset");
  for (const asset of contract.assets) {
    requireString(asset, "assetId", "spatialContract.assets[]");
    requireString(asset, "localFile", "spatialContract.assets[]");
    validateSpatialAssetProvenance(asset.provenance, {policy, sources});
  }
  if (contract.claimSupportRequired === true) {
    if (!Array.isArray(contract.supports) || !contract.supports.length) throw new Error("claim-bearing spatial contract requires supports[] evidence bindings");
    for (const support of contract.supports) {
      requireString(support, "evidenceId", "spatialContract.supports[]");
      requireString(support, "evidenceSha256", "spatialContract.supports[]");
      if (!/^[a-f0-9]{64}$/i.test(support.evidenceSha256)) throw new Error("spatialContract support evidenceSha256 must be SHA-256 hex");
    }
  }
  return true;
}

export function providerPreferenceForMode(mode, context = {}) {
  const {policy, sources} = context.policy ? context : loadSpatialPolicy(context.root);
  if (!policy.modes.includes(mode)) throw new Error(`unknown spatial mode: ${mode}`);
  return [...(sources.providerPreference?.[mode] || [])];
}
