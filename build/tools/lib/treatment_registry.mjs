import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { resolveDomainStrategy } from "./domain_strategy.mjs";

export const TREATMENT_REGISTRY_REL = "build/config/treatment_registry.json";

function readJson(file, label) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`treatment_registry: cannot read ${label} (${error.message})`); }
}
const text = value => String(value ?? "").trim();
const list = value => Array.isArray(value) ? value : [];
const object = value => value && typeof value === "object" && !Array.isArray(value) ? value : null;
const normalized = value => text(value).toLowerCase();
const htmlAttr = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const parameterHash = value => crypto.createHash("sha256").update(JSON.stringify(value && typeof value === "object" ? value : {})).digest("hex");
const MODULE_SPECIFIER = /^(build\/[a-z0-9_./-]+\.mjs)(?:#([A-Za-z0-9_$-]+))?$/;

function validateParamsSchema(schema, label, errors) {
  if (!object(schema)) { errors.push(`${label} must be an object`); return; }
  if (schema.type !== "object") errors.push(`${label}.type must be object`);
  if (schema.required !== undefined && (!Array.isArray(schema.required) || schema.required.some(value => !text(value)))) {
    errors.push(`${label}.required must contain non-empty strings`);
  }
  if (schema.properties !== undefined && !object(schema.properties)) errors.push(`${label}.properties must be an object`);
}

export function validateTreatmentRegistry(registry) {
  const errors = [];
  if (!object(registry) || registry.schemaVersion !== 1) errors.push("schemaVersion must be 1");
  if (!Array.isArray(registry?.treatments) || !registry.treatments.length) errors.push("treatments must be a non-empty array");
  const ids = new Set();
  for (const [index, treatment] of list(registry?.treatments).entries()) {
    const label = `treatments[${index}]`;
    if (!object(treatment)) { errors.push(`${label} must be an object`); continue; }
    const id = normalized(treatment.id);
    if (!id || id !== treatment.id) errors.push(`${label}.id must be normalized and non-empty`);
    if (ids.has(id)) errors.push(`${label}.id ${id} is duplicated`);
    ids.add(id);
    for (const key of ["serves", "assetClasses"]) if (!list(treatment[key]).length || list(treatment[key]).some(value => !text(value))) errors.push(`${label}.${key} must contain non-empty strings`);
    validateParamsSchema(treatment.paramsSchema, `${label}.paramsSchema`, errors);
    if (!text(treatment.rightsPolicy) || !text(treatment.qaProfile) || !text(treatment.costClass) || !text(treatment.hardwareClass)) errors.push(`${label} requires rightsPolicy, qaProfile, costClass and hardwareClass`);
    if (!object(treatment.renderer) || !["inline", "subcomposition"].includes(treatment.renderer.kind) || !text(treatment.renderer.module)) errors.push(`${label}.renderer must declare kind inline|subcomposition and module`);
    else if (!MODULE_SPECIFIER.test(treatment.renderer.module)) errors.push(`${label}.renderer.module must be a project-relative .mjs path with an optional #export`);
    if (typeof treatment.enabledByDefault !== "boolean") errors.push(`${label}.enabledByDefault must be boolean`);
  }
  if (registry?.defaultTreatment && !ids.has(normalized(registry.defaultTreatment))) errors.push("defaultTreatment must reference a registered treatment");
  return errors;
}

export function loadTreatmentRegistry(root = process.cwd()) {
  const file = path.join(root, ...TREATMENT_REGISTRY_REL.split("/"));
  const registry = readJson(file, TREATMENT_REGISTRY_REL);
  const errors = validateTreatmentRegistry(registry);
  if (errors.length) throw new Error(`treatment_registry: invalid registry: ${errors.join("; ")}`);
  return { ...registry, file, sha256: crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") };
}

function strategySelection(root, channel) {
  if (channel && typeof channel === "object") return channel;
  if (typeof channel === "string" && channel.trim()) {
    const config = readJson(path.join(root, "build", "config", "domain_strategies.json"), "domain strategies");
    const requested = normalized(channel);
    const id = normalized(config.aliases?.[requested] || requested);
    if (config.strategies?.[id]) return { id, ...config.strategies[id] };
    const profile = readJson(path.join(root, "build", "intelligence", "channel_profile.json"), "channel profile");
    if (profile.channel_id === channel || profile.domain_strategy === channel || profile.niche_id === channel) return resolveDomainStrategy(root);
  }
  return resolveDomainStrategy(root);
}

function enabledIds(registry, strategy) {
  const configured = strategy?.treatments?.enabledTreatments || strategy?.treatments?.enabled || strategy?.treatmentIds;
  if (configured !== undefined && (!Array.isArray(configured) || configured.some(value => !text(value)))) {
    throw new Error("treatment_registry: domain strategy treatments.enabledTreatments must be an array of ids");
  }
  const registered = new Set(registry.treatments.map(item => item.id));
  const ids = configured ? new Set(configured.map(normalized)) : new Set(registry.treatments.filter(item => item.enabledByDefault).map(item => item.id));
  const unknown = [...ids].filter(id => !registered.has(id));
  if (unknown.length) throw new Error(`treatment_registry: channel ${strategy?.id || "unknown"} enables unknown treatments: ${unknown.join(", ")}`);
  const disabled = new Set((strategy?.treatments?.disabledTreatments || []).map(normalized));
  const disabledUnknown = [...disabled].filter(id => !registered.has(id));
  if (disabledUnknown.length) throw new Error(`treatment_registry: channel ${strategy?.id || "unknown"} disables unknown treatments: ${disabledUnknown.join(", ")}`);
  return new Set([...ids].filter(id => !disabled.has(id)));
}

export function resolveEnabledTreatments(root = process.cwd(), channel) {
  const registry = loadTreatmentRegistry(root);
  const strategy = strategySelection(root, channel);
  const enabled = enabledIds(registry, strategy);
  const treatments = registry.treatments.filter(item => enabled.has(item.id));
  if (!treatments.length) throw new Error(`treatment_registry: channel ${strategy?.id || "unknown"} enables no treatments`);
  return { channel: strategy?.id || null, treatments, ids: treatments.map(item => item.id), registrySha256: registry.sha256 };
}

function matchIntent(value, treatment) {
  const haystack = normalized(value);
  if (!haystack) return 0;
  return list(treatment.serves).reduce((score, token) => haystack.includes(normalized(token)) ? score + (haystack === normalized(token) ? 4 : 2) : score, 0);
}

export function pickTreatmentCandidates(root = process.cwd(), beat = {}, options = {}) {
  const resolved = resolveEnabledTreatments(root, options.channel);
  const intent = beat.intent ?? beat.visualIntent ?? beat.beatIntent ?? "";
  const productionClass = normalized(beat.productionClass);
  const assetClass = normalized(beat.assetClass || beat.mediaType);
  return resolved.treatments.map((treatment, index) => ({
    treatment,
    score: matchIntent(intent, treatment) + matchIntent(productionClass, treatment) + matchIntent(assetClass, treatment),
    index,
  })).filter(row => row.score > 0 || !intent).sort((a, b) => b.score - a.score || a.index - b.index).map(row => row.treatment);
}

export function resolveTreatment(root = process.cwd(), id, beat = {}) {
  const normalizedId = normalized(id);
  const enabled = resolveEnabledTreatments(root, beat.channel);
  // An explicit id is an authored decision. It must resolve against the channel's enabled set,
  // not against the intent scorer: a valid chart/card may intentionally serve a less literal beat.
  const exact = enabled.treatments.find(item => item.id === normalizedId);
  if (exact) return exact;
  if (!normalizedId) return pickTreatmentCandidates(root, beat, { channel: beat.channel })[0] || enabled.treatments.find(item => item.id === "still-motion");
  throw new Error(`treatment_registry: treatment ${JSON.stringify(id)} is not enabled for the active channel`);
}

/** Validate the immutable parameter envelope before it crosses an engine boundary. */
export function validateTreatmentParams(treatment, params = {}) {
  const errors = [];
  if (!treatment || typeof treatment !== "object") return ["treatment is required"];
  if (!params || typeof params !== "object" || Array.isArray(params)) return ["treatmentParams must be an object"];
  const schema = treatment.paramsSchema;
  for (const key of schema?.required || []) if (!(key in params)) errors.push(`${treatment.id}.treatmentParams.${key} is required`);
  if (schema?.properties && typeof schema.properties === "object") {
    for (const [key, rule] of Object.entries(schema.properties)) {
      if (!(key in params) || !rule?.type) continue;
      const value = params[key];
      const valid = rule.type === "string" ? typeof value === "string" : rule.type === "number" ? typeof value === "number" && Number.isFinite(value) : rule.type === "boolean" ? typeof value === "boolean" : true;
      if (!valid) errors.push(`${treatment.id}.treatmentParams.${key} must be ${rule.type}`);
    }
  }
  return errors;
}

export function resolveTreatmentRenderer(root = process.cwd(), id, beat = {}) {
  const treatment = resolveTreatment(root, id, beat);
  return { id: treatment.id, ...treatment.renderer, qaProfile: treatment.qaProfile };
}

export function parseTreatmentModuleSpecifier(specifier) {
  const match = MODULE_SPECIFIER.exec(text(specifier));
  if (!match) throw new Error(`treatment_registry: invalid renderer module ${JSON.stringify(specifier)}`);
  return { file: match[1], exportName: match[2] || null };
}

function assertRendererContract(treatment, renderer) {
  if (!object(renderer)) throw new Error(`treatment ${treatment.id}: renderer contract is missing`);
  if (renderer.TREATMENT_ID !== treatment.id) throw new Error(`treatment ${treatment.id}: module exports TREATMENT_ID=${JSON.stringify(renderer.TREATMENT_ID)}`);
  if (!object(renderer.PARAMS_SCHEMA)) throw new Error(`treatment ${treatment.id}: module PARAMS_SCHEMA is missing`);
  if (typeof renderer.validateParams !== "function" || typeof renderer.render !== "function") {
    throw new Error(`treatment ${treatment.id}: module must export validateParams() and render()`);
  }
}

/** Import a pure treatment module once. Legacy file#export renderers require an explicit adapter. */
export async function loadTreatmentRenderer(root = process.cwd(), treatment, { adaptLegacy } = {}) {
  if (!object(treatment) || treatment.renderer?.kind !== "subcomposition") {
    throw new Error(`treatment ${treatment?.id || "unknown"}: only subcomposition renderers can be dispatched`);
  }
  const parsed = parseTreatmentModuleSpecifier(treatment.renderer.module);
  const base = path.resolve(root);
  const file = path.resolve(base, ...parsed.file.split("/"));
  if (file === base || !file.startsWith(`${base}${path.sep}`)) throw new Error(`treatment ${treatment.id}: renderer module escapes the project root`);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`treatment ${treatment.id}: renderer module is missing: ${parsed.file}`);
  const namespace = await import(pathToFileURL(file).href);
  const renderer = parsed.exportName
    ? await adaptLegacy?.({ treatment, namespace, exportName: parsed.exportName, file: parsed.file })
    : namespace;
  if (parsed.exportName && !renderer) throw new Error(`treatment ${treatment.id}: legacy renderer ${treatment.renderer.module} has no adapter`);
  assertRendererContract(treatment, renderer);
  return { treatment, renderer, moduleFile: parsed.file, exportName: parsed.exportName };
}

function stringList(value, label) {
  if (!Array.isArray(value) || value.some(item => typeof item !== "string" || !item.trim())) throw new Error(`${label} must be an array of non-empty strings`);
  return [...new Set(value.map(item => item.trim()))];
}

/** Validate params and the complete fragment envelope before gen.mjs injects any bytes. */
export function renderTreatmentFragment(loaded, input = {}) {
  const treatment = loaded?.treatment;
  const renderer = loaded?.renderer;
  assertRendererContract(treatment, renderer);
  const beatId = text(input?.beat?.id) || "unknown";
  const checked = renderer.validateParams(input.params);
  if (!object(checked) || typeof checked.valid !== "boolean" || !Array.isArray(checked.errors)) {
    throw new Error(`treatment ${treatment.id} beat ${beatId}: validateParams returned an invalid result`);
  }
  if (!checked.valid) throw new Error(`treatment ${treatment.id} beat ${beatId}: invalid params: ${checked.errors.join("; ")}`);
  const fragment = renderer.render(input);
  if (!object(fragment)) throw new Error(`treatment ${treatment.id} beat ${beatId}: render() returned no fragment`);
  for (const field of ["html", "css", "timeline"]) if (typeof fragment[field] !== "string") throw new Error(`treatment ${treatment.id} beat ${beatId}: fragment.${field} must be a string`);
  const html = fragment.html.trim();
  if (!/^<div\b[\s\S]*<\/div>$/.test(html) || !html.includes(`data-treatment="${treatment.id}"`)) {
    throw new Error(`treatment ${treatment.id} beat ${beatId}: fragment.html must be one treatment root div`);
  }
  if (/\b(?:Math\.random|Date\.now)\b/.test(fragment.timeline)) throw new Error(`treatment ${treatment.id} beat ${beatId}: timeline is nondeterministic`);
  if (!Array.isArray(fragment.assets) || fragment.assets.some(asset => !object(asset) || !text(asset.role) || !text(asset.file))) {
    throw new Error(`treatment ${treatment.id} beat ${beatId}: fragment.assets must contain {role,file,sha256?} rows`);
  }
  if (!object(fragment.qa)) throw new Error(`treatment ${treatment.id} beat ${beatId}: fragment.qa is required`);
  return {
    html,
    css: fragment.css,
    timeline: fragment.timeline,
    assets: fragment.assets.map(asset => ({ role: text(asset.role), file: text(asset.file).replaceAll("\\", "/"), ...(text(asset.sha256) ? { sha256: text(asset.sha256).toLowerCase() } : {}) })),
    qa: {
      expectText: stringList(fragment.qa.expectText, `treatment ${treatment.id} beat ${beatId}: qa.expectText`),
      expectElements: stringList(fragment.qa.expectElements, `treatment ${treatment.id} beat ${beatId}: qa.expectElements`),
    },
  };
}

/** Stable composition attributes shared by every registered renderer, including sub-compositions. */
export function treatmentMarkupAttributes(treatment, look = {}, metadata = {}) {
  if (!treatment || typeof treatment !== "object" || !treatment.id || !treatment.renderer) throw new Error("treatment_registry: treatment markup requires a resolved treatment");
  const attrs = [`data-treatment-id="${htmlAttr(treatment.id)}"`, `data-treatment-kind="${htmlAttr(treatment.renderer.kind)}"`, `data-treatment-renderer="${htmlAttr(treatment.renderer.module)}"`, `data-treatment-qa="${htmlAttr(treatment.qaProfile)}"`];
  if (look?.grade) attrs.push(`data-look-grade="${htmlAttr(look.grade)}"`);
  if (look?.textureOverlay) attrs.push(`data-look-texture="${htmlAttr(look.textureOverlay)}"`);
  const typed = {
    "data-treatment-asset-class": metadata.assetClass,
    "data-treatment-rights": metadata.rightsPolicyId || treatment.rightsPolicy,
    "data-treatment-qa-profile": metadata.qaProfileId || treatment.qaProfile,
    "data-treatment-rationale": metadata.treatmentRationale,
  };
  for (const [name, value] of Object.entries(typed)) {
    if (value !== undefined && value !== null && String(value).trim()) attrs.push(`${name}="${htmlAttr(value)}"`);
  }
  if (metadata.treatmentParams && typeof metadata.treatmentParams === "object" && !Array.isArray(metadata.treatmentParams)) {
    attrs.push(`data-treatment-params="${encodeURIComponent(JSON.stringify(metadata.treatmentParams))}"`);
    attrs.push(`data-treatment-params-hash="${parameterHash(metadata.treatmentParams)}"`);
  }
  if (Array.isArray(metadata.treatmentAssets)) attrs.push(`data-treatment-assets="${encodeURIComponent(JSON.stringify(metadata.treatmentAssets))}"`);
  if (metadata.treatmentQa && typeof metadata.treatmentQa === "object" && !Array.isArray(metadata.treatmentQa)) {
    attrs.push(`data-treatment-qa-binding="${encodeURIComponent(JSON.stringify(metadata.treatmentQa))}"`);
  }
  return attrs.join(" ");
}
